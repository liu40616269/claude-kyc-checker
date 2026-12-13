'use strict';

async function copyText(text) {
  const el = document.getElementById('copy-target');
  if (el) {
    el.value = String(text || '');
    el.focus();
    el.select();
    try {
      const ok = document.execCommand('copy');
      if (ok) return true;
    } catch (e) {
      // fallback below
    }
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(String(text || ''));
    return true;
  }
  return false;
}

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'COPY_TO_CLIPBOARD') {
    return;
  }
  copyText(msg.text).then(
    function (ok) {
      sendResponse({ ok: ok });
    },
    function (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  );
  return true;
});
