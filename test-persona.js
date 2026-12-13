'use strict';

const assert = require('assert');
const {
  isPersonaInquiryApiUrl,
  isPersonaVerifyPageUrl,
  isValidInquiryId,
  buildPersonaVerifyUrl,
  extractInquiryId,
  extractInquiryFromVerifyUrl,
  mergeCapturedHistory
} = require('./persona-extract');

function test(name, fn) {
  fn();
  console.log('ok - ' + name);
}

test('matches withpersona inquiries API URLs (case-insensitive & subdomains)', function () {
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://withpersona.com/api/internal/verify/v1/inquiries'),
    true
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://inquiry.withpersona.com/api/internal/verify/v1/inquiries/inq_AbC123_xyz?foo=1'),
    true
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://a.b.WITHPERSONA.COM/api/internal/verify/v1/inquiries#top'),
    true
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://evilwithpersona.com/api/internal/verify/v1/inquiries'),
    false
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://inquiry.withpersona.com/api/internal/verify/v1/inquiries_other'),
    false
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('http://withpersona.com/api/internal/verify/v1/inquiries'),
    false
  );
});

test('extracts inquiryId from URL first', function () {
  const res = extractInquiryId(
    'https://inquiry.withpersona.com/api/internal/verify/v1/inquiries/inq_UrlFirst_01/resume',
    JSON.stringify({ data: { id: 'inq_FromJson_02' } })
  );
  assert.deepStrictEqual(res, {
    inquiryId: 'inq_UrlFirst_01',
    kycUrl: 'https://inquiry.withpersona.com/verify?inquiry-id=inq_UrlFirst_01',
    source: 'url'
  });
});

test('extracts inquiryId from JSON data.data.id when URL has no ID', function () {
  const res = extractInquiryId(
    'https://withpersona.com/api/internal/verify/v1/inquiries',
    JSON.stringify({ data: { id: 'inq_JsonId-99', type: 'inquiry' } })
  );
  assert.deepStrictEqual(res, {
    inquiryId: 'inq_JsonId-99',
    kycUrl: 'https://inquiry.withpersona.com/verify?inquiry-id=inq_JsonId-99',
    source: 'json'
  });
});

test('extracts inquiryId from raw body text fallback', function () {
  const res = extractInquiryId(
    'https://withpersona.com/api/internal/verify/v1/inquiries',
    'not json payload containing inq_BodyFallback_777 in text'
  );
  assert.deepStrictEqual(res, {
    inquiryId: 'inq_BodyFallback_777',
    kycUrl: 'https://inquiry.withpersona.com/verify?inquiry-id=inq_BodyFallback_777',
    source: 'body'
  });
});

test('rejects missing or invalid inquiryId', function () {
  assert.strictEqual(
    extractInquiryId(
      'https://withpersona.com/api/internal/verify/v1/inquiries',
      JSON.stringify({ data: { id: 'not_an_inquiry' } })
    ),
    null
  );
  assert.strictEqual(isValidInquiryId('inq_valid_123-ABC'), true);
  assert.strictEqual(isValidInquiryId('inq_bad space'), false);
  assert.strictEqual(buildPersonaVerifyUrl('invalid'), null);
});

test('merges and deduplicates captured history', function () {
  const first = { inquiryId: 'inq_1', kycUrl: buildPersonaVerifyUrl('inq_1'), capturedAt: 't1' };
  const second = { inquiryId: 'inq_2', kycUrl: buildPersonaVerifyUrl('inq_2'), capturedAt: 't2' };
  const firstAgain = { inquiryId: 'inq_1', kycUrl: buildPersonaVerifyUrl('inq_1'), capturedAt: 't3' };

  let list = mergeCapturedHistory([], first, 2);
  list = mergeCapturedHistory(list, second, 2);
  assert.deepStrictEqual(list.map(function (x) { return x.inquiryId; }), ['inq_2', 'inq_1']);

  list = mergeCapturedHistory(list, firstAgain, 2);
  assert.deepStrictEqual(list.map(function (x) { return x.inquiryId; }), ['inq_1', 'inq_2']);
  assert.strictEqual(list[0].capturedAt, 't3');

  const third = { inquiryId: 'inq_3', kycUrl: buildPersonaVerifyUrl('inq_3'), capturedAt: 't4' };
  list = mergeCapturedHistory(list, third, 2);
  assert.deepStrictEqual(list.map(function (x) { return x.inquiryId; }), ['inq_3', 'inq_1']);
});

test('extracts inquiryId from Persona verify page URL query param', function () {
  assert.strictEqual(
    isPersonaVerifyPageUrl('https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123'),
    true
  );
  assert.strictEqual(
    isPersonaVerifyPageUrl('https://evilwithpersona.com/verify?inquiry-id=inq_VerifyPage_123'),
    false
  );
  const res = extractInquiryFromVerifyUrl(
    'https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123&foo=bar'
  );
  assert.deepStrictEqual(res, {
    inquiryId: 'inq_VerifyPage_123',
    kycUrl: 'https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123',
    source: 'verify_url'
  });
  assert.strictEqual(
    extractInquiryFromVerifyUrl('https://inquiry.withpersona.com/verify?inquiry-id=invalid'),
    null
  );
});

console.log('All Persona tests passed.');
