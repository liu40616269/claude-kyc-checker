'use strict';

importScripts('persona-extract.js');

const P = globalThis.PersonaKycExtract;
const STORAGE_HISTORY_KEY = 'personaKycHistory';
const STORAGE_LATEST_KEY = 'personaKycLatest';
const OFFSCREEN_PATH = 'offscreen.html';
const DEDUP_WINDOW_MS = 15000;

const recentCaptures = new Map();
const notificationUrls = new Map();
let offscreenCreating = null;

async function ensureOffscreenDocument() {
  if (!chrome.offscreen || !chrome.offscreen.createDocument) {
    throw new Error('当前浏览器不支持 chrome.offscreen API');
  }
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (existing && existing.length > 0) {
      return;
    }
  }
  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }
  offscreenCreating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['CLIPBOARD'],
    justification: '自动将提取到的 Persona KYC 验证链接写入系统剪贴板'
  });
  try {
    await offscreenCreating;
  } finally {
    offscreenCreating = null;
  }
}

async function copyTextViaOffscreen(text) {
  try {
    await ensureOffscreenDocument();
    const res = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'COPY_TO_CLIPBOARD',
      text: text
    });
    return Boolean(res && res.ok);
  } catch (e) {
    console.warn('[Persona] 自动写入剪贴板失败:', e);
    return false;
  }
}

function isDuplicateRecent(inquiryId) {
  const now = Date.now();
  const prev = recentCaptures.get(inquiryId);
  if (prev && now - prev < DEDUP_WINDOW_MS) {
    return true;
  }
  recentCaptures.set(inquiryId, now);
  return false;
}

async function handleCapturedInquiry(info) {
  if (!info || !P.isValidInquiryId(info.inquiryId)) return;

  const inquiryId = info.inquiryId;
  const kycUrl = P.buildPersonaVerifyUrl(inquiryId);
  if (!kycUrl) return;

  if (isDuplicateRecent(inquiryId)) {
    return;
  }

  console.log('========================');
  console.log('[Persona] KYC 提取成功');
  console.log('Inquiry ID: ' + inquiryId);
  console.log('KYC Link: ' + kycUrl);
  console.log('Source: ' + (info.source || 'unknown'));
  console.log('========================');

  const copied = await copyTextViaOffscreen(kycUrl);

  const entry = {
    inquiryId: inquiryId,
    kycUrl: kycUrl,
    source: info.source || 'unknown',
    requestUrl: info.requestUrl || null,
    capturedAt: new Date().toISOString(),
    copied: copied
  };

  try {
    const stored = await chrome.storage.local.get([STORAGE_HISTORY_KEY]);
    const history = P.mergeCapturedHistory(stored[STORAGE_HISTORY_KEY], entry, 10);
    await chrome.storage.local.set({
      [STORAGE_LATEST_KEY]: entry,
      [STORAGE_HISTORY_KEY]: history
    });
  } catch (e) {
    console.warn('[Persona] 保存捕获记录失败:', e);
  }

  try {
    await chrome.action.setBadgeBackgroundColor({ color: '#156b3a' });
    await chrome.action.setBadgeText({ text: 'KYC' });
  } catch (e) {
    // ignore badge errors
  }

  try {
    const notifId = 'persona-kyc-' + Date.now();
    notificationUrls.set(notifId, kycUrl);
    await chrome.notifications.create(notifId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: 'Persona KYC Link 提取成功',
      message: copied
        ? '已自动写入剪贴板：' + inquiryId
        : '已提取到链接（请在扩展弹窗中复制）：' + inquiryId,
      priority: 2
    });
  } catch (e) {
    console.warn('[Persona] 发送通知失败:', e);
  }
}

// 1. 接收来自页面 fetch/XHR Hook 的捕获消息（支持 URL + JSON + Body）
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.target === 'offscreen') return;

  if (msg.type === 'PERSONA_KYC_CAPTURED') {
    handleCapturedInquiry({
      inquiryId: msg.inquiryId,
      source: msg.source || 'hook',
      requestUrl: msg.requestUrl || null
    });
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'CLEAR_PERSONA_KYC') {
    recentCaptures.clear();
    chrome.storage.local.remove([STORAGE_HISTORY_KEY, STORAGE_LATEST_KEY]).then(function () {
      return chrome.action.setBadgeText({ text: '' });
    }).then(function () {
      sendResponse({ ok: true });
    }).catch(function () {
      sendResponse({ ok: false });
    });
    return true;
  }
});

// 2. webRequest 兜底监听（捕获 API URL 中的 /inquiries/inq_xxx 以及验证页 URL 中的 inquiry-id）
if (chrome.webRequest && chrome.webRequest.onBeforeRequest) {
  chrome.webRequest.onBeforeRequest.addListener(
    function (details) {
      if (!details || !details.url) return;
      if (P.isPersonaInquiryApiUrl(details.url)) {
        const extracted = P.extractInquiryId(details.url, '');
        if (extracted) {
          handleCapturedInquiry({
            inquiryId: extracted.inquiryId,
            source: 'url',
            requestUrl: details.url
          });
        }
        return;
      }
      if (P.isPersonaVerifyPageUrl(details.url)) {
        const extracted = P.extractInquiryFromVerifyUrl(details.url);
        if (extracted) {
          handleCapturedInquiry({
            inquiryId: extracted.inquiryId,
            source: 'verify_url',
            requestUrl: details.url
          });
        }
      }
    },
    {
      urls: [
        'https://withpersona.com/api/internal/verify/v1/inquiries*',
        'https://*.withpersona.com/api/internal/verify/v1/inquiries*',
        'https://withpersona.com/verify*',
        'https://*.withpersona.com/verify*'
      ]
    }
  );
}

// 点击通知不打开浏览器，仅关闭通知（并顺手再写入一次剪贴板）
if (chrome.notifications && chrome.notifications.onClicked) {
  chrome.notifications.onClicked.addListener(function (notifId) {
    const url = notificationUrls.get(notifId);
    if (url) {
      copyTextViaOffscreen(url);
      notificationUrls.delete(notifId);
    }
    chrome.notifications.clear(notifId);
  });
}

if (chrome.notifications && chrome.notifications.onClosed) {
  chrome.notifications.onClosed.addListener(function (notifId) {
    notificationUrls.delete(notifId);
  });
}
