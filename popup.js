'use strict';

const C = globalThis.ClaudeKycClassify;
const E = globalThis.ClaudeKycExport;
const CLAUDE_HOME = 'https://claude.ai/';

const els = {
  personaPanel: document.getElementById('persona-panel'),
  status: document.getElementById('status-line'),
  openPanel: document.getElementById('open-panel'),
  openBtn: document.getElementById('open-btn'),
  errorPanel: document.getElementById('error-panel'),
  results: document.getElementById('results'),
  refreshBtn: document.getElementById('refresh-btn'),
  copyBtn: document.getElementById('copy-btn')
};

let lastPayload = null;

function setStatus(text) {
  els.status.textContent = text || '';
  els.status.hidden = !text;
}

function showError(message) {
  els.errorPanel.hidden = false;
  els.errorPanel.textContent = message;
}

function hidePanels() {
  els.openPanel.hidden = true;
  els.errorPanel.hidden = true;
  els.results.hidden = true;
  els.results.replaceChildren();
  els.copyBtn.hidden = true;
}

function isClaudeTab(tab) {
  if (!tab || !tab.url) return false;
  try {
    const u = new URL(tab.url);
    return u.protocol === 'https:' && (u.hostname === 'claude.ai' || u.hostname === 'www.claude.ai');
  } catch (e) {
    return false;
  }
}

function formatTime(value) {
  if (value == null || value === '') return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const text = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(d);
  return text + '（Asia/Shanghai，UTC+8）';
}

function badge(label, tone) {
  const span = document.createElement('span');
  span.className = 'badge tone-' + (tone || 'neutral');
  span.textContent = label;
  return span;
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs && tabs[0] ? tabs[0] : null;
}

