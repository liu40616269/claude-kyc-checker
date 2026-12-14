(function () {
  'use strict';

  const MESSAGE_TYPE = 'CLAUDE_KYC_PERSONA_CAPTURED';
  const VALID_INQUIRY_RE = /^inq_[A-Za-z0-9_-]+$/;

  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== MESSAGE_TYPE) return;
    if (typeof data.inquiryId !== 'string' || !VALID_INQUIRY_RE.test(data.inquiryId)) return;

    try {
      chrome.runtime.sendMessage({
        type: 'PERSONA_KYC_CAPTURED',
        inquiryId: data.inquiryId,
        sessionToken: typeof data.sessionToken === 'string' ? data.sessionToken : null,
        source: data.source || 'hook',
        requestUrl: typeof data.requestUrl === 'string' ? data.requestUrl : null
      });
    } catch (e) {
      // ignore runtime disconnected errors
    }
  });
})();
