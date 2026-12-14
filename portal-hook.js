(function () {
  'use strict';

  if (window.__claudePortalKycHooked) return;
  window.__claudePortalKycHooked = true;

  const VERIFY_URL_RE = /https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/(?:verify|widget)\?[^\s"'<>\\]+/i;
  const VALID_INQUIRY_RE = /^inq_[A-Za-z0-9_-]+$/;
  const VALID_CODE_RE = /^[A-Za-z0-9_-]{6,64}$/;
  const MESSAGE_TYPE = 'CLAUDE_KYC_PORTAL_CAPTURED';

  const recentSent = Object.create(null);

  function emitFromUrl(rawUrl, source) {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    try {
      const cleaned = rawUrl.replace(/\\u0026/gi, '&').replace(/\\\//g, '/').replace(/[),.;]+$/, '');
      const parsed = new URL(cleaned, window.location.href);
      const host = parsed.hostname.toLowerCase();
      if (host !== 'withpersona.com' && !host.endsWith('.withpersona.com')) return;

      const inquiryId = parsed.searchParams.get('inquiry-id') || parsed.searchParams.get('inquiry_id') || '';
      const sessionToken = (parsed.searchParams.get('session-token') || parsed.searchParams.get('session_token') || '').trim();
      const code = parsed.searchParams.get('code') || '';

      let dedupKey = null;
      if (VALID_INQUIRY_RE.test(inquiryId)) {
        dedupKey = inquiryId + (sessionToken.length >= 16 ? ':session' : '');
      } else if (VALID_CODE_RE.test(code)) {
        dedupKey = 'code:' + code;
      } else {
        return;
      }

      const now = Date.now();
      if (recentSent[dedupKey] && now - recentSent[dedupKey] < 5000) {
        return;
      }
      recentSent[dedupKey] = now;

      window.postMessage(
        {
          type: MESSAGE_TYPE,
          inquiryId: VALID_INQUIRY_RE.test(inquiryId) ? inquiryId : null,
          sessionToken: sessionToken.length >= 16 ? sessionToken : null,
          code: VALID_CODE_RE.test(code) ? code : null,
          directUrl: parsed.href,
          source: source
        },
        '*'
      );
    } catch (e) {
      // ignore invalid URLs
    }
  }

  function inspectText(text, source) {
    if (!text || typeof text !== 'string') return;
    if (text.indexOf('withpersona.com') === -1) return;
    const normalized = text.replace(/\\u0026/gi, '&').replace(/\\\//g, '/');
    const match = normalized.match(VERIFY_URL_RE);
    if (match && match[0]) {
      emitFromUrl(match[0], source);
    }
  }

  // 1. Hook window.open（点击「在新标签页中打开」按钮时第一时间捕获）
  if (typeof window.open === 'function') {
    const origOpen = window.open;
    window.open = function (url) {
      if (typeof url === 'string') {
        emitFromUrl(url, 'portal_open');
      } else if (url instanceof URL) {
        emitFromUrl(url.href, 'portal_open');
      }
      return origOpen.apply(this, arguments);
    };
  }

  // 2. Hook window.fetch（捕获 portal.anthropic.com 接口返回的 Persona 链接）
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function () {
      const promise = origFetch.apply(this, arguments);
      if (promise && typeof promise.then === 'function') {
        promise.then(
          function (response) {
            try {
              if (!response || typeof response.clone !== 'function') return;
              const ct = (response.headers && response.headers.get('content-type')) || '';
              if (ct && ct.indexOf('json') === -1 && ct.indexOf('text') === -1) return;
              response.clone().text().then(
                function (text) {
                  inspectText(text, 'portal_api');
                },
                function () {}
              );
            } catch (e) {}
          },
          function () {}
        );
      }
      return promise;
    };
  }

  // 3. Hook XMLHttpRequest
  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener('load', function () {
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            inspectText(this.responseText || '', 'portal_api');
          } else if (this.responseType === 'json' && this.response) {
            inspectText(JSON.stringify(this.response), 'portal_api');
          }
        } catch (e) {}
      });
      return origSend.apply(this, arguments);
    };
  }
})();