// Runs in the claude.ai page so fetch is same-origin and uses the page login session.
// Do not read cookies, document.cookie, or sessionKey here.
function pageQueryFunction() {
  return (async function () {
    const orgsUrl = 'https://claude.ai/api/organizations';

    async function fetchJson(url) {
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });
      const text = await res.text();
      let data = null;
      let isJson = false;
      try {
        data = JSON.parse(text);
        isJson = true;
      } catch (e) {
        data = null;
      }
      return {
        ok: res.ok,
        status: res.status,
        url: url,
        isJson: isJson,
        data: data,
        textPreview: text.slice(0, 240)
      };
    }

    function asOrgList(data) {
      if (Array.isArray(data)) return data;
      if (data && Array.isArray(data.data)) return data.data;
      if (data && Array.isArray(data.organizations)) return data.organizations;
      if (data && data.uuid) return [data];
      return [];
    }

    function findPortalLinks() {
      const links = [];
      const seen = {};
      const anchors = document.querySelectorAll('a[href]');
      for (let i = 0; i < anchors.length; i += 1) {
        const href = anchors[i].href;
        if (!href || seen[href]) continue;
        try {
          const u = new URL(href);
          const host = u.hostname.toLowerCase();
          if (host === 'portal.anthropic.com' || host.endsWith('.portal.anthropic.com')) {
            seen[href] = true;
            links.push({
              url: href,
              org: u.searchParams.get('org') || null,
              text: (anchors[i].textContent || '').trim()
            });
          }
        } catch (e) {
          // ignore invalid href
        }
      }
      return links;
    }

    async function fetchCloudflareTrace() {
      try {
        const res = await fetch('https://claude.ai/cdn-cgi/trace', {
          method: 'GET',
          cache: 'no-store'
        });
        if (!res.ok) return null;
        const text = await res.text();
        const out = {};
        text.split('\n').forEach(function (line) {
          const idx = line.indexOf('=');
          if (idx > 0) {
            out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          }
        });
        return out.ip ? {
          ip: out.ip,
          loc: out.loc || null,
          colo: out.colo || null,
          warp: out.warp || null
        } : null;
      } catch (e) {
        return null;
      }
    }

    async function collectBrowserFingerprint() {
      async function shortHash(input) {
        try {
          if (crypto && crypto.subtle && typeof TextEncoder !== 'undefined') {
            const bytes = new TextEncoder().encode(String(input));
            const digest = await crypto.subtle.digest('SHA-256', bytes);
            const arr = Array.from(new Uint8Array(digest));
            return arr.map(function (b) { return b.toString(16).padStart(2, '0'); }).join('').slice(0, 16);
          }
        } catch (e) {
          // fallback below
        }
        let h = 2166136261;
        const s = String(input);
        for (let i = 0; i < s.length; i += 1) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(16).padStart(8, '0');
      }

      async function getCanvasHash() {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 280;
          canvas.height = 60;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.textBaseline = 'top';
          ctx.fillStyle = '#f60';
          ctx.fillRect(10, 8, 110, 24);
          ctx.fillStyle = '#069';
          ctx.font = '14px Arial, "PingFang SC", sans-serif';
          ctx.fillText('ClaudeFP 🎨 12345', 14, 12);
          ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
          ctx.font = '16px Georgia, serif';
          ctx.fillText('Browser Fingerprint', 16, 32);
          ctx.beginPath();
          ctx.arc(235, 30, 18, 0, Math.PI * 2, true);
          ctx.fillStyle = 'rgba(201, 100, 66, 0.65)';
          ctx.fill();
          const dataUrl = canvas.toDataURL();
          return await shortHash(dataUrl);
        } catch (e) {
          return null;
        }
      }

      function getWebglInfo() {
        try {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
          if (!gl) return null;
          const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
          const info = {
            vendor: gl.getParameter(gl.VENDOR) || null,
            renderer: gl.getParameter(gl.RENDERER) || null,
            version: gl.getParameter(gl.VERSION) || null,
            unmaskedVendor: debugInfo ? (gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) || null) : null,
            unmaskedRenderer: debugInfo ? (gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || null) : null
          };
          const loseCtx = gl.getExtension('WEBGL_lose_context');
          if (loseCtx) loseCtx.loseContext();
          return info;
        } catch (e) {
          return null;
        }
      }

      async function getAudioHash() {
        try {
          const AudioCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
          if (!AudioCtx) return null;
          const ctx = new AudioCtx(1, 5000, 44100);
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(10000, ctx.currentTime);
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.setValueAtTime(-50, ctx.currentTime);
          comp.knee.setValueAtTime(40, ctx.currentTime);
          comp.ratio.setValueAtTime(12, ctx.currentTime);
          comp.attack.setValueAtTime(0, ctx.currentTime);
          comp.release.setValueAtTime(0.25, ctx.currentTime);
          osc.connect(comp);
          comp.connect(ctx.destination);
          osc.start(0);

          const rendered = await Promise.race([
            ctx.startRendering(),
            new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 500); })
          ]);
          if (!rendered) return null;
          const channel = rendered.getChannelData(0);
          let sum = 0;
          const samples = [];
          for (let i = 4500; i < Math.min(5000, channel.length); i += 1) {
            sum += Math.abs(channel[i]);
            if (i < 4520) samples.push(channel[i].toFixed(6));
          }
          return await shortHash(sum.toFixed(10) + '|' + samples.join(','));
        } catch (e) {
          return null;
        }
      }

      async function getUaData() {
        try {
          if (!navigator.userAgentData) return null;
          const uad = navigator.userAgentData;
          const out = {
            platform: uad.platform || null,
            mobile: Boolean(uad.mobile),
            brands: Array.isArray(uad.brands)
              ? uad.brands.map(function (b) { return b.brand + '/' + b.version; })
              : []
          };
          if (typeof uad.getHighEntropyValues === 'function') {
            try {
              const high = await uad.getHighEntropyValues(['architecture', 'bitness', 'platformVersion', 'model']);
              out.architecture = high.architecture || null;
              out.bitness = high.bitness || null;
              out.platformVersion = high.platformVersion || null;
              out.model = high.model || null;
            } catch (e) {
              // ignore high entropy rejection
            }
          }
          return out;
        } catch (e) {
          return null;
        }
      }

      let timeZone = null;
      let locale = null;
      try {
        const resolved = Intl.DateTimeFormat().resolvedOptions();
        timeZone = resolved.timeZone || null;
        locale = resolved.locale || null;
      } catch (e) {
        // ignore
      }

      const [canvasHash, audioHash, uaData] = await Promise.all([
        getCanvasHash(),
        getAudioHash(),
        getUaData()
      ]);
      const webgl = getWebglInfo();

      const fp = {
        fingerprintId: null,
        userAgent: navigator.userAgent || null,
        platform: navigator.platform || null,
        uaData: uaData,
        webdriver: Boolean(navigator.webdriver),
        timeZone: timeZone,
        timezoneOffsetMinutes: new Date().getTimezoneOffset(),
        locale: locale,
        language: navigator.language || null,
        languages: Array.isArray(navigator.languages) ? navigator.languages.slice() : [],
        screen: {
          width: screen.width,
          height: screen.height,
          availWidth: screen.availWidth,
          availHeight: screen.availHeight,
          colorDepth: screen.colorDepth,
          pixelDepth: screen.pixelDepth
        },
        viewport: {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight
        },
        devicePixelRatio: window.devicePixelRatio || 1,
        hardwareConcurrency: typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : null,
        deviceMemory: typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null,
        maxTouchPoints: typeof navigator.maxTouchPoints === 'number' ? navigator.maxTouchPoints : null,
        cookieEnabled: Boolean(navigator.cookieEnabled),
        doNotTrack: navigator.doNotTrack != null ? String(navigator.doNotTrack) : null,
        pdfViewerEnabled: typeof navigator.pdfViewerEnabled === 'boolean' ? navigator.pdfViewerEnabled : null,
        pluginsCount: navigator.plugins ? navigator.plugins.length : 0,
        webgl: webgl,
        canvasHash: canvasHash,
        audioHash: audioHash
      };

      const stableSeed = JSON.stringify({
        ua: fp.userAgent,
        platform: fp.platform,
        tz: fp.timeZone,
        tzOffset: fp.timezoneOffsetMinutes,
        lang: fp.language,
        langs: fp.languages,
        screen: [fp.screen.width, fp.screen.height, fp.screen.colorDepth],
        dpr: fp.devicePixelRatio,
        cpu: fp.hardwareConcurrency,
        mem: fp.deviceMemory,
        touch: fp.maxTouchPoints,
        webglVendor: fp.webgl ? (fp.webgl.unmaskedVendor || fp.webgl.vendor) : null,
        webglRenderer: fp.webgl ? (fp.webgl.unmaskedRenderer || fp.webgl.renderer) : null,
        canvas: fp.canvasHash,
        audio: fp.audioHash
      });
      fp.fingerprintId = await shortHash(stableSeed);
      return fp;
    }

    try {
      const portalLinks = findPortalLinks();
      const [trace, fingerprint] = await Promise.all([
        fetchCloudflareTrace(),
        collectBrowserFingerprint()
      ]);
      const orgsRes = await fetchJson(orgsUrl);
      if (!orgsRes.ok || !orgsRes.isJson) {
        return {
          ok: false,
          stage: 'organizations',
          response: orgsRes,
          portalLinks: portalLinks,
          trace: trace,
          fingerprint: fingerprint
        };
      }
      const orgs = asOrgList(orgsRes.data);
      const items = [];
      for (let i = 0; i < orgs.length; i += 1) {
        const org = orgs[i];
        const uuid = org && (org.uuid || org.id);
        if (!uuid) {
          items.push({
            org: org,
            kycResponse: {
              ok: false,
              status: 0,
              url: null,
              isJson: false,
              data: null,
              textPreview: 'missing organization uuid'
            }
          });
          continue;
        }
        const kycUrl = orgsUrl + '/' + encodeURIComponent(uuid) + '/kyc_status';
        const kycResponse = await fetchJson(kycUrl);
        items.push({ org: org, kycResponse: kycResponse });
      }
      return {
        ok: true,
        fetchedAt: new Date().toISOString(),
        trace: trace,
        fingerprint: fingerprint,
        portalLinks: portalLinks,
        organizationsResponse: {
          ok: orgsRes.ok,
          status: orgsRes.status,
          isJson: orgsRes.isJson
        },
        items: items
      };
    } catch (err) {
      return {
        ok: false,
        stage: 'exception',
        message: err && err.message ? err.message : String(err)
      };
    }
  })();
}

