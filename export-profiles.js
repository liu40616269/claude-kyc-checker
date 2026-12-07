(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClaudeKycExport = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function mapSameSite(sameSite) {
    if (!sameSite) return 'unspecified';
    const s = String(sameSite).toLowerCase();
    if (s === 'no_restriction' || s === 'none') return 'no_restriction';
    if (s === 'lax') return 'lax';
    if (s === 'strict') return 'strict';
    return 'unspecified';
  }

  function formatCookiesJson(chromeCookies) {
    if (!Array.isArray(chromeCookies)) return [];
    return chromeCookies.map(function (c) {
      const item = {
        domain: c.domain || '.claude.ai',
        name: c.name || '',
        value: c.value || '',
        path: c.path || '/',
        secure: Boolean(c.secure),
        httpOnly: Boolean(c.httpOnly),
        sameSite: mapSameSite(c.sameSite)
      };
      if (typeof c.expirationDate === 'number' && !Number.isNaN(c.expirationDate)) {
        item.expirationDate = c.expirationDate;
      }
      return item;
    });
  }

  function snapToAllowedString(value, allowed) {
    if (typeof value !== 'number' || Number.isNaN(value) || value <= 0) return 'default';
    let best = allowed[0];
    let bestDiff = Math.abs(value - best);
    for (let i = 1; i < allowed.length; i += 1) {
      const diff = Math.abs(value - allowed[i]);
      if (diff < bestDiff) {
        best = allowed[i];
        bestDiff = diff;
      }
    }
    return String(best);
  }

  function detectBitOsInfo(fp) {
    const ua = (fp && fp.userAgent) ? fp.userAgent : '';
    const plat = (fp && fp.uaData && fp.uaData.platform) || (fp && fp.platform) || '';
    const combined = (plat + ' ' + ua).toLowerCase();

    if (/iphone|ipad|ipod|ios/.test(combined)) {
      return { ostype: 'IOS', os: 'iPhone' };
    }
    if (/android/.test(combined)) {
      return { ostype: 'Android', os: 'Android' };
    }
    if (/mac|darwin/.test(combined)) {
      return { ostype: 'PC', os: 'MacIntel' };
    }
    if (/linux/.test(combined)) {
      return { ostype: 'PC', os: 'Linux x86_64' };
    }
    return { ostype: 'PC', os: 'Win32' };
  }

  function buildAdsPowerPayload(options) {
    const opts = options || {};
    const fp = opts.fingerprint || {};
    const cookiesJson = Array.isArray(opts.cookiesJson) ? opts.cookiesJson : [];
    const includeCookies = opts.includeCookies !== false;
    const name = (opts.name || '').trim() || ('Claude-' + (fp.fingerprintId ? fp.fingerprintId.slice(0, 6) : 'Profile'));

    const languages = Array.isArray(fp.languages) && fp.languages.length
      ? fp.languages.slice()
      : (fp.language ? [fp.language] : []);

    const hasResolution = fp.screen && fp.screen.width > 0 && fp.screen.height > 0;
    const webglVendor = fp.webgl ? (fp.webgl.unmaskedVendor || fp.webgl.vendor || '') : '';
    const webglRenderer = fp.webgl ? (fp.webgl.unmaskedRenderer || fp.webgl.renderer || '') : '';
    const hasWebgl = Boolean(webglVendor || webglRenderer);

    const fingerprintConfig = {
      automatic_timezone: fp.timeZone ? '0' : '1',
      timezone: fp.timeZone || '',
      language_switch: languages.length ? '0' : '1',
      language: languages.length ? languages : ['en-US'],
      screen_resolution: hasResolution ? (fp.screen.width + '_' + fp.screen.height) : 'none',
      hardware_concurrency: snapToAllowedString(fp.hardwareConcurrency, [2, 4, 6, 8, 16]),
      device_memory: snapToAllowedString(fp.deviceMemory, [2, 4, 6, 8]),
      webgl: hasWebgl ? '2' : '1'
    };

    if (fp.userAgent) {
      fingerprintConfig.ua = fp.userAgent;
    }
    if (hasWebgl) {
      fingerprintConfig.webgl_config = {
        unmasked_vendor: webglVendor,
        unmasked_renderer: webglRenderer
      };
    }

    const payload = {
      name: name,
      group_id: opts.groupId != null && String(opts.groupId).trim() !== '' ? String(opts.groupId).trim() : '0',
      domain_name: 'claude.ai',
      open_urls: ['https://claude.ai/'],
      remark: '由 Claude KYC 检查器导出' + (fp.fingerprintId ? ' (FP: ' + fp.fingerprintId + ')' : ''),
      user_proxy_config: {
        proxy_soft: 'no_proxy',
        proxy_type: 'noproxy'
      },
      fingerprint_config: fingerprintConfig
    };

    if (includeCookies && cookiesJson.length) {
      payload.cookie = cookiesJson;
    }

    return payload;
  }

  function buildBitBrowserPayload(options) {
    const opts = options || {};
    const fp = opts.fingerprint || {};
    const cookiesJson = Array.isArray(opts.cookiesJson) ? opts.cookiesJson : [];
    const includeCookies = opts.includeCookies !== false;
    const name = (opts.name || '').trim() || ('Claude-' + (fp.fingerprintId ? fp.fingerprintId.slice(0, 6) : 'Profile'));

    const osInfo = detectBitOsInfo(fp);
    const hasResolution = fp.screen && fp.screen.width > 0 && fp.screen.height > 0;
    const primaryLang = fp.language || (Array.isArray(fp.languages) && fp.languages[0]) || '';
    const webglVendor = fp.webgl ? (fp.webgl.unmaskedVendor || fp.webgl.vendor || '') : '';
    const webglRenderer = fp.webgl ? (fp.webgl.unmaskedRenderer || fp.webgl.renderer || '') : '';

    const browserFingerPrint = {
      ostype: osInfo.ostype,
      os: osInfo.os,
      userAgent: fp.userAgent || '',
      isIpCreateTimeZone: !fp.timeZone,
      timeZone: fp.timeZone || '',
      isIpCreateLanguage: !primaryLang,
      languages: primaryLang || 'en-US',
      resolutionType: hasResolution ? '1' : '0',
      resolution: hasResolution ? (fp.screen.width + ' x ' + fp.screen.height) : '',
      webGLVendor: webglVendor,
      webGLRenderer: webglRenderer
    };

    if (typeof fp.timezoneOffsetMinutes === 'number' && !Number.isNaN(fp.timezoneOffsetMinutes)) {
      browserFingerPrint.timeZoneOffset = fp.timezoneOffsetMinutes;
    }
    if (typeof fp.hardwareConcurrency === 'number' && fp.hardwareConcurrency > 0) {
      browserFingerPrint.hardwareConcurrency = fp.hardwareConcurrency;
    }
    if (typeof fp.deviceMemory === 'number' && fp.deviceMemory > 0) {
      browserFingerPrint.deviceMemory = fp.deviceMemory;
    }

    return {
      name: name,
      remark: '由 Claude KYC 检查器导出' + (fp.fingerprintId ? ' (FP: ' + fp.fingerprintId + ')' : ''),
      platform: 'https://claude.ai/',
      url: 'https://claude.ai/',
      proxyMethod: 2,
      proxyType: 'noproxy',
      cookie: includeCookies && cookiesJson.length ? JSON.stringify(cookiesJson) : '',
      browserFingerPrint: browserFingerPrint
    };
  }

  return {
    formatCookiesJson: formatCookiesJson,
    snapToAllowedString: snapToAllowedString,
    detectBitOsInfo: detectBitOsInfo,
    buildAdsPowerPayload: buildAdsPowerPayload,
    buildBitBrowserPayload: buildBitBrowserPayload
  };
});
