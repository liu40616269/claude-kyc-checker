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

function isDuplicateOrDowngrade(normalized) {
  const now = Date.now();
  const prevExact = recentCaptures.get(normalized.dedupKey);
  if (prevExact && now - prevExact < DEDUP_WINDOW_MS) {
    return true;
  }
  // 已有含 session-token 的同一 inquiryId 时，禁止被不含 session-token 的请求降级覆盖
  if (normalized.kind === 'inquiry_id' && !normalized.sessionToken) {
    const prevSession = recentCaptures.get(normalized.inquiryId + ':session');
    if (prevSession && now - prevSession < DEDUP_WINDOW_MS) {
      return true;
    }
  }
  recentCaptures.set(normalized.dedupKey, now);
  return false;
}

function normalizeCapturedPayload(info) {
  if (!info || typeof info !== 'object') return null;

  const directUrl =
    typeof info.directUrl === 'string' && P.isPersonaVerifyPageUrl(info.directUrl)
      ? info.directUrl
      : null;

  if (P.isValidInquiryId(info.inquiryId)) {
    const sessionToken = P.normalizeSessionToken(info.sessionToken);
    const kycUrl = directUrl || P.buildPersonaVerifyUrl(info.inquiryId, sessionToken);
    return {
      kind: 'inquiry_id',
      dedupKey: info.inquiryId + (sessionToken ? ':session' : ''),
      historyKey: info.inquiryId,
      inquiryId: info.inquiryId,
      sessionToken: sessionToken,
      code: null,
      displayId: info.inquiryId + (sessionToken ? ' (含 session)' : ''),
      kycUrl: kycUrl,
      source: info.source || 'unknown',
      requestUrl: info.requestUrl || null
    };
  }

  if (P.isValidVerifyCode(info.code)) {
    const kycUrl = directUrl || P.buildPersonaCodeUrl(info.code);
    return {
      kind: 'code',
      dedupKey: 'code:' + info.code,
      historyKey: 'code:' + info.code,
      inquiryId: null,
      sessionToken: null,
      code: info.code,
      displayId: info.code,
      kycUrl: kycUrl,
      source: info.source || 'verify_code',
      requestUrl: info.requestUrl || null
    };
  }

  return null;
}

async function handleCapturedInquiry(info) {
  const normalized = normalizeCapturedPayload(info);
  if (!normalized || !normalized.kycUrl) return;

  if (isDuplicateOrDowngrade(normalized)) {
    return;
  }

  console.log('========================');
  console.log('[Persona] KYC 提取成功');
  console.log((normalized.kind === 'code' ? 'Code: ' : 'Inquiry ID: ') + normalized.displayId);
  console.log('KYC Link: ' + normalized.kycUrl);
  console.log('Source: ' + normalized.source);
  console.log('========================');

  const copied = await copyTextViaOffscreen(normalized.kycUrl);

  const entry = {
    kind: normalized.kind,
    dedupKey: normalized.dedupKey,
    historyKey: normalized.historyKey,
    inquiryId: normalized.inquiryId,
    hasSessionToken: Boolean(normalized.sessionToken),
    code: normalized.code,
    kycUrl: normalized.kycUrl,
    source: normalized.source,
    requestUrl: normalized.requestUrl,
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
    const notifId = 'persona-kyc-' + (normalized.historyKey || normalized.dedupKey);
    notificationUrls.set(notifId, normalized.kycUrl);
    await chrome.notifications.create(notifId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: 'Persona KYC Link 提取成功',
      message: copied
        ? '已自动写入剪贴板：' + normalized.displayId
        : '已提取到链接（请在扩展弹窗中复制）：' + normalized.displayId,
      priority: 2
    });
  } catch (e) {
    console.warn('[Persona] 发送通知失败:', e);
  }
}

// 1. 接收来自页面 fetch/XHR Hook 及门户页 DOM 观察脚本的捕获消息
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.target === 'offscreen') return;

  if (msg.type === 'PERSONA_KYC_CAPTURED') {
    handleCapturedInquiry({
      inquiryId: msg.inquiryId || null,
      sessionToken: msg.sessionToken || null,
      code: msg.code || null,
      directUrl: msg.directUrl || null,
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

// 2. webRequest 全路径兜底监听（优先解析 verify/widget 完整参数含 session-token，其次解析 API URL 中的 inq_xxx）
if (chrome.webRequest && chrome.webRequest.onBeforeRequest) {
  chrome.webRequest.onBeforeRequest.addListener(
    function (details) {
      if (!details || !details.url) return;
      const fromVerify = P.extractInquiryFromUrlParams(details.url);
      if (fromVerify) {
        handleCapturedInquiry({
          inquiryId: fromVerify.inquiryId,
          sessionToken: fromVerify.sessionToken,
          code: fromVerify.code,
          source: fromVerify.source,
          requestUrl: details.url
        });
        return;
      }
      const fromApi = P.extractInquiryId(details.url, '');
      if (fromApi) {
        handleCapturedInquiry({
          inquiryId: fromApi.inquiryId,
          sessionToken: fromApi.sessionToken,
          source: 'url',
          requestUrl: details.url
        });
      }
    },
    {
      urls: [
        'https://withpersona.com/*',
        'https://*.withpersona.com/*'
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