async function queryViaActiveTab(tab) {
  const injection = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: pageQueryFunction,
    world: 'MAIN'
  });
  if (!injection || !injection[0]) {
    throw new Error('无法在当前标签页执行查询。');
  }
  if (injection[0].error) {
    throw new Error(injection[0].error.message || String(injection[0].error));
  }
  return injection[0].result;
}

function explainQueryError(payload) {
  if (!payload) return '查询失败，没有返回结果。';
  if (payload.ok) return null;
  if (payload.stage === 'exception' && payload.message) {
    return '页面内请求失败：' + payload.message;
  }
  const res = payload.response || {};
  return C.describeHttpError(res.status, res.isJson, res.textPreview).message;
}

function createCopyButton(text, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-mini';
  btn.textContent = label || '复制';
  btn.addEventListener('click', async function () {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = '已复制';
      setTimeout(function () { btn.textContent = label || '复制'; }, 1500);
    } catch (e) {
      btn.textContent = '复制失败';
    }
  });
  return btn;
}

function appendUrlBlock(valueEl, url) {
  const wrap = document.createElement('div');
  wrap.className = 'link-wrap';
  const link = document.createElement('a');
  link.className = 'inquiry-link';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = url;
  wrap.appendChild(link);
  wrap.appendChild(createCopyButton(url, '复制链接'));
  valueEl.appendChild(wrap);
}

