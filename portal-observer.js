(function () {
  'use strict';

  const P = globalThis.PersonaKycExtract;
  if (!P) return;

  const MESSAGE_TYPE = 'CLAUDE_KYC_PORTAL_CAPTURED';
  const sentKeys = Object.create(null);

  function sendToBackground(payload) {
    const key = payload.dedupKey;
    if (!key) return;
    const now = Date.now();
    if (sentKeys[key] && now - sentKeys[key] < 10000) {
      return;
    }
    sentKeys[key] = now;

    try {
      chrome.runtime.sendMessage({
        type: 'PERSONA_KYC_CAPTURED',
        inquiryId: payload.inquiryId || null,
        sessionToken: payload.sessionToken || null,
        code: payload.code || null,
        directUrl: payload.directUrl || null,
        kycUrl: payload.kycUrl || null,
        source: payload.source || 'portal_dom',
        requestUrl: payload.requestUrl || null
      });
    } catch (e) {
      // ignore runtime disconnected errors
    }
  }

  function reportCandidate(url, sourceOverride, preferDirectUrl) {
    if (!url || !P.isPersonaHostUrl(url)) return;
    const extracted = P.extractInquiryFromUrlParams(url) || P.extractInquiryId(url, '');
    if (!extracted || !extracted.dedupKey) return;

    const directUrl = preferDirectUrl && P.isPersonaVerifyPageUrl(url) ? url : null;
    sendToBackground({
      dedupKey: extracted.dedupKey,
      inquiryId: extracted.inquiryId || null,
      sessionToken: extracted.sessionToken || null,
      code: extracted.code || null,
      directUrl: directUrl,
      kycUrl: directUrl || extracted.kycUrl || null,
      source: sourceOverride || extracted.source || 'portal_dom',
      requestUrl: url
    });
  }

  // 1. 接收 portal-hook.js (MAIN world) 拦截到的接口响应或 window.open 跳转链接
  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== MESSAGE_TYPE) return;

    const directUrl = typeof data.directUrl === 'string' && P.isPersonaVerifyPageUrl(data.directUrl)
      ? data.directUrl
      : null;

    let dedupKey = null;
    if (P.isValidInquiryId(data.inquiryId)) {
      const token = P.normalizeSessionToken(data.sessionToken);
      dedupKey = data.inquiryId + (token ? ':session' : '');
    } else if (P.isValidVerifyCode(data.code)) {
      dedupKey = 'code:' + data.code;
    } else {
      return;
    }

    sendToBackground({
      dedupKey: dedupKey,
      inquiryId: data.inquiryId || null,
      sessionToken: data.sessionToken || null,
      code: data.code || null,
      directUrl: directUrl,
      kycUrl: directUrl,
      source: data.source || 'portal_api',
      requestUrl: directUrl
    });
  });

  // 2. 扫描 DOM 中的 a[href] 和 iframe[src]
  function scanDom() {
    if (!document.querySelectorAll) return;
    const anchors = document.querySelectorAll('a[href]');
    for (let i = 0; i < anchors.length; i += 1) {
      const href = anchors[i].href;
      if (href && P.isPersonaHostUrl(href)) {
        reportCandidate(href, 'portal_link', true);
      }
    }
    const iframes = document.querySelectorAll('iframe[src]');
    for (let i = 0; i < iframes.length; i += 1) {
      const src = iframes[i].src;
      if (src && P.isPersonaHostUrl(src)) {
        reportCandidate(src, 'portal_iframe', false);
      }
    }
  }

  function startObserver() {
    scanDom();
    const observer = new MutationObserver(function () {
      scanDom();
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['href', 'src']
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  } else {
    startObserver();
  }
})();
