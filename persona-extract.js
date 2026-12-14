'use strict';

const PERSONA_API_RE = /^https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/api\/internal\/verify\/(?:v\d+\/)?.*$/i;
const PERSONA_HOST_RE = /^https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com(?:[\/?#]|$)/i;
const PERSONA_VERIFY_RE = /^https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/(?:verify|widget)(?:[\/?#]|$)/i;
const PERSONA_VERIFY_IN_TEXT_RE = /https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/(?:verify|widget)\?[^\s"'<>\\]+/i;
const URL_INQUIRY_RE = /\/inquiries\/(inq_[A-Za-z0-9_-]+)(?:[/?#]|$)/;
const BODY_INQUIRY_RE = /\binq_[A-Za-z0-9_-]+\b/;
const VALID_INQUIRY_RE = /^inq_[A-Za-z0-9_-]+$/;
const VALID_CODE_RE = /^[A-Za-z0-9_-]{6,64}$/;
const VERIFY_INQUIRY_BASE_URL = 'https://inquiry.withpersona.com/verify?inquiry-id=';
const VERIFY_CODE_BASE_URL = 'https://inquiry.withpersona.com/verify?code=';

function isPersonaHostUrl(url) {
  if (!url) return false;
  return PERSONA_HOST_RE.test(String(url));
}

function isPersonaInquiryApiUrl(url) {
  if (!url) return false;
  return PERSONA_API_RE.test(String(url));
}

function isPersonaVerifyPageUrl(url) {
  if (!url) return false;
  return PERSONA_VERIFY_RE.test(String(url));
}

function isValidInquiryId(id) {
  return typeof id === 'string' && VALID_INQUIRY_RE.test(id);
}

function isValidVerifyCode(code) {
  return typeof code === 'string' && VALID_CODE_RE.test(code);
}

function normalizeSessionToken(token) {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  return trimmed.length >= 16 ? trimmed : null;
}

function buildPersonaVerifyUrl(inquiryId, sessionToken) {
  if (!isValidInquiryId(inquiryId)) return null;
  const cleanToken = normalizeSessionToken(sessionToken);
  if (cleanToken) {
    return (
      VERIFY_INQUIRY_BASE_URL +
      encodeURIComponent(inquiryId) +
      '&session-token=' +
      encodeURIComponent(cleanToken)
    );
  }
  return VERIFY_INQUIRY_BASE_URL + encodeURIComponent(inquiryId);
}

function buildPersonaCodeUrl(code) {
  if (!isValidVerifyCode(code)) return null;
  return VERIFY_CODE_BASE_URL + encodeURIComponent(code);
}

function extractSessionTokenFromJson(data) {
  if (!data || typeof data !== 'object') return null;
  const candidates = [
    data.meta && data.meta['session-token'],
    data.meta && data.meta.session_token,
    data.meta && data.meta.sessionToken,
    data['session-token'],
    data.session_token,
    data.sessionToken
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    const token = normalizeSessionToken(candidates[i]);
    if (token) return token;
  }
  return null;
}

function extractInquiryFromUrlParams(url) {
  if (!isPersonaHostUrl(url)) return null;
  try {
    const parsed = new URL(String(url));
    const inquiryId =
      parsed.searchParams.get('inquiry-id') ||
      parsed.searchParams.get('inquiry_id') ||
      '';
    const sessionToken = normalizeSessionToken(
      parsed.searchParams.get('session-token') ||
      parsed.searchParams.get('session_token') ||
      ''
    );
    if (isValidInquiryId(inquiryId)) {
      return {
        kind: 'inquiry_id',
        dedupKey: inquiryId + (sessionToken ? ':session' : ''),
        historyKey: inquiryId,
        inquiryId: inquiryId,
        sessionToken: sessionToken,
        code: null,
        kycUrl: buildPersonaVerifyUrl(inquiryId, sessionToken),
        source: 'verify_url'
      };
    }
    if (isPersonaVerifyPageUrl(url)) {
      const code = parsed.searchParams.get('code') || '';
      if (isValidVerifyCode(code)) {
        return {
          kind: 'code',
          dedupKey: 'code:' + code,
          historyKey: 'code:' + code,
          inquiryId: null,
          sessionToken: null,
          code: code,
          kycUrl: buildPersonaCodeUrl(code),
          source: 'verify_code'
        };
      }
    }
  } catch (e) {
    return null;
  }
  return null;
}

function extractPersonaUrlFromText(text) {
  if (!text) return null;
  const raw = String(text).replace(/\\u0026/gi, '&').replace(/\\\//g, '/');
  const match = raw.match(PERSONA_VERIFY_IN_TEXT_RE);
  if (!match || !match[0]) return null;
  const foundUrl = match[0].replace(/[),.;]+$/, '');
  const parsed = extractInquiryFromUrlParams(foundUrl);
  if (!parsed) return null;
  parsed.directUrl = foundUrl;
  parsed.kycUrl = foundUrl;
  parsed.source = 'portal_api';
  return parsed;
}

function extractInquiryFromVerifyUrl(url) {
  return extractInquiryFromUrlParams(url);
}

function extractInquiryId(url, body) {
  let inquiryId = null;
  let sessionToken = null;
  let source = null;

  // 1. 优先从请求 URL 路径提取 Inquiry ID
  if (url) {
    const urlMatch = String(url).match(URL_INQUIRY_RE);
    if (urlMatch && urlMatch[1]) {
      inquiryId = urlMatch[1];
      source = 'url';
    }
  }

  // 1b. 从 URL 查询参数提取 inquiry-id / session-token
  if (url && isPersonaHostUrl(url)) {
    try {
      const parsed = new URL(String(url));
      const paramId =
        parsed.searchParams.get('inquiry-id') ||
        parsed.searchParams.get('inquiry_id') ||
        '';
      const paramToken = normalizeSessionToken(
        parsed.searchParams.get('session-token') ||
        parsed.searchParams.get('session_token') ||
        ''
      );
      if (paramToken) {
        sessionToken = paramToken;
      }
      if (!inquiryId && isValidInquiryId(paramId)) {
        inquiryId = paramId;
        source = 'url';
      }
    } catch (e) {
      // ignore invalid URL
    }
  }

  // 2. 从响应 JSON 提取 Inquiry ID 与 session-token
  if (body) {
    try {
      const data = typeof body === 'string' ? JSON.parse(body) : body;
      const jsonToken = extractSessionTokenFromJson(data);
      if (jsonToken && !sessionToken) {
        sessionToken = jsonToken;
      }
      if (!inquiryId) {
        if (data && data.data && typeof data.data.id === 'string' && isValidInquiryId(data.data.id)) {
          inquiryId = data.data.id;
          source = 'json';
        } else if (data && typeof data.id === 'string' && isValidInquiryId(data.id)) {
          inquiryId = data.id;
          source = 'json';
        }
      }
    } catch (e) {
      // JSON 解析跳过
    }
  }

  // 3. 从响应文本提取 Inquiry ID
  if (!inquiryId && body) {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const match = String(text).match(BODY_INQUIRY_RE);
    if (match && match[0]) {
      inquiryId = match[0];
      source = 'body';
    }
  }

  // 4. 校验 Inquiry ID 格式
  if (!isValidInquiryId(inquiryId)) {
    return null;
  }

  return {
    kind: 'inquiry_id',
    dedupKey: inquiryId + (sessionToken ? ':session' : ''),
    historyKey: inquiryId,
    inquiryId: inquiryId,
    sessionToken: sessionToken,
    code: null,
    kycUrl: buildPersonaVerifyUrl(inquiryId, sessionToken),
    source: source
  };
}

function getEntryHistoryKey(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.historyKey) return String(entry.historyKey);
  if (isValidInquiryId(entry.inquiryId)) return entry.inquiryId;
  if (isValidVerifyCode(entry.code)) return 'code:' + entry.code;
  if (entry.dedupKey) return String(entry.dedupKey);
  if (entry.kycUrl) return String(entry.kycUrl);
  return null;
}

function mergeCapturedHistory(existingList, entry, maxItems) {
  const limit = typeof maxItems === 'number' && maxItems > 0 ? maxItems : 10;
  const list = Array.isArray(existingList) ? existingList.slice() : [];
  const key = getEntryHistoryKey(entry);
  if (!key) {
    return list.slice(0, limit);
  }
  const filtered = list.filter(function (item) {
    return getEntryHistoryKey(item) !== key;
  });
  filtered.unshift(entry);
  return filtered.slice(0, limit);
}

const api = {
  PERSONA_API_RE: PERSONA_API_RE,
  PERSONA_HOST_RE: PERSONA_HOST_RE,
  PERSONA_VERIFY_RE: PERSONA_VERIFY_RE,
  URL_INQUIRY_RE: URL_INQUIRY_RE,
  BODY_INQUIRY_RE: BODY_INQUIRY_RE,
  VALID_INQUIRY_RE: VALID_INQUIRY_RE,
  VALID_CODE_RE: VALID_CODE_RE,
  isPersonaHostUrl: isPersonaHostUrl,
  isPersonaInquiryApiUrl: isPersonaInquiryApiUrl,
  isPersonaVerifyPageUrl: isPersonaVerifyPageUrl,
  isValidInquiryId: isValidInquiryId,
  isValidVerifyCode: isValidVerifyCode,
  normalizeSessionToken: normalizeSessionToken,
  buildPersonaVerifyUrl: buildPersonaVerifyUrl,
  buildPersonaCodeUrl: buildPersonaCodeUrl,
  extractInquiryId: extractInquiryId,
  extractPersonaUrlFromText: extractPersonaUrlFromText,
  extractInquiryFromVerifyUrl: extractInquiryFromVerifyUrl,
  extractInquiryFromUrlParams: extractInquiryFromUrlParams,
  mergeCapturedHistory: mergeCapturedHistory
};

if (typeof module === 'object' && module.exports) {
  module.exports = api;
} else {
  globalThis.PersonaKycExtract = api;
}