async function lookupIpGeo(ip) {
  if (!ip) return null;
  try {
    const res = await fetch('https://ipwho.is/' + encodeURIComponent(ip), {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.success === false) return null;
    return {
      country: data.country || null,
      country_code: data.country_code || null,
      region: data.region || null,
      city: data.city || null,
      isp: data.connection && data.connection.isp ? data.connection.isp : null,
      org: data.connection && data.connection.org ? data.connection.org : null,
      asn: data.connection && data.connection.asn ? 'AS' + data.connection.asn : null
    };
  } catch (e) {
    return null;
  }
}

function renderNetworkCard(trace) {
  const card = document.createElement('article');
  card.className = 'card network-card';

  const title = document.createElement('h2');
  title.textContent = '当前 Claude 出口网络';
  card.appendChild(title);

  if (!trace || !trace.ip) {
    const empty = document.createElement('p');
    empty.className = 'meta';
    empty.textContent = '未能从 claude.ai/cdn-cgi/trace 获取出口 IP。';
    card.appendChild(empty);
    els.results.appendChild(card);
    return;
  }

  appendRow(card, '出口 IP', function (valueEl) {
    const row = document.createElement('div');
    row.className = 'inline-copy';
    const code = document.createElement('code');
    code.className = 'mono';
    code.textContent = trace.ip;
    row.appendChild(code);
    row.appendChild(createCopyButton(trace.ip, '复制 IP'));
    valueEl.appendChild(row);
  });

  let geoValueEl = null;
  appendRow(card, 'IP 定位', function (valueEl) {
    geoValueEl = valueEl;
    const fallback = [trace.loc ? '地区码 ' + trace.loc : null, trace.colo ? 'CF 节点 ' + trace.colo : null]
      .filter(Boolean)
      .join(' · ');
    valueEl.textContent = fallback ? fallback + '（正在查询详细定位…）' : '正在查询定位…';
  });

  els.results.appendChild(card);

  lookupIpGeo(trace.ip).then(function (geo) {
    if (!geoValueEl) return;
    if (lastPayload) {
      lastPayload.ipGeo = geo;
    }
    if (!geo) {
      const fallback = [trace.loc ? '地区码 ' + trace.loc : null, trace.colo ? 'CF 节点 ' + trace.colo : null]
        .filter(Boolean)
        .join(' · ');
      geoValueEl.textContent = fallback || '定位查询失败';
      return;
    }
    const locParts = [geo.country, geo.region, geo.city].filter(Boolean);
    const ispParts = [geo.asn, geo.isp || geo.org].filter(Boolean);
    const cfParts = [trace.colo ? 'CF ' + trace.colo : null].filter(Boolean);

    geoValueEl.replaceChildren();
    const locDiv = document.createElement('div');
    locDiv.textContent = locParts.join(' / ') || (trace.loc || '未知');
    geoValueEl.appendChild(locDiv);

    const extra = ispParts.concat(cfParts).join(' · ');
    if (extra) {
      const sub = document.createElement('div');
      sub.className = 'meta';
      sub.textContent = extra;
      geoValueEl.appendChild(sub);
    }
  });
}

function maskSecret(str) {
  if (!str) return '—';
  if (str.length <= 20) return str.slice(0, 4) + '••••••••' + str.slice(-4);
  return str.slice(0, 14) + '••••••••' + str.slice(-6);
}

async function readClaudeCookies(tab) {
  if (!chrome.cookies || !chrome.cookies.getAll) {
    return { ok: false, error: '未授予 cookies 权限' };
  }
  try {
    const query = { url: 'https://claude.ai/' };
    if (tab && tab.cookieStoreId) {
      query.storeId = tab.cookieStoreId;
    }
    const list = await chrome.cookies.getAll(query);
    const sessionCookie = list.find(function (c) { return c.name === 'sessionKey'; }) || null;
    const cookieHeader = list.map(function (c) { return c.name + '=' + c.value; }).join('; ');
    const cookiesJson = E ? E.formatCookiesJson(list) : [];
    return {
      ok: true,
      count: list.length,
      sessionKey: sessionCookie ? sessionCookie.value : null,
      cookieHeader: cookieHeader,
      cookiesJson: cookiesJson
    };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

function appendSecretRow(card, label, secretValue, copyLabel) {
  appendRow(card, label, function (valueEl) {
    if (!secretValue) {
      valueEl.textContent = '未找到';
      return;
    }
    let revealed = false;
    const wrap = document.createElement('div');
    wrap.className = 'link-wrap';

    const code = document.createElement('code');
    code.className = 'mono secret-box';
    code.textContent = maskSecret(secretValue);
    wrap.appendChild(code);

    const actions = document.createElement('div');
    actions.className = 'inline-copy';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn-mini';
    toggleBtn.textContent = '显示明文';
    toggleBtn.addEventListener('click', function () {
      revealed = !revealed;
      code.textContent = revealed ? secretValue : maskSecret(secretValue);
      toggleBtn.textContent = revealed ? '隐藏' : '显示明文';
    });

    actions.appendChild(toggleBtn);
    actions.appendChild(createCopyButton(secretValue, copyLabel));
    wrap.appendChild(actions);
    valueEl.appendChild(wrap);
  });
}

function renderCookieCard(cookieInfo) {
  const card = document.createElement('article');
  card.className = 'card';

  const title = document.createElement('h2');
  title.textContent = '本地凭证（Cookie / sessionKey）';
  card.appendChild(title);

  if (!cookieInfo || !cookieInfo.ok) {
    const err = document.createElement('p');
    err.className = 'meta';
    err.textContent = '读取失败：' + (cookieInfo && cookieInfo.error ? cookieInfo.error : '未知错误');
    card.appendChild(err);
    els.results.appendChild(card);
    return;
  }

  const meta = document.createElement('p');
  meta.className = 'meta';
  meta.textContent = '共读取到 ' + cookieInfo.count + ' 条 claude.ai Cookie（仅本地显示，默认打码防截屏泄露）';
  card.appendChild(meta);

  appendSecretRow(card, 'sessionKey', cookieInfo.sessionKey, '复制 sessionKey');
  appendSecretRow(card, '完整 Cookie', cookieInfo.cookieHeader, '复制 Cookie');

  if (cookieInfo.cookiesJson && cookieInfo.cookiesJson.length) {
    appendRow(card, 'JSON 格式', function (valueEl) {
      const row = document.createElement('div');
      row.className = 'inline-copy';
      row.appendChild(createCopyButton(JSON.stringify(cookieInfo.cookiesJson, null, 2), '复制 Cookie JSON（指纹浏览器用）'));
      valueEl.appendChild(row);
    });
  }

  els.results.appendChild(card);
}

function formatUtcOffset(offsetMinutes) {
  if (typeof offsetMinutes !== 'number' || Number.isNaN(offsetMinutes)) return '';
  const totalMinutes = -offsetMinutes;
  const sign = totalMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(totalMinutes);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return 'UTC' + sign + hours + (mins ? ':' + String(mins).padStart(2, '0') : '');
}

function renderFingerprintCard(fp) {
  const card = document.createElement('article');
  card.className = 'card fingerprint-card';

  const title = document.createElement('h2');
  title.textContent = '当前浏览器指纹';
  card.appendChild(title);

  if (!fp) {
    const empty = document.createElement('p');
    empty.className = 'meta';
    empty.textContent = '未能采集到当前页面的浏览器指纹信息。';
    card.appendChild(empty);
    els.results.appendChild(card);
    return;
  }

  appendRow(card, '指纹 ID', function (valueEl) {
    const row = document.createElement('div');
    row.className = 'inline-copy';
    const code = document.createElement('code');
    code.className = 'mono';
    code.textContent = fp.fingerprintId || '—';
    row.appendChild(code);
    if (fp.fingerprintId) {
      row.appendChild(createCopyButton(fp.fingerprintId, '复制 ID'));
    }
    row.appendChild(createCopyButton(JSON.stringify(fp, null, 2), '复制 JSON'));
    valueEl.appendChild(row);
  });

  appendRow(card, '环境检测', function (valueEl) {
    const row = document.createElement('div');
    row.className = 'inline-copy';
    if (fp.webdriver) {
      row.appendChild(badge('检测到 webdriver', 'danger'));
    } else {
      row.appendChild(badge('正常浏览器环境', 'ok'));
    }
    const platParts = [];
    if (fp.uaData && fp.uaData.platform) {
      platParts.push(fp.uaData.platform);
    } else if (fp.platform) {
      platParts.push(fp.platform);
    }
    if (fp.uaData && fp.uaData.architecture) {
      platParts.push(fp.uaData.architecture + (fp.uaData.bitness ? ' ' + fp.uaData.bitness + 'bit' : ''));
    }
    if (platParts.length) {
      const span = document.createElement('span');
      span.className = 'meta-inline';
      span.textContent = platParts.join(' · ');
      row.appendChild(span);
    }
    valueEl.appendChild(row);
  });

  appendRow(card, '时区 / 语言', function (valueEl) {
    const offsetStr = formatUtcOffset(fp.timezoneOffsetMinutes);
    const tzText = fp.timeZone ? fp.timeZone + (offsetStr ? ' (' + offsetStr + ')' : '') : (offsetStr || '未知');
    const langText = fp.language || '未知';
    valueEl.textContent = tzText + ' · ' + langText;
  });

  appendRow(card, '屏幕 / 硬件', function (valueEl) {
    const parts = [];
    if (fp.screen && fp.screen.width && fp.screen.height) {
      parts.push(fp.screen.width + '×' + fp.screen.height + ' (' + fp.devicePixelRatio + 'x)');
    }
    if (fp.hardwareConcurrency != null) {
      parts.push(fp.hardwareConcurrency + ' 核');
    }
    if (fp.deviceMemory != null) {
      parts.push(fp.deviceMemory + ' GB');
    }
    valueEl.textContent = parts.join(' · ') || '—';
  });

  appendRow(card, 'WebGL 显卡', function (valueEl) {
    if (!fp.webgl) {
      valueEl.textContent = '不可用 / 已禁用';
      return;
    }
    const renderer = fp.webgl.unmaskedRenderer || fp.webgl.renderer || '未知';
    const vendor = fp.webgl.unmaskedVendor || fp.webgl.vendor;
    const mainDiv = document.createElement('div');
    mainDiv.textContent = renderer;
    valueEl.appendChild(mainDiv);
    if (vendor) {
      const sub = document.createElement('div');
      sub.className = 'meta';
      sub.textContent = vendor;
      valueEl.appendChild(sub);
    }
  });

  appendRow(card, '特征哈希', function (valueEl) {
    const row = document.createElement('div');
    row.className = 'inline-copy';
    const cCode = document.createElement('code');
    cCode.className = 'mono';
    cCode.textContent = 'Canvas: ' + (fp.canvasHash || '不可用');
    row.appendChild(cCode);
    const aCode = document.createElement('code');
    aCode.className = 'mono';
    aCode.textContent = 'Audio: ' + (fp.audioHash || '不可用');
    row.appendChild(aCode);
    valueEl.appendChild(row);
  });

  const details = document.createElement('details');
  details.className = 'fp-details';
  const summary = document.createElement('summary');
  summary.className = 'fp-summary';
  summary.textContent = '展开完整指纹详情（UA / Client Hints / 视口等）';
  details.appendChild(summary);

  appendRow(details, 'User-Agent', function (valueEl) {
    if (!fp.userAgent) {
      valueEl.textContent = '—';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'link-wrap';
    const code = document.createElement('code');
    code.className = 'mono';
    code.textContent = fp.userAgent;
    wrap.appendChild(code);
    wrap.appendChild(createCopyButton(fp.userAgent, '复制 UA'));
    valueEl.appendChild(wrap);
  });

  if (fp.uaData) {
    appendRow(details, 'Client Hints', function (valueEl) {
      const hasBrands = fp.uaData.brands && fp.uaData.brands.length;
      if (hasBrands) {
        const div = document.createElement('div');
        div.textContent = fp.uaData.brands.join(', ');
        valueEl.appendChild(div);
      }
      const extra = [
        fp.uaData.platform ? '系统 ' + fp.uaData.platform + (fp.uaData.platformVersion ? ' ' + fp.uaData.platformVersion : '') : null,
        fp.uaData.mobile ? '移动端' : '桌面端'
      ].filter(Boolean);
      if (extra.length) {
        const sub = document.createElement('div');
        sub.className = hasBrands ? 'meta' : '';
        sub.textContent = extra.join(' · ');
        valueEl.appendChild(sub);
      }
      if (!hasBrands && !extra.length) {
        valueEl.textContent = '—';
      }
    });
  }

  appendRow(details, '语言列表', function (valueEl) {
    const langs = fp.languages && fp.languages.length ? fp.languages.join(', ') : (fp.language || '—');
    valueEl.textContent = langs + (fp.locale ? '（Locale: ' + fp.locale + '）' : '');
  });

  appendRow(details, '视口 / 色深', function (valueEl) {
    const parts = [];
    if (fp.viewport && fp.viewport.innerWidth && fp.viewport.innerHeight) {
      parts.push('视口 ' + fp.viewport.innerWidth + '×' + fp.viewport.innerHeight);
    }
    if (fp.screen && fp.screen.availWidth && fp.screen.availHeight) {
      parts.push('可用屏 ' + fp.screen.availWidth + '×' + fp.screen.availHeight);
    }
    if (fp.screen && fp.screen.colorDepth) {
      parts.push(fp.screen.colorDepth + 'bit');
    }
    if (fp.maxTouchPoints != null) {
      parts.push('触控点 ' + fp.maxTouchPoints);
    }
    valueEl.textContent = parts.join(' · ') || '—';
  });

  appendRow(details, '浏览器状态', function (valueEl) {
    const parts = [
      'Cookie: ' + (fp.cookieEnabled ? '启用' : '禁用'),
      'DNT: ' + (fp.doNotTrack || '未设置'),
      '插件数: ' + fp.pluginsCount
    ];
    if (fp.pdfViewerEnabled != null) {
      parts.push('PDF: ' + (fp.pdfViewerEnabled ? '支持' : '不支持'));
    }
    valueEl.textContent = parts.join(' · ');
  });

  card.appendChild(details);
  els.results.appendChild(card);
}

function readSavedSetting(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch (e) {
    return fallback;
  }
}

function saveSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    // ignore storage errors
  }
}

function normalizeBaseUrl(url, fallback) {
  const raw = (url || '').trim() || fallback;
  return raw.replace(/\/+$/, '');
}

async function createAdsPowerProfile(baseUrl, apiKey, payload) {
  const cleanBase = normalizeBaseUrl(baseUrl, 'http://local.adspower.net:50325');
  const url = cleanBase + '/api/v1/user/create';
  const headers = { 'Content-Type': 'application/json' };
  const trimmedKey = (apiKey || '').trim();
  if (trimmedKey) {
    headers['api-key'] = trimmedKey;
    headers.Authorization = 'Bearer ' + trimmedKey;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('HTTP ' + res.status + '，返回非 JSON：' + text.slice(0, 120));
  }
  if (!res.ok || !data || data.code !== 0) {
    throw new Error((data && data.msg) ? data.msg : ('AdsPower 接口返回异常 (HTTP ' + res.status + ')'));
  }
  const id = data.data && (data.data.id || data.data.serial_number);
  return { id: id || null, raw: data };
}

async function createBitBrowserProfile(baseUrl, payload) {
  const cleanBase = normalizeBaseUrl(baseUrl, 'http://127.0.0.1:54345');
  async function postEndpoint(path) {
    const res = await fetch(cleanBase + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return { res: res, data: null, text: text };
    }
    return { res: res, data: data, text: text };
  }

  let attempt = await postEndpoint('/browser/update');
  if (attempt.res.status === 404) {
    attempt = await postEndpoint('/browser/add');
  }
  if (!attempt.data) {
    throw new Error('HTTP ' + attempt.res.status + '，返回非 JSON：' + attempt.text.slice(0, 120));
  }
  if (!attempt.res.ok || attempt.data.success === false) {
    throw new Error((attempt.data && (attempt.data.msg || attempt.data.message)) || ('比特浏览器接口返回异常 (HTTP ' + attempt.res.status + ')'));
  }
  const id = attempt.data.data && (attempt.data.data.id || attempt.data.data.seq);
  return { id: id || null, raw: attempt.data };
}

function renderAntidetectExportCard(payload, cookieInfo) {
  if (!E || !payload || !payload.fingerprint) return;

  const card = document.createElement('article');
  card.className = 'card';

  const title = document.createElement('h2');
  title.textContent = '导入到指纹浏览器（AdsPower / 比特）';
  card.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'meta';
  hint.textContent = '把当前浏览器指纹（UA / 时区 / 语言 / 分辨率 / 硬件 / WebGL）与 Cookie 导出为 JSON，或直接通过本地 Local API 创建新环境。';
  card.appendChild(hint);

  const firstOrg = payload.items && payload.items[0] && payload.items[0].org && payload.items[0].org.name;
  const defaultName = firstOrg
    ? ('Claude-' + firstOrg.slice(0, 24))
    : ('Claude-' + (payload.fingerprint.fingerprintId ? payload.fingerprint.fingerprintId.slice(0, 6) : 'Profile'));

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'field-input';
  nameInput.value = defaultName;
  nameInput.placeholder = '输入新建浏览器环境名称';

  appendRow(card, '环境名称', function (valueEl) {
    valueEl.appendChild(nameInput);
  });

  const hasCookies = Boolean(cookieInfo && cookieInfo.ok && cookieInfo.cookiesJson && cookieInfo.cookiesJson.length);
  const cookieCheckbox = document.createElement('input');
  cookieCheckbox.type = 'checkbox';
  cookieCheckbox.checked = hasCookies;
  cookieCheckbox.disabled = !hasCookies;

  appendRow(card, '携带登录态', function (valueEl) {
    const label = document.createElement('label');
    label.className = 'check-label';
    label.appendChild(cookieCheckbox);
    const span = document.createElement('span');
    span.textContent = hasCookies
      ? ('包含当前 claude.ai Cookie（' + cookieInfo.cookiesJson.length + ' 条）')
      : '未读取到 claude.ai Cookie';
    label.appendChild(span);
    valueEl.appendChild(label);
  });

  const adsUrlInput = document.createElement('input');
  adsUrlInput.type = 'text';
  adsUrlInput.className = 'field-input';
  adsUrlInput.value = readSavedSetting('kyc_ads_base_url', 'http://local.adspower.net:50325');
  adsUrlInput.addEventListener('change', function () {
    saveSetting('kyc_ads_base_url', adsUrlInput.value.trim());
  });

  const adsKeyInput = document.createElement('input');
  adsKeyInput.type = 'password';
  adsKeyInput.className = 'field-input';
  adsKeyInput.placeholder = '可选：AdsPower 开启安全校验时填写';
  adsKeyInput.value = readSavedSetting('kyc_ads_api_key', '');
  adsKeyInput.addEventListener('change', function () {
    saveSetting('kyc_ads_api_key', adsKeyInput.value.trim());
  });

  const adsGroupInput = document.createElement('input');
  adsGroupInput.type = 'text';
  adsGroupInput.className = 'field-input';
  adsGroupInput.value = readSavedSetting('kyc_ads_group_id', '0');
  adsGroupInput.addEventListener('change', function () {
    saveSetting('kyc_ads_group_id', adsGroupInput.value.trim());
  });

  const bitUrlInput = document.createElement('input');
  bitUrlInput.type = 'text';
  bitUrlInput.className = 'field-input';
  bitUrlInput.value = readSavedSetting('kyc_bit_base_url', 'http://127.0.0.1:54345');
  bitUrlInput.addEventListener('change', function () {
    saveSetting('kyc_bit_base_url', bitUrlInput.value.trim());
  });

  function currentExportOptions() {
    return {
      name: nameInput.value,
      groupId: adsGroupInput.value,
      fingerprint: payload.fingerprint,
      cookiesJson: hasCookies ? cookieInfo.cookiesJson : [],
      includeCookies: cookieCheckbox.checked
    };
  }

  const statusBox = document.createElement('div');
  statusBox.className = 'push-status';
  statusBox.hidden = true;

  function showPushStatus(text, tone) {
    statusBox.hidden = false;
    statusBox.className = 'push-status tone-' + (tone || 'neutral');
    statusBox.textContent = text;
  }

  function makeDynamicCopyBtn(label, getPayloadFn) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-mini';
    btn.textContent = label;
    btn.addEventListener('click', async function () {
      try {
        const text = JSON.stringify(getPayloadFn(), null, 2);
        await navigator.clipboard.writeText(text);
        btn.textContent = '已复制';
        setTimeout(function () { btn.textContent = label; }, 1500);
      } catch (e) {
        btn.textContent = '复制失败';
      }
    });
    return btn;
  }

  appendRow(card, 'AdsPower', function (valueEl) {
    const wrap = document.createElement('div');
    wrap.className = 'inline-copy';
    wrap.appendChild(makeDynamicCopyBtn('复制 JSON', function () {
      return E.buildAdsPowerPayload(currentExportOptions());
    }));

    const pushBtn = document.createElement('button');
    pushBtn.type = 'button';
    pushBtn.className = 'btn-mini btn-mini-accent';
    pushBtn.textContent = '一键创建环境';
    pushBtn.addEventListener('click', async function () {
      pushBtn.disabled = true;
      showPushStatus('正在连接本地 AdsPower 创建环境…', 'neutral');
      try {
        const body = E.buildAdsPowerPayload(currentExportOptions());
        const res = await createAdsPowerProfile(adsUrlInput.value, adsKeyInput.value, body);
        showPushStatus('AdsPower 环境创建成功' + (res.id ? '，环境 ID：' + res.id : '！'), 'ok');
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        showPushStatus('AdsPower 创建失败：' + msg + '（请确认客户端已打开且 Local API 端口正确）', 'danger');
      } finally {
        pushBtn.disabled = false;
      }
    });
    wrap.appendChild(pushBtn);
    valueEl.appendChild(wrap);
  });

  appendRow(card, '比特浏览器', function (valueEl) {
    const wrap = document.createElement('div');
    wrap.className = 'inline-copy';
    wrap.appendChild(makeDynamicCopyBtn('复制 JSON', function () {
      return E.buildBitBrowserPayload(currentExportOptions());
    }));

    const pushBtn = document.createElement('button');
    pushBtn.type = 'button';
    pushBtn.className = 'btn-mini btn-mini-accent';
    pushBtn.textContent = '一键创建窗口';
    pushBtn.addEventListener('click', async function () {
      pushBtn.disabled = true;
      showPushStatus('正在连接本地比特浏览器创建窗口…', 'neutral');
      try {
        const body = E.buildBitBrowserPayload(currentExportOptions());
        const res = await createBitBrowserProfile(bitUrlInput.value, body);
        showPushStatus('比特浏览器窗口创建成功' + (res.id ? '，窗口 ID：' + res.id : '！'), 'ok');
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        showPushStatus('比特浏览器创建失败：' + msg + '（请确认比特客户端已打开且端口为 54345）', 'danger');
      } finally {
        pushBtn.disabled = false;
      }
    });
    wrap.appendChild(pushBtn);
    valueEl.appendChild(wrap);
  });

  card.appendChild(statusBox);

  const settingsDetails = document.createElement('details');
  settingsDetails.className = 'fp-details';
  const settingsSummary = document.createElement('summary');
  settingsSummary.className = 'fp-summary';
  settingsSummary.textContent = '本地 API 端口 / 密钥设置';
  settingsDetails.appendChild(settingsSummary);

  appendRow(settingsDetails, 'Ads 地址', function (valueEl) { valueEl.appendChild(adsUrlInput); });
  appendRow(settingsDetails, 'Ads Key', function (valueEl) { valueEl.appendChild(adsKeyInput); });
  appendRow(settingsDetails, 'Ads 分组ID', function (valueEl) { valueEl.appendChild(adsGroupInput); });
  appendRow(settingsDetails, '比特地址', function (valueEl) { valueEl.appendChild(bitUrlInput); });

  card.appendChild(settingsDetails);
  els.results.appendChild(card);
}

function renderItems(payload, cookieInfo) {
  renderNetworkCard(payload.trace || null);
  renderFingerprintCard(payload.fingerprint || null);
  renderAntidetectExportCard(payload, cookieInfo || null);
  renderCookieCard(cookieInfo || null);

  const items = payload.items || [];
  const portalLinks = Array.isArray(payload.portalLinks) ? payload.portalLinks : [];
  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '已登录，但没有查到任何组织。';
    els.results.appendChild(p);
    return;
  }

  items.forEach(function (item) {
    const org = item.org || {};
    const kycRes = item.kycResponse || {};
    const plan = C.extractPlan(org);
    const uuid = org.uuid || org.id || '';
    const matchedPortal = portalLinks.find(function (p) {
      return (p.org && uuid && p.org === uuid) || (!p.org && items.length === 1);
    }) || null;
    const card = document.createElement('article');
    card.className = 'card';

    const title = document.createElement('h2');
    title.textContent = org.name || '未命名组织';
    card.appendChild(title);

    if (plan.planLabels.length) {
      const meta = document.createElement('p');
      meta.className = 'meta';
      meta.textContent = '方案：' + plan.planLabels.join('、');
      card.appendChild(meta);
    }

    appendRow(card, '组织 UUID', function (valueEl) {
      if (!uuid) {
        valueEl.textContent = '—';
        return;
      }
      const row = document.createElement('div');
      row.className = 'inline-copy';
      const code = document.createElement('code');
      code.className = 'mono';
      code.textContent = uuid;
      row.appendChild(code);
      row.appendChild(createCopyButton(uuid, '复制 UUID'));
      valueEl.appendChild(row);
    });

    if (!kycRes.ok || !kycRes.isJson || !kycRes.data) {
      const err = document.createElement('p');
      err.className = 'warning-box';
      err.textContent = C.describeHttpError(kycRes.status, kycRes.isJson, kycRes.textPreview).message;
      card.appendChild(err);
      els.results.appendChild(card);
      return;
    }

    const kyc = kycRes.data;
    const statusInfo = C.classifyStatus(kyc.status);
    const urlInfo = C.classifyInquiryUrl(kyc.vendor_inquiry_url);

    appendRow(card, 'KYC 状态', function (valueEl) {
      if (matchedPortal) {
        valueEl.appendChild(badge('检测到门户验证', 'danger'));
        const portalExp = document.createElement('div');
        portalExp.textContent = '当前页面存在门户验证横幅（portal.anthropic.com），/kyc_status 接口本身返回：' + statusInfo.label + '。';
        valueEl.appendChild(portalExp);
      } else {
        valueEl.appendChild(badge(statusInfo.label, statusInfo.tone));
        const exp = document.createElement('div');
        exp.textContent = statusInfo.explanation;
        valueEl.appendChild(exp);
      }
    });

    appendRow(card, '验证链接', function (valueEl) {
      if (matchedPortal && matchedPortal.url !== urlInfo.url) {
        const portalInfo = C.classifyInquiryUrl(matchedPortal.url);
        valueEl.appendChild(badge(portalInfo.label + '（页面横幅）', portalInfo.tone));
        const pExp = document.createElement('div');
        pExp.textContent = portalInfo.explanation;
        valueEl.appendChild(pExp);
        appendUrlBlock(valueEl, matchedPortal.url);
      }

      if (urlInfo.url) {
        valueEl.appendChild(badge(urlInfo.label, urlInfo.tone));
        const exp = document.createElement('div');
        exp.textContent = urlInfo.explanation;
        valueEl.appendChild(exp);
        appendUrlBlock(valueEl, urlInfo.url);
      } else if (!matchedPortal) {
        valueEl.appendChild(badge(urlInfo.label, urlInfo.tone));
        const exp = document.createElement('div');
        exp.textContent = urlInfo.explanation;
        valueEl.appendChild(exp);
      }
    });

    appendRow(card, 'check_kind', function (valueEl) {
      valueEl.textContent = kyc.check_kind == null || kyc.check_kind === '' ? '—' : String(kyc.check_kind);
    });

    appendRow(card, '创建时间', function (valueEl) { valueEl.textContent = formatTime(kyc.created_at); });
    appendRow(card, '更新时间', function (valueEl) { valueEl.textContent = formatTime(kyc.updated_at); });
    appendRow(card, '完成时间', function (valueEl) { valueEl.textContent = formatTime(kyc.completed_at); });

    if ((urlInfo.warning && urlInfo.kind === 'portal') || matchedPortal) {
      const box = document.createElement('div');
      box.className = 'warning-box';
      box.textContent = '注意：检测到门户 KYC（portal.anthropic.com）。公开教程称这类验证有封号风险，建议谨慎处理。';
      card.appendChild(box);
    }

    els.results.appendChild(card);
  });
}

