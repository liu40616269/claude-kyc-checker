(function () {
  'use strict';

  const P = globalThis.PersonaKycExtract;
  if (!P) return;

  const sentKeys = Object.create(null);

  function reportCandidate(url, sourceOverride, preferDirectUrl) {
    if (!url || !P.isPersonaHostUrl(url)) return;
    const extracted = P.extractInquiryFromUrlParams(url) || P.extractInquiryId(url, '');
    if (!extracted || !extracted.dedupKey) return;

    const now = Date.now();
    if (sentKeys[extracted.dedupKey] && now - sentKeys[extracted.dedupKey] < 10000) {
      return;
    }
    sentKeys[extracted.dedupKey] = now;

    const directUrl = preferDirectUrl && P.isPersonaVerifyPageUrl(url) ? url : null;

    try {
      chrome.runtime.sendMessage({
        type: 'PERSONA_KYC_CAPTURED',
        inquiryId: extracted.inquiryId || null,
        sessionToken: extracted.sessionToken || null,
        code: extracted.code || null,
        directUrl: directUrl,
        kycUrl: directUrl || extracted.kycUrl || null,
        source: sourceOverride || extracted.source || 'portal_dom',
        requestUrl: url
      });
    } catch (e) {
      // ignore runtime disconnected errors
    }
  }

  function scanDom() {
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
})();
