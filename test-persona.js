'use strict';

const assert = require('assert');
const {
  isPersonaInquiryApiUrl,
  isPersonaVerifyPageUrl,
  isValidInquiryId,
  isValidVerifyCode,
  buildPersonaVerifyUrl,
  buildPersonaCodeUrl,
  extractInquiryId,
  extractPersonaUrlFromText,
  extractInquiryFromVerifyUrl,
  mergeCapturedHistory
} = require('./persona-extract');

function test(name, fn) {
  fn();
  console.log('ok - ' + name);
}

test('matches withpersona verify API URLs (case-insensitive & subdomains)', function () {
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://withpersona.com/api/internal/verify/v1/inquiries'),
    true
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://inquiry.withpersona.com/api/internal/verify/v1/inquiries/inq_AbC123_xyz?foo=1'),
    true
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://a.b.WITHPERSONA.COM/api/internal/verify/v1/sessions#top'),
    true
  );
  assert.strictEqual(
    isPersonaInquiryApiUrl('https://evilwithpersona.com/api/internal/verify/v1/inquiries'),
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
  assert.strictEqual(res.inquiryId, 'inq_UrlFirst_01');
  assert.strictEqual(res.kycUrl, 'https://inquiry.withpersona.com/verify?inquiry-id=inq_UrlFirst_01');
  assert.strictEqual(res.source, 'url');
});

test('extracts inquiryId from JSON data.data.id when URL has no ID', function () {
  const res = extractInquiryId(
    'https://withpersona.com/api/internal/verify/v1/inquiries',
    JSON.stringify({ data: { id: 'inq_JsonId-99', type: 'inquiry' } })
  );
  assert.strictEqual(res.inquiryId, 'inq_JsonId-99');
  assert.strictEqual(res.kycUrl, 'https://inquiry.withpersona.com/verify?inquiry-id=inq_JsonId-99');
  assert.strictEqual(res.source, 'json');
});

test('falls back to body regex when JSON data.id is not an inq_ id', function () {
  const res = extractInquiryId(
    'https://withpersona.com/api/internal/verify/v1/sessions',
    JSON.stringify({ data: { id: 'sess_12345', attributes: { inquiry: 'inq_Nested_888' } } })
  );
  assert.strictEqual(res.inquiryId, 'inq_Nested_888');
  assert.strictEqual(res.source, 'body');
});