function appendRow(card, label, fillValue) {
  const row = document.createElement('div');
  row.className = 'row';
  const labelEl = document.createElement('div');
  labelEl.className = 'label';
  labelEl.textContent = label;
  const valueEl = document.createElement('div');
  valueEl.className = 'value';
  fillValue(valueEl);
  row.appendChild(labelEl);
  row.appendChild(valueEl);
  card.appendChild(row);
}

async function runCheck() {
  hidePanels();
  els.refreshBtn.hidden = false;
  els.refreshBtn.disabled = true;
  lastPayload = null;
  setStatus('正在检查当前标签页…');

  try {
    const tab = await getActiveTab();
    if (!isClaudeTab(tab)) {
      setStatus('当前标签页不是 claude.ai');
      els.openPanel.hidden = false;
      els.refreshBtn.disabled = false;
      return;
    }

    setStatus('正在从当前 claude.ai 页面查询…');
    const results = await Promise.all([
      queryViaActiveTab(tab),
      readClaudeCookies(tab)
    ]);
    const payload = results[0];
    const cookieInfo = results[1];
    if (!payload || payload.ok === false) {
      showError(explainQueryError(payload));
      setStatus('查询未成功');
      els.refreshBtn.disabled = false;
      lastPayload = payload || { ok: false };
      els.copyBtn.hidden = false;
      return;
    }

    lastPayload = payload;
    els.results.hidden = false;
    renderItems(payload, cookieInfo);
    els.copyBtn.hidden = false;
    const count = (payload.items || []).length;
    setStatus('已查询 ' + count + ' 个组织');
  } catch (err) {
    showError(err && err.message ? err.message : String(err));
    setStatus('查询出错');
  } finally {
    els.refreshBtn.disabled = false;
  }
}

