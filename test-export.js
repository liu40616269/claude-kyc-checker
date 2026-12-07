'use strict';

const assert = require('assert');
const {
  formatCookiesJson,
  snapToAllowedString,
  detectBitOsInfo,
  buildAdsPowerPayload,
  buildBitBrowserPayload
} = require('./export-profiles');

function test(name, fn) {
  fn();
  console.log('ok - ' + name);
}

const sampleFp = {
  fingerprintId: 'a1b2c3d4e5f67890',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  platform: 'MacIntel',
  uaData: { platform: 'macOS', mobile: false },
  timeZone: 'Asia/Shanghai',
  timezoneOffsetMinutes: -480,
  language: 'zh-CN',
  languages: ['zh-CN', 'en-US'],
  screen: { width: 1728, height: 1117, colorDepth: 30 },
  hardwareConcurrency: 10,
  deviceMemory: 8,
  webgl: {
    unmaskedVendor: 'Google Inc. (Apple)',
    unmaskedRenderer: 'ANGLE (Apple, Apple M2 Pro, OpenGL 4.1)'
  }
};

const sampleChromeCookies = [
  {
    domain: '.claude.ai',
    name: 'sessionKey',
    value: 'sk-ant-sid01-demo',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    expirationDate: 1800000000
  }
];

test('formatCookiesJson normalizes chrome cookies', function () {
  const list = formatCookiesJson(sampleChromeCookies);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].name, 'sessionKey');
  assert.strictEqual(list[0].sameSite, 'lax');
  assert.strictEqual(list[0].expirationDate, 1800000000);
});

test('snapToAllowedString maps values to closest supported option', function () {
  assert.strictEqual(snapToAllowedString(10, [2, 4, 6, 8, 16]), '8');
  assert.strictEqual(snapToAllowedString(14, [2, 4, 6, 8, 16]), '16');
  assert.strictEqual(snapToAllowedString(null, [2, 4, 6, 8]), 'default');
});

test('detectBitOsInfo detects macOS, Windows, Android, iOS', function () {
  assert.deepStrictEqual(detectBitOsInfo(sampleFp), { ostype: 'PC', os: 'MacIntel' });
  assert.deepStrictEqual(detectBitOsInfo({ userAgent: 'Windows NT 10.0' }), { ostype: 'PC', os: 'Win32' });
  assert.deepStrictEqual(detectBitOsInfo({ userAgent: 'Android 14' }), { ostype: 'Android', os: 'Android' });
  assert.deepStrictEqual(detectBitOsInfo({ userAgent: 'iPhone OS 18' }), { ostype: 'IOS', os: 'iPhone' });
});

test('buildAdsPowerPayload produces valid fingerprint_config and cookie array', function () {
  const cookiesJson = formatCookiesJson(sampleChromeCookies);
  const payload = buildAdsPowerPayload({
    name: 'Claude-Test',
    groupId: '12',
    fingerprint: sampleFp,
    cookiesJson: cookiesJson,
    includeCookies: true
  });
  assert.strictEqual(payload.name, 'Claude-Test');
  assert.strictEqual(payload.group_id, '12');
  assert.strictEqual(payload.fingerprint_config.automatic_timezone, '0');
  assert.strictEqual(payload.fingerprint_config.timezone, 'Asia/Shanghai');
  assert.strictEqual(payload.fingerprint_config.language_switch, '0');
  assert.deepStrictEqual(payload.fingerprint_config.language, ['zh-CN', 'en-US']);
  assert.strictEqual(payload.fingerprint_config.screen_resolution, '1728_1117');
  assert.strictEqual(payload.fingerprint_config.hardware_concurrency, '8');
  assert.strictEqual(payload.fingerprint_config.device_memory, '8');
  assert.strictEqual(payload.fingerprint_config.webgl, '2');
  assert.strictEqual(payload.fingerprint_config.webgl_config.unmasked_vendor, 'Google Inc. (Apple)');
  assert.strictEqual(Array.isArray(payload.cookie), true);
  assert.strictEqual(payload.cookie.length, 1);
});

test('buildBitBrowserPayload produces valid browserFingerPrint and JSON string cookie', function () {
  const cookiesJson = formatCookiesJson(sampleChromeCookies);
  const payload = buildBitBrowserPayload({
    name: 'Claude-Bit',
    fingerprint: sampleFp,
    cookiesJson: cookiesJson,
    includeCookies: true
  });
  assert.strictEqual(payload.name, 'Claude-Bit');
  assert.strictEqual(payload.proxyType, 'noproxy');
  assert.strictEqual(payload.browserFingerPrint.ostype, 'PC');
  assert.strictEqual(payload.browserFingerPrint.os, 'MacIntel');
  assert.strictEqual(payload.browserFingerPrint.isIpCreateTimeZone, false);
  assert.strictEqual(payload.browserFingerPrint.timeZone, 'Asia/Shanghai');
  assert.strictEqual(payload.browserFingerPrint.resolutionType, '1');
  assert.strictEqual(payload.browserFingerPrint.resolution, '1728 x 1117');
  assert.strictEqual(payload.browserFingerPrint.webGLVendor, 'Google Inc. (Apple)');
  assert.strictEqual(typeof payload.cookie, 'string');
  assert.strictEqual(JSON.parse(payload.cookie)[0].name, 'sessionKey');
});

test('includeCookies=false omits cookies for both AdsPower and BitBrowser', function () {
  const cookiesJson = formatCookiesJson(sampleChromeCookies);
  const ads = buildAdsPowerPayload({ fingerprint: sampleFp, cookiesJson: cookiesJson, includeCookies: false });
  const bit = buildBitBrowserPayload({ fingerprint: sampleFp, cookiesJson: cookiesJson, includeCookies: false });
  assert.strictEqual(ads.cookie, undefined);
  assert.strictEqual(bit.cookie, '');
});

console.log('All export tests passed.');