test('extracts inquiryId from raw body text fallback', function () {
  const res = extractInquiryId(
    'https://withpersona.com/api/internal/verify/v1/inquiries',
    'not json payload containing inq_BodyFallback_777 in text'
  );
  assert.strictEqual(res.inquiryId, 'inq_BodyFallback_777');
  assert.strictEqual(res.kycUrl, 'https://inquiry.withpersona.com/verify?inquiry-id=inq_BodyFallback_777');
  assert.strictEqual(res.source, 'body');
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

test('extracts inquiryId or short code from Persona verify/widget URL', function () {
  assert.strictEqual(
    isPersonaVerifyPageUrl('https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123'),
    true
  );
  assert.strictEqual(
    isPersonaVerifyPageUrl('https://inquiry.withpersona.com/widget?code=qWNSC5-2YW04BK'),
    true
  );
  assert.strictEqual(
    isPersonaVerifyPageUrl('https://evilwithpersona.com/verify?code=qWNSC5-2YW04BK'),
    false
  );

  const byId = extractInquiryFromVerifyUrl(
    'https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123&foo=bar'
  );
  assert.strictEqual(byId.inquiryId, 'inq_VerifyPage_123');
  assert.strictEqual(byId.sessionToken, null);
  assert.strictEqual(byId.kycUrl, 'https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123');
  assert.strictEqual(byId.source, 'verify_url');

  const sampleJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJpcXNlXzEyMyJ9.signature_token_value';
  const byIdWithSession = extractInquiryFromVerifyUrl(
    'https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123&session-token=' + sampleJwt
  );
  assert.strictEqual(byIdWithSession.inquiryId, 'inq_VerifyPage_123');
  assert.strictEqual(byIdWithSession.sessionToken, sampleJwt);
  assert.strictEqual(
    byIdWithSession.kycUrl,
    'https://inquiry.withpersona.com/verify?inquiry-id=inq_VerifyPage_123&session-token=' + encodeURIComponent(sampleJwt)
  );
  assert.strictEqual(byIdWithSession.dedupKey, 'inq_VerifyPage_123:session');
  assert.strictEqual(byIdWithSession.historyKey, 'inq_VerifyPage_123');

  const fromJsonWithSession = extractInquiryId(
    'https://withpersona.com/api/internal/verify/v1/inquiries',
    JSON.stringify({ data: { id: 'inq_JsonSess_1' }, meta: { 'session-token': sampleJwt } })
  );
  assert.strictEqual(fromJsonWithSession.sessionToken, sampleJwt);
  assert.ok(fromJsonWithSession.kycUrl.includes('session-token='));

  const byCode = extractInquiryFromVerifyUrl(
    'https://inquiry.withpersona.com/verify?code=qWNSC5-2YW04BK'
  );
  assert.strictEqual(byCode.kind, 'code');
  assert.strictEqual(byCode.code, 'qWNSC5-2YW04BK');
  assert.strictEqual(byCode.kycUrl, 'https://inquiry.withpersona.com/verify?code=qWNSC5-2YW04BK');
  assert.strictEqual(byCode.source, 'verify_code');
  assert.strictEqual(isValidVerifyCode('qWNSC5-2YW04BK'), true);
  assert.strictEqual(buildPersonaCodeUrl('qWNSC5-2YW04BK'), 'https://inquiry.withpersona.com/verify?code=qWNSC5-2YW04BK');

  assert.strictEqual(
    extractInquiryFromVerifyUrl('https://inquiry.withpersona.com/verify?inquiry-id=invalid'),
    null
  );
});

test('merges and deduplicates captured history for both inquiryId and code', function () {
  const first = { dedupKey: 'inq_1', inquiryId: 'inq_1', kycUrl: buildPersonaVerifyUrl('inq_1'), capturedAt: 't1' };
  const second = { dedupKey: 'code:qWNSC5-2YW04BK', code: 'qWNSC5-2YW04BK', kycUrl: buildPersonaCodeUrl('qWNSC5-2YW04BK'), capturedAt: 't2' };
  const firstAgain = { dedupKey: 'inq_1', inquiryId: 'inq_1', kycUrl: buildPersonaVerifyUrl('inq_1'), capturedAt: 't3' };

  let list = mergeCapturedHistory([], first, 2);
  list = mergeCapturedHistory(list, second, 2);
  assert.deepStrictEqual(list.map(function (x) { return x.dedupKey; }), ['code:qWNSC5-2YW04BK', 'inq_1']);

  list = mergeCapturedHistory(list, firstAgain, 2);
  assert.deepStrictEqual(list.map(function (x) { return x.dedupKey; }), ['inq_1', 'code:qWNSC5-2YW04BK']);
  assert.strictEqual(list[0].capturedAt, 't3');
});

test('extracts full Persona verify URL from portal API text/JSON', function () {
  const sampleJwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJpcXNlXzEyMyJ9.signature_token_value';
  const payload = JSON.stringify({
    verify_url: 'https://inquiry.withpersona.com/verify?inquiry-id=inq_PortalApi_1&session-token=' + sampleJwt
  });
  const res = extractPersonaUrlFromText(payload);
  assert.strictEqual(res.inquiryId, 'inq_PortalApi_1');
  assert.strictEqual(res.sessionToken, sampleJwt);
  assert.strictEqual(
    res.kycUrl,
    'https://inquiry.withpersona.com/verify?inquiry-id=inq_PortalApi_1&session-token=' + sampleJwt
  );
  assert.strictEqual(res.source, 'portal_api');

  const codePayload = '{"url":"https:\\/\\/inquiry.withpersona.com\\/verify?code=qWNSC5-2YW04BK"}';
  const codeRes = extractPersonaUrlFromText(codePayload);
  assert.strictEqual(codeRes.code, 'qWNSC5-2YW04BK');
  assert.strictEqual(codeRes.kycUrl, 'https://inquiry.withpersona.com/verify?code=qWNSC5-2YW04BK');
});

console.log('All Persona tests passed.');