async function copyResult() {
  if (!lastPayload) return;
  const text = JSON.stringify(lastPayload, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    const old = els.copyBtn.textContent;
    els.copyBtn.textContent = '已复制';
    setTimeout(function () {
      els.copyBtn.textContent = old;
    }, 1500);
  } catch (e) {
    showError('复制失败，请手动选择结果。');
  }
}

function formatPersonaSource(source) {
  if (source === 'url') return '请求 URL';
  if (source === 'verify_url') return '验证页 URL';
  if (source === 'verify_code') return '验证页短码';
  if (source === 'portal_api') return '门户接口';
  if (source === 'portal_open') return '新标签页跳转';
  if (source === 'portal_link') return '门户页链接';
  if (source === 'portal_iframe') return '门户页 iframe';
  if (source === 'json') return '响应 JSON';
  if (source === 'body') return '响应文本';
  return source || '未知';
}

function renderPersonaPanel(history) {
  if (!els.personaPanel) return;
  const list = Array.isArray(history) ? history : [];
  if (!list.length) {
    els.personaPanel.hidden = true;
    els.personaPanel.replaceChildren();
    return;
  }

  const latest = list[0];
  els.personaPanel.replaceChildren();
  els.personaPanel.hidden = false;

  const card = document.createElement('article');
  card.className = 'card persona-card';

  const headerRow = document.createElement('div');
  headerRow.className = 'card-header-row';
  const title = document.createElement('h2');
  title.textContent = '已捕获 Persona KYC 链接';
  headerRow.appendChild(title);

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'btn-mini';
  clearBtn.textContent = '清空记录';
  clearBtn.addEventListener('click', function () {
    chrome.runtime.sendMessage({ type: 'CLEAR_PERSONA_KYC' }, function () {
      renderPersonaPanel([]);
    });
  });
  headerRow.appendChild(clearBtn);
  card.appendChild(headerRow);

  appendRow(card, '状态', function (valueEl) {
    const row = document.createElement('div');
    row.className = 'inline-copy';
    row.appendChild(badge(latest.copied ? '已自动写入剪贴板' : '已提取（可点击复制）', latest.copied ? 'ok' : 'warn'));
    const meta = document.createElement('span');
    meta.className = 'meta-inline';
    meta.textContent = '来源：' + formatPersonaSource(latest.source);
    row.appendChild(meta);
    valueEl.appendChild(row);
  });

  const idLabel = latest.inquiryId ? 'Inquiry ID' : '验证短码';
  const idValue = latest.inquiryId || latest.code || '';
  appendRow(card, idLabel, function (valueEl) {
    const row = document.createElement('div');
    row.className = 'inline-copy';
    const code = document.createElement('code');
    code.className = 'mono';
    code.textContent = idValue || '—';
    row.appendChild(code);
    if (idValue) {
      row.appendChild(createCopyButton(idValue, latest.inquiryId ? '复制 ID' : '复制短码'));
    }
    valueEl.appendChild(row);
  });

  appendRow(card, 'KYC 链接', function (valueEl) {
    if (latest.kycUrl) {
      appendUrlBlock(valueEl, latest.kycUrl);
    } else {
      valueEl.textContent = '—';
    }
  });

  appendRow(card, '捕获时间', function (valueEl) {
    valueEl.textContent = formatTime(latest.capturedAt);
  });

  if (list.length > 1) {
    const details = document.createElement('details');
    details.className = 'fp-details';
    const summary = document.createElement('summary');
    summary.className = 'fp-summary';
    summary.textContent = '更早的捕获记录（' + (list.length - 1) + ' 条）';
    details.appendChild(summary);

    list.slice(1).forEach(function (item) {
      const box = document.createElement('div');
      box.className = 'persona-history-item';

      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = formatTime(item.capturedAt) + ' · ' + formatPersonaSource(item.source);
      box.appendChild(meta);

      if (item.kycUrl) {
        appendUrlBlock(box, item.kycUrl);
      }
      details.appendChild(box);
    });
    card.appendChild(details);
  }

  els.personaPanel.appendChild(card);
}

async function loadPersonaCaptures() {
  if (!chrome.storage || !chrome.storage.local) return;
  try {
    const stored = await chrome.storage.local.get(['personaKycHistory']);
    renderPersonaPanel(stored.personaKycHistory || []);
  } catch (e) {
    // ignore storage read errors
  }
}

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener(function (changes, areaName) {
    if (areaName === 'local' && changes.personaKycHistory) {
      renderPersonaPanel(changes.personaKycHistory.newValue || []);
    }
  });
}

if (chrome.action && chrome.action.setBadgeText) {
  chrome.action.setBadgeText({ text: '' }).catch(function () {});
}

els.openBtn.addEventListener('click', function () {
  chrome.tabs.create({ url: CLAUDE_HOME });
});
els.refreshBtn.addEventListener('click', runCheck);
els.copyBtn.addEventListener('click', copyResult);

loadPersonaCaptures();
runCheck();
