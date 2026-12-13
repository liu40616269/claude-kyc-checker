(function () {
  'use strict';

  if (window.__claudePersonaKycHooked) return;
  window.__claudePersonaKycHooked = true;

  const PERSONA_API_RE = /^https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/api\/internal\/verify\/v1\/inquiries(?:[\/?#]|$)/i;
  const URL_INQUIRY_RE = /\/inquiries\/(inq_[A-Za-z0-9_-]+)(?:[/?#]|$)/;
  const BODY_INQUIRY_RE = /\binq_[A-Za-z0-9_-]+\b/;
  const VALID_INQUIRY_RE = /^inq_[A-Za-z0-9_-]+$/;
  const MESSAGE_TYPE = 'CLAUDE_KYC_PERSONA_CAPTURED';

  const recentSent = Object.create(null);

  function resolveUrl(input) {
    try {
      if (!input) return '';
      if (typeof input === 'string') {
        return new URL(input, window.location.href).href;
      }
      if (input instanceof URL) {
        return input.href;
      }
      if (typeof Request !== 'undefined' && input instanceof Request) {
        return new URL(input.url, window.location.href).href;
      }
      if (typeof input.url === 'string') {
        return new URL(input.url, window.location.href).href;
      }
    } catch (e) {
      return '';
    }
    return '';
  }

  function extractAndEmit(url, bodyText) {
    if (!url || !PERSONA_API_RE.test(url)) return;

    let inquiryId = null;
    let source = null;

    // 1. 优先从请求 URL 提取 Inquiry ID
    const urlMatch = url.match(URL_INQUIRY_RE);
    if (urlMatch && urlMatch[1]) {
      inquiryId = urlMatch[1];
      source = 'url';
    }

    // 2. 从响应 JSON 提取 Inquiry ID
    if (!inquiryId && bodyText) {
      try {
        const data = JSON.parse(bodyText);
        if (data && data.data && typeof data.data.id === 'string') {
          inquiryId = data.data.id;
          source = 'json';
        }
      } catch (e) {
        // JSON 解析跳过
      }
    }

    // 3. 从响应文本提取 Inquiry ID
    if (!inquiryId && bodyText) {
      const match = String(bodyText).match(BODY_INQUIRY_RE);
      if (match && match[0]) {
        inquiryId = match[0];
        source = 'body';
      }
    }

    if (!inquiryId || !VALID_INQUIRY_RE.test(inquiryId)) {
      return;
    }

    const now = Date.now();
    if (recentSent[inquiryId] && now - recentSent[inquiryId] < 5000) {
      return;
    }
    recentSent[inquiryId] = now;

    window.postMessage(
      {
        type: MESSAGE_TYPE,
        inquiryId: inquiryId,
        source: source,
        requestUrl: url
      },
      '*'
    );
  }

  // Hook window.fetch（不修改原始请求与响应）
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const targetUrl = resolveUrl(input);
      const matched = Boolean(targetUrl && PERSONA_API_RE.test(targetUrl));
      if (matched) {
        extractAndEmit(targetUrl, '');
      }

      const promise = origFetch.apply(this, arguments);
      if (matched && promise && typeof promise.then === 'function') {
        promise.then(
          function (response) {
            try {
              if (!response || typeof response.clone !== 'function') return;
              response.clone().text().then(
                function (text) {
                  extractAndEmit(targetUrl, text);
                },
                function () {
                  // ignore body read errors
                }
              );
            } catch (e) {
              // ignore clone errors
            }
          },
          function () {
            // ignore network errors
          }
        );
      }
      return promise;
    };
  }

  // Hook XMLHttpRequest（不修改原始请求与响应）
  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        this.__claudePersonaUrl = resolveUrl(url);
      } catch (e) {
        this.__claudePersonaUrl = '';
      }
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function () {
      const targetUrl = this.__claudePersonaUrl || '';
      if (targetUrl && PERSONA_API_RE.test(targetUrl)) {
        extractAndEmit(targetUrl, '');
        this.addEventListener('load', function () {
          try {
            let bodyText = '';
            if (this.responseType === '' || this.responseType === 'text') {
              bodyText = this.responseText || '';
            } else if (this.responseType === 'json' && this.response) {
              bodyText = JSON.stringify(this.response);
            }
            extractAndEmit(targetUrl, bodyText);
          } catch (e) {
            // ignore response read errors
          }
        });
      }
      return origSend.apply(this, arguments);
    };
  }
})();
