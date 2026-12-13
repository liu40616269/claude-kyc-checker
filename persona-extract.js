'use strict';

const PERSONA_API_RE = /^https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/api\/internal\/verify\/v1\/inquiries(?:[\/?#]|$)/i;
const PERSONA_VERIFY_RE = /^https:\/\/(?:[A-Za-z0-9-]+\.)*withpersona\.com\/verify(?:[\/?#]|$)/i;
const URL_INQUIRY_RE = /\/inquiries\/(inq_[A-Za-z0-9_-]+)(?:[/?#]|$)/;
const BODY_INQUIRY_RE = /\binq_[A-Za-z0-9_-]+\b/;
const VALID_INQUIRY_RE = /^inq_[A-Za-z0-9_-]+$/;
const VERIFY_BASE_URL = 'https://inquiry.withpersona.com/verify?inquiry-id=';

function isPersonaInquiryApiUrl(url) {
  if (!url) return false;
  return PERSONA_API_RE.test(String(url));
}

function isPersonaVerifyPageUrl(url) {
  if (!url) return false;
  return PERSONA_VERIFY_RE.test(String(url));
}

function extractInquiryFromVerifyUrl(url) {
  if (!isPersonaVerifyPageUrl(url)) return null;
  try {
    const parsed = new URL(String(url));
    const inquiryId =
      parsed.searchParams.get('inquiry-id') ||
      parsed.searchParams.get('inquiry_id') ||
      '';
    if (!isValidInquiryId(inquiryId)) return null;
    return {
      inquiryId: inquiryId,
      kycUrl: buildPersonaVerifyUrl(inquiryId),
      source: 'verify_url'
    };
  } catch (e) {
    return null;
  }
}

function isValidInquiryId(id) {
  return typeof id === 'string' && VALID_INQUIRY_RE.test(id);
}

function buildPersonaVerifyUrl(inquiryId) {
  if (!isValidInquiryId(inquiryId)) return null;
  return VERIFY_BASE_URL + encodeURIComponent(inquiryId);
}

function extractInquiryId(url, body) {
  let inquiryId = null;
  let source = null;

  // 1. 优先从请求 URL 提取 Inquiry ID
  if (url) {
    const urlMatch = String(url).match(URL_INQUIRY_RE);
    if (urlMatch && urlMatch[1]) {
      inquiryId = urlMatch[1];
      source = 'url';
    }
  }

  // 2. 从响应 JSON 提取 Inquiry ID
  if (!inquiryId && body) {
    try {
      const data = typeof body === 'string' ? JSON.parse(body) : body;
      if (data && data.data && typeof data.data.id === 'string') {
        inquiryId = data.data.id;
        source = 'json';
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
    inquiryId: inquiryId,
    kycUrl: buildPersonaVerifyUrl(inquiryId),
    source: source
  };
}

function mergeCapturedHistory(existingList, entry, maxItems) {
  const limit = typeof maxItems === 'number' && maxItems > 0 ? maxItems : 10;
  const list = Array.isArray(existingList) ? existingList.slice() : [];
  if (!entry || !isValidInquiryId(entry.inquiryId)) {
    return list.slice(0, limit);
  }
  const filtered = list.filter(function (item) {
    return item && item.inquiryId !== entry.inquiryId;
  });
  filtered.unshift(entry);
  return filtered.slice(0, limit);
}

const api = {
  PERSONA_API_RE: PERSONA_API_RE,
  PERSONA_VERIFY_RE: PERSONA_VERIFY_RE,
  URL_INQUIRY_RE: URL_INQUIRY_RE,
  BODY_INQUIRY_RE: BODY_INQUIRY_RE,
  VALID_INQUIRY_RE: VALID_INQUIRY_RE,
  isPersonaInquiryApiUrl: isPersonaInquiryApiUrl,
  isPersonaVerifyPageUrl: isPersonaVerifyPageUrl,
  isValidInquiryId: isValidInquiryId,
  buildPersonaVerifyUrl: buildPersonaVerifyUrl,
  extractInquiryId: extractInquiryId,
  extractInquiryFromVerifyUrl: extractInquiryFromVerifyUrl,
  mergeCapturedHistory: mergeCapturedHistory
};

if (typeof module === 'object' && module.exports) {
  module.exports = api;
} else {
  globalThis.PersonaKycExtract = api;
}
