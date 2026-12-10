/* ============================================================
 * 纬坤寰宸进销平台 — 主程序
 * 基于本地版源文件构建，原始数据完整保留。
 * 数据通过后端 API 读写，按账号隔离；支持异地登录。
 * ============================================================ */
(function () {
  'use strict';

  var state = {
    data: null,
    page: 'dash',
    user: null
  };

  /* ---------- 试用模式（URL 带 trial=1）：免登录，数据仅存本机浏览器，不读写云端 ---------- */
  var TRIAL = /(?:^|[?&])trial=1(?:&|$)/.test(window.location.search || '');
  var TRIAL_KEY = 'wk_trial_data_v1';

  /* 唯一经营主体：途径企业字段已移除，合同供方、磅单抬头、内部渠道一律固定为本公司 */
  var ISSUER = '宁夏纬坤寰宸工贸有限公司';

  /* ---------- 本地/预览地址识别 ----------
   * WorkBuddy 登录（OAuth）只在「应用发布后的网址」可用；本地预览点击会被平台拦截，
   * 因此本地一律走测试模式，避免进不去页面。 */
  /* ---------------- 登录环境判定（唯一事实来源） ----------------
     平台 OAuth 网关的准入条件是「callback_url 必须指向已发布应用的 https 域名」，
     本地地址会被网关直接 400，并把整页接管成错误页（用户无法返回应用）。
     所以「能否发起 WorkBuddy 授权」只能由「当前域名是否等于发布域名」决定。

     历史教训（两次错误都在这里）：
       1. 早期按「地址像不像内网」一刀切禁用 → localhost 明明可用却点不动；
       2. 之后改成按「浏览器有没有 WebCrypto」判定 → localhost 满足能力但不满足
          平台白名单，点击后整页跳到平台 400 页，app 直接消失。
     结论：能力只决定"技术上能不能"，白名单才决定"平台让不让"。
     二者都必须满足，且判断只在这里做一次，其它地方一律读 LOGIN_ENV。 */
  function resolveLoginEnv() {
    var cfg = window.WB_CLOUD_CONFIG || {};
    var loc = window.location || {};
    var host = String(loc.hostname || '').toLowerCase();
    var protocol = String(loc.protocol || '').toLowerCase().replace(/:$/, '') || '';

    /* 发布域名从云配置推导，不写死在代码里；配置改了这里自动跟随 */
    var publishedHost = '';
    try {
      var raw = cfg.shareUrl || cfg.endpoint || '';
      publishedHost = raw ? String(new URL(raw).hostname).toLowerCase() : '';
    } catch (e) { publishedHost = ''; }

    var isLocalAddress = !host || protocol === 'file'
      || host === 'localhost' || host === '0.0.0.0' || host === '[::1]' || host === '::1'
      || /^127\./.test(host) || /\.local$/.test(host)
      || /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);

    var env = {
      host: host,
      protocol: protocol,
      publishedHost: publishedHost,
      isLocalAddress: isLocalAddress,
      canOAuth: false,
      /* published=可授权 / local=本地内网地址 / foreign=非发布域名 / insecure=协议或能力不足 */
      kind: 'blocked',
      reason: ''
    };

    if (!publishedHost) {
      env.reason = '未读取到发布地址，无法发起 WorkBuddy 授权。';
      return env;
    }
    if (host !== publishedHost) {
      env.kind = isLocalAddress ? 'local' : 'foreign';
      env.reason = isLocalAddress
        ? '当前是本地/内网地址，WorkBuddy 授权只支持已发布网址。'
        : '当前网址不是发布网址，WorkBuddy 授权只支持已发布网址。';
      return env;
    }
    if (protocol !== 'https') {
      env.kind = 'insecure';
      env.reason = 'WorkBuddy 授权需要 https 发布网址。';
      return env;
    }
    /* 白名单通过后再看能力：PKCE 依赖 WebCrypto，缺了就算平台放行也换不到会话 */
    if (!window.isSecureContext || !(window.crypto && window.crypto.subtle)) {
      env.kind = 'insecure';
      env.reason = '当前浏览器不支持安全授权（缺少 WebCrypto）。';
      return env;
    }

    env.canOAuth = true;
    env.kind = 'published';
    return env;
  }

  /* 启动时算一次即可：地址不会中途变化，避免每次点击都解析配置 */
  var LOGIN_ENV = resolveLoginEnv();
  /* 沿用旧名，但值由同一判定派生，杜绝出现第二套口径 */
  var LOCAL_PREVIEW = LOGIN_ENV.isLocalAddress;
  /* 合并版：本地账号会话。
     - 本地地址不再强制进入试用模式，改为先校验登录态，未登录显示登录页；
     - 本地账号登录后走 /api/data 本地通道，数据落盘 data/appdata.json，
       与云端通道（WorkBuddy / 手机验证码）并存且互不覆盖。 */
  var LOCAL_SESSION = null;
  function isLocalMode() { return !!(LOCAL_SESSION && !cloudSession); }

  function publishedUrl() {
    var cfg = window.WB_CLOUD_CONFIG || {};
    if (cfg.shareUrl) return cfg.shareUrl;
    var base = (cfg.endpoint || '') + '/';
    var m = /(?:^|[?&])sharecode=([^&#]+)/.exec(window.location.search || '');
    return m ? base + '?sharecode=' + encodeURIComponent(m[1]) : base;
  }

  /* ---------------- 云端服务（独立应用：纬坤进销） ---------------- */
  var CLOUD_TABLE = 'wk_state';
  var cloud = null;
  var cloudSession = null;
  var cloudRowId = null;
  var CLOUD_READY = false;
  var pendingOtp = null;
  var smsLeft = 0;
  var smsTimer = null;

  function initCloud() {
    if (typeof window.WorkBuddyCloud !== 'object' || !window.WorkBuddyCloud.createWorkBuddyCloud) return null;
    var cfg = window.WB_CLOUD_CONFIG || {};
    if (!cfg.endpoint || !cfg.publishableKey) return null;
    return window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: cfg.endpoint,
      oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
      publishableKey: cfg.publishableKey
    });
  }
  function showCloudLoading(text) {
    var m = $('cloudLoading'); if (m) m.style.display = 'flex';
    var t = $('cloudLoadingText'); if (t && text) t.textContent = text;
  }
  function hideCloudLoading() { var m = $('cloudLoading'); if (m) m.style.display = 'none'; }

  /* ---------------- 工具函数 ---------------- */
  function $(id) { return document.getElementById(id); }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function money(v) {
    var n = num(v);
    return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function qty(v) {
    var n = num(v);
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function uid(prefix) { return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, error) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (error ? ' error' : '');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.className = 'toast'; }, 2600);
  }
  function confirmBox(msg) { return window.confirm(msg); }
  /* ---------------- 数据层（服务端 API） ---------------- */
  function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }

  function api(pathname, options) {
    // 发布平台要求每个请求携带 sharecode；从当前页面 URL 继承，本地访问无此参数时保持原样
    var sc = '';
    try {
      var m = /(?:^|[?&])sharecode=([^&#]+)/.exec(window.location.search || '');
      if (m) sc = encodeURIComponent(m[1]);
    } catch (e) { sc = ''; }
    var url = pathname;
    if (sc) url += (pathname.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + sc;
    return fetch(url, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, options || {}))
      .then(function (r) { return r.json().catch(function () { return {}; }); });
  }
  // 供合同模块（ContractKit）拼接带 sharecode 的接口地址
  window.CK_API = function (pathname) {
    var sc = '';
    try {
      var m = /(?:^|[?&])sharecode=([^&#]+)/.exec(window.location.search || '');
      if (m) sc = 'sharecode=' + encodeURIComponent(m[1]);
    } catch (e) { sc = ''; }
    if (!sc) return pathname;
    return pathname + (pathname.indexOf('?') >= 0 ? '&' : '?') + sc;
  };

  function initialData() {
    var d = deepClone(window.ORIGINAL_DB);
    d.products = window.deriveProducts(d.records);
    // 试用模式：附带两份示例合同，便于体验「合同制作 → 销售联动」
    if (TRIAL && !d.contracts) {
      d.contracts = [
        {
          id: 'ct-demo-1', no: 'WKHC-SF-20261120-01', date: '2026-11-20',
          supplier: ISSUER, party: '安阳华鑫冶金耐材有限公司',
          product: '硅铁', spec: '硅粉', gran: '0-3', qty: 70, price: 4600, amount: 322000,
          tags: '硅粉,0-3,华鑫', goods: '硅粉 0-3，吨袋包装', note: '试用示例合同'
        },
        {
          id: 'ct-demo-2', no: 'WKHC-SF-20261119-02', date: '2026-11-19',
          supplier: ISSUER, party: '济宁市弘新铸造材料有限公司',
          product: '硅铁', spec: '硅粒', gran: '3-10', qty: 35, price: 6200, amount: 217000,
          tags: '硅粒,3-10,济宁', goods: '硅粒 3-10，含运输', note: '试用示例合同'
        }
      ];
    }
    return normalize(d);
  }

  function normalize(d) {
    d = d || state.data;
    if (!d.clients) d.clients = [];
    if (!d.records) d.records = [];
    if (!d.invoices) d.invoices = [];
    if (!d.contracts) d.contracts = [];
    /* 银行流水已完整下线：数据里的历史字段一并清除，避免 JSON 备份继续携带 */
    if (d.bankflows !== undefined) delete d.bankflows;
    /* 产品口径迁移：产品名称 → 规格、规格 → 粒度（幂等，只搬一次） */
    if (window.ProductTaxonomy) {
      window.ProductTaxonomy.migrate(d);
      /* 历史备份/导入中的连字符名称统一改写为斜杠写法，显示与导出口径一致 */
      if (window.ProductTaxonomy.normalizeName) {
        ['records', 'contracts', 'invoices', 'products'].forEach(function (key) {
          (d[key] || []).forEach(function (o) {
            if (o && typeof o.name === 'string') o.name = window.ProductTaxonomy.normalizeName(o.name);
          });
        });
      }
    }
    if (!d.products) d.products = window.deriveProducts(d.records);
    // 旧版本数据兼容：补齐文件归档与开票字段，不改动任何已有值
    (d.records || []).forEach(function (r) {
      if (!r.docs || typeof r.docs !== 'object') r.docs = {};
      if (!Array.isArray(r.docs.contract)) r.docs.contract = [];
      if (!Array.isArray(r.docs.invoice)) r.docs.invoice = [];
      if (r.invoiced === undefined || r.invoiced === null || r.invoiced === '') r.invoiced = 0;
    });
    // 合同模块：模板清单与编号规则兜底（仅补默认值，不改动任何历史数据）
    if (window.ContractKit) {
      if (window.ContractKit.Template) window.ContractKit.Template.ensure(d);
      if (window.ContractKit.Numbering) window.ContractKit.Numbering.ensure(d);
    }
    return d;
  }

  /* 从云端读取账目（RLS 保证只返回本人数据） */
  function loadData() {
    if (TRIAL) {
      try {
        var raw = localStorage.getItem(TRIAL_KEY);
        state.data = raw ? normalize(JSON.parse(raw)) : initialData();
      } catch (e) { state.data = initialData(); }
      return Promise.resolve(state.data);
    }
    /* 本地账号：读取服务端本地账套（data/appdata.json，按账号隔离） */
    if (isLocalMode()) {
      showCloudLoading('正在载入账套…');
      return api('/api/data', { method: 'GET' }).then(function (res) {
        hideCloudLoading();
        if (!res || !res.ok) throw new Error((res && res.error) || '读取失败');
        if (res.data && Array.isArray(res.data.records)) {
          state.data = normalize(res.data);
        } else {
          state.data = normalize(initialData());
        }
        var st = $('saveStatus');
        if (st) st.textContent = '✓ 账套已载入 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        return state.data;
      }).catch(function (e) {
        hideCloudLoading();
        var st = $('saveStatus'); if (st) st.textContent = '✗ 账套读取失败';
        toast('账套读取失败：' + ((e && e.message) || '未知错误'), true);
        state.data = normalize(initialData());
        return state.data;
      });
    }
    if (!CLOUD_READY || !cloudSession) {
      state.data = initialData();
      return Promise.resolve(state.data);
    }
    showCloudLoading('正在载入云端数据…');
    return cloud.database.from(CLOUD_TABLE).select('*').order('updated_at', { ascending: false }).limit(1)
      .then(function (res) {
        hideCloudLoading();
        if (res.error) throw res.error;
        var rows = res.data || [];
        if (rows.length && rows[0].payload && Array.isArray(rows[0].payload.records)) {
          cloudRowId = rows[0].id;
          state.data = normalize(rows[0].payload);
          // 读取成功后也显示同步状态，避免只看不改时状态栏空白、误以为"同步消失"
          var st = $('saveStatus');
          if (st) st.textContent = '✓ 已同步云端 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        } else {
          // 首次登录：云端为空，用种子数据初始化并写入云端
          cloudRowId = null;
          state.data = initialData();
          return saveData(true);
        }
        return state.data;
      })
      .catch(function (e) {
        hideCloudLoading();
        $('saveStatus').textContent = '✗ 云端读取失败';
        toast('云端数据读取失败：' + ((e && e.message) || '未知错误'), true);
        state.data = initialData();
        return state.data;
      });
  }

  /* 整份数据写回云端（insert 或 update，按 owner 隔离） */
  function saveData(silent) {
    if (!state.data) return Promise.resolve(false);
    if (TRIAL) {
      try {
        localStorage.setItem(TRIAL_KEY, JSON.stringify(normalize(state.data)));
        var st = $('saveStatus'); if (st) st.textContent = '✓ 试用数据已存本机 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        if (!silent) toast('试用数据已保存到本机浏览器');
        return Promise.resolve(true);
      } catch (e) {
        if (!silent) toast('本机保存失败（浏览器可能禁用了存储）', true);
        return Promise.resolve(false);
      }
    }
    /* 本地账号：写回服务端账套 */
    if (isLocalMode()) {
      var localPayload = normalize(state.data);
      localPayload.savedAt = new Date().toISOString();
      return api('/api/data', { method: 'POST', body: JSON.stringify(localPayload) }).then(function (res) {
        var st = $('saveStatus');
        if (res && res.ok) {
          if (st) st.textContent = '✓ 已保存 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
          if (!silent) toast('已保存');
          return true;
        }
        if (st) st.textContent = '✗ 保存失败';
        if (!silent) toast('保存失败：' + ((res && res.error) || '未知错误'), true);
        return false;
      }).catch(function () {
        if (!silent) toast('保存请求失败', true);
        return false;
      });
    }
    if (!CLOUD_READY || !cloudSession) {
      if (!silent) toast('云端未连接，无法保存', true);
      return Promise.resolve(false);
    }
    var payload = normalize(state.data);
    payload.savedAt = new Date().toISOString();
    var req = cloud.database.from(CLOUD_TABLE);
    var op = cloudRowId
      ? req.update({ payload: payload, updated_at: new Date().toISOString() }).eq('id', cloudRowId).select()
      : req.insert({ payload: payload, updated_at: new Date().toISOString() }).select();
    return op.then(function (res) {
      if (res.error) throw res.error;
      var rows = res.data || [];
      if (rows.length) cloudRowId = rows[0].id;
      $('saveStatus').textContent = '✓ 已同步云端 ' + new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
      if (!silent) toast('数据已保存到云端');
      return true;
    }).catch(function (e) {
      $('saveStatus').textContent = '✗ 云端保存失败';
      toast('云端保存失败：' + ((e && e.message) || '网络异常'), true);
      return false;
    });
  }

  function updateUserBadge() {
    var u = state.user;
    if (!u) return;
    var badge = $('userBadge');
    if (!badge) return;
    badge.style.display = 'inline-flex';
    badge.className = 'user-badge';
    var nm = u.displayName || u.phone || u.name || u.email || '云端用户';
    badge.innerHTML = '<span class="ew-avatar"><img src="assets/brand/logo-tile.png" alt=""></span>' + esc(nm);
    var lg = $('btnLogout'); if (lg) lg.style.display = 'inline-block';
  }

  /* ---------------- 云端登录 ---------------- */
  function setLoginErr(msg) {
    var a = $('loginError'), b = $('loginErrorWb'), c = $('loginErrorAcc');
    if (a) a.textContent = msg || '';
    if (b) b.textContent = msg || '';
    if (c) c.textContent = msg || '';
  }
  function switchLoginTab(which) {
    var panes = { account: $('loginPaneAccount'), phone: $('loginPanePhone'), wb: $('loginPaneWb') };
    var tabs = { account: $('tabAccount'), phone: $('tabPhone'), wb: $('tabWb') };
    if (!panes[which]) which = 'account';
    Object.keys(panes).forEach(function (k) {
      if (panes[k]) panes[k].style.display = (k === which) ? 'block' : 'none';
      if (tabs[k]) tabs[k].className = (k === which) ? 'active' : '';
    });
    setLoginErr('');
  }
  function onPhoneInput() { setLoginErr(''); }
  function startSmsCountdown() {
    smsLeft = 60;
    var btn = $('btnSendCode');
    if (btn) btn.disabled = true;
    clearInterval(smsTimer);
    smsTimer = setInterval(function () {
      smsLeft--;
      var b = $('btnSendCode');
      if (b) b.textContent = smsLeft > 0 ? (smsLeft + 's 后重发') : '获取验证码';
      if (smsLeft <= 0) { clearInterval(smsTimer); if (b) b.disabled = false; }
    }, 1000);
  }
  function sendPhoneCode() {
    setLoginErr('');
    if (!cloud) cloud = initCloud();
    if (!cloud) { setLoginErr('云端组件未加载，请刷新重试'); return; }
    var phone = (($('loginPhone') || {}).value || '').trim();
    if (!/^1\d{10}$/.test(phone)) { setLoginErr('请输入正确的 11 位手机号'); return; }
    if (smsLeft > 0) return;
    var btn = $('btnSendCode'); if (btn) btn.disabled = true;
    cloud.auth.sendOtp({ phone: phone }).then(function (sent) {
      if (sent.error) { setLoginErr(sent.error.message || '验证码发送失败'); if (btn) btn.disabled = false; return; }
      pendingOtp = { phone: phone, verificationId: sent.data.verificationId, isExistingUser: sent.data.isExistingUser };
      startSmsCountdown();
      var c = $('loginCode'); if (c) c.focus();
      toast('验证码已发送');
    }).catch(function () { setLoginErr('验证码发送失败，请检查网络'); if (btn) btn.disabled = false; });
  }
  function submitPhoneLogin() {
    setLoginErr('');
    if (!cloud) cloud = initCloud();
    if (!cloud) { setLoginErr('云端组件未加载，请刷新重试'); return; }
    var phone = (($('loginPhone') || {}).value || '').trim();
    var code = (($('loginCode') || {}).value || '').trim();
    if (!/^1\d{10}$/.test(phone)) { setLoginErr('请输入正确的 11 位手机号'); return; }
    if (!pendingOtp || pendingOtp.phone !== phone) { setLoginErr('请先获取该手机号的验证码'); return; }
    if (!code) { setLoginErr('请输入收到的验证码'); return; }
    var btn = $('loginBtn'); if (btn) btn.disabled = true;
    showCloudLoading('正在登录…');
    cloud.auth.verifyOtp({
      phone: pendingOtp.phone,
      verificationId: pendingOtp.verificationId,
      isExistingUser: pendingOtp.isExistingUser,
      token: code
    }).then(function (done) {
      if (done.error) { hideCloudLoading(); setLoginErr(done.error.message || '验证码错误或已过期'); if (btn) btn.disabled = false; return; }
      if (!done.data) { hideCloudLoading(); setLoginErr('登录未完成，请重试'); if (btn) btn.disabled = false; return; }
      pendingOtp = null;
      return enterApp(done.data);
    }).catch(function () {
      hideCloudLoading(); setLoginErr('登录失败，请重试'); if (btn) btn.disabled = false;
    });
  }
  /* 跳转前的最后一道闸：复核 SDK 生成的中继地址。
     正常形态是 https://www.workbuddy.cn/.../oauth/authorize?...callback_url=<发布域名>/...
     如果回调被改写成别的主机（配置漂移、反向代理改写），平台会返回 400 错误页并把
     整页接管，用户回不到应用。这里宁可中止，也不要把人送出应用。 */
  function isSafeOAuthUrl(url) {
    try {
      var u = new URL(url);
      if (!/(^|\.)workbuddy\.cn$/i.test(u.hostname)) return false;
      var cb = u.searchParams.get('callback_url') || u.searchParams.get('redirect_uri');
      if (!cb) return true; /* SDK 未带回调参数时，交由域名闸门兜底 */
      return new URL(cb).hostname.toLowerCase() === LOGIN_ENV.publishedHost;
    } catch (e) { return false; }
  }

  function doWorkBuddyLogin() {
    setLoginErr('');
    /* 闸门一：非发布域名一律不发起。
       平台网关只受理已发布应用的 https 回调，本地地址必然 400；
       "先跳过去看看"的代价是整个应用被错误页替换，所以必须在这里拦住。 */
    if (!LOGIN_ENV.canOAuth) {
      setLoginErr(LOGIN_ENV.reason + '请改用「账号登录」，或打开 ' + publishedUrl() + ' 用 WorkBuddy 登录。');
      return;
    }
    if (!cloud) cloud = initCloud();
    if (!cloud) { setLoginErr('云端组件未加载，请刷新重试'); return; }

    var btn = $('btnWbLogin');
    if (btn) btn.disabled = true;
    var back = new URL(location.href);
    back.pathname = '/';
    ['code', 'state', 'provider'].forEach(function (k) { back.searchParams.delete(k); });

    cloud.auth.signInWithOAuth({ provider: 'workbuddy', redirectTo: back.toString() }).then(function (r) {
      if (r && r.error) {
        setLoginErr(r.error.message || '登录失败');
        if (btn) btn.disabled = false;
        return;
      }
      var url = (r && r.data && r.data.url) || '';
      /* 闸门二：地址异常就中止，不给用户留一个白页 */
      if (!isSafeOAuthUrl(url)) {
        setLoginErr('授权地址校验未通过，已中止跳转。请改用「账号登录」，或稍后重试。');
        if (btn) btn.disabled = false;
        console.error('[WorkBuddy 登录] 中继地址未通过校验：', url);
        return;
      }
      location.assign(url);
    }).catch(function (e) {
      setLoginErr('登录失败，请重试');
      if (btn) btn.disabled = false;
      console.error('[WorkBuddy 登录] 发起授权异常：', e);
    });
  }
  /* ---------------- 本地账号登录（合并版） ---------------- */
  function submitAccountLogin() {
    var acc = $('loginAccount'), pwd = $('loginPassword');
    var username = (acc && acc.value || '').trim();
    var password = (pwd && pwd.value) || '';
    var btn = $('btnAccLogin');
    if (!username) { setLoginErr('请输入账号'); if (acc) acc.focus(); return; }
    if (!password) { setLoginErr('请输入密码'); if (pwd) pwd.focus(); return; }
    setLoginErr('');
    if (btn) { btn.disabled = true; btn.textContent = '登录中…'; }
    function done() { if (btn) { btn.disabled = false; btn.textContent = '登 录'; } }
    fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: username, password: password })
    }).then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (res) {
        done();
        if (!res || !res.ok) { setLoginErr((res && res.error) || '账号或密码错误'); return; }
        enterLocalSession(res.user);
      })
      .catch(function () {
        done();
        setLoginErr('登录请求失败，请确认服务已启动');
      });
  }

  function enterLocalSession(user) {
    LOCAL_SESSION = user || { displayName: '本地用户' };
    state.user = LOCAL_SESSION;
    hideCloudLoading();
    $('loginScreen').style.display = 'none';
    $('appRoot').style.display = 'flex';
    updateUserBadge();
    return loadData().then(function () {
      navigate('dash');
      toast('登录成功，账套已载入');
    });
  }

  function enterApp(session) {
    cloudSession = session;
    CLOUD_READY = true;
    state.user = (session && session.user) || {};
    $('loginScreen').style.display = 'none';
    $('appRoot').style.display = 'flex';
    updateUserBadge();
    return loadData().then(function () {
      hideCloudLoading();
      navigate('dash');
      toast('登录成功，云端数据已就绪');
    });
  }
  function doLogout() {
    if (TRIAL) { exitTrialMode(); return; }
    if (isLocalMode()) {
      try { fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch (e) {}
      LOCAL_SESSION = null;
      location.reload();
      return;
    }
    if (cloud && cloud.auth && cloud.auth.signOut) cloud.auth.signOut().catch(function () {});
    cloudSession = null; CLOUD_READY = false; cloudRowId = null;
    location.reload();
  }

  function openPasswordForm() {
    $('pwd-old').value = ''; $('pwd-new').value = ''; $('pwd-new2').value = ''; $('pwd-error').textContent = '';
    showModal('passwordMask');
  }

  function savePassword() {
    var a = $('pwd-new').value, b = $('pwd-new2').value;
    if (a !== b) { $('pwd-error').textContent = '两次输入的新密码不一致'; return; }
    api('/api/account/password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword: $('pwd-old').value, newPassword: a })
    }).then(function (res) {
      if (!res.ok) { $('pwd-error').textContent = res.error || '修改失败'; return; }
      closeModal('passwordMask'); toast('密码已修改');
    });
  }

  /* ---------------- 业务计算 ---------------- */
  function recAmount(r) {
    var aq = (r.actualQty === '' || r.actualQty == null) ? num(r.qty) : num(r.actualQty);
    return aq * num(r.price);
  }
  function recQty(r) {
    return (r.actualQty === '' || r.actualQty == null) ? num(r.qty) : num(r.actualQty);
  }
  function payStatus(r) {
    var diff = recAmount(r) - num(r.paid);
    if (Math.abs(diff) < 0.01) return '已结清';
    if (num(r.paid) > 0) return '部分结清';
    return '未结清';
  }
  function invStatus(r) {
    var diff = num(r.paid) - num(r.invoiced);
    if (diff <= 0) return '已开票';
    if (num(r.invoiced) > 0) return '部分开票';
    return '未开票';
  }

  /* 已出数量取值顺序：手填值 → 该合同下磅单「结算重量」汇总 → 实际吨位 → 0。
     磅单与单据通过 contractId（或合同编号）关联，与「合同履约」口径一致；
     历史单据没有磅单时，用实际吨位兜底，避免已发运的单据显示「未出库」。 */
  function recShipped(r) {
    if (!r) return 0;
    if (r.shippedQty !== '' && r.shippedQty !== undefined && r.shippedQty !== null) return num(r.shippedQty);
    var total = 0;
    (state.data.contracts || []).forEach(function (w) {
      if (w.docType !== 'weigh') return;
      var same = (r.contractId && w.contractId === r.contractId) || (r.contract && w.no === r.contract);
      if (!same) return;
      total += num(w.actualWeight || w.net);
    });
    if (total > 0) return Math.round(total * 1000) / 1000;
    if (r.actualQty !== '' && r.actualQty !== undefined && r.actualQty !== null) return num(r.actualQty);
    return 0;
  }
  /* 未出数量 = 合同吨位 − 已出数量（超发时显示负数，便于发现） */
  function recUnshipped(r) {
    return Math.round((num(r.qty) - recShipped(r)) * 1000) / 1000;
  }
  function shipStatus(r) {
    var left = recUnshipped(r);
    var out = recShipped(r);
    if (left <= 0.0005) return out > 0 ? '已出清' : '未出库';
    if (out > 0) return '部分出库';
    return '未出库';
  }
  function shipTagCls(st) {
    return st === '已出清' ? ['ok', '已出清'] : st === '部分出库' ? ['part', '部分出库'] : ['zero', '未出库'];
  }

  /** 依据原始单据实时计算库存（采购入库 +，销售出库 −） */
  function calcInventory() {
    var map = {};
    state.data.records.forEach(function (r) {
      var key = [r.product || '', r.spec || '', r.gran || ''].join('|');
      if (!map[key]) {
        map[key] = { product: r.product, spec: r.spec || '', gran: r.gran || '', inbound: 0, outbound: 0, inAmount: 0, outAmount: 0, buyPrice: 0, sellPrice: 0 };
      }
      var q = recQty(r), a = recAmount(r);
      if (r.type === '采购') {
        map[key].inbound += q; map[key].inAmount += a;
        if (num(r.price) > map[key].buyPrice) map[key].buyPrice = num(r.price);
      } else {
        map[key].outbound += q; map[key].outAmount += a;
        if (num(r.price) > map[key].sellPrice) map[key].sellPrice = num(r.price);
      }
    });
    // 合并商品档案中的手工商品（即使无单据也显示）
    state.data.products.forEach(function (p) {
      var key = [p.name || '', p.spec || '', p.gran || ''].join('|');
      if (!map[key]) {
        map[key] = { product: p.name, spec: p.spec || '', gran: p.gran || '', inbound: 0, outbound: 0, inAmount: 0, outAmount: 0, buyPrice: num(p.buyPrice), sellPrice: num(p.sellPrice) };
      }
    });
    return Object.keys(map).map(function (k) {
      var m = map[k];
      m.stock = m.inbound - m.outbound;
      return m;
    });
  }

  function getClientsByCategory(cat) {
    return state.data.clients.filter(function (c) { return c.category === cat || c.category === '客户+供应商'; });
  }

  /* ---------------- 导航 ---------------- */
  var PAGE_META = {
    dash: ['经营看板', '采购、销售、库存与资金的一体化经营总览'],
    products: ['商品管理', '商品档案、分类与参考单价维护'],
    purchase: ['采购管理', '采购单据、到货与付款进度管理'],
    sales: ['销售管理', '销售单据、发货与收款进度管理'],
    inventory: ['库存管理', '实时库存数量与资金占用'],
    reports: ['统计报表', '进销存汇总、往来排行与月度明细'],
    clients: ['客户管理', '客户与供应商档案及开票资料'],
    contractMake: ['合同制作', '购销合同录入、原件留存与销售单联动'],
    weigh: ['过磅管理', '出库过磅单录入与合同关联核销'],
    ledger: ['进销台账', '全部采购销售单据统一查询'],
    contract: ['合同履约', '按合同编号汇总发货与回款进度'],
    invoice: ['发票记录', '销项 / 进项发票登记与开票进度'],
    profit: ['利润测算', '按税率与费用率测算经营利润'],
    data: ['数据管理', '备份、导入与原始数据恢复']
  };

  function navigate(page) {
    if (!PAGE_META[page]) return;
    state.page = page;
    document.querySelectorAll('.page').forEach(function (p) { p.classList.remove('active'); });
    var el = $('page-' + page);
    if (el) el.classList.add('active');
    document.querySelectorAll('#nav button').forEach(function (b) { b.classList.toggle('active', b.dataset.page === page); });
    $('pageTitle').textContent = PAGE_META[page][0];
    $('pageSub').textContent = PAGE_META[page][1];
    updateBreadcrumb(page);
    $('sidebar').classList.remove('open');
    renderAll();
    window.scrollTo(0, 0);
  }

  /* 任务栏面包屑：平台 / 业务分组 / 当前页 */
  function updateBreadcrumb(page) {
    var crumb = $('pageCrumb');
    if (!crumb || !PAGE_META[page]) return;
    var grp = '';
    var btns = document.querySelectorAll('#nav button');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].dataset && btns[i].dataset.page === page) { grp = btns[i].dataset.group || ''; break; }
    }
    var sep = '<span class="ew-crumb-sep">/</span>';
    crumb.innerHTML = '<span class="ew-crumb-home">纬坤寰宸进销平台</span>' + sep +
      (grp ? '<span>' + esc(grp) + '</span>' + sep : '') +
      '<span class="ew-crumb-cur">' + esc(PAGE_META[page][0]) + '</span>';
  }

  /* 看板主视觉条：显示当前日期 */
  function updateHeroDate() {
    var el = $('heroToday');
    if (!el) return;
    var d = new Date();
    var wk = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    el.textContent = d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日  星期' + wk;
  }

  function toggleSidebar() { $('sidebar').classList.toggle('open'); }
  function quickAdd() {
    if (state.page === 'sales') openRecordForm('add', '销售');
    else if (state.page === 'purchase') openRecordForm('add', '采购');
    else openRecordForm('add', '采购');
  }

  /* ---------------- 渲染入口 ---------------- */
  function renderAll() {
    var p = state.page;
    if (p === 'dash') { renderDash(); }
    else if (p === 'products') { renderProducts(); }
    else if (p === 'purchase') { renderPurchase(); }
    else if (p === 'sales') { renderSales(); }
    else if (p === 'inventory') { renderInventory(); }
    else if (p === 'reports') { renderReports(); }
    else if (p === 'clients') { renderClients(); }
    else if (p === 'contractMake') { renderContractMake(); }
    else if (p === 'weigh') { renderWeigh(); }
    else if (p === 'ledger') { renderLedger(); }
    else if (p === 'contract') { renderContracts(); }
    else if (p === 'invoice') { renderInvoice(); }
    else if (p === 'profit') { renderProfit(); }
    else if (p === 'data') { renderDataPage(); }
    refreshDatalists();
  }

  /* ---------------- 经营看板 ---------------- */
  function renderDash() {
    var recs = state.data.records;
    var saleAmt = 0, buyAmt = 0, paid = 0, unpaid = 0;
    recs.forEach(function (r) {
      var a = recAmount(r);
      if (r.type === '销售') saleAmt += a; else buyAmt += a;
      paid += num(r.paid);
      unpaid += Math.max(0, a - num(r.paid));
    });
    var gross = saleAmt - buyAmt;
    var inv = calcInventory();
    var stockValue = inv.reduce(function (s, i) { return s + i.stock * i.buyPrice; }, 0);
    $('kpis').innerHTML = [
      kpi('销售总额（含税）', '¥ ' + money(saleAmt), recs.filter(function (r) { return r.type === '销售'; }).length + ' 笔销售单', ''),
      kpi('采购总额（含税）', '¥ ' + money(buyAmt), recs.filter(function (r) { return r.type === '采购'; }).length + ' 笔采购单', 'blue'),
      kpi('销售毛利（含税口径）', '¥ ' + money(gross), '销售额 − 采购额', gross < 0 ? 'red' : ''),
      kpi('待收付款', '¥ ' + money(unpaid), '已收付 ¥' + money(paid), 'amber'),
      kpi('待开票金额', '¥ ' + money(uninvoicedAll(recs)), '已付 − 已开票', 'blue')
    ].join('');

    drawTrendChart($('chartTrend'), recs);
    drawStatusChart($('chartStatus'), recs);
    drawPartyChart($('chartParty'), recs);
    renderShipSummary(recs);
    renderFundSummary(recs);

    // 经营提示
    var alerts = [];
    var low = inv.filter(function (i) { return i.stock < 10 && i.stock > 0; });
    var zero = inv.filter(function (i) { return i.stock <= 0; });
    if (low.length) alerts.push(['warn', '库存偏低：' + low.map(function (i) { return i.product + (i.spec ? '/' + i.spec : '') + ' 仅剩 ' + qty(i.stock) + ' 吨'; }).join('；') + '，建议及时补货。']);
    if (zero.length) alerts.push(['danger', '零/负库存：' + zero.map(function (i) { return i.product + (i.spec ? '/' + i.spec : '') + ' 为 ' + qty(i.stock) + ' 吨，请核查出入库数据。' }).join('；')]);
    var uninv = recs.filter(function (r) { return num(r.invoiced) < num(r.paid); });
    if (uninv.length) alerts.push(['warn', '有 ' + uninv.length + ' 笔单据存在已付款未开票金额，合计 ¥' + money(uninv.reduce(function (s, r) { return s + (num(r.paid) - num(r.invoiced)); }, 0)) + '，请及时开票。']);
    if (!alerts.length) alerts.push(['', '当前经营数据正常，暂无异常提示。']);
    $('alerts').innerHTML = alerts.map(function (a) {
      return '<div class="alert-item"><span class="alert-dot ' + a[0] + '"></span><span>' + esc(a[1]) + '</span></div>';
    }).join('');
  }

  function kpi(label, value, hint, cls) {
    return '<div class="kpi ' + (cls || '') + '"><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + '</div><div class="hint">' + esc(hint) + '</div></div>';
  }
  // 待开票金额 = 已付 − 已开票（逐单取正后汇总）
  function uninvoicedAll(recs) {
    return recs.reduce(function (s, r) { return s + Math.max(0, num(r.paid) - num(r.invoiced)); }, 0);
  }
  // 发货状态概要：按已出/未出、已付/未付汇总（途径企业已下线）
  function renderShipSummary(recs) {
    var el = $('shipSummary'); if (!el) return;
    if (!recs.length) { el.innerHTML = '<div class="mini-item"><div class="ms">暂无单据</div></div>'; return; }
    var qtyAll = 0, outAll = 0, amtAll = 0, paidAll = 0;
    recs.forEach(function (r) {
      qtyAll += num(r.qty); outAll += recShipped(r);
      amtAll += recAmount(r); paidAll += num(r.paid);
    });
    var leftQty = Math.round((qtyAll - outAll) * 1000) / 1000;
    var leftAmt = Math.max(0, amtAll - paidAll);
    var outPct = qtyAll ? Math.min(100, Math.round(outAll / qtyAll * 100)) : 0;
    var payPct = amtAll ? Math.min(100, Math.round(paidAll / amtAll * 100)) : 0;
    el.innerHTML =
      '<div class="mini-item"><div class="mh"><span>已出数量</span><span class="tag-mini">' + outPct + '%</span></div>' +
      '<div class="mv">' + qty(outAll) + ' 吨</div><div class="ms">合同吨位 ' + qty(qtyAll) + ' 吨</div>' +
      '<div class="mini-bar"><i style="width:' + outPct + '%"></i></div></div>' +
      '<div class="mini-item amber"><div class="mh"><span>未出数量</span><span class="tag-mini">' + recs.filter(function (r) { return recUnshipped(r) > 0.0005; }).length + ' 笔待出</span></div>' +
      '<div class="mv">' + qty(leftQty) + ' 吨</div><div class="ms">按合同吨位 − 已出数量</div></div>' +
      '<div class="mini-item"><div class="mh"><span>已付</span><span class="tag-mini">' + payPct + '%</span></div>' +
      '<div class="mv">¥ ' + money(paidAll) + '</div><div class="ms">结算金额 ¥' + money(amtAll) + '</div></div>' +
      '<div class="mini-item ' + (leftAmt > 0 ? 'red' : '') + '"><div class="mh"><span>未付</span></div>' +
      '<div class="mv">¥ ' + money(leftAmt) + '</div><div class="ms">结算金额 − 已付</div></div>';
  }
  // 资金与开票状态：已收/未收、已开票/未开票
  function renderFundSummary(recs) {
    var el = $('fundSummary'); if (!el) return;
    var paid = 0, amount = 0, invoiced = 0, uninvoiced = 0;
    recs.forEach(function (r) {
      var a = recAmount(r); amount += a; paid += num(r.paid); invoiced += num(r.invoiced);
      uninvoiced += Math.max(0, num(r.paid) - num(r.invoiced));
    });
    var unpaid = Math.max(0, amount - paid);
    var items = [
      ['已收付款', '¥ ' + money(paid), amount ? '收款进度 ' + Math.round(paid / amount * 100) + '%' : '—', ''],
      ['待收付款', '¥ ' + money(unpaid), '结算额 ¥' + money(amount), 'amber'],
      ['已开票', '¥ ' + money(invoiced), '按开票登记', 'blue'],
      ['已付未开票', '¥ ' + money(uninvoiced), '已付 − 已开票', 'red']
    ];
    el.innerHTML = items.map(function (it) {
      return '<div class="mini-item ' + it[3] + '"><div class="mh"><span>' + it[0] + '</span></div><div class="mv">' + it[1] + '</div><div class="ms">' + it[2] + '</div></div>';
    }).join('');
  }

  /* ---------------- Canvas 图表 ---------------- */
  function setupCanvas(canvas) {
    if (!canvas) return null;
    var parent = canvas.parentElement;
    var w = parent.clientWidth - 36;
    var dpr = window.devicePixelRatio || 1;
    var h = parseInt(canvas.getAttribute('height'), 10) || 260;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }

  function drawTrendChart(canvas, recs) {
    var c = setupCanvas(canvas); if (!c) return;
    var ctx = c.ctx, w = c.w, h = c.h;
    var months = {};
    recs.forEach(function (r) {
      var m = (r.date || '').slice(0, 7);
      if (!m) return;
      if (!months[m]) months[m] = { sale: 0, buy: 0, paid: 0 };
      if (r.type === '销售') months[m].sale += recAmount(r); else months[m].buy += recAmount(r);
      months[m].paid += num(r.paid);
    });
    var keys = Object.keys(months).sort();
    if (!keys.length) { keys = [today().slice(0, 7)]; months[keys[0]] = { sale: 0, buy: 0, paid: 0 }; }
    var pad = { l: 55, r: 12, t: 16, b: 28 };
    var cw = w - pad.l - pad.r, ch = h - pad.t - pad.b;
    var max = 1;
    keys.forEach(function (k) { max = Math.max(max, months[k].sale, months[k].buy, months[k].paid); });
    max = Math.ceil(max / 10000) * 10000 || 10000;
    // grid
    ctx.strokeStyle = '#e8eee9'; ctx.lineWidth = 1;
    ctx.font = '10px Microsoft YaHei'; ctx.fillStyle = '#9aa892'; ctx.textAlign = 'right';
    for (var i = 0; i <= 4; i++) {
      var y = pad.t + ch - (ch / 4) * i;
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      ctx.fillText((max / 4 * i / 10000).toFixed(0) + '万', pad.l - 7, y + 3);
    }
    var series = [
      { key: 'sale', color: '#40916c', name: '销售' },
      { key: 'buy', color: '#2c6fa8', name: '采购' },
      { key: 'paid', color: '#b9770e', name: '回款' }
    ];
    series.forEach(function (s) {
      ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
      keys.forEach(function (k, idx) {
        var x = pad.l + (keys.length === 1 ? cw / 2 : cw / keys.length * idx);
        var y = pad.t + ch - (months[k][s.key] / max) * ch;
        if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      keys.forEach(function (k, idx) {
        var x = pad.l + (keys.length === 1 ? cw / 2 : cw / keys.length * idx);
        var y = pad.t + ch - (months[k][s.key] / max) * ch;
        ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      });
    });
    // x labels
    ctx.fillStyle = '#66786f'; ctx.textAlign = 'center';
    keys.forEach(function (k, idx) {
      var x = pad.l + (keys.length === 1 ? cw / 2 : cw / keys.length * idx);
      ctx.fillText(k.slice(5) + '月', x, h - 8);
    });
    // legend
    var lx = pad.l + 6;
    series.forEach(function (s) {
      ctx.fillStyle = s.color; ctx.fillRect(lx, 3, 9, 9);
      ctx.fillStyle = '#66786f'; ctx.textAlign = 'left'; ctx.fillText(s.name, lx + 13, 12);
      lx += 58;
    });
  }

  function drawStatusChart(canvas, recs) {
    var c = setupCanvas(canvas); if (!c) return;
    var ctx = c.ctx, w = c.w, h = c.h;
    var counts = { '已结清': 0, '部分结清': 0, '未结清': 0 };
    recs.forEach(function (r) { counts[payStatus(r)]++; });
    var colors = { '已结清': '#40916c', '部分结清': '#b9770e', '未结清': '#c0392b' };
    var total = recs.length || 1;
    var cx = w / 2, cy = h / 2, radius = Math.min(w, h) / 2 - 24;
    if (radius < 20) radius = 20;
    var start = -Math.PI / 2;
    Object.keys(counts).forEach(function (k) {
      var v = counts[k]; if (!v) return;
      var end = start + (v / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = colors[k]; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      start = end;
    });
    ctx.beginPath(); ctx.arc(cx, cy, radius * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = '#fff'; ctx.fill();
    ctx.fillStyle = '#1b4332'; ctx.textAlign = 'center';
    ctx.font = 'bold 20px Microsoft YaHei'; ctx.fillText(String(recs.length), cx, cy + 2);
    ctx.font = '11px Microsoft YaHei'; ctx.fillStyle = '#66786f'; ctx.fillText('单据总数', cx, cy + 20);
    // legend
    var ly = h - 20; var lx = 12;
    Object.keys(counts).forEach(function (k) {
      ctx.fillStyle = colors[k]; ctx.fillRect(lx, ly - 9, 9, 9);
      ctx.fillStyle = '#66786f'; ctx.textAlign = 'left'; ctx.fillText(k + ' ' + counts[k], lx + 13, ly);
      lx += 92;
    });
  }

  function drawPartyChart(canvas, recs) {
    var c = setupCanvas(canvas); if (!c) return;
    var ctx = c.ctx, w = c.w, h = c.h;
    var map = {};
    recs.forEach(function (r) {
      if (!map[r.party]) map[r.party] = 0;
      map[r.party] += recAmount(r);
    });
    var arr = Object.keys(map).map(function (k) { return { name: k, value: map[k] }; }).sort(function (a, b) { return b.value - a.value; }).slice(0, 6);
    if (!arr.length) { ctx.fillStyle = '#9aa892'; ctx.textAlign = 'center'; ctx.fillText('暂无数据', w / 2, h / 2); return; }
    var max = arr[0].value || 1;
    var labelW = Math.min(130, w * 0.35);
    var barX = labelW + 8, barW = w - labelW - 65;
    var rowH = Math.min(38, (h - 16) / arr.length);
    arr.forEach(function (item, i) {
      var y = 10 + i * rowH;
      ctx.fillStyle = '#66786f'; ctx.textAlign = 'right'; ctx.font = '11px Microsoft YaHei';
      var name = item.name.length > 11 ? item.name.slice(0, 10) + '…' : item.name;
      ctx.fillText(name, labelW, y + 15);
      ctx.fillStyle = '#eef3ef'; ctx.fillRect(barX, y + 5, barW, 18);
      ctx.fillStyle = '#40916c'; ctx.fillRect(barX, y + 5, Math.max(2, barW * item.value / max), 18);
      ctx.fillStyle = '#1b4332'; ctx.textAlign = 'left'; ctx.fillText('¥' + (item.value / 10000).toFixed(1) + '万', barX + barW + 4, y + 18);
    });
  }

  /* ---------------- 商品管理 ---------------- */
  function renderProducts() {
    var kw = ($('prod-kw') ? $('prod-kw').value : '').trim().toLowerCase();
    var cat = $('prod-cat') ? $('prod-cat').value : '';
    var cats = {};
    state.data.products.forEach(function (p) { if (p.category) cats[p.category] = 1; });
    if ($('prod-cat')) {
      var cur = $('prod-cat').value;
      $('prod-cat').innerHTML = '<option value="">全部分类</option>' + Object.keys(cats).map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
      $('prod-cat').value = cat || cur;
      cat = $('prod-cat').value;
    }
    var list = state.data.products.filter(function (p) {
      if (cat && p.category !== cat) return false;
      if (kw && (p.name + p.spec + (p.gran || '') + (p.category || '')).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
    $('prodCount').textContent = '共 ' + list.length + ' 种商品';
    if (!list.length) { $('tbl-products').innerHTML = '<div class="empty">暂无商品，点击「新增商品」开始</div>'; return; }
    var invMap = {};
    calcInventory().forEach(function (i) { invMap[[i.product, i.spec, i.gran].join('|')] = i; });
    var html = '<table><thead><tr><th>产品名称</th><th>规格</th><th>粒度</th><th>分类</th><th>单位</th><th>参考采购价</th><th>参考销售价</th><th>当前库存</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (p) {
      var inv = invMap[[p.name, p.spec || '', p.gran || ''].join('|')];
      var stock = inv ? inv.stock : 0;
      html += '<tr>' +
        '<td class="left"><b>' + esc(p.name) + '</b></td>' +
        '<td>' + esc(p.spec || '—') + '</td>' +
        '<td>' + esc(p.gran || '—') + '</td>' +
        '<td>' + esc(p.category || '—') + '</td>' +
        '<td>' + esc(p.unit || '吨') + '</td>' +
        '<td class="num">¥' + money(p.buyPrice) + '</td>' +
        '<td class="num">¥' + money(p.sellPrice) + '</td>' +
        '<td class="num"><span class="tag ' + (stock > 0 ? 'ok' : stock < 0 ? 'unpaid' : 'zero') + '">' + qty(stock) + '</span></td>' +
        '<td><button class="mini-btn" onclick="editProduct(\'' + p.id + '\')">编辑</button>' +
        '<button class="mini-btn del" onclick="delProduct(\'' + p.id + '\')">删除</button></td></tr>';
    });
    html += '</tbody></table>';
    $('tbl-products').innerHTML = html;
  }

  function openProductForm(id) {
    var p = id ? state.data.products.find(function (x) { return x.id === id; }) : null;
    $('productFormTitle').textContent = p ? '编辑商品' : '新增商品';
    $('pf-id2').value = p ? p.id : '';
    $('pf-name').value = p ? p.name : (window.PRODUCT_NAMES[0] || '硅铁');
    $('pf-spec').value = p ? p.spec : '';
    $('pf-gran').value = p ? (p.gran || '') : '';
    $('pf-unit').value = p ? p.unit : '吨';
    $('pf-category').value = p ? (p.category || '') : '';
    $('pf-buyPrice').value = p ? num(p.buyPrice) : 0;
    $('pf-sellPrice').value = p ? num(p.sellPrice) : 0;
    $('pf-note').value = p ? (p.note || '') : '';
    showModal('productMask');
  }
  function editProduct(id) { openProductForm(id); }
  function delProduct(id) {
    if (!confirmBox('确定删除该商品档案吗？（不会删除已有单据）')) return;
    state.data.products = state.data.products.filter(function (x) { return x.id !== id; });
    saveData(true); renderProducts(); toast('商品已删除');
  }
  function saveProductForm() {
    var name = $('pf-name').value.trim();
    if (!name) { toast('请选择产品名称', true); return; }
    if (window.PRODUCT_NAMES.indexOf(name) < 0) { toast('产品名称只能是：' + window.PRODUCT_NAMES.join(' / '), true); return; }
    var id = $('pf-id2').value;
    var obj = {
      id: id || uid('p'), name: name, spec: $('pf-spec').value.trim(), gran: $('pf-gran').value.trim(),
      unit: $('pf-unit').value.trim() || '吨', category: $('pf-category').value.trim(),
      buyPrice: num($('pf-buyPrice').value), sellPrice: num($('pf-sellPrice').value),
      note: $('pf-note').value.trim()
    };
    if (id) {
      var idx = state.data.products.findIndex(function (x) { return x.id === id; });
      if (idx >= 0) state.data.products[idx] = obj;
    } else {
      // 若同名同规格已存在，则更新
      var exist = state.data.products.find(function (x) { return x.name === obj.name && x.spec === obj.spec && (x.gran || '') === obj.gran; });
      if (exist) {
        Object.assign(exist, obj, { id: exist.id });
      } else {
        state.data.products.push(obj);
      }
    }
    closeModal('productMask');
    saveData(true); renderAll(); toast('商品已保存');
  }

  /* ---------------- 单据表单 ---------------- */
  function openRecordForm(mode, type, id) {
    var r = id ? state.data.records.find(function (x) { return x.id === id; }) : null;
    $('formTitle').textContent = r ? '编辑单据' : '新增' + (type || '采购') + '单';
    $('f-id').value = r ? r.id : '';
    $('f-type2').value = r ? r.type : (type || '采购');
    $('f-date').value = r ? r.date : today();
    /* f-no 已下线：历史数据的 no 字段不回填，编辑保存时原样保留。 */
    $('f-contract').value = r ? (r.contract || '') : '';
    $('f-party').value = r ? (r.party || '') : '';
    var defProduct = window.PRODUCT_NAMES[0] || '硅铁';
    var TProd = window.ProductTaxonomy || {};
    var defSpec = TProd.specOptions ? (TProd.specOptions(defProduct)[0] || '') : '';
    $('f-product').value = r ? (r.product || defProduct) : defProduct;
    $('f-spec').value = r ? (r.spec || '') : defSpec;
    $('f-gran').value = r ? (r.gran || '') : '';
    $('f-qty').value = r ? num(r.qty) : 0;
    $('f-actualQty').value = r && r.actualQty !== '' && r.actualQty != null ? r.actualQty : '';
    $('f-price').value = r ? num(r.price) : 0;
    $('f-invoiced').value = r ? num(r.invoiced) : 0;
    $('f-paid').value = r ? num(r.paid) : 0;
    /* 已出数量：空值表示「按磅单自动汇总」，编辑时保留空值，避免把自动值固化成手填 */
    $('f-shippedQty').value = r && r.shippedQty !== '' && r.shippedQty != null ? r.shippedQty : '';
    $('f-invstatus').value = r ? (r.invstatus || '未开票') : '未开票';
    $('f-note').value = r ? (r.note || '') : '';
    calcForm();
    refreshDatalists();
    /* 上传合同入口仅采购单可见；每次打开表单重置提示，避免沿用上一次的解析状态 */
    refreshRecordUploadVisibility();
    var upTip = $('f-upload-tip');
    if (upTip) upTip.textContent = '支持 PDF / Word / Excel（WPS 兼容 .wps / .et）；解析后自动带入合同字段，实际吨位请手动输入';
    /* 每次打开表单清掉上一次上传留下的识别原文面板，避免与本单混淆 */
    resetScanRaw('f-upload-tip');
    // 关联合同：编辑时回填（优先 contractId，其次按合同编号匹配）；新增时清空，避免沿用上一单的选择
    var selC = $('f-selectContract');
    if (selC) {
      var match = null;
      if (r) {
        match = (state.data.contracts || []).find(function (x) { return x.docType !== 'weigh' && ((r.contractId && x.id === r.contractId) || (r.contract && x.no === r.contract)); });
      }
      selC.value = match ? match.id : '';
    }
    showModal('mask');
  }
  function editRecord(id) {
    var r = state.data.records.find(function (x) { return x.id === id; });
    if (r) openRecordForm('edit', r.type, id);
  }
  function onTypeChange() { refreshDatalists(); refreshRecordUploadVisibility(); }
  function calcForm() {
    var q = $('f-actualQty').value === '' ? num($('f-qty').value) : num($('f-actualQty').value);
    var amount = q * num($('f-price').value);
    $('f-amount').value = amount.toFixed(2);
    $('f-unpaid').value = (amount - num($('f-paid').value)).toFixed(2);
    $('f-uninvoiced').value = (num($('f-paid').value) - num($('f-invoiced').value)).toFixed(2);
    $('f-qty-tip').textContent = $('f-actualQty').value === '' ? '结算以合同吨位为准（实际吨位留空）' : '结算以实际吨位为准';
    /* 发货状态：未出 = 合同吨位 − 已出数量；已出留空时按当前合同编号的磅单汇总（新增单据暂无磅单则为 0） */
    var shippedRaw = $('f-shippedQty').value;
    var shipped = shippedRaw !== '' ? num(shippedRaw) : guessShippedQty($('f-contract').value.trim());
    $('f-unshipped').value = (num($('f-qty').value) - shipped).toFixed(3);
    var tip = $('f-shipped-tip');
    if (tip) {
      tip.textContent = shippedRaw === ''
        ? '当前按磅单/实际吨位汇总：' + qty(shipped) + ' 吨（保存后以磅单为准；也可直接手填）'
        : '手工指定，不再随磅单变动';
    }
    /* 名称下拉由隐藏的 product / spec 派生；任何联动带入后都在这里同步显示值 */
    syncRecordName();
  }

  /* 名称 = 品类/规格：隐藏字段 → 可见下拉 */
  function syncRecordName() {
    var sel = $('f-name');
    if (!sel) return;
    var p = $('f-product') ? $('f-product').value : '';
    var s = $('f-spec') ? $('f-spec').value : '';
    var T = window.ProductTaxonomy || {};
    var name = T.combineName ? T.combineName(p, s) : (p && s ? p + '/' + s : p);
    if (!name) return;
    var exists = false;
    if (sel.options) {
      for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === name) { exists = true; break; }
      /* 未配置规格的裸品类不作为临时选项：下拉只允许配置过的组合，避免误选 */
      if (!exists && name.indexOf('/') < 0 && name.indexOf('-') < 0) { sel.value = ''; return; }
      /* 历史规格不在配置清单时补一个临时选项，避免编辑旧账时空值 */
      if (!exists && sel.appendChild) {
        var opt = document.createElement('option');
        opt.value = name; opt.textContent = name;
        sel.appendChild(opt);
      }
    }
    sel.value = name;
  }

  /* 用户选择「品类/规格」后拆回两个隐藏字段，保存链路无需改动 */
  function onRecordNameChange() {
    var sel = $('f-name');
    if (!sel) return;
    var T = window.ProductTaxonomy || {};
    var parts = T.splitName ? T.splitName(sel.value) : { product: sel.value, spec: '' };
    if ($('f-product')) $('f-product').value = parts.product;
    if ($('f-spec')) $('f-spec').value = parts.spec;
    /* 粒度随品类重置：上品类的粒度对新品类无意义 */
    var gran = $('f-gran');
    if (gran && parts.product && (T.specOptions ? T.specOptions(parts.product).length : 0)) {
      var allowed = T.GRAN_OPTIONS || [];
      if (gran.value && allowed.indexOf(gran.value) < 0) gran.value = '';
    }
    calcForm();
  }

  /* 表单场景下按合同编号估算已出数量（不依赖 state 中是否已保存本次输入） */
  function guessShippedQty(contractNo) {
    if (!contractNo) return 0;
    var total = 0;
    (state.data.contracts || []).forEach(function (w) {
      if (w.docType !== 'weigh') return;
      if (w.no !== contractNo && w.contractId !== contractNo) return;
      total += num(w.actualWeight || w.net);
    });
    return Math.round(total * 1000) / 1000;
  }
  function saveRecordForm() {
    var type = $('f-type2').value;
    var party = $('f-party').value.trim();
    var product = $('f-product').value.trim();
    if (!party) { toast('请填写往来单位', true); return; }
    if (!product) { toast('请选择产品名称', true); return; }
    if (window.PRODUCT_NAMES.indexOf(product) < 0) { toast('产品名称只能是：' + window.PRODUCT_NAMES.join(' / '), true); return; }
    var id = $('f-id').value;
    // 关联合同：下拉选中的合同档案 id 与合同编号一并落库，便于详情/履约看板精确关联
    var cid = $('f-selectContract') ? $('f-selectContract').value : '';
    var r = {
      type: type, date: $('f-date').value || today(), no: id ? ((state.data.records.find(function (x) { return x.id === id; }) || {}).no || '') : '',
      /* 途径企业已下线：内部记录固定为本公司，不再由用户录入 */
      party: party, channel: ISSUER, contract: $('f-contract').value.trim(),
      contractId: cid || '',
      product: product, spec: $('f-spec').value.trim(), gran: $('f-gran').value.trim(),
      qty: num($('f-qty').value), actualQty: $('f-actualQty').value === '' ? '' : num($('f-actualQty').value),
      shippedQty: $('f-shippedQty').value === '' ? '' : num($('f-shippedQty').value),
      price: num($('f-price').value), invoiced: num($('f-invoiced').value), paid: num($('f-paid').value),
      invstatus: $('f-invstatus').value, note: $('f-note').value.trim(),
      id: id || uid('r')
    };
    // 合同一致性校验：选择合同后，关键字段必须与合同一致，冲突时明确提示
    var linkedContract = cid ? (state.data.contracts || []).find(function (x) { return x.id === cid; }) : null;
    if (linkedContract && !r.contract) r.contract = linkedContract.no || '';
    if (linkedContract && window.ContractKit && window.ContractKit.Link) {
      var conflicts = window.ContractKit.Link.validateRecord(r, linkedContract);
      if (conflicts.length) {
        var msg = '与合同 ' + linkedContract.no + ' 存在字段不一致：\n' + window.ContractKit.Link.describe(conflicts) +
          '\n\n点击「确定」仍按当前单据内容保存；点击「取消」返回修改。';
        if (!confirmBox(msg)) return;
      }
    }
    // 销售出库库存校验
    if (!id && type === '销售') {
      var inv = calcInventory();
      var item = inv.find(function (i) { return i.product === product && i.spec === r.spec; });
      var avail = item ? item.stock : 0;
      if (recQty(r) > avail) {
        if (!confirmBox('库存不足：' + product + (r.spec ? '/' + r.spec : '') + ' 当前库存 ' + qty(avail) + ' 吨，本次发货 ' + qty(recQty(r)) + ' 吨。\n仍要保存吗？（将产生负库存）')) return;
      }
    }
    if (id) {
      var idx = state.data.records.findIndex(function (x) { return x.id === id; });
      if (idx >= 0) state.data.records[idx] = r;
    } else {
      state.data.records.push(r);
    }
    // 自动补充商品档案
    var exists = state.data.products.some(function (p) { return p.name === r.product && p.spec === r.spec && (p.gran || '') === (r.gran || ''); });
    if (!exists) {
      state.data.products.push({ id: uid('p'), name: r.product, spec: r.spec, gran: r.gran, unit: '吨', category: '', buyPrice: type === '采购' ? r.price : 0, sellPrice: type === '销售' ? r.price : 0, note: '' });
    }
    closeModal('mask');
    saveData(true); renderAll(); toast(id ? '单据已更新' : '单据已保存，库存已更新');
  }
  function delRecord(id) {
    if (!confirmBox('确定删除这笔单据吗？删除后库存将相应调整。')) return;
    state.data.records = state.data.records.filter(function (x) { return x.id !== id; });
    saveData(true); renderAll(); toast('单据已删除');
  }

  /* ---------------- 采购 / 销售 / 台账 ---------------- */
  function renderPurchase() { renderRecordTable('purchase', '采购', 'pf-kw', 'purchaseCount', 'tbl-purchase'); }
  function renderSales() { renderRecordTable('sales', '销售', 'sf-kw', 'salesCount', 'tbl-sales'); }

  /* 单据列表：发货状态（已出/未出、已付/未付）与合同、结算同屏；
     途径企业列已移除，长名称列用省略号+悬停全称，保证操作列始终可见。 */
  function renderRecordTable(page, type, kwId, countId, tblId, noActions) {
    var kw = ($(kwId) ? $(kwId).value : '').trim().toLowerCase();
    var list = state.data.records.filter(function (r) {
      if (r.type !== type) return false;
      if (kw && [r.no, r.party, r.product, r.spec, r.gran, r.contract].join(' ').toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    $(countId).textContent = '共 ' + list.length + ' 笔';
    if (!list.length) { $(tblId).innerHTML = '<div class="empty">暂无' + type + '单据</div>'; return; }
    var html = '<table class="tbl-sticky-ops tbl-record-list"><thead><tr><th>日期</th><th>合同编号</th><th>' + (type === '采购' ? '供应商' : '客户') + '</th><th>产品/规格/粒度</th><th>合同吨位</th><th>结算吨位</th><th>已出数量</th><th>未出数量</th><th>单价</th><th>结算金额</th><th>已付</th><th>未付</th><th>发货状态</th><th>发票状态</th><th>操作</th></tr></thead><tbody>';
    var totalAmt = 0, totalQty = 0, totalOut = 0, totalPaid = 0, totalUnpaid = 0;
    list.forEach(function (r) {
      var a = recAmount(r); totalAmt += a; totalQty += recQty(r);
      var out = recShipped(r), left = recUnshipped(r);
      totalOut += out; totalPaid += num(r.paid); totalUnpaid += Math.max(0, a - num(r.paid));
      var iv = invoiceStateOf(r);
      var st = shipTagCls(shipStatus(r));
      html += '<tr>' +
        '<td>' + esc(r.date) + '</td><td>' + esc(r.contract || '—') + '</td>' +
        '<td class="left ck-ell" title="' + esc(r.party) + '">' + esc(r.party) + '</td>' +
        '<td class="left ck-ell" title="' + esc([r.product, r.spec, r.gran].filter(Boolean).join(' / ')) + '">' + esc([r.product, r.spec, r.gran].filter(Boolean).join(' / ') || '—') + '</td>' +
        '<td class="num">' + qty(r.qty) + '</td><td class="num">' + qty(recQty(r)) + '</td>' +
        '<td class="num">' + qty(out) + '</td>' +
        '<td class="num">' + (left < -0.0005 ? '<span style="color:var(--red)">' + qty(left) + '</span>' : qty(left)) + '</td>' +
        '<td class="num">' + money(r.price) + '</td><td class="num"><b>¥' + money(a) + '</b></td>' +
        '<td class="num">¥' + money(r.paid) + '</td><td class="num">¥' + money(Math.max(0, a - num(r.paid))) + '</td>' +
        '<td><span class="tag ' + st[0] + '">' + st[1] + '</span></td>' +
        '<td><span class="tag ' + iv.cls + '" title="' + esc(iv.tip) + '">' + iv.label + '</span></td>' +
        (noActions ? '' : '<td><button class="mini-btn" onclick="openDetailPanel(\'' + r.id + '\')">详情</button><button class="mini-btn" onclick="editRecord(\'' + r.id + '\')">编辑</button><button class="mini-btn del" onclick="delRecord(\'' + r.id + '\')">删除</button></td>') +
        '</tr>';
    });
    html += '</tbody><tfoot><tr><td colspan="5">合计</td><td class="num">' + qty(list.reduce(function (s, r) { return s + num(r.qty); }, 0)) + '</td><td class="num">' + qty(totalQty) + '</td><td class="num">' + qty(totalOut) + '</td><td class="num">' + qty(list.reduce(function (s, r) { return s + num(r.qty); }, 0) - totalOut) + '</td><td></td><td class="num">¥' + money(totalAmt) + '</td><td class="num">¥' + money(totalPaid) + '</td><td class="num">¥' + money(totalUnpaid) + '</td><td colspan="' + (noActions ? 2 : 3) + '"></td></tr></tfoot></table>';
    $(tblId).innerHTML = html;
  }

  function renderLedger() {
    var kw = ($('f-kw') ? $('f-kw').value : '').trim().toLowerCase();
    var type = $('f-type') ? $('f-type').value : '';
    var pay = $('f-pay') ? $('f-pay').value : '';
    var list = state.data.records.filter(function (r) {
      if (type && r.type !== type) return false;
      if (pay && payStatus(r) !== pay) return false;
      if (kw && [r.no, r.party, r.product, r.spec, r.gran, r.contract].join(' ').toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    $('ledgerCount').textContent = '共 ' + list.length + ' 笔';
    if (!list.length) { $('tbl-ledger').innerHTML = '<div class="empty">暂无单据</div>'; return; }
    var html = '<table class="tbl-sticky-ops tbl-record-list"><thead><tr><th>类型</th><th>日期</th><th>合同编号</th><th>往来单位</th><th>产品/规格/粒度</th><th>结算吨位</th><th>已出数量</th><th>未出数量</th><th>单价</th><th>结算金额</th><th>已付</th><th>未付</th><th>已开票</th><th>未开票</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (r) {
      var a = recAmount(r);
      html += '<tr>' +
        '<td><span class="tag ' + (r.type === '销售' ? 'sale' : 'buy') + '">' + esc(r.type) + '</span></td>' +
        '<td>' + esc(r.date) + '</td><td>' + esc(r.contract || '—') + '</td>' +
        '<td class="left ck-ell" title="' + esc(r.party) + '">' + esc(r.party) + '</td>' +
        '<td class="left ck-ell" title="' + esc([r.product, r.spec, r.gran].filter(Boolean).join(' / ')) + '">' + esc([r.product, r.spec, r.gran].filter(Boolean).join(' / ') || '—') + '</td>' +
        '<td class="num">' + qty(recQty(r)) + '</td><td class="num">' + qty(recShipped(r)) + '</td><td class="num">' + qty(recUnshipped(r)) + '</td>' +
        '<td class="num">' + money(r.price) + '</td><td class="num"><b>¥' + money(a) + '</b></td>' +
        '<td class="num">¥' + money(r.paid) + '</td><td class="num">' + money(a - num(r.paid)) + '</td>' +
        '<td class="num">¥' + money(r.invoiced) + '</td><td class="num">' + money(num(r.paid) - num(r.invoiced)) + '</td>' +
        '<td><button class="mini-btn" onclick="editRecord(\'' + r.id + '\')">编辑</button><button class="mini-btn del" onclick="delRecord(\'' + r.id + '\')">删除</button></td></tr>';
    });
    html += '</tbody></table>';
    $('tbl-ledger').innerHTML = html;
  }

  /* ---------------- 库存查询 ---------------- */
  function renderInventory() {
    var inv = calcInventory();
    var kw = ($('inv-kw') ? $('inv-kw').value : '').trim().toLowerCase();
    var status = $('inv-status') ? $('inv-status').value : '';
    var list = inv.filter(function (i) {
      if (kw && [i.product, i.spec, i.gran].join(' ').toLowerCase().indexOf(kw) < 0) return false;
      if (status === '有库存' && !(i.stock > 0)) return false;
      if (status === '库存不足' && !(i.stock > 0 && i.stock < 10)) return false;
      if (status === '零库存' && i.stock > 0) return false;
      return true;
    }).sort(function (a, b) { return a.stock - b.stock; });
    var totalValue = inv.reduce(function (s, i) { return s + Math.max(0, i.stock) * i.buyPrice; }, 0);
    $('invKpis').innerHTML = [
      kpi('商品种类', String(inv.length) + ' 种', '按产品 + 规格 + 粒度统计', ''),
      kpi('库存总量', qty(inv.reduce(function (s, i) { return s + i.stock; }, 0)) + ' 吨', '采购入库 − 销售出库', 'blue'),
      kpi('库存资金占用', '¥ ' + money(totalValue), '按参考采购价估算', 'amber'),
      kpi('库存预警', String(inv.filter(function (i) { return i.stock < 10; }).length) + ' 种', '库存低于 10 吨', inv.some(function (i) { return i.stock < 0; }) ? 'red' : '')
    ].join('');
    $('invCount').textContent = '共 ' + list.length + ' 种';
    if (!list.length) { $('tbl-inventory').innerHTML = '<div class="empty">暂无库存数据</div>'; return; }
    var html = '<table><thead><tr><th>产品名称</th><th>规格</th><th>粒度</th><th>累计入库</th><th>累计出库</th><th>当前库存</th><th>库存状态</th><th>采购均价</th><th>销售均价</th><th>库存货值</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (i) {
      var st = i.stock > 0 ? (i.stock < 10 ? ['low', '偏低'] : ['ok', '正常']) : i.stock === 0 ? ['zero', '零库存'] : ['unpaid', '负库存'];
      html += '<tr>' +
        '<td class="left"><b>' + esc(i.product) + '</b></td><td>' + esc(i.spec || '—') + '</td><td>' + esc(i.gran || '—') + '</td>' +
        '<td class="num">' + qty(i.inbound) + '</td><td class="num">' + qty(i.outbound) + '</td>' +
        '<td class="num"><b>' + qty(i.stock) + '</b></td><td><span class="tag ' + st[0] + '">' + st[1] + '</span></td>' +
        '<td class="num">¥' + money(i.buyPrice) + '</td><td class="num">¥' + money(i.sellPrice) + '</td>' +
        '<td class="num">¥' + money(Math.max(0, i.stock) * i.buyPrice) + '</td>' +
        '<td><button class="mini-btn" onclick="quickStockIn(\'' + esc(i.product) + '\',\'' + esc(i.spec) + '\',\'' + esc(i.gran) + '\')">入库</button><button class="mini-btn" onclick="quickStockOut(\'' + esc(i.product) + '\',\'' + esc(i.spec) + '\',\'' + esc(i.gran) + '\')">出库</button></td>' +
        '</tr>';
    });
    html += '</tbody></table>';
    $('tbl-inventory').innerHTML = html;
  }
  function quickStockIn(product, spec, gran) {
    openRecordForm('add', '采购');
    $('f-product').value = product; $('f-spec').value = spec || ''; $('f-gran').value = gran || '';
    calcForm();
  }
  function quickStockOut(product, spec, gran) {
    openRecordForm('add', '销售');
    $('f-product').value = product; $('f-spec').value = spec || ''; $('f-gran').value = gran || '';
    calcForm();
  }

  /* ---------------- 统计报表 ---------------- */
  function renderReports() {
    var allRecs = state.data.records;
    var monthSel = $('rp-month');
    if (monthSel) {
      var months = {};
      allRecs.forEach(function (r) { if (r.date) months[r.date.slice(0, 7)] = 1; });
      var cur = monthSel.value;
      monthSel.innerHTML = '<option value="">全部月份</option>' + Object.keys(months).sort().reverse().map(function (m) { return '<option>' + m + '</option>'; }).join('');
      monthSel.value = cur && months[cur] ? cur : '';
    }
    var month = monthSel ? monthSel.value : '';
    var recs = month ? allRecs.filter(function (r) { return (r.date || '').slice(0, 7) === month; }) : allRecs;

    var sale = 0, buy = 0, paid = 0;
    recs.forEach(function (r) { var a = recAmount(r); if (r.type === '销售') sale += a; else buy += a; paid += num(r.paid); });
    var gross = sale - buy;
    $('rpKpis').innerHTML = [
      kpi('销售收入', '¥' + money(sale), recs.filter(function (r) { return r.type === '销售'; }).length + ' 笔', ''),
      kpi('采购支出', '¥' + money(buy), recs.filter(function (r) { return r.type === '采购'; }).length + ' 笔', 'blue'),
      kpi('含税毛利', '¥' + money(gross), sale ? ((gross / sale) * 100).toFixed(1) + '% 毛利率' : '—', gross < 0 ? 'red' : ''),
      kpi('收付款合计', '¥' + money(paid), '已收 + 已付', 'amber')
    ].join('');

    // 商品进销存汇总
    var pmap = {};
    recs.forEach(function (r) {
      var k = [r.product || '', r.spec || '', r.gran || ''].join('|');
      if (!pmap[k]) pmap[k] = { name: r.product, spec: r.spec || '', gran: r.gran || '', inQty: 0, outQty: 0, inAmt: 0, outAmt: 0 };
      if (r.type === '采购') { pmap[k].inQty += recQty(r); pmap[k].inAmt += recAmount(r); }
      else { pmap[k].outQty += recQty(r); pmap[k].outAmt += recAmount(r); }
    });
    var plist = Object.keys(pmap).map(function (k) { var p = pmap[k]; p.stock = p.inQty - p.outQty; p.gross = p.outAmt - p.inAmt; return p; });
    var ph = '<table><thead><tr><th>产品</th><th>规格</th><th>粒度</th><th>入库吨位</th><th>出库吨位</th><th>库存</th><th>入库金额</th><th>出库金额</th><th>毛利</th></tr></thead><tbody>';
    plist.forEach(function (p) {
      ph += '<tr><td class="left">' + esc(p.name) + '</td><td>' + esc(p.spec) + '</td><td>' + esc(p.gran) + '</td><td class="num">' + qty(p.inQty) + '</td><td class="num">' + qty(p.outQty) + '</td><td class="num">' + qty(p.stock) + '</td><td class="num">¥' + money(p.inAmt) + '</td><td class="num">¥' + money(p.outAmt) + '</td><td class="num">' + (p.gross >= 0 ? '' : '<span style="color:var(--red)">') + '¥' + money(p.gross) + (p.gross >= 0 ? '' : '</span>') + '</td></tr>';
    });
    if (!plist.length) ph += '<tr><td colspan="9" class="empty">暂无数据</td></tr>';
    ph += '</tbody></table>';
    $('tbl-rp-product').innerHTML = ph;

    // 往来单位排行
    var pmap2 = {};
    recs.forEach(function (r) {
      if (!pmap2[r.party]) pmap2[r.party] = { name: r.party, sale: 0, buy: 0, count: 0 };
      pmap2[r.party].count++;
      if (r.type === '销售') pmap2[r.party].sale += recAmount(r); else pmap2[r.party].buy += recAmount(r);
    });
    var parr = Object.keys(pmap2).map(function (k) { return pmap2[k]; }).sort(function (a, b) { return (b.sale + b.buy) - (a.sale + a.buy); });
    var th = '<table><thead><tr><th>排名</th><th>往来单位</th><th>笔数</th><th>销售金额</th><th>采购金额</th><th>合计</th></tr></thead><tbody>';
    parr.forEach(function (p, i) {
      th += '<tr><td>' + (i + 1) + '</td><td class="left">' + esc(p.name) + '</td><td>' + p.count + '</td><td class="num">¥' + money(p.sale) + '</td><td class="num">¥' + money(p.buy) + '</td><td class="num"><b>¥' + money(p.sale + p.buy) + '</b></td></tr>';
    });
    if (!parr.length) th += '<tr><td colspan="6" class="empty">暂无数据</td></tr>';
    th += '</tbody></table>';
    $('tbl-rp-party').innerHTML = th;

    // 月度明细
    var mmap = {};
    allRecs.forEach(function (r) {
      var m = (r.date || '').slice(0, 7); if (!m) return;
      if (!mmap[m]) mmap[m] = { sale: 0, buy: 0, paid: 0, saleQty: 0, buyQty: 0 };
      if (r.type === '销售') { mmap[m].sale += recAmount(r); mmap[m].saleQty += recQty(r); } else { mmap[m].buy += recAmount(r); mmap[m].buyQty += recQty(r); }
      mmap[m].paid += num(r.paid);
    });
    var mkeys = Object.keys(mmap).sort().reverse();
    var mh = '<table><thead><tr><th>月份</th><th>销售吨位</th><th>采购吨位</th><th>销售金额</th><th>采购金额</th><th>含税毛利</th><th>收付款</th></tr></thead><tbody>';
    mkeys.forEach(function (m) {
      var x = mmap[m];
      mh += '<tr><td>' + m + '</td><td class="num">' + qty(x.saleQty) + '</td><td class="num">' + qty(x.buyQty) + '</td><td class="num">¥' + money(x.sale) + '</td><td class="num">¥' + money(x.buy) + '</td><td class="num">¥' + money(x.sale - x.buy) + '</td><td class="num">¥' + money(x.paid) + '</td></tr>';
    });
    if (!mkeys.length) mh += '<tr><td colspan="7" class="empty">暂无数据</td></tr>';
    mh += '</tbody></table>';
    $('tbl-rp-month').innerHTML = mh;
  }
  function exportReportCSV() {
    var month = $('rp-month') ? $('rp-month').value : '';
    var recs = state.data.records.filter(function (r) { return !month || (r.date || '').slice(0, 7) === month; });
    var rows = [['类型', '日期', '合同编号', '往来单位', '产品名称', '规格', '粒度', '合同吨位', '结算吨位', '已出数量', '未出数量', '单价', '结算金额', '已付', '未付', '已开票', '未开票', '备注']];
    recs.forEach(function (r) {
      var amount = recAmount(r);
      rows.push([r.type, r.date, r.contract || r.no, r.party, r.product, r.spec, r.gran, num(r.qty), recQty(r), recShipped(r), recUnshipped(r), num(r.price), amount.toFixed(2), num(r.paid), Math.max(0, amount - num(r.paid)).toFixed(2), num(r.invoiced), (num(r.paid) - num(r.invoiced)).toFixed(2), r.note || '']);
    });
    var csv = '\ufeff' + rows.map(function (row) { return row.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');
    downloadBlob(csv, '进销报表_' + (month || '全部') + '.csv', 'text/csv;charset=utf-8');
    toast('报表已导出');
  }

  /* ---------------- 客户管理 ---------------- */
  function renderClients() {
    var kw = ($('cf-kw') ? $('cf-kw').value : '').trim().toLowerCase();
    var cat = $('cf-cat') ? $('cf-cat').value : '';
    var list = state.data.clients.filter(function (c) {
      if (cat && c.category !== cat) return false;
      if (kw && (c.name + c.contact + c.phone + c.taxno).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
    $('clientCount').textContent = '共 ' + list.length + ' 家';
    if (!list.length) { $('tbl-clients').innerHTML = '<div class="empty">暂无客户档案</div>'; return; }
    var stats = {};
    state.data.records.forEach(function (r) {
      if (!stats[r.party]) stats[r.party] = { sale: 0, buy: 0, count: 0 };
      stats[r.party].count++;
      if (r.type === '销售') stats[r.party].sale += recAmount(r); else stats[r.party].buy += recAmount(r);
    });
    var html = '<table><thead><tr><th>名称</th><th>类别</th><th>联系人</th><th>电话</th><th>税号</th><th>开户行</th><th>交易笔数</th><th>交易金额</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (c) {
      var s = stats[c.name] || { sale: 0, buy: 0, count: 0 };
      html += '<tr><td class="left"><b>' + esc(c.name) + '</b></td><td>' + esc(c.category) + '</td><td>' + esc(c.contact || '—') + '</td><td>' + esc(c.phone || '—') + '</td><td>' + esc(c.taxno || '—') + '</td><td class="left">' + esc(c.bank || '—') + '</td><td>' + s.count + '</td><td class="num">¥' + money(s.sale + s.buy) + '</td>' +
        '<td><button class="mini-btn" onclick="editClient(\'' + c.id + '\')">编辑</button><button class="mini-btn del" onclick="delClient(\'' + c.id + '\')">删除</button></td></tr>';
    });
    html += '</tbody></table>';
    $('tbl-clients').innerHTML = html;
  }
  function openClientForm(id) {
    var c = id ? state.data.clients.find(function (x) { return x.id === id; }) : null;
    $('clientFormTitle').textContent = c ? '编辑客户' : '新增客户';
    $('cf-id2').value = c ? c.id : '';
    ['name', 'category', 'contact', 'phone', 'taxno', 'address', 'bank', 'account', 'bankno', 'note'].forEach(function (f) {
      $('cf-' + f).value = c ? (c[f] || '') : (f === 'category' ? '客户' : '');
    });
    showModal('clientMask');
  }
  function editClient(id) { openClientForm(id); }
  function delClient(id) {
    if (!confirmBox('确定删除该客户档案吗？')) return;
    state.data.clients = state.data.clients.filter(function (x) { return x.id !== id; });
    saveData(true); renderAll(); toast('客户已删除');
  }
  function saveClientForm() {
    var name = $('cf-name').value.trim();
    if (!name) { toast('请填写客户名称', true); return; }
    var id = $('cf-id2').value;
    var c = { id: id || uid('c') };
    ['name', 'category', 'contact', 'phone', 'taxno', 'address', 'bank', 'account', 'bankno', 'note'].forEach(function (f) { c[f] = $('cf-' + f).value.trim(); });
    if (id) {
      var idx = state.data.clients.findIndex(function (x) { return x.id === id; });
      if (idx >= 0) state.data.clients[idx] = c;
    } else {
      if (state.data.clients.some(function (x) { return x.name === name; })) { toast('该客户已存在', true); return; }
      state.data.clients.push(c);
    }
    closeModal('clientMask'); saveData(true); renderAll(); toast('客户已保存');
  }

  function downloadContractAttachment(id) {
    var c = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!c || !c.attachment || !c.attachment.dataUrl) { toast('该合同没有上传附件', true); return; }
    var a = document.createElement('a'); a.href = c.attachment.dataUrl; a.download = c.attachment.name;
    document.body.appendChild(a); a.click(); setTimeout(function () { document.body.removeChild(a); }, 800);
  }

  /* 合同原件正文：只读弹层展示上传合同的解析文本（无解析文本时提示下载原件） */
  function openContractOriginal(id) {
    var c = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!c || !c.attachment) { toast('该合同没有上传原件', true); return; }
    var text = c.attachment.text || '';
    var mask = $('contractDocMask');
    if (!mask) {
      mask = document.createElement('div');
      mask.id = 'contractDocMask';
      mask.className = 'mask';
      mask.innerHTML = '<div class="modal" style="width:min(860px,96vw)">' +
        '<div class="modal-head"><h3 id="cdm-title">合同原件正文</h3><button class="x" onclick="closeContractOriginal()">×</button></div>' +
        '<div id="cdm-body" style="padding:14px 18px;max-height:70vh;overflow:auto"></div>' +
        '<div class="modal-foot"><button class="btn" onclick="closeContractOriginal()">关闭</button></div></div>';
      document.body.appendChild(mask);
    }
    var t = $('cdm-title'); if (t) t.textContent = '合同原件正文 · ' + (c.no || '');
    var body = $('cdm-body');
    if (body) {
      body.innerHTML = text
        ? '<div class="detail-note">以下文本由原件「' + esc(c.attachment.name) + '」自动解析（' + num(c.attachment.chars || text.length) + ' 字），排版可能与原件不同，内容以原件为准。</div>' +
          '<div class="doc-text">' + esc(text) + '</div>'
        : '<div class="detail-empty">该原件未能提取到文字（可能为扫描件或二进制格式），可下载原件查看。</div>';
    }
    mask.style.display = 'flex';
  }
  function closeContractOriginal() {
    var mask = $('contractDocMask');
    if (mask) mask.style.display = 'none';
  }
  /* ---------------- 合同履约 ---------------- */
  /* ==================== 合同制作模块（仅列表；简易录入已下线） ==================== */
  /* 「新增合同」统一走带 A4 预览的模板化弹窗，或「上传合同」解析预填；
     不再提供只登记关键字段的简易录入，避免同一份合同出现两套口径。 */
  function delContractMake(id) {
    var c = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!c) return;
    if (!confirmBox('确定删除合同 ' + c.no + ' 吗？\n（已关联的销售单不受影响）')) return;
    state.data.contracts = state.data.contracts.filter(function (x) { return x.id !== id; });
    saveData(true); renderAll(); toast('合同已删除');
  }
  function renderContractMake() {
    if (!state.data.contracts) state.data.contracts = [];
    var kw = ($('cm-kw') ? $('cm-kw').value : '').trim().toLowerCase();
    var fp = $('cmf-product') ? $('cmf-product').value : '';
    var fs = $('cmf-spec') ? $('cmf-spec').value : '';
    var fg = $('cmf-gran') ? $('cmf-gran').value : '';
    var fy = $('cmf-party') ? $('cmf-party').value : '';
    // 合同制作页只展示合同，磅单已拆到「过磅管理」独立入口
    function isWeigh(c) { return c.docType === 'weigh'; }
    // 刷新筛选下拉选项（保留当前选中）
    function refreshFilter(id, values, allLabel) {
      var el = $(id); if (!el) return;
      var cur = el.value;
      var uniq = values.filter(function (v) { return v; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
      el.innerHTML = '<option value="">' + allLabel + '</option>' + uniq.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
      el.value = cur;
    }
    var cs = state.data.contracts.filter(function (c) { return !isWeigh(c); });
    refreshFilter('cmf-product', cs.map(function (c) { return c.product; }), '全部产品');
    refreshFilter('cmf-spec', cs.map(function (c) { return c.spec; }), '全部规格');
    refreshFilter('cmf-gran', cs.map(function (c) { return c.gran; }), '全部粒度');
    refreshFilter('cmf-party', cs.map(function (c) { return c.party; }), '全部需方');
    var list = cs.filter(function (c) {
      if (fp && c.product !== fp) return false;
      if (fs && c.spec !== fs) return false;
      if (fg && c.gran !== fg) return false;
      if (fy && c.party !== fy) return false;
      if (kw && (c.no + c.party + c.product + c.spec + c.gran + (c.tags || '')).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    if ($('contractMakeCount')) $('contractMakeCount').textContent = '共 ' + list.length + ' 份合同';
    if (!list.length) {
      $('tbl-contractMake').innerHTML = '<div class="empty">暂无合同，点击「＋ 新增合同」开始制作</div>';
      return;
    }
    var html = '<table><thead><tr><th>类型</th><th>合同编号</th><th>签订日期</th><th>需方</th><th>产品</th><th>规格</th><th>粒度</th><th>吨位</th><th>单价</th><th>合同金额</th><th>筛选项目</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (c) {
      var stats = (window.ContractKit && window.ContractKit.Link ? window.ContractKit.Link.statsFor(state.data, c) : { linked: 0, mismatch: 0 });
      var weighCount = (state.data.contracts || []).filter(function (x) { return x.docType === 'weigh' && (x.contractId === c.id || x.no === c.no); }).length;
      html += '<tr>' +
        '<td><span class="tag sale">合同</span></td>' +
        '<td class="left"><b>' + esc(c.no) + '</b>' +
        (stats.linked ? '<div class="calc-tip">关联 ' + stats.linked + ' 单' + (stats.mismatch ? ' · ' + stats.mismatch + ' 单不一致' : '') + '</div>' : '') +
        (weighCount ? '<div class="calc-tip">磅单 ' + weighCount + ' 张</div>' : '') + '</td>' +
        '<td>' + esc(c.date) + '</td>' +
        '<td class="left">' + esc(c.party) + '</td>' +
        '<td>' + esc(c.product) + '</td>' +
        '<td>' + esc(c.spec || '-') + '</td>' +
        '<td>' + esc(c.gran || '-') + '</td>' +
        '<td class="num">' + qty(c.qty) + '</td>' +
        '<td class="num">¥' + money(c.price) + '</td>' +
        '<td class="num">¥' + money(c.amount) + '</td>' +
        '<td>' + (c.tags ? esc(c.tags).split(/[,，]/).map(function (t) { return '<span class="tag">' + t.trim() + '</span>'; }).join(' ') : '-') + '</td>' +
        '<td><button class="mini-btn" onclick="openNewContract(\'' + c.id + '\')">编辑</button>' +
        '<button class="mini-btn" onclick="openNewContract(\'' + c.id + '\',{readonly:true})">查看</button>' +
        '<button class="mini-btn" onclick="useContractForSales(\'' + c.id + '\')">用于销售</button>' +
        '<button class="mini-btn" onclick="newWeighSlip(\'' + c.id + '\')">开磅单</button>' +
        (stats.mismatch ? '<button class="mini-btn" onclick="syncContractRecords(\'' + c.id + '\')">同步单据</button>' : '') +
        (c.attachment ? '<button class="mini-btn" onclick="openContractOriginal(\'' + c.id + '\')">原件</button>' : '') +
        (c.attachment ? '<button class="mini-btn" onclick="downloadContractAttachment(\'' + c.id + '\')">附件</button>' : '') +
        '<button class="mini-btn del" onclick="delContractMake(\'' + c.id + '\')">删除</button></td>' +
        '</tr>';
    });
    html += '</tbody></table>';
    $('tbl-contractMake').innerHTML = html;
  }

  /* ==================== 过磅管理（独立入口） ==================== */
  function weighList() {
    return (state.data.contracts || []).filter(function (c) { return c.docType === 'weigh'; });
  }

  function renderWeigh() {
    if (!state.data.contracts) state.data.contracts = [];
    var kw = ($('ws-kw') ? $('ws-kw').value : '').trim().toLowerCase();
    var fy = $('wsf-party') ? $('wsf-party').value : '';
    var all = weighList();
    var el = $('wsf-party');
    if (el) {
      var cur = el.value;
      var uniq = all.map(function (w) { return w.party; }).filter(Boolean).filter(function (v, i, a) { return a.indexOf(v) === i; });
      el.innerHTML = '<option value="">全部客户</option>' + uniq.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
      el.value = cur;
    }
    var list = all.filter(function (w) {
      if (fy && w.party !== fy) return false;
      if (kw && [w.no, w.party, w.product, w.spec, w.gran, w.carNo, w.contact, w.warehouse, w.loadDate].join(' ').toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });

    var totalNet = 0, totalActual = 0;
    list.forEach(function (w) { totalNet += num(w.net); totalActual += num(w.actualWeight || w.net); });
    if ($('weighCount')) $('weighCount').textContent = '共 ' + list.length + ' 张磅单 · 净重合计 ' + qty(totalNet) + ' 吨 · 结算重量合计 ' + qty(totalActual) + ' 吨';

    if (!list.length) {
      $('tbl-weigh').innerHTML = '<div class="empty">暂无过磅单，点击「＋ 新增过磅单」或从合同开磅</div>';
      return;
    }
    /* 列顺序严格对应磅单模板：车号 / 名称 / 规格 / 毛重 / 皮重 / 净重 / 扣杂 / 包装 / 结算重量 */
    var html = '<table class="tbl-sticky-ops tbl-weigh-list"><thead><tr><th>磅单编号</th><th>签订日期</th><th>装车时间</th><th>客户</th><th>车号</th><th>名称</th><th>规格</th><th>运输信息</th><th>毛重</th><th>皮重</th><th>净重</th><th>扣杂</th><th>包装</th><th>结算重量</th><th>关联合同</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (w) {
      var ct = w.contractId ? (state.data.contracts || []).find(function (x) { return x.id === w.contractId; }) : null;
      var sameNo = !ct && w.no ? (state.data.contracts || []).find(function (x) { return x.no === w.no && x.docType !== 'weigh'; }) : null;
      var link = ct || sameNo;
      /* 规格列沿用 Excel 磅单口径：规格 + 粒度；模板无独立粒度列，不能只显示规格。 */
      var T = window.ProductTaxonomy || {};
      var specText = (T.formatSpec ? T.formatSpec(w.spec, w.gran) : [w.spec, w.gran].filter(Boolean).join(' ')) || '-';
      html += '<tr>' +
        '<td class="left"><b>' + esc(w.no || '-') + '</b></td>' +
        '<td>' + esc(w.date || '-') + '</td>' +
        '<td>' + esc(w.loadDate || '-') + '</td>' +
        '<td class="left ck-ell" title="' + esc(w.party || '-') + '">' + esc(w.party || '-') + '</td>' +
        '<td>' + esc(w.carNo || '-') + '</td>' +
        '<td>' + esc(w.product || '-') + '</td>' +
        '<td title="' + esc(specText) + '">' + esc(specText) + '</td>' +
        '<td class="left ck-ell" title="' + esc(w.contact || '-') + '">' + esc(w.contact || '-') + '</td>' +
        '<td class="num">' + (w.gross === '' || w.gross === undefined ? '-' : qty(w.gross)) + '</td>' +
        '<td class="num">' + (w.tare === '' || w.tare === undefined ? '-' : qty(w.tare)) + '</td>' +
        '<td class="num"><b>' + (w.net === '' || w.net === undefined ? '-' : qty(w.net)) + '</b></td>' +
        '<td class="num">' + (w.impurity === '' || w.impurity === undefined ? '-' : qty(w.impurity)) + '</td>' +
        '<td class="num">' + (w.packing === '' || w.packing === undefined ? '-' : qty(w.packing)) + '</td>' +
        '<td class="num">' + (w.actualWeight === '' || w.actualWeight === undefined ? '-' : qty(w.actualWeight)) + '</td>' +
        '<td class="left">' + (link ? '<a href="javascript:void(0)" class="link-mini" onclick="viewContractDoc(\'' + link.id + '\')">' + esc(link.no) + '</a>' : '<span class="calc-tip">未关联</span>') + '</td>' +
        '<td><button class="mini-btn" onclick="viewWeigh(\'' + w.id + '\')">查看</button>' +
        '<button class="mini-btn" onclick="editWeigh(\'' + w.id + '\')">编辑</button>' +
        '<button class="mini-btn" onclick="printWeigh(\'' + w.id + '\')">打印</button>' +
        '<button class="mini-btn del" onclick="delWeigh(\'' + w.id + '\')">删除</button></td>' +
        '</tr>';
    });
    html += '</tbody></table>';
    $('tbl-weigh').innerHTML = html;
  }

  function openNewWeigh() { openWeighEditor('', {}); }

  function editWeigh(id) { openWeighEditor(id, {}); }
  function viewWeigh(id) { openWeighEditor(id, { readonly: true }); }
  function viewContractDoc(id) { openNewContract(id, { readonly: true }); }

  /* 从合同开磅：带入合同编号、客户、产品规格，并建立关联 */
  function weighFromContract() {
    var list = (state.data.contracts || []).filter(function (c) { return c.docType !== 'weigh'; });
    if (!list.length) { toast('还没有合同，请先在「合同制作」新增合同', true); return; }
    var kw = window.prompt('输入合同编号或需方关键字选择合同（留空显示最近 10 份）：\n' +
      list.slice(0, 10).map(function (c) { return c.no + ' | ' + c.party; }).join('\n'), '');
    if (kw === null) return;
    var k = String(kw).trim().toLowerCase();
    var hit = k ? list.filter(function (c) { return (c.no + c.party + c.product).toLowerCase().indexOf(k) >= 0; }) : list.slice(0, 1);
    if (!hit.length) { toast('未找到匹配合同', true); return; }
    openWeighEditor('', { contractId: hit[0].id });
    toast('已带入合同 ' + hit[0].no + ' 的信息');
  }

  function delWeigh(id) {
    var w = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!w) return;
    if (!confirmBox('确定删除过磅单 ' + (w.no || '') + ' 吗？')) return;
    state.data.contracts = state.data.contracts.filter(function (x) { return x.id !== id; });
    saveData(true); renderAll(); toast('过磅单已删除');
  }

  function printWeigh(id) {
    var w = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!w) return;
    var K = ncModules();
    var tpl = K.Template.get(state.data, w.templateId || K.Template.defaultFor(state.data, 'weigh').id);
    K.Export.printPdf(K.Export.weighHtml(w), '出库磅单_' + (w.no || today()));
    toast('在打印对话框中选择「另存为 PDF」即可导出');
  }

  /* ==================== 新增合同（模板化录入） ==================== */
  var ncState = { template: null, attachment: null, editingId: '', original: null, readonly: false, docType: 'contract', contractId: '' };

  function ncModules() {
    return window.ContractKit || {};
  }

  /* 客户档案目录（供「需方」搜索下拉）：仅取有名称的档案，按名称排序 */
  function clientDirectory() {
    var list = (state.data && state.data.clients) || [];
    return list.filter(function (c) { return c && c.name; }).slice().sort(function (a, b) {
      return String(a.name).localeCompare(String(b.name), 'zh-CN');
    });
  }

  function ncRefreshTemplateOptions(selectedId, onlyType) {
    var K = ncModules();
    if (!K.Template) return;
    var all = K.Template.list(state.data).filter(function (t) {
      return !onlyType || t.type === onlyType;
    });
    var sel = $('nc-template');
    sel.innerHTML = all.map(function (t) {
      var typeTag = t.type === 'weigh' ? '（磅单）' : '（合同）';
      return '<option value="' + esc(t.id) + '">' + esc(t.name) + typeTag + '</option>';
    }).join('');
    if (selectedId) sel.value = selectedId;
  }

  function ncRefreshPrefixOptions() {
    var K = ncModules();
    if (!K.Numbering) return;
    var cfg = K.Numbering.config(state.data);
    var sel = $('nc-prefix');
    sel.innerHTML = cfg.prefixes.map(function (p) { return '<option value="' + esc(p) + '">' + esc(p) + '</option>'; }).join('');
    sel.value = cfg.defaultPrefix;
  }

  function ncCurrentValues() {
    var K = ncModules();
    if (!ncState.template || !K.Forms) return {};
    var v = K.Forms.read($('nc-fields'), ncState.template.fields);
    /* 磅单「名称」为品类-规格组合值；读取时拆回 product / spec 两列，落库口径不变 */
    if (ncState.docType === 'weigh') {
      var T = window.ProductTaxonomy || {};
      if (!v.name && v.product) {
        v.name = T.combineName ? T.combineName(v.product, v.spec) : v.product;
      }
      if (v.name) {
        var parts = T.splitName ? T.splitName(v.name) : { product: v.name, spec: '' };
        v.product = parts.product;
        v.spec = parts.spec || '';
      }
    }
    /* 供方固定为本公司（「我方身份」选择已移除），防止手改或读取差异造成角色错乱 */
    if (ncState.docType !== 'weigh') v.supplier = ISSUER;
    v.no = ($('nc-no') ? $('nc-no').value : '').trim();
    v.date = ($('nc-date') ? $('nc-date').value : '') || today();
    v.tags = ($('nc-tags') ? $('nc-tags').value : '').trim();
    /* 备注：磅单用模板内的「备注」字段，合同用通用备注框，二者取其一，避免互相覆盖 */
    var tplNote = (v.note === undefined || v.note === null) ? '' : String(v.note).trim();
    var extraNote = ($('nc-note') ? $('nc-note').value : '').trim();
    v.note = ncState.docType === 'weigh' ? (tplNote || extraNote) : (extraNote || tplNote);
    /* 运输信息统一为「姓名 电话」，与列表、打印、Excel 口径一致 */
    if (ncState.docType === 'weigh' && K.Forms.normalizeTransport) {
      v.contact = K.Forms.normalizeTransport(v.contact);
    }
    return K.Forms.compute(ncState.template.fields, v);
  }

  /* 纸张上的可改字段：点击定位到左侧表单对应输入框 */
  function ncBindPaperSlots() {
    var paper = $('nc-paper');
    if (!paper || typeof paper.querySelectorAll !== 'function') return;
    var slots = paper.querySelectorAll('.doc-slot');
    for (var i = 0; i < slots.length; i++) {
      (function (el) {
        el.addEventListener('click', function () { ncFocusSlot(el.getAttribute('data-slot')); });
      })(slots[i]);
    }
  }

  function ncFocusSlot(key) {
    var box = $('nc-fields');
    if (!key || !box || typeof box.querySelector !== 'function') return;
    var input = box.querySelector('[data-ck="' + key + '"]');
    if (!input) return;
    if (typeof input.scrollIntoView === 'function') { try { input.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {} }
    if (typeof input.focus === 'function') input.focus();
    var f = input.parentNode;
    if (f && f.classList) {
      f.classList.add('slot-flash');
      setTimeout(function () { f.classList.remove('slot-flash'); }, 1200);
    }
    if (ncState.readonly) toast('只读查看模式：点「编辑」后即可修改该日期');
  }

  function ncUpdatePreview() {
    var K = ncModules();
    if (!ncState.template || !K.Export) return;
    var v = ncCurrentValues();
    var html = ncState.template.type === 'weigh' ? K.Export.weighHtml(v) : K.Export.contractHtml(v, { mark: true });
    $('nc-paper').innerHTML = html;
    ncBindPaperSlots();
    var verb = ncState.readonly ? '查看' : (ncState.editingId ? '编辑' : '新增');
    $('nc-title').textContent = verb + (ncState.template.type === 'weigh' ? '出库磅单' : '合同') + (ncState.readonly ? '（只读）' : '');
    var tip = $('nc-tpl-tip');
    if (tip) tip.textContent = '模板：' + (ncState.template.title || ncState.template.name) + ' · 识别 ' + (ncState.template.fields || []).length + ' 个字段';
    var st = $('nc-status');
    if (st) st.textContent = ncState.template.type === 'weigh'
      ? '净重大写：' + K.Export.weightToCn(v.net !== '' && v.net !== undefined && v.net !== null ? num(v.net) : num(v.gross) - num(v.tare))
      : '金额大写：' + (K.Export.amountToCn(num(v.qty) * num(v.price)));
    var saveBtn = $('nc-save-btn');
    if (saveBtn) {
      saveBtn.style.display = ncState.readonly ? 'none' : '';
      saveBtn.textContent = ncState.template.type === 'weigh' ? '保存过磅单' : '保存合同';
    }
    // 磅单复用合同编号，无需前缀
    var pw = $('nc-prefix-wrap');
    if (pw) pw.style.display = ncState.template.type === 'weigh' ? 'none' : '';
  }

  function onNewFieldInput() {
    var K = ncModules();
    /* 先回填派生字段（净重 / 结算重量 / 金额），再刷新右侧预览，保证「输入即见结果」 */
    if (K.Forms && ncState.template && typeof K.Forms.syncComputed === 'function') {
      try { K.Forms.syncComputed($('nc-fields'), ncState.template.fields); } catch (e) { console.warn('[派生计算]', e); }
    }
    ncUpdatePreview();
  }

  /* 需方 → 客户档案联动：点选下拉，或手动输入完整名称，都自动带入账户资料。
     供方固定为本公司，「我方身份」选择已移除，账户字段统一表示需方账户。 */
  function ncFindClient(name) {
    var s = String(name == null ? '' : name).trim().replace(/\s/g, '');
    if (!s) return null;
    var list = clientDirectory();
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].name || '').replace(/\s/g, '') === s) return list[i];
    }
    return null;
  }

  /* 把客户档案的开户行 / 账号 / 税号 / 地址 / 联系人回写表单并刷新 A4 预览 */
  function ncApplyClient(client, silent) {
    if (!client) return 0;
    var K = ncModules();
    var box = $('nc-fields');
    var filled = (K.Forms && K.Forms.autofill)
      ? K.Forms.autofill(box, client, ncState.template ? ncState.template.fields : null) : [];
    ncUpdatePreview();
    if (!silent && filled.length) toast('已带入「' + client.name + '」的 ' + filled.length + ' 项账户资料');
    return filled.length;
  }

  function renderNewFields(values) {
    var K = ncModules();
    if (!K.Forms) return;
    var vals = values || {};
    vals.supplier = ISSUER;
    if (ncState.docType === 'weigh' && !vals.name && vals.product) {
      var TF = window.ProductTaxonomy || {};
      vals.name = TF.combineName ? TF.combineName(vals.product, vals.spec) : vals.product;
    }
    K.Forms.render($('nc-fields'), ncState.template.fields, vals, {
      skip: ['no', 'date'],
      clients: ncState.readonly ? null : clientDirectory(),
      readonly: ncState.readonly,
      onPickClient: function (client) {
        onNewClientPicked(client);
      }
    });
    var box = $('nc-fields');
    /* 固定栏（本公司）只读锁定，避免手改造成角色错乱 */
    if (ncState.docType !== 'weigh') {
      var fixedEl = box.querySelector('[data-ck="supplier"]');
      if (fixedEl) {
        fixedEl.value = ISSUER; fixedEl.readOnly = true;
        if (fixedEl.style) fixedEl.style.background = '#f4f6f4';
      }
    }
    /* 用户手工编辑「净重」时去掉自动推导标记，避免后续被 毛重−皮重 覆盖 */
    function markManualNet(e) {
      var t = e && e.target;
      if (!t || typeof t.getAttribute !== 'function') return;
      if (t.getAttribute('data-ck') !== 'net') return;
      if (typeof t.removeAttribute === 'function') t.removeAttribute('data-auto');
    }
    /* 失焦（change）时把运输信息归一到「姓名 电话」，预览与保存口径一致 */
    function normalizeContactField() {
      if (ncState.docType !== 'weigh' || !K.Forms.normalizeTransport) return;
      var el = box.querySelector('[data-ck="contact"]');
      if (!el) return;
      var s = K.Forms.normalizeTransport(el.value);
      if (s !== el.value) el.value = s;
    }
    box.oninput = function (e) { markManualNet(e); onNewFieldInput(); };
    box.onchange = function (e) {
      markManualNet(e); normalizeContactField();
      /* 手动输入完整需方名称（未点下拉项）时，也按名称精确匹配客户档案并带入资料 */
      var t = e && e.target;
      if (t && typeof t.getAttribute === 'function' && t.getAttribute('data-ck') === 'party' && ncState.docType !== 'weigh') {
        var hit = ncFindClient(t.value);
        if (hit) ncApplyClient(hit);
      }
      /* 磅单选择「品类/规格」后同步隐藏字段：名称、规格即时代入预览与保存值 */
      if (t && typeof t.getAttribute === 'function' && t.getAttribute('data-ck') === 'name' && ncState.docType === 'weigh') {
        var TF = window.ProductTaxonomy || {};
        var selParts = TF.splitName ? TF.splitName(t.value) : { product: t.value, spec: '' };
        ['product', 'spec'].forEach(function (key) {
          var hidden = box.querySelector('[data-ck="' + key + '"]');
          if (hidden) hidden.value = selParts[key] || '';
        });
      }
      onNewFieldInput();
    };
    /* 离开「运输信息」时把「张三13800138000 / 张三，13800138000」统一成「张三 13800138000」 */
    box.onfocusout = function (e) {
      var t = e && e.target;
      if (!t || typeof t.getAttribute !== 'function') return;
      if (t.getAttribute('data-ck') !== 'contact' || ncState.docType !== 'weigh') return;
      if (!K.Forms.normalizeTransport) return;
      var s = K.Forms.normalizeTransport(t.value);
      if (s !== t.value) { t.value = s; onNewFieldInput(); }
    };
  }

  /* 选择客户下拉项后：带入账户信息并即时刷新预览 */
  function onNewClientPicked(client) { ncApplyClient(client); }

  /* opts: { type: 'contract'|'weigh', readonly: bool, contractId, fromContract } */
  function openNewContract(id, opts) {
    opts = opts || {};
    var K = ncModules();
    if (!K.Template || !K.Numbering || !K.Forms || !K.Export) { toast('合同模块未加载，请刷新页面', true); return; }
    normalize(state.data);
    var wantType = opts.type === 'weigh' ? 'weigh' : 'contract';
    var c = id ? (state.data.contracts || []).find(function (x) { return x.id === id; }) : null;
    ncState.editingId = c ? c.id : '';
    ncState.original = c || null;
    ncState.attachment = c && c.attachment ? c.attachment : null;
    ncState.readonly = !!opts.readonly;
    ncState.docType = wantType;
    ncState.contractId = (c && c.contractId) || opts.contractId || '';
    ncRefreshTemplateOptions(c && c.templateId ? c.templateId : K.Template.defaultFor(state.data, wantType).id, wantType);
    ncRefreshPrefixOptions();
    var tpl = K.Template.get(state.data, $('nc-template').value);
    ncState.template = tpl;
    $('nc-date').value = c ? (c.date || today()) : today();
    $('nc-no').value = c ? (c.no || '') : (wantType === 'weigh' ? '' : K.Numbering.preview(state.data, { prefix: $('nc-prefix').value, date: $('nc-date').value }));
    $('nc-tags').value = c ? (c.tags || '') : '';
    $('nc-note').value = c ? (c.note || '') : '';
    $('nc-attach-tip').textContent = ncState.attachment ? ('已上传：' + ncState.attachment.name) : '支持 PDF / Word / Excel（WPS 兼容），≤5MB';
    var values = c ? deepClone(c) : {
      supplier: ISSUER,
      place: '网签',
      date: today()
    };
    values.transportParty = values.transportParty || '供方';
    /* 供方固定为本公司；历史合同统一按此口径归一（不再有「我方身份」选择） */
    values.supplier = ISSUER;
    // 合同字段名与模板字段名存在差异（party/buyer），此处统一到模板键
    if (c && c.date) values.date = c.date;
    if (wantType === 'weigh' && !c) {
      var ct = ncState.contractId ? (state.data.contracts || []).find(function (x) { return x.id === ncState.contractId; }) : null;
      if (ct) {
        values.no = ct.no; values.party = ct.party; values.product = ct.product;
        values.spec = ct.spec; values.gran = ct.gran || '';
        $('nc-no').value = ct.no;
        var t = $('nc-no-tip'); if (t) t.textContent = '磅单复用合同编号：' + ct.no;
      }
    }
    /* 磅单显示「关联合同」，合同显示「合同附件」；过磅单不再挂合同附件 */
    var linkWrap = $('nc-link-wrap');
    if (linkWrap) linkWrap.style.display = wantType === 'weigh' ? '' : 'none';
    var attachWrap = $('nc-attach-wrap');
    if (attachWrap) attachWrap.style.display = wantType === 'weigh' ? 'none' : '';
    var noLabel = $('nc-no-label');
    if (noLabel) noLabel.textContent = wantType === 'weigh' ? '合同编号（关联后自动带入，可手改）' : '合同编号 *';
    /* 磅单编号即合同编号：不按规则重新生成，隐藏「编号前缀 / 重新生成」 */
    var prefixWrap = $('nc-prefix-wrap');
    if (prefixWrap) prefixWrap.style.display = wantType === 'weigh' ? 'none' : '';
    var regenBtn = $('nc-regen-btn');
    if (regenBtn) regenBtn.style.display = wantType === 'weigh' ? 'none' : '';
    /* 磅单模板自带「备注」栏（写入 Excel 的 B9），隐藏重复的通用备注，避免两处备注并存 */
    var noteWrap = $('nc-note-wrap');
    if (noteWrap) noteWrap.style.display = wantType === 'weigh' ? 'none' : '';
    if (wantType === 'weigh') {
      var tipNo = $('nc-no-tip');
      if (tipNo && !ncState.contractId) tipNo.textContent = '选择上方「关联合同」自动带入合同编号，也可直接手动输入';
      refreshLinkContractOptions();
    }
    renderNewFields(values);
    ncUpdatePreview();
    showModal('contractNewMask');
    if (ncState.readonly) { var st = $('nc-status'); if (st) st.textContent = '只读查看：如需修改请点「编辑」'; }
  }

  /* 独立入口：新增/编辑过磅单 */
  function openWeighEditor(id, opts) {
    opts = opts || {};
    openNewContract(id, { type: 'weigh', readonly: !!opts.readonly, contractId: opts.contractId || '' });
  }

  /* ---------------- 关联合同（磅单） ---------------- */
  /* 磅单不再要求先有合同才能开单：选合同则自动带入，不选则手动输入编号 */
  function refreshLinkContractOptions() {
    var sel = $('nc-link-contract');
    if (!sel) return;
    var cur = sel.value || ncState.contractId || '';
    var opts = '<option value="">— 不关联，手动输入编号 —</option>';
    (state.data.contracts || []).forEach(function (c) {
      if (c.docType === 'weigh') return;
      opts += '<option value="' + esc(c.id) + '">' + esc(c.no || '(无编号)') +
        (c.party ? ' · ' + esc(c.party) : '') + '</option>';
    });
    sel.innerHTML = opts;
    var ok = cur && (state.data.contracts || []).some(function (c) { return c.id === cur && c.docType !== 'weigh'; });
    sel.value = ok ? cur : '';
  }

  function onLinkContractChange() {
    var sel = $('nc-link-contract');
    var id = sel ? sel.value : '';
    var tip = $('nc-link-tip');
    if (!id) {
      ncState.contractId = '';
      if (tip) tip.textContent = '未关联合同，可直接在下方手动输入合同编号';
      return;
    }
    var c = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!c) return;
    ncState.contractId = c.id;
    var cur = ncCurrentValues();
    ['party', 'product', 'spec', 'gran', 'qty', 'price', 'warehouse', 'contact', 'supplier'].forEach(function (k) {
      if (c[k] !== undefined && c[k] !== null && c[k] !== '') cur[k] = c[k];
    });
    if (c.no) $('nc-no').value = c.no;
    renderNewFields(cur);
    ncUpdatePreview();
    if (tip) {
      var amtText = num(c.qty) && num(c.price) ? '；合同金额 ¥' + money(num(c.qty) * num(c.price)) : '';
      tip.textContent = '已关联合同 ' + (c.no || '') + '：编号、客户、品名规格已带入' + amtText + '（可继续修改）';
    }
  }

  /* ---------------- 上传合同 → 提取要素 → 预填 ---------------- */
  function uploadContractDoc(input) {
    var f = input && input.files && input.files[0];
    if (input) input.value = '';
    if (!f) return;
    var name = f.name || '';
    var ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
    if (!/^(pdf|wps|wpt|doc|docx|xls|xlsx|xlsm|et|ett|csv|png|jpg|jpeg|webp|bmp|gif)$/.test(ext)) {
      toast('仅支持 PDF / Word / Excel（WPS 兼容）格式', true); return;
    }
    if (f.size > 12 * 1024 * 1024) { toast('合同文件需小于 12MB', true); return; }
    toast('正在解析合同：' + name + ' …');
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var b64 = dataUrl.split(',')[1] || '';
      if (!b64) { toast('文件读取失败，请重试', true); return; }
      fetch('/api/contract/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, dataBase64: b64 })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res || !res.ok) { toast((res && (res.note || res.error)) || '合同解析失败', true); return; }
        openNewContract('', { type: 'contract' });
        // 原件与解析正文一并挂在合同档案上：保存后可在列表「原件」中回看，关联单据也能读到正文
        ncState.attachment = {
          name: name, size: f.size, dataUrl: dataUrl, ext: ext, at: today(),
          text: String(res.text || ''), chars: num(res.chars) || String(res.text || '').length,
          parseNote: res.note || ''
        };
        var at = $('nc-attach-tip');
        if (at) at.textContent = '已关联合同原件：' + name + (ncState.attachment.text ? '（解析 ' + ncState.attachment.chars + ' 字，可在保存后点「原件」查看）' : '（未能提取正文）');
        var n = ncApplyExtracted(res);
        var st = $('nc-status');
        if (n === 0) {
          var zeroMsg = num(res.chars)
            ? '已读取 ' + num(res.chars) + ' 字，但未识别到合同字段（模板差异较大），请手动填写；Word / Excel 原件识别率更高'
            : '未能读取正文：扫描件或截屏图片可能未安装中文 OCR，可直接手工填写；原件仍可保存留档';
          if (st) st.textContent = zeroMsg;
          toast(zeroMsg, true);
        } else if (res.warn) {
          if (st) st.textContent = res.warn;
          toast(res.warn, true);
        } else {
          if (st) st.textContent = '已从《' + name + '》提取 ' + n + ' 项，请逐项核对后保存';
          toast('已提取 ' + n + ' 项，请核对');
        }
        /* 20261210：把扫描核对结果（可能遗漏 / 数值不一致）一并显示，避免漏看 */
        var scanMsgs = scanCheckMsgs(res);
        if (scanMsgs.length) {
          if (st) st.textContent = (st.textContent || '') + '；' + scanMsgs.join('；');
          toast(scanMsgs[0], true);
        }
      }).catch(function () {
        toast('解析请求失败，请确认本地服务已启动', true);
      });
    };
    reader.onerror = function () { toast('文件读取失败，请重试', true); };
    reader.readAsDataURL(f);
  }

  function ncApplyExtracted(res) {
    var f = res.fields || {};
    var hits = res.hits || [];
    if (f.date) $('nc-date').value = f.date;
    if (f.no) $('nc-no').value = f.no;
    else regenNewNo();
    var cur = ncCurrentValues();
    Object.keys(f).forEach(function (k) {
      if (k === 'amount' || k === 'no' || k === 'date') return;
      if (f[k] !== undefined && f[k] !== null && f[k] !== '') cur[k] = f[k];
    });
    /* 解析出的「产品名称/规格」若还是旧口径（如 硅粒 / 3-10），按新口径归类：
       原产品名 → 规格，原规格 → 粒度，产品名称落到四类白名单 */
    if (cur.product && window.ProductTaxonomy && window.PRODUCT_NAMES.indexOf(cur.product) < 0) {
      cur.gran = cur.gran || cur.spec || '';
      cur.spec = cur.product;
      cur.product = window.ProductTaxonomy.mapProduct(cur.product);
    }
    if (f.qty && f.price) cur.amount = Math.round(num(f.qty) * num(f.price) * 100) / 100;
    cur.date = f.date || cur.date;
    renderNewFields(cur);
    ncUpdatePreview();
    return hits.length;
  }

  function onNewTemplateChange() {
    var K = ncModules();
    var prev = ncState.template ? ncCurrentValues() : {};
    ncState.template = K.Template.get(state.data, $('nc-template').value);
    // 保留同名字段已填内容
    var merged = {};
    (ncState.template.fields || []).forEach(function (f) {
      if (prev[f.key] !== undefined && prev[f.key] !== '') merged[f.key] = prev[f.key];
    });
    renderNewFields(merged);
    ncUpdatePreview();
  }

  function regenNewNo() {
    var K = ncModules();
    if (!K.Numbering) return;
    var no = K.Numbering.preview(state.data, { prefix: $('nc-prefix').value, date: $('nc-date').value });
    $('nc-no').value = no;
    $('nc-no-tip').textContent = '已按规则重新生成：' + no;
    ncUpdatePreview();
  }

  function onNewNoInput() {
    var K = ncModules();
    var cfg = K.Numbering.config(state.data);
    var no = ($('nc-no').value || '').trim();
    var tip = $('nc-no-tip');
    if (!no) { tip.textContent = '留空将按规则自动生成'; return; }
    if (K.Numbering.validate(no, cfg)) {
      tip.textContent = K.Numbering.exists(state.data, no, ncState.editingId) ? '⚠ 该编号已存在，保存时将自动顺延' : '✓ 编号格式正确且可用';
    } else {
      tip.textContent = '⚠ 不符合当前编号规则（前缀-YYYYMMDD-序号），仍可保存';
    }
  }

  function onNewAttach(input) {
    var f = input.files && input.files[0];
    ncState.attachment = null;
    if (!f) { $('nc-attach-tip').textContent = '支持 PDF / Word / Excel（WPS 兼容），≤5MB'; return; }
    if (f.size > 5 * 1024 * 1024) { toast('附件需小于 5MB', true); input.value = ''; return; }
    var ext = ((f.name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
    if (!/^(pdf|wps|wpt|doc|docx|xls|xlsx|xlsm|et|ett|csv|png|jpg|jpeg|webp|bmp|gif)$/.test(ext)) {
      toast('合同原件仅支持 PDF / Word / Excel（WPS 兼容）', true);
      input.value = '';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var item = { name: f.name, size: f.size, dataUrl: dataUrl, at: today(), text: '', chars: 0 };
      ncState.attachment = item;
      $('nc-attach-tip').textContent = '已选择：' + f.name;
      /* 附带解析正文，便于保存后在列表「原件」里直接查看 */
      var b64 = dataUrl.split(',')[1] || '';
      if (!b64 || typeof fetch !== 'function') return;
      fetch('/api/doc/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: f.name, dataBase64: b64 })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (ncState.attachment !== item) return;
        if (res && res.ok && res.text) {
          item.text = String(res.text);
          item.chars = num(res.chars) || item.text.length;
          $('nc-attach-tip').textContent = '已选择：' + f.name + '（解析 ' + item.chars + ' 字）';
        }
      }).catch(function () { });
    };
    reader.readAsDataURL(f);
  }

  function saveNewContract() {
    var K = ncModules();
    if (!ncState.template) return;
    if (ncState.readonly) { toast('当前为查看模式，请点「编辑」后再修改', true); return; }
    var v = ncCurrentValues();
    var errors = K.Forms.validate(ncState.template.fields, v);
    if (errors.length) { toast(errors[0], true); return; }
    var isWeigh = ncState.template.type === 'weigh' || ncState.docType === 'weigh';
    var no = ($('nc-no').value || '').trim();
    var cfg = K.Numbering.config(state.data);
    var prefix = $('nc-prefix').value || cfg.defaultPrefix;
    var date = $('nc-date').value || today();
    var editingId = ncState.editingId;

    function persist(finalNo) {
      var c = {
        id: editingId || uid(isWeigh ? 'ws' : 'ct'),
        docType: isWeigh ? 'weigh' : 'contract',
        templateId: ncState.template.id,
        contractId: ncState.contractId || (ncState.original && ncState.original.contractId) || '',
        no: finalNo,
        date: date,
        /* 供方固定为本公司，需方为客户；账户信息统一表示需方账户 */
        supplier: v.supplier || ISSUER, party: v.party || '',
        place: v.place || '网签',
        product: v.product || '', spec: v.spec || '', gran: v.gran || '',
        qty: num(v.qty), price: num(v.price),
        amount: Math.round(num(v.qty) * num(v.price) * 100) / 100,
        /* 税额 / 折税金额与表单、A4 预览保持同一口径（13%） */
        tax: v.tax !== undefined ? num(v.tax) : Math.round((num(v.qty) * num(v.price) - num(v.qty) * num(v.price) / 1.13) * 100) / 100,
        noTax: v.noTax !== undefined ? num(v.noTax) : Math.round(num(v.qty) * num(v.price) / 1.13 * 100) / 100,
        bank: v.bank || '', bankno: v.bankno || '', taxno: v.taxno || '',
        address: v.address || '', contact: isWeigh ? K.Forms.normalizeTransport(v.contact) : (v.contact || ''),
        /* 条款要素（可改）：付款截止日 / 交付完成日 / 运输提供方 */
        prepayDate: v.prepayDate || '', deliverDate: v.deliverDate || '',
        transportParty: v.transportParty || '供方',
        goods: v.goods || (ncState.original && ncState.original.goods) || '', tags: v.tags || '', note: v.note || '',
        warehouse: v.warehouse || '', carNo: v.carNo || '',
        /* 装车时间：独立字段，与 date（签订日期 / 签订合同时间）分开存储 */
        loadDate: v.loadDate || '',
        gross: v.gross === undefined ? '' : v.gross, tare: v.tare === undefined ? '' : v.tare,
        net: v.net === undefined ? '' : v.net, impurity: v.impurity === undefined ? '' : v.impurity,
        packing: v.packing === undefined ? '' : v.packing,
        actualWeight: v.actualWeight === undefined ? '' : v.actualWeight,
        attachment: ncState.attachment || null,
        createdAt: (editingId && (state.data.contracts || []).find(function (x) { return x.id === editingId; }) || {}).createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      if (editingId) {
        var idx = state.data.contracts.findIndex(function (x) { return x.id === editingId; });
        if (idx >= 0) state.data.contracts[idx] = c; else state.data.contracts.push(c);
      } else {
        state.data.contracts.push(c);
      }
      /* 建立业务关联：已存在同编号单据的，补上 contractId，详情/履约看板即可按 id 精确关联 */
      if (!isWeigh) {
        state.data.records.forEach(function (rec) {
          if (!rec.contractId && rec.contract && rec.contract === c.no) rec.contractId = c.id;
        });
      }
      closeModal('contractNewMask');
      saveData(true); renderAll();
      toast(isWeigh ? '出库磅单已保存' : (editingId ? '合同已更新' : '合同已保存'));
      if (!isWeigh && editingId) {
        var stats = K.Link ? K.Link.statsFor(state.data, c) : { mismatch: 0 };
        if (stats.mismatch) toast('提示：有 ' + stats.mismatch + ' 张关联单据与合同不一致，可在合同列表点「同步单据」', true);
      }
    }

    if (isWeigh) {
      // 磅单复用合同编号，不参与唯一性校验
      persist(no || v.no || '');
      return;
    }

    if (!no) {
      K.Numbering.next(state.data, { prefix: prefix, date: date }).then(function (r) { persist(r.no); })
        .catch(function (e) { toast('编号生成失败：' + e.message, true); });
      return;
    }
    if (!K.Numbering.validate(no, cfg)) {
      if (!confirmBox('编号「' + no + '」不符合当前规则（' + prefix + '-YYYYMMDD-序号）。\n仍要保存吗？')) return;
    }
    if (K.Numbering.exists(state.data, no, editingId)) {
      if (!confirmBox('编号「' + no + '」已存在。\n点击「确定」自动顺延为下一个可用编号；点击「取消」返回修改。')) return;
      K.Numbering.ensureUnique(state.data, no, editingId, { prefix: prefix, date: date })
        .then(function (next) { persist(next); toast('编号已顺延为 ' + next); })
        .catch(function (e) { toast('编号顺延失败：' + e.message, true); });
      return;
    }
    persist(no);
  }

  function exportNewContractXlsx() {
    var K = ncModules();
    if (!ncState.template) return;
    var v = ncCurrentValues();
    $('nc-status').textContent = '正在生成 Excel…';
    K.Export.xlsx(ncState.template.type, v, ncState.template)
      .then(function () { $('nc-status').textContent = '✓ Excel 已下载'; toast('Excel 已生成并下载'); })
      .catch(function (e) { $('nc-status').textContent = '生成失败'; toast('Excel 生成失败：' + e.message, true); });
  }

  function printNewContract() {
    var K = ncModules();
    if (!ncState.template) return;
    var v = ncCurrentValues();
    var html = ncState.template.type === 'weigh' ? K.Export.weighHtml(v) : K.Export.contractHtml(v);
    var title = (ncState.template.type === 'weigh' ? '出库磅单_' : '购销合同_') + (v.no || today());
    K.Export.printPdf(html, title);
    $('nc-status').textContent = '已打开打印窗口，选择「另存为 PDF」即可保存到本地';
    toast('在打印对话框中选择「另存为 PDF」即可导出 PDF');
  }

  function downloadNewTemplate() {
    if (ncState.template) ncModules().Template.download(ncState.template);
  }

  function uploadNewTemplate(input) {
    var K = ncModules();
    var f = input.files && input.files[0];
    if (!f) return;
    $('nc-tpl-tip').textContent = '正在解析模板…';
    K.Template.parseUpload(f).then(function (tpl) {
      K.Template.save(state.data, tpl);
      saveData(true);
      ncRefreshTemplateOptions(tpl.id);
      ncState.template = tpl;
      renderNewFields({ supplier: ISSUER, date: today(), no: $('nc-no').value });
      ncUpdatePreview();
      toast('模板已解析：识别 ' + tpl.fields.length + ' 个字段');
    }).catch(function (e) {
      $('nc-tpl-tip').textContent = '';
      toast(e.message, true);
    }).then(function () { input.value = ''; });
  }

  function saveNumberRule() {
    var K = ncModules();
    var prefixes = ($('tm-prefixes').value || '').split(/[,，\s]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!prefixes.length) { toast('请至少填写一个前缀', true); return; }
    var bad = prefixes.filter(function (p) { return !/^[A-Za-z0-9_-]{2,20}$/.test(p); });
    if (bad.length) { toast('前缀不合法：' + bad.join('、') + '（仅字母数字-_，2-20 位）', true); return; }
    var seqLength = Math.min(6, Math.max(1, Number($('tm-seqlen').value) || 2));
    var sep = $('tm-sep').value === '' ? '-' : $('tm-sep').value;
    K.Numbering.saveConfig(state.data, { prefixes: prefixes, defaultPrefix: prefixes[0], seqLength: seqLength, separator: sep });
    saveData(true);
    renderTemplateManager();
    if ($('nc-prefix')) ncRefreshPrefixOptions();
    toast('编号规则已保存：' + prefixes.join(' / ') + ' 位数 ' + seqLength + ' 分隔符「' + sep + '」');
  }

  /* ---------- 模板管理：合同模板 / 过磅单模板 分标签 ---------- */
  var tmTab = 'contract';

  function openTemplateManager(kind) {
    normalize(state.data);
    tmTab = kind === 'weigh' ? 'weigh' : 'contract';
    renderTemplateManager();
    showModal('templateManagerMask');
  }

  function switchTemplateTab(kind) {
    tmTab = kind === 'weigh' ? 'weigh' : 'contract';
    renderTemplateManager();
  }

  function renderTemplateManager() {
    var K = ncModules();
    if (!K.Template) return;
    // 编号规则回填（仅合同使用）
    var cfg = K.Numbering.config(state.data);
    if ($('tm-prefixes')) $('tm-prefixes').value = (cfg.prefixes || []).join(',');
    if ($('tm-seqlen')) $('tm-seqlen').value = cfg.seqLength;
    if ($('tm-sep')) $('tm-sep').value = cfg.separator;
    var isWeigh = tmTab === 'weigh';
    if ($('tm-tab-contract')) $('tm-tab-contract').className = isWeigh ? '' : 'active';
    if ($('tm-tab-weigh')) $('tm-tab-weigh').className = isWeigh ? 'active' : '';
    if ($('tm-rule-box')) $('tm-rule-box').style.display = isWeigh ? 'none' : '';
    if ($('tm-title')) $('tm-title').textContent = isWeigh ? '过磅单模板' : '合同模板管理';
    if ($('tm-upload-label')) $('tm-upload-label').textContent = isWeigh ? '＋ 上传过磅单模板' : '＋ 上传合同模板';
    var all = K.Template.list(state.data).filter(function (t) { return (t.type === 'weigh') === isWeigh; });
    var html = '<table><thead><tr><th>模板名称</th><th>类型</th><th>来源</th><th>字段数</th><th>操作</th></tr></thead><tbody>';
    if (!all.length) html += '<tr><td colspan="5" class="empty">暂无模板</td></tr>';
    all.forEach(function (t) {
      html += '<tr>' +
        '<td class="left"><span class="tm-name">' + esc(t.name) + '</span>' + (t.source === 'builtin' ? '<span class="tm-badge">内置</span>' : '<span class="tm-badge up">已上传</span>') + '</td>' +
        '<td>' + (t.type === 'weigh' ? '出库磅单' : '购销合同') + '</td>' +
        '<td>' + (t.source === 'builtin' ? '源文件' : '本地上传') + '</td>' +
        '<td>' + ((t.fields || []).length) + '</td>' +
        '<td><button class="mini-btn" onclick="useTemplate(\'' + t.id + '\')">使用</button>' +
        '<button class="mini-btn" onclick="downloadTemplateById(\'' + t.id + '\')">下载原件</button>' +
        (t.source === 'builtin' ? '' : '<button class="mini-btn del" onclick="deleteTemplate(\'' + t.id + '\')">删除</button>') +
        '</td></tr>';
    });
    html += '</tbody></table>';
    $('tm-list').innerHTML = html;
  }

  function uploadTemplateFromManager(input) {
    var K = ncModules();
    var f = input.files && input.files[0];
    if (!f) return;
    K.Template.parseUpload(f).then(function (tpl) {
      K.Template.save(state.data, tpl);
      saveData(true);
      var isWeigh = tpl.type === 'weigh';
      if (isWeigh !== (tmTab === 'weigh')) {
        toast('模板已保存为「' + (isWeigh ? '过磅单' : '合同') + '」模板，请在对应标签查看', true);
      } else {
        toast('模板已上传并解析：' + tpl.fields.length + ' 个字段');
      }
      renderTemplateManager();
    }).catch(function (e) { toast(e.message, true); }).then(function () { input.value = ''; });
  }

  function useTemplate(id) {
    var K = ncModules();
    var t = K.Template.get(state.data, id);
    closeModal('templateManagerMask');
    if (t && t.type === 'weigh') {
      openWeighEditor('', {});
      var sel = $('nc-template');
      if (sel) sel.value = t.id;
      onNewTemplateChange();
      return;
    }
    openNewContract();
    $('nc-template').value = t.id;
    onNewTemplateChange();
  }

  function downloadTemplateById(id) {
    var K = ncModules();
    K.Template.download(K.Template.get(state.data, id));
  }

  function deleteTemplate(id) {
    var K = ncModules();
    var t = K.Template.get(state.data, id);
    if (!t || t.source === 'builtin') return;
    if (!confirmBox('确定删除模板「' + t.name + '」吗？\n已保存的合同不受影响。')) return;
    K.Template.remove(state.data, id);
    saveData(true); renderTemplateManager();
    toast('模板已删除');
  }

  /* 从合同生成出库磅单（复用合同编号与货物信息；在「过磅管理」中可查看/编辑） */
  function newWeighSlip(contractId) {
    var c = (state.data.contracts || []).find(function (x) { return x.id === contractId; });
    if (!c) return;
    openWeighEditor('', { contractId: c.id });
    toast('已按合同 ' + c.no + ' 带入磅单信息，保存后可在「过磅管理」查看');
  }

  /* 把合同关键字段同步到关联单据（需二次确认） */
  function syncContractRecords(contractId) {
    var K = ncModules();
    var c = (state.data.contracts || []).find(function (x) { return x.id === contractId; });
    if (!c || !K.Link) return;
    var stats = K.Link.statsFor(state.data, c);
    if (!stats.mismatch) { toast('关联单据与合同一致，无需同步'); return; }
    if (!confirmBox('合同 ' + c.no + ' 有 ' + stats.mismatch + ' 张关联单据字段不一致。\n同步会用合同的产品/规格/粒度/单价/往来单位覆盖这些单据。\n\n确定继续吗？')) return;
    var n = K.Link.syncRecords(state.data, c);
    saveData(true); renderAll();
    toast('已同步 ' + n + ' 张单据');
  }
  /* ==================== 采购单：上传合同 → 解析 → 带入字段 ==================== */
  /* 上传入口只在「新增采购单」显示；销售单不需要从采购合同反推字段。 */
  function refreshRecordUploadVisibility() {
    var wrap = $('f-uploadContract-wrap');
    if (!wrap) return;
    var t = $('f-type2') ? $('f-type2').value : '采购';
    if (wrap.style) wrap.style.display = t === '采购' ? '' : 'none';
  }

  /* 20261210：识别原文对照面板 + 存疑项清单。
     解析一律「不猜值」，但必须让用户能对照原文逐项核对，避免遗漏与错值。 */
  function scanRawId(tipId) { return tipId + '-raw'; }
  function resetScanRaw(tipId) {
    var old = $(scanRawId(tipId));
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }
  function renderScanRaw(tipId, res, fileName) {
    var tip = $(tipId);
    if (!tip || !tip.parentNode) return;
    resetScanRaw(tipId);
    var box = document.createElement('details');
    box.className = 'scan-raw';
    box.id = scanRawId(tipId);
    var sum = document.createElement('summary');
    sum.textContent = '查看识别原文与核对清单' + (fileName ? '（' + fileName + '）' : '');
    box.appendChild(sum);
    var checks = (res && Array.isArray(res.checks)) ? res.checks : [];
    if (checks.length) {
      var ul = document.createElement('ul');
      ul.className = 'scan-checks';
      checks.forEach(function (c) {
        var li = document.createElement('li');
        li.textContent = (c && c.msg) || String(c || '');
        ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    var pre = document.createElement('pre');
    pre.className = 'scan-text';
    pre.textContent = String((res && res.text) || '（未提取到正文）');
    box.appendChild(pre);
    tip.parentNode.insertBefore(box, tip.nextSibling);
  }
  function scanCheckMsgs(res) {
    return ((res && Array.isArray(res.checks)) ? res.checks : [])
      .map(function (c) { return (c && c.msg) || String(c || ''); })
      .filter(function (m) { return !!m; });
  }

  function uploadRecordContract(input) {
    var f = input && input.files && input.files[0];
    if (input) input.value = '';
    if (!f) return;
    var name = f.name || '';
    var ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
    var tip = $('f-upload-tip');
    function say(msg, bad) { if (tip) tip.textContent = msg; toast(msg, !!bad); }
    if (!/^(pdf|wps|wpt|doc|docx|xls|xlsx|xlsm|et|ett|csv|png|jpg|jpeg|webp|bmp|gif)$/.test(ext)) {
      say('仅支持 PDF / Word / Excel（WPS 兼容）格式', true); return;
    }
    if (f.size > 12 * 1024 * 1024) { say('合同文件需小于 12MB', true); return; }
    say('正在解析合同：' + name + ' …');
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var b64 = dataUrl.split(',')[1] || '';
      if (!b64) { say('文件读取失败，请重试', true); return; }
      fetch('/api/contract/extract', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, dataBase64: b64 })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res || !res.ok) {
          say('《' + name + '》解析失败：' + ((res && (res.note || res.error)) || '服务未返回解析结果') + '。请核对文件后重试，或直接手动填写。', true);
          return;
        }
        var fields = res.fields || {};
        var n = applyRecordContractFields(fields);
        /* 识别原文与核对清单：无论是否带入字段，都让用户能对照原文核对 */
        renderScanRaw('f-upload-tip', res, name);
        var checkMsgs = scanCheckMsgs(res);
        /* 明确告知命中项与未命中项：未命中字段一律留空，不写入猜测值 */
        var LABELS = { no: '合同编号', party: '往来单位', product: '品类', spec: '规格', gran: '粒度', qty: '合同吨位', price: '单价' };
        var unmatched = res.unmatched;
        if (!Array.isArray(unmatched)) {
          unmatched = Object.keys(LABELS).filter(function (k) {
            return !fields[k] && String(fields[k] !== undefined ? fields[k] : '') === '';
          });
        }
        var miss = unmatched.map(function (k) { return LABELS[k] || k; });
        var chars = num(res.chars);
        if (n === 0) {
          if (!chars) {
            say('《' + name + '》未识别出可带入的字段：扫描件或截屏图片可能未安装中文 OCR。表单已保留手工填写，可直接录入；原件可在「合同制作 → 上传合同」中保存以便留档。', true);
          } else {
            say('已读取 ' + chars + ' 字，但未匹配到任何采购字段：' + (miss.join('、') || '关键字段') + '。请按原文手工填写；也可上传 Word / Excel 原件重试。', true);
          }
          return;
        }
        /* 只列采购单真正使用的 7 个字段，避免把开户行等附加命中混进「带入项」 */
        var matchedKeys = Array.isArray(res.matched) ? res.matched : Object.keys(LABELS).filter(function (k) {
          return fields[k] !== undefined && fields[k] !== '';
        });
        var head = '已从《' + name + '》带入 ' + n + ' 项（' + matchedKeys.map(function (k) { return LABELS[k] || k; }).join('、') + '）';
        if (miss.length) head += '；未匹配：' + miss.join('、') + '，请手工补填';
        if (res.warn) head += '；' + res.warn;
        checkMsgs.forEach(function (m) { head += '；' + m; });
        say(head + '。请逐项核对，实际吨位请手动输入', !!(res.warn || checkMsgs.length));
      }).catch(function () { say('解析请求失败，请确认本地服务已启动', true); });
    };
    reader.onerror = function () { say('文件读取失败，请重试', true); };
    reader.readAsDataURL(f);
  }

  /* 只写「合同层」字段：合同编号、往来单位、产品名称、规格、粒度、合同吨位、单价。
     实际吨位、已出数量、收付款、开票等业务字段一律不动（实际吨位由用户手动输入）。 */
  function applyRecordContractFields(f) {
    var n = 0;
    function set(id, v) {
      if (v === undefined || v === null || v === '') return;
      var el = $(id);
      if (!el) return;
      el.value = v; n++;
    }
    set('f-contract', f.no);
    /* 采购单往来单位 = 合同中的「对方」：优先供方，供方是本公司时取需方 */
    var candidates = [f.supplier, f.party];
    var other = '';
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i] && candidates[i] !== ISSUER) { other = candidates[i]; break; }
    }
    set('f-party', other);
    /* 旧口径产品名（硅粒/硅粉…）→ 规格，旧规格 → 粒度，产品名归入四类白名单 */
    var product = f.product || '', spec = f.spec || '', gran = f.gran || '';
    if (product && window.PRODUCT_NAMES.indexOf(product) < 0) {
      gran = gran || spec || '';
      spec = product;
      product = (window.ProductTaxonomy && window.ProductTaxonomy.mapProduct)
        ? window.ProductTaxonomy.mapProduct(product) : window.PRODUCT_NAMES[0];
    }
    /* 新口径下「规格」是袋装/硅粒等品类内规格；若 PDF 把粒度写在规格栏，自动归位 */
    var granList = (window.ProductTaxonomy && window.ProductTaxonomy.GRAN_OPTIONS) || [];
    if (product && spec && !gran && granList.indexOf(spec) >= 0) {
      gran = spec; spec = '';
    }
    /* 上传解析属于整体带入：未识别的品类/规格/粒度必须清空，不能沿用表单默认值 */
    function setExact(id, v) {
      var el = $(id);
      if (!el) return;
      el.value = v == null ? '' : v;
      if (v) n++;
    }
    setExact('f-product', product);
    setExact('f-spec', spec);
    setExact('f-gran', gran);
    set('f-qty', f.qty);
    set('f-price', f.price);
    /* 隐藏字段被带入后同步可见的名称下拉，避免显示值与保存值不一致 */
    if (typeof syncRecordName === 'function') syncRecordName();
    calcForm();
    return n;
  }

  /* select 赋值兜底：合同里的粒度可能不在预设选项内，补一个临时选项，
     否则 select.value 会被浏览器静默丢弃，出现「合同有值、表单空白」。 */
  function setSelectValue(el, v) {
    if (!el) return;
    var val = v == null ? '' : String(v);
    if (val && el.options) {
      var exists = false;
      for (var i = 0; i < el.options.length; i++) {
        if (el.options[i].value === val) { exists = true; break; }
      }
      if (!exists && el.appendChild) {
        var opt = document.createElement('option');
        opt.value = val; opt.textContent = val;
        el.appendChild(opt);
      }
    }
    el.value = val;
  }

  /* 合同 → 单据表单的统一回填口径（下拉选择与手输编号共用，避免两条路径不一致）。
     只写合同层字段：往来单位、产品名称、规格、粒度、合同吨位、单价。
     实际吨位、已出数量、收付款、开票等业务字段一律不动。 */
  function fillRecordFromContract(c) {
    if (!c) return false;
    $('f-contract').value = c.no || '';
    $('f-party').value = c.party || '';
    $('f-product').value = c.product || '';
    $('f-spec').value = c.spec || '';
    setSelectValue($('f-gran'), c.gran || '');
    $('f-qty').value = num(c.qty);
    $('f-price').value = num(c.price);
    /* 隐藏的产品/规格被写入后，同步可见的「名称（品类/规格）」下拉，
       避免显示值与保存值不一致（保存校验读的是隐藏字段）。 */
    if (typeof syncRecordName === 'function') syncRecordName();
    calcForm();
    return true;
  }

  /* 销售页：选择合同后同步字段 */
  function applyContractToForm() {
    var sel = $('f-selectContract');
    var id = sel ? sel.value : '';
    if (!id) return;
    var c = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!c) return;
    fillRecordFromContract(c);
    toast('已同步合同 ' + c.no + ' 的字段');
  }

  /* 手输/粘贴合同编号后自动带出字段：与下拉选择走同一套回填口径。
     编号需完整匹配（忽略首尾空白与大小写）才回填，输到一半不覆盖已有内容。
     磅单（docType=weigh）复用合同编号，不作为合同数据来源。 */
  var _fillingContract = false;
  function onContractNoInput() {
    if (_fillingContract) return;
    var input = $('f-contract');
    if (!input) return;
    var typed = String(input.value || '').trim();
    var sel = $('f-selectContract');
    if (!typed) {
      if (sel) sel.value = '';
      return;
    }
    var key = typed.toUpperCase();
    var c = (state.data.contracts || []).find(function (x) {
      return x.docType !== 'weigh' && String(x.no || '').trim().toUpperCase() === key;
    });
    if (!c) {
      /* 编号不存在：解除下拉关联，避免保存时按旧合同做一致性校验。
         其余字段保持原样，由用户手工填写（沿用「手输编号也可开单」的习惯）。 */
      if (sel && sel.value) {
        var cur = (state.data.contracts || []).find(function (x) { return x.id === sel.value; });
        if (cur && String(cur.no || '').trim().toUpperCase() !== key) sel.value = '';
      }
      return;
    }
    _fillingContract = true;
    try {
      if (sel) sel.value = c.id;
      fillRecordFromContract(c);
    } finally {
      _fillingContract = false;
    }
  }

  function useContractForSales(id) {
    var c = (state.data.contracts || []).find(function (x) { return x.id === id; });
    if (!c) return;
    navigate('sales');
    openRecordForm('add', '销售');
    var sel = $('f-selectContract');
    if (sel) { sel.value = c.id; }
    applyContractToForm();
  }

  /* 合同履约：单一列表——一个合同一行，行内直接显示发货状态（进度 + 已出/未出吨位），
     行首「明细」按钮就地展开该合同的订单明细（日期 / 产品规格粒度 / 吨位 / 单价 / 金额）。
     展开区嵌在同一张表内，滚动容器高度固定，面板位置不跳动。 */
  var ctOpen = {};   /* 合同编号 -> 是否展开，筛选或重渲染后仍保留 */
  var ctRows = [];   /* 当前渲染出的行引用，供展开 / 收起使用 */

  function ctLabel(no) { return no === '__none__' ? '未关联合同' : no; }

  function ctSubTable(recs) {
    if (!recs.length) return '<div class="ct-empty">该合同暂无订单明细</div>';
    var h = '<table class="ct-sub-tbl"><thead><tr>' +
      '<th>日期</th><th>产品 / 规格 / 粒度</th><th>合同吨位</th><th>结算吨位</th>' +
      '<th>已出数量</th><th>未出数量</th><th>单价</th><th>结算金额</th><th>发货</th>' +
      '</tr></thead><tbody>';
    var tq = 0, ta = 0, to = 0, tm = 0;
    recs.forEach(function (r) {
      var left = recUnshipped(r), out = recShipped(r), amt = recAmount(r), act = recQty(r), q0 = num(r.qty);
      tq += q0; ta += act; to += out; tm += amt;
      var spec = [r.product, r.spec, r.gran].filter(Boolean).join(' / ') || '—';
      var done = q0 > 0 && left <= 0.0005;
      h += '<tr>' +
        '<td>' + esc(r.date || '—') + '</td>' +
        '<td class="left">' + esc(spec) + '</td>' +
        '<td class="num">' + qty(q0) + '</td>' +
        '<td class="num">' + qty(act) + '</td>' +
        '<td class="num">' + qty(out) + '</td>' +
        '<td class="num">' + (left < -0.0005 ? '<span class="ct-neg">' + qty(left) + '</span>' : qty(left)) + '</td>' +
        '<td class="num">' + money(r.price) + '</td>' +
        '<td class="num"><b>¥' + money(amt) + '</b></td>' +
        '<td><span class="tag ' + (done ? 'ok' : 'wait') + '">' + (done ? '已发完' : '待发货') + '</span></td>' +
        '</tr>';
    });
    h += '</tbody><tfoot><tr><td colspan="2">合计</td>' +
      '<td class="num">' + qty(tq) + '</td><td class="num">' + qty(ta) + '</td>' +
      '<td class="num">' + qty(to) + '</td><td class="num">' + qty(tq - to) + '</td>' +
      '<td></td><td class="num">¥' + money(tm) + '</td><td></td></tr></tfoot></table>';
    return h;
  }

  function renderContracts() {
    var kw = ($('ct-kw') ? $('ct-kw').value : '').trim().toLowerCase();
    var type = $('ct-type') ? $('ct-type').value : '';
    var map = {};
    state.data.records.forEach(function (r) {
      var key = r.contract || '__none__';
      if (!map[key]) map[key] = { no: key, type: r.type, party: r.party, amount: 0, qty: 0, paid: 0, invoiced: 0, count: 0, out: 0, recs: [] };
      var m = map[key];
      m.amount += recAmount(r); m.qty += recQty(r); m.paid += num(r.paid);
      m.invoiced += num(r.invoiced); m.out += recShipped(r); m.count++;
      m.recs.push(r);
    });
    var list = Object.keys(map).map(function (k) { return map[k]; }).filter(function (m) {
      if (type && m.type !== type) return false;
      if (kw && (m.no + m.party).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return b.amount - a.amount; });

    var orders = list.reduce(function (a, m) { return a + m.count; }, 0);
    $('contractCount').textContent = '共 ' + list.length + ' 个合同 · ' + orders + ' 条订单';

    var el = $('tbl-contract');
    ctRows = [];
    if (!list.length) {
      el.innerHTML = '<div class="empty">暂无合同数据</div>';
      return;
    }
    var html = '<table class="ct-table"><thead><tr>' +
      '<th class="ct-exp-col">明细</th><th>合同编号</th><th>类型</th><th>往来单位</th>' +
      '<th>合同金额</th><th>发货状态</th><th>已付 / 未付</th><th>开票</th>' +
      '</tr></thead><tbody>';
    list.forEach(function (m, i) {
      var key = ctLabel(m.no);
      var open = !!ctOpen[key];
      var payPct = m.amount ? Math.min(100, m.paid / m.amount * 100) : 0;
      /* 未付 = 合同金额 − 已付金额；仅用于本页展示，不写回任何数据 */
      var unPaid = m.amount - m.paid;
      /* 浮点误差归零，避免出现 -0.00 */
      if (Math.abs(unPaid) < 0.005) unPaid = 0;
      var invPct = m.paid ? Math.min(100, m.invoiced / m.paid * 100) : 0;
      var shipPct = m.qty ? Math.min(100, m.out / m.qty * 100) : 0;
      var unOut = m.qty - m.out;
      html += '<tr class="ct-main" data-i="' + i + '">' +
        '<td class="ct-exp-col"><button type="button" class="ct-toggle' + (open ? ' open' : '') +
          '" onclick="toggleContractRow(' + i + ')" title="展开 / 收起该合同的订单明细" aria-expanded="' + (open ? 'true' : 'false') + '">' +
          '<svg class="ct-caret" viewBox="0 0 12 12" width="9" height="9" aria-hidden="true"><path d="M4.2 2.2 8 6l-3.8 3.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '<span class="ct-toggle-txt">' + m.count + '</span></button></td>' +
        '<td class="left ct-no" title="' + esc(key) + '"><span class="ct-ell"><b>' + esc(key) + '</b></span></td>' +
        '<td class="ct-type"><span class="tag ' + (m.type === '销售' ? 'sale' : 'buy') + '">' + esc(m.type) + '</span></td>' +
        '<td class="left ct-party" title="' + esc(m.party) + '"><span class="ct-ell">' + esc(m.party) + '</span></td>' +
        '<td class="num ct-amt"><b>¥' + money(m.amount) + '</b></td>' +
        '<td class="ct-ship"><div class="pcell ct-ship-in"><div class="prog"><i style="width:' + shipPct.toFixed(1) + '%"></i></div>' +
          '<span class="ct-ship-txt">' + qty(m.out) + ' / ' + qty(m.qty) + ' 吨' +
          (unOut > 0.0005 ? ' · <em>未出 ' + qty(unOut) + '</em>' : ' · <em class="ok">已发完</em>') + '</span></div></td>' +
        '<td class="ct-pay" title="已付/未付：' + money(m.paid) + ' / ' + money(unPaid) + '">' +
          '<div class="ct-pay-in"><span class="ct-pay-amt"><b class="ct-paid">' + money(m.paid) + '</b>' +
          '<i class="ct-slash">/</i>' +
          '<b class="ct-unpaid' + (unPaid > 0.005 ? ' due' : ' ok') + '">' + money(unPaid) + '</b></span></div></td>' +
        '<td><div class="pcell pcell-money"><b>¥' + money(m.invoiced) + '</b>' +
          '<div class="prog"><i style="width:' + invPct.toFixed(1) + '%"></i></div>' +
          '<span>' + invPct.toFixed(0) + '%</span></div></td>' +
        '</tr>';
      var sorted = m.recs.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
      html += '<tr class="ct-sub" data-i="' + i + '"' + (open ? '' : ' hidden') + '>' +
        '<td colspan="8"><div class="ct-sub-in">' + ctSubTable(sorted) + '</div></td></tr>';
    });
    html += '</tbody></table>';
    el.innerHTML = html;

    [].slice.call(el.querySelectorAll('tr.ct-main')).forEach(function (tr, i) {
      ctRows.push({ no: ctLabel(list[i].no), main: tr, sub: tr.nextElementSibling, btn: tr.querySelector('.ct-toggle') });
    });
  }

  function toggleContractRow(i, force) {
    var it = ctRows[i];
    if (!it) return;
    var open = force === undefined ? !(it.sub && !it.sub.hidden) : !!force;
    if (it.sub) it.sub.hidden = !open;
    if (it.btn) {
      it.btn.classList.toggle('open', open);
      it.btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    ctOpen[it.no] = open;
  }

  function toggleAllContractRows(open) {
    ctRows.forEach(function (it, i) { toggleContractRow(i, open); });
  }

  /* ==================== 发票状态 & 合同详情面板 ==================== */
  /* 发票 / 单据附件：以 PDF 为主，同时兼容 Word、Excel 与 WPS 对应格式 */
  var DOC_EXT = ['pdf', 'wps', 'wpt', 'doc', 'docx', 'xls', 'xlsx', 'xlsm', 'et', 'ett', 'csv'];
  var DOC_MAX = 3 * 1024 * 1024;
  var DOC_KIND_LABEL = { contract: '合同文件', invoice: '发票文件' };
  var detailState = { recordId: '', pendingKind: '', status: {}, bound: false, docTab: '' };

  function docExt(name) {
    var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }
  function docSizeText(n) {
    n = num(n);
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  // 发票二元状态：已开 / 未开（依据已开票金额是否大于 0）
  function invoiceStateOf(r) {
    var amt = recAmount(r);
    var inv = num(r.invoiced);
    if (inv > 0) {
      var rest = amt - inv;
      return {
        label: '已开',
        cls: 'inv-yes',
        tip: rest > 0.01 ? ('已开票 ¥' + money(inv) + '，尚余 ¥' + money(rest) + ' 未开') : ('已足额开票 ¥' + money(inv))
      };
    }
    return { label: '未开', cls: 'inv-no', tip: '尚未开票，结算金额 ¥' + money(amt) };
  }
  function currentDetailRecord() {
    return (state.data.records || []).find(function (x) { return x.id === detailState.recordId; }) || null;
  }

  function openDetailPanel(recordId) {
    var r = (state.data.records || []).find(function (x) { return x.id === recordId; });
    if (!r) { toast('单据不存在或已删除', true); return; }
    detailState.recordId = recordId;
    detailState.pendingKind = '';
    detailState.status = {};
    detailState.docTab = '';
    var mask = $('detailMask');
    if (!mask) return;
    mask.style.display = 'flex';
    // 锁定背景滚动，避免面板内容溢出影响页面布局
    document.body.style.overflow = 'hidden';
    renderDetailPanel();
    if (!detailState.bound) {
      detailState.bound = true;
      mask.addEventListener('click', function (e) { if (e.target === mask) closeDetailPanel(); });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && mask.style.display !== 'none') closeDetailPanel(); });
    }
  }

  function closeDetailPanel() {
    var mask = $('detailMask');
    if (mask) mask.style.display = 'none';
    document.body.style.overflow = '';
    detailState.recordId = '';
    detailState.pendingKind = '';
    detailState.status = {};
    detailState.docTab = '';
  }

  function docsOf(r) {
    if (!r.docs || typeof r.docs !== 'object') r.docs = {};
    if (!Array.isArray(r.docs.contract)) r.docs.contract = [];
    if (!Array.isArray(r.docs.invoice)) r.docs.invoice = [];
    return r.docs;
  }

  function setDocStatus(kind, text, cls) {
    detailState.status[kind] = { text: text || '', cls: cls || '' };
    var el = $('docStatus-' + kind);
    if (el) { el.textContent = text || ''; el.className = 'doc-status' + (cls ? ' ' + cls : ''); }
  }

  function pickDoc(kind) {
    var input = $('docFileInput');
    if (!input) { toast('上传组件未就绪，请刷新页面', true); return; }
    detailState.pendingKind = kind;
    input.value = '';
    input.click();
  }

  function onDocFileChange(input) {
    var kind = detailState.pendingKind;
    detailState.pendingKind = '';
    var file = input && input.files && input.files[0];
    if (!kind || !file) return;
    var r = currentDetailRecord();
    if (!r) return;
    var ext = docExt(file.name);
    if (DOC_EXT.indexOf(ext) < 0) {
      setDocStatus(kind, '格式不支持（' + (ext ? '.' + ext : '无扩展名') + '），仅允许 PDF / Word / Excel（WPS 兼容）', 'bad');
      toast('仅支持 PDF / Word / Excel（WPS 兼容）格式文件', true);
      input.value = '';
      return;
    }
    if (file.size > DOC_MAX) {
      setDocStatus(kind, '文件超出 3MB（当前 ' + docSizeText(file.size) + '）', 'bad');
      toast('文件超过 3MB，请压缩后再上传', true);
      input.value = '';
      return;
    }
    setDocStatus(kind, '正在读取 ' + file.name + ' …', 'busy');
    var reader = new FileReader();
    reader.onload = function () {
      var dataUrl = String(reader.result || '');
      var docs = docsOf(r);
      var item = {
        id: uid('f'), name: file.name, size: file.size, ext: ext,
        dataUrl: dataUrl, at: today(), text: '', chars: 0, parseNote: '', parsedAt: ''
      };
      docs[kind].push(item);
      saveData(true);
      renderDetailPanel();
      setDocStatus(kind, '已上传，正在解析正文…', 'busy');
      parseDocText(kind, item);
    };
    reader.onerror = function () {
      setDocStatus(kind, '读取失败，请重新选择文件', 'bad');
    };
    reader.readAsDataURL(file);
  }

  // 调用服务端解析文件正文（PDF / DOCX / WPS），结果回写到文件记录
  function parseDocText(kind, item) {
    var base64 = String(item.dataUrl || '').split(',')[1] || '';
    if (!base64) {
      item.parseNote = '文件内容为空，未解析';
      saveData(true); renderDetailPanel();
      return;
    }
    if (typeof fetch !== 'function') {
      item.parseNote = '当前环境不支持自动解析，仅保存文件';
      saveData(true); renderDetailPanel();
      return;
    }
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, 25000);
    fetch('/api/doc/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: item.name, dataBase64: base64 }),
      signal: ctl ? ctl.signal : undefined
    }).then(function (res) { return res.json(); }).then(function (res) {
      clearTimeout(timer);
      if (res && res.ok && res.text) {
        item.text = String(res.text);
        item.chars = num(res.chars) || item.text.length;
        item.parseNote = res.note || '';
        item.parsedAt = today();
        saveData(true);
        renderDetailPanel();
        setDocStatus(kind, '解析完成：' + item.chars + ' 字', 'ok');
      } else {
        item.text = '';
        item.chars = 0;
        item.parseNote = (res && res.note) || '未能提取文本';
        saveData(true);
        renderDetailPanel();
        setDocStatus(kind, '文件已保存，但未能提取文本', '');
      }
    }).catch(function () {
      clearTimeout(timer);
      item.parseNote = '解析请求失败（服务不可用或超时）';
      saveData(true);
      renderDetailPanel();
      setDocStatus(kind, '文件已上传，正文解析失败', '');
    });
  }

  function removeDoc(kind, fileId) {
    var r = currentDetailRecord();
    if (!r) return;
    var arr = docsOf(r)[kind];
    var i = arr.findIndex(function (f) { return f.id === fileId; });
    if (i < 0) return;
    if (!confirmBox('确定删除「' + arr[i].name + '」？')) return;
    var name = arr[i].name;
    arr.splice(i, 1);
    saveData(true);
    renderDetailPanel();
    setDocStatus(kind, '已删除：' + name, '');
  }

  function downloadDoc(kind, fileId) {
    var r = currentDetailRecord();
    if (!r) return;
    var f = docsOf(r)[kind].find(function (x) { return x.id === fileId; });
    if (!f || !f.dataUrl) { toast('文件数据缺失，请重新上传', true); return; }
    var a = document.createElement('a');
    a.href = f.dataUrl;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 0);
  }

  function kvItem(k, v) {
    return '<div class="kv"><span class="kv-k">' + k + '</span><span class="kv-v">' + (v === '' || v === undefined || v === null ? '—' : v) + '</span></div>';
  }
  function docBox(kind) {
    var r = currentDetailRecord();
    var arr = r ? docsOf(r)[kind] : [];
    var st = detailState.status[kind];
    var out = '<div class="doc-box">' +
      '<div class="doc-box-head"><b>' + DOC_KIND_LABEL[kind] + '</b><span class="doc-box-hint">PDF / Word / Excel · 单个 ≤3MB</span></div>';
    if (arr && arr.length) {
      out += '<div class="doc-list">';
      arr.forEach(function (f) {
        out += '<div class="doc-item">' +
          '<span class="doc-ico">' + esc((f.ext || 'DOC').toUpperCase()) + '</span>' +
          '<div class="doc-meta"><b>' + esc(f.name) + '</b><span>' + docSizeText(f.size) + ' · ' + esc(f.at || '') +
          ' · ' + (f.text ? '已解析 ' + num(f.chars) + ' 字' : '未解析') + '</span></div>' +
          '<button class="mini-btn" type="button" onclick="downloadDoc(\'' + kind + '\',\'' + f.id + '\')">下载</button>' +
          '<button class="mini-btn del" type="button" onclick="removeDoc(\'' + kind + '\',\'' + f.id + '\')">删除</button>' +
          '</div>';
      });
      out += '</div>';
    } else {
      out += '<div class="doc-empty">尚未上传' + DOC_KIND_LABEL[kind] + '</div>';
    }
    out += '<button class="btn ghost sm doc-up-btn" type="button" onclick="pickDoc(\'' + kind + '\')">＋ 上传' + DOC_KIND_LABEL[kind] + '</button>' +
      '<div class="doc-status' + (st && st.cls ? ' ' + st.cls : '') + '" id="docStatus-' + kind + '">' + esc(st ? st.text : '') + '</div>' +
      '</div>';
    return out;
  }

  /* 采购 / 销售 / 过磅单据不再挂合同附件：合同原件统一在「合同制作 → 上传合同」中管理，
   * 单据只通过「关联合同」引用合同编号与档案。 */

  function setDocTab(tab) {
    detailState.docTab = tab === 'system' ? 'system' : 'upload';
    renderDetailPanel();
  }

  function renderDetailPanel() {
    var r = currentDetailRecord();
    if (!r) { closeDetailPanel(); return; }
    var amt = recAmount(r);
    var paid = num(r.paid);
    var invoiced = num(r.invoiced);
    var unpaid = amt - paid;
    var uninvoiced = paid - invoiced;   // 业务口径：未开票 = 已付 − 已开票
    var ps = payStatus(r);
    var iv = invoiceStateOf(r);
    var c = (state.data.contracts || []).filter(function (x) { return x.docType !== 'weigh'; }).find(function (x) {
      return (r.contractId && x.id === r.contractId) || (r.contract && x.no === r.contract);
    });
    var invList = (state.data.invoices || []).filter(function (v) { return v.recordNo === r.no || v.recordId === r.id; });

    if ($('detailTitle')) $('detailTitle').textContent = (r.type === '采购' ? '采购合同' : '销售合同') + '详情';
    if ($('detailSub')) $('detailSub').textContent = (r.contract || r.no || '') + ' · ' + (r.party || '');

    var h = '<div class="detail-badges">' +
      '<span class="tag ' + iv.cls + '">发票' + iv.label + '</span>' +
      '<span class="tag ' + (ps === '已结清' ? 'paid' : ps === '部分结清' ? 'part' : 'unpaid') + '">' + ps + '</span>' +
      '<span class="tag ' + (r.type === '销售' ? 'sale' : 'buy') + '">' + esc(r.type) + '</span>' +
      '</div>';

    h += '<div class="detail-sec"><div class="detail-sec-title">基本信息</div><div class="kv-grid">' +
      kvItem('合同编号', esc(r.contract || r.no || '')) +
      kvItem('业务日期', esc(r.date || '')) +
      kvItem('往来单位', esc(r.party || '')) +
      kvItem('业务类型', esc(r.type || '')) +
      '</div></div>';

    h += '<div class="detail-sec"><div class="detail-sec-title">货物与结算</div><div class="kv-grid">' +
      kvItem('产品名称', esc(r.product || '')) +
      kvItem('规格', esc(r.spec || '')) +
      kvItem('粒度', esc(r.gran || '—')) +
      kvItem('合同吨位', qty(r.qty) + ' 吨') +
      kvItem('实际吨位', (r.actualQty === '' || r.actualQty === undefined) ? '同合同' : qty(r.actualQty) + ' 吨') +
      kvItem('单价', '¥' + money(r.price)) +
      kvItem('结算金额', '<b>¥' + money(amt) + '</b>') +
      '</div></div>';

    h += '<div class="detail-sec"><div class="detail-sec-title">款项与发票</div><div class="kv-grid">' +
      kvItem('已付金额', '¥' + money(paid)) +
      kvItem('未付金额', '¥' + money(unpaid)) +
      kvItem('已开票金额', '¥' + money(invoiced)) +
      kvItem('未开票金额', '¥' + money(uninvoiced) + (uninvoiced < -0.01 ? '（已超开 ¥' + money(Math.abs(uninvoiced)) + '）' : '')) +
      kvItem('发票状态', '<span class="tag ' + iv.cls + '">' + iv.label + '</span>') +
      kvItem('收付状态', '<span class="tag ' + (ps === '已结清' ? 'paid' : ps === '部分结清' ? 'part' : 'unpaid') + '">' + ps + '</span>') +
      '</div></div>' +

    '<div class="detail-sec"><div class="detail-sec-title">发货状态</div><div class="kv-grid">' +
      kvItem('已出数量', qty(recShipped(r)) + ' 吨') +
      kvItem('未出数量', qty(recUnshipped(r)) + ' 吨') +
      kvItem('已付', '¥' + money(paid)) +
      kvItem('未付', '¥' + money(Math.max(0, unpaid))) +
      kvItem('发货状态', '<span class="tag ' + shipTagCls(shipStatus(r))[0] + '">' + shipTagCls(shipStatus(r))[1] + '</span>') +
      '</div></div>';

    h += '<div class="detail-sec"><div class="detail-sec-title">发票登记（' + invList.length + ' 张）</div>';
    if (!invList.length) {
      h += '<div class="detail-empty">暂无发票登记。可在「发票记录」页登记后，此处自动同步。</div>';
    } else {
      h += '<table class="detail-tbl"><thead><tr><th>发票号码</th><th>开票日期</th><th>方向</th><th class="r">金额</th><th>状态</th></tr></thead><tbody>';
      invList.forEach(function (v) {
        h += '<tr><td class="left">' + esc(v.no) + '</td><td>' + esc(v.date || '') + '</td><td>' + (v.direction === 'out' ? '销项' : '进项') + '</td>' +
          '<td class="num">¥' + money(v.amount) + '</td><td>' + esc(v.status || '') + '</td></tr>';
      });
      h += '</tbody></table>';
    }
    h += '</div>';

    h += '<div class="detail-sec"><div class="detail-sec-title">合同内容</div>';
    var docHtml = '';
    var derived = false;
    var cv = c;
    if (!cv) {
      // 该单据未登记合同档案时，用单据数据即时生成一份正文，保证「合同内容」始终可见
      cv = {
        no: r.contract || r.no, date: r.date, supplier: ISSUER, party: r.party || '',
        product: r.product || '', spec: r.spec || '', gran: r.gran || '',
        qty: r.qty, price: r.price, amount: amt,
        place: '网签', goods: r.note || '', prepayDate: '', deliverDate: ''
      };
      derived = true;
    }
    if (cv && window.ContractKit && window.ContractKit.Export && window.ContractKit.Export.contractHtml) {
      try { docHtml = window.ContractKit.Export.contractHtml(cv); } catch (e) { docHtml = ''; }
    }
    /* 合同正文：优先展示「关联合同」上传原件的解析文本；历史上传给单据本身的合同文件不再展示，
     * 文件仍保留在数据里（不删除），统一改由「合同制作 → 上传合同」管理。 */
    var linkedAtt = c && c.attachment && c.attachment.text ? c.attachment : null;
    var tab = detailState.docTab;
    if (tab !== 'system' && tab !== 'upload') tab = linkedAtt ? 'upload' : 'system';
    if (tab === 'upload' && !linkedAtt) tab = 'system';
    if (linkedAtt) {
      h += '<div class="doc-tabs">' +
        '<button type="button" class="doc-tab' + (tab === 'upload' ? ' on' : '') + '" onclick="setDocTab(\'upload\')">合同原件正文</button>' +
        '<button type="button" class="doc-tab' + (tab === 'system' ? ' on' : '') + '" onclick="setDocTab(\'system\')">系统合同正文</button>' +
        '</div>';
    }
    if (tab === 'upload' && linkedAtt) {
      h += '<div class="detail-note">以下文本由关联合同「' + esc(c.no || '') + '」的原件「' + esc(linkedAtt.name) + '」自动解析（' + num(linkedAtt.chars || linkedAtt.text.length) + ' 字），排版可能与原件不同，内容以原件为准。</div>' +
        '<div class="doc-text">' + esc(linkedAtt.text) + '</div>';
    } else {
      if (docHtml) {
        h += '<div class="detail-note">' + (derived
          ? '该单据未关联「合同制作」中的合同档案，以下正文依据单据数据生成，仅用于核对。'
          : '合同正文来自「合同制作」中已登记的合同档案。') + '</div>' +
          '<div class="detail-doc nc-paper">' + docHtml + '</div>';
      } else {
        h += '<div class="detail-empty">暂无可展示的合同正文。可在「合同制作」补录合同后查看。</div>';
      }
    }
    h += '</div>';

    h += '<div class="detail-sec"><div class="detail-sec-title">发票文件</div>' + docBox('invoice') + '</div>';

    var bodyEl = $('detailBody');
    var keepTop = bodyEl ? bodyEl.scrollTop : 0;
    if (bodyEl) { bodyEl.innerHTML = h; bodyEl.scrollTop = keepTop; }
  }

  /* ---------------- 发票 ---------------- */
  /* 发票登记沿用原口径：仍以单据为核销对象（未开金额按单据计算）；
     新增「选择合同」入口，选定后自动带出该合同的产品名称、规格、单价、结算金额，
     并自动匹配该合同对应的单据，减少手工回查。 */
  var invoiceSyncLock = false;

  function invoiceRound(n) { return Math.round(num(n) * 100) / 100; }

  function invoiceContracts() {
    return (state.data.contracts || []).filter(function (c) {
      return c && c.docType !== 'weigh' && (c.no || c.party || c.product);
    });
  }

  function invoiceContractInfo(c) {
    if (!c) return { product: '', spec: '', gran: '', price: '', settle: '' };
    var amount = c.amount;
    if (amount === undefined || amount === null || amount === '') amount = num(c.qty) * num(c.price);
    return {
      product: c.product || '',
      spec: c.spec || '',
      gran: c.gran || '',
      price: c.price === undefined || c.price === null || c.price === '' ? '' : num(c.price),
      settle: invoiceRound(amount)
    };
  }

  function invoiceRecordInfo(r) {
    if (!r) return { product: '', spec: '', gran: '', price: '', settle: '' };
    return {
      product: r.product || '',
      spec: r.spec || '',
      gran: r.gran || '',
      price: r.price === undefined || r.price === null || r.price === '' ? '' : num(r.price),
      settle: invoiceRound(recAmount(r)).toFixed(2)
    };
  }

  function setInvoiceRecordTip(text) {
    var el = $('ivf-record-tip');
    if (el) el.textContent = text || '选定合同后自动匹配对应单据；无匹配时可手动选择';
  }

  function setInvoiceProduct(info) {
    info = info || {};
    if ($('ivf-product')) $('ivf-product').value = info.product || '';
    if ($('ivf-spec')) $('ivf-spec').value = info.spec || '';
    if ($('ivf-gran')) $('ivf-gran').value = info.gran || '';
    if ($('ivf-price')) $('ivf-price').value = (info.price === '' || info.price === undefined) ? '' : info.price;
    if ($('ivf-settle')) $('ivf-settle').value = (info.settle === '' || info.settle === undefined) ? '' : info.settle;
  }

  /* 按合同找单据：优先精确关联（contractId / 合同编号）；
     历史数据中单据先录入、合同后补录的情况很常见，此时退一步按「往来单位+产品(+规格)」匹配，
     且仅在唯一命中时才自动选中，避免把发票挂到错误的单据上。
     返回 { record, weak } 或 null。 */
  function invoiceFindRecordForContract(c) {
    if (!c) return null;
    var list = state.data.records || [];
    var pool = list.filter(function (r) {
      return (c.id && r.contractId === c.id) || (c.no && r.contract === c.no);
    });
    var weak = false;
    if (!pool.length) {
      var cand = list.filter(function (r) {
        if (!c.party || r.party !== c.party) return false;
        if (!c.product || r.product !== c.product) return false;
        if (c.spec && r.spec && r.spec !== c.spec) return false;
        return true;
      });
      if (cand.length === 1) { pool = cand; weak = true; }
    }
    if (!pool.length) return null;
    /* 多张单据时优先选剩余可开票额度最大的，避免默认落到已开满的单据 */
    pool = pool.slice().sort(function (a, b) {
      return (recAmount(b) - num(b.invoiced)) - (recAmount(a) - num(a.invoiced));
    });
    return { record: pool[0], weak: weak };
  }

  function invoiceFindContractForRecord(r) {
    if (!r) return null;
    var list = state.data.contracts || [];
    if (r.contractId) {
      var byId = list.find(function (c) { return c.id === r.contractId && c.docType !== 'weigh'; });
      if (byId) return byId;
    }
    if (r.contract) {
      return list.find(function (c) { return c.no === r.contract && c.docType !== 'weigh'; }) || null;
    }
    return null;
  }

  function renderInvoice() {
    var kw = ($('if-kw') ? $('if-kw').value : '').trim().toLowerCase();
    var dir = $('if-dir') ? $('if-dir').value : '';
    var list = state.data.invoices.filter(function (v) {
      if (dir && v.direction !== dir) return false;
      if (kw && [v.no, v.party, v.recordNo, v.contractNo, v.product, v.spec, v.gran].join(' ').toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date || '').localeCompare(a.date || ''); });
    $('invoiceCount').textContent = '共 ' + list.length + ' 张发票';
    if (!list.length) { $('tbl-invoice').innerHTML = '<div class="empty">暂无发票登记</div>'; return; }
    var html = '<table class="tbl-sticky-ops"><thead><tr><th>方向</th><th>发票号码</th><th>开票日期</th><th>往来单位</th><th>产品/规格/粒度</th><th>关联单据</th><th>状态</th><th>金额</th><th>税率</th><th>备注</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function (v) {
      var prod = [v.product, v.spec, v.gran].filter(Boolean).join(' / ');
      html += '<tr><td><span class="tag ' + (v.direction === 'out' ? 'sale' : 'buy') + '">' + (v.direction === 'out' ? '销项' : '进项') + '</span></td>' +
        '<td class="left">' + esc(v.no) + '</td><td>' + esc(v.date) + '</td><td class="left">' + esc(v.party) + '</td>' +
        '<td class="left">' + esc(prod || '—') + '</td>' +
        '<td class="left">' + esc(v.recordNo || '—') + (v.contractNo ? '<div class="calc-tip">合同 ' + esc(v.contractNo) + '</div>' : '') + '</td>' +
        '<td>' + esc(v.status) + '</td><td class="num">¥' + money(v.amount) + '</td><td>' + num(v.tax) + '%</td>' +
        '<td class="left">' + esc(v.note || '—') + '</td><td><button class="mini-btn del" onclick="delInvoice(\'' + v.id + '\')">撤销</button></td></tr>';
    });
    html += '</tbody></table>';
    $('tbl-invoice').innerHTML = html;
  }

  function openInvoiceForm() {
    var sel = $('ivf-record');
    sel.innerHTML = '<option value="">请选择单据</option>' + state.data.records.map(function (r) {
      return '<option value="' + r.id + '">' + esc(r.date + ' | ' + r.type + ' | ' + r.party + ' | ' + r.product + ' | ¥' + money(recAmount(r))) + '</option>';
    }).join('');
    var csel = $('ivf-contract');
    if (csel) {
      csel.innerHTML = '<option value="">— 不按合同带出 —</option>' + invoiceContracts().map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc((c.no || '(无编号)') + ' | ' + (c.party || '') + ' | ' + (c.product || '')) + '</option>';
      }).join('');
    }
    $('ivf-direction').value = 'out'; $('ivf-status').value = '已开票';
    $('ivf-no').value = ''; $('ivf-date').value = today(); $('ivf-amount').value = 0; $('ivf-tax').value = 13; $('ivf-remain').value = ''; $('ivf-note').value = '';
    setInvoiceProduct(null);
    setInvoiceRecordTip('');
    showModal('invoiceMask');
  }

  function onInvoiceRecordChange() {
    calcInvoiceForm();
    /* 切换单据时，开票金额重置为该单据的未开金额（按实际吨位结算），避免沿用上一张单据的数值 */
    var remain = num($('ivf-remain').value);
    $('ivf-amount').value = remain > 0 ? invoiceRound(remain) : 0;
  }

  /* 选择合同：带出产品信息 → 自动匹配单据 → 默认开票金额取未开金额 */
  function onInvoiceContractChange() {
    var cid = $('ivf-contract') ? $('ivf-contract').value : '';
    var c = cid ? (state.data.contracts || []).find(function (x) { return x.id === cid; }) : null;
    setInvoiceProduct(invoiceContractInfo(c));
    if (!c) return;
    var hit = invoiceFindRecordForContract(c);
    if (!hit) {
      if ($('ivf-remain')) $('ivf-remain').value = '';
      setInvoiceRecordTip('该合同暂无可匹配单据，请手动选择；若确无单据，请先在采购/销售出库登记');
      toast('合同 ' + (c.no || '') + ' 暂无对应单据，请先在采购/销售出库登记单据', true);
      return;
    }
    invoiceSyncLock = true;
    $('ivf-record').value = hit.record.id;
    invoiceSyncLock = false;
    calcInvoiceForm({ keepProduct: true });
    setInvoiceRecordTip(hit.weak
      ? '已按往来单位与产品匹配到单据，请核对后登记'
      : '已匹配合同对应单据');
    if (num($('ivf-amount').value) === 0) {
      var remain = num($('ivf-remain').value);
      if (remain > 0) $('ivf-amount').value = invoiceRound(remain);
    }
  }

  /* opts.keepProduct: 由合同驱动的调用，避免反向覆盖刚带出的产品信息 */
  function calcInvoiceForm(opts) {
    opts = opts || {};
    var id = $('ivf-record').value;
    var r = state.data.records.find(function (x) { return x.id === id; });
    if (!r) {
      $('ivf-remain').value = '';
      if ($('ivf-qty')) $('ivf-qty').value = '';
      if ($('ivf-actual')) $('ivf-actual').value = '';
      if ($('ivf-invoiced')) $('ivf-invoiced').value = '';
      if (!opts.keepProduct && !invoiceSyncLock) {
        if ($('ivf-contract')) $('ivf-contract').value = '';
        setInvoiceProduct(null);
      }
      return;
    }
    $('ivf-direction').value = r.type === '销售' ? 'out' : 'in';
    var remain = recAmount(r) - num(r.invoiced);
    /* 合同吨位 / 实际吨位 / 已开金额 / 未开金额：全部按所选单据取值，只用于本表单展示与核算 */
    if ($('ivf-qty')) $('ivf-qty').value = qty(num(r.qty));
    if ($('ivf-actual')) $('ivf-actual').value = qty(recQty(r));
    if ($('ivf-invoiced')) $('ivf-invoiced').value = num(r.invoiced).toFixed(2);
    if ($('ivf-settle')) $('ivf-settle').value = recAmount(r).toFixed(2);
    $('ivf-remain').value = remain.toFixed(2);
    if (opts.keepProduct) return;
    /* 单据 → 合同反向同步：单据有合同档案时自动选中并带出合同产品信息 */
    var c = invoiceFindContractForRecord(r);
    if ($('ivf-contract')) $('ivf-contract').value = c ? c.id : '';
    setInvoiceProduct(c ? invoiceContractInfo(c) : invoiceRecordInfo(r));
  }

  function saveInvoiceForm() {
    var id = $('ivf-record').value;
    var r = state.data.records.find(function (x) { return x.id === id; });
    if (!r) { toast('请选择单据（可先选择合同自动匹配）', true); return; }
    var no = $('ivf-no').value.trim();
    if (!no) { toast('请填写发票号码', true); return; }
    var amount = num($('ivf-amount').value);
    var cid = $('ivf-contract') ? $('ivf-contract').value : '';
    var c = cid ? (state.data.contracts || []).find(function (x) { return x.id === cid; }) : null;
    var v = {
      id: uid('v'), recordId: id, recordNo: r.no, party: r.party,
      contractId: c ? c.id : (r.contractId || ''), contractNo: c ? (c.no || '') : (r.contract || ''),
      product: $('ivf-product') ? $('ivf-product').value : (r.product || ''),
      spec: $('ivf-spec') ? $('ivf-spec').value : (r.spec || ''),
      gran: $('ivf-gran') ? $('ivf-gran').value : (r.gran || ''),
      price: num($('ivf-price') ? $('ivf-price').value : r.price),
      settleAmount: $('ivf-settle') ? num($('ivf-settle').value) : recAmount(r),
      contractQty: num(r.qty), actualQty: recQty(r),
      direction: $('ivf-direction').value, status: $('ivf-status').value,
      no: no, date: $('ivf-date').value || today(), amount: amount, tax: num($('ivf-tax').value),
      note: $('ivf-note').value.trim()
    };
    state.data.invoices.push(v);
    // 累加订单已开票金额
    r.invoiced = num(r.invoiced) + amount;
    r.invstatus = r.invoiced >= recAmount(r) ? '已开票' : (r.invoiced > 0 ? '部分开票' : '未开票');
    closeModal('invoiceMask'); saveData(true); renderAll(); toast('发票已登记，订单开票金额已更新');
  }
  function delInvoice(id) {
    if (!confirmBox('确定撤销这张发票登记吗？（订单已开票金额将相应扣减）')) return;
    var idx = state.data.invoices.findIndex(function (v) { return v.id === id; });
    if (idx < 0) return;
    var v = state.data.invoices[idx];
    var r = state.data.records.find(function (x) { return x.id === v.recordId; });
    if (r) {
      r.invoiced = Math.max(0, num(r.invoiced) - num(v.amount));
      r.invstatus = r.invoiced >= recAmount(r) ? '已开票' : (r.invoiced > 0 ? '部分开票' : '未开票');
    }
    state.data.invoices.splice(idx, 1);
    saveData(true); renderAll(); toast('发票已撤销');
  }

  /* ---------------- 利润测算 ---------------- */
  function renderProfit() {
    var tax = num($('set-tax').value), sellRate = num($('set-sell').value), mgmtRate = num($('set-mgmt').value), other = num($('set-other').value);
    var sale = 0, buy = 0;
    state.data.records.forEach(function (r) { var a = recAmount(r); if (r.type === '销售') sale += a; else buy += a; });
    var saleNet = sale / (1 + tax), buyNet = buy / (1 + tax);
    var gross = saleNet - buyNet;
    var sellFee = saleNet * sellRate, mgmtFee = saleNet * mgmtRate;
    var net = gross - sellFee - mgmtFee - other;
    var margin = saleNet ? (net / saleNet * 100) : 0;
    $('profitBox').innerHTML = [
      pf('销售收入（不含税）', '¥' + money(saleNet)),
      pf('销售成本（不含税）', '¥' + money(buyNet)),
      pf('销售费用', '¥' + money(sellFee)),
      pf('管理费用', '¥' + money(mgmtFee)),
      pf('其他固定费用', '¥' + money(other)),
      pf('毛利', '¥' + money(gross), gross < 0 ? 'neg' : ''),
      pf('净利润', '¥' + money(net), 'hl' + (net < 0 ? ' neg' : '')),
      pf('净利率', margin.toFixed(2) + '%', net < 0 ? 'neg' : ''),
      pf('毛利率', saleNet ? (gross / saleNet * 100).toFixed(2) + '%' : '—')
    ].join('');
  }
  function pf(label, value, cls) { return '<div class="pf ' + (cls || '') + '"><div class="l">' + label + '</div><div class="v">' + value + '</div></div>'; }

  /* ---------------- 数据管理 ---------------- */
  function renderDataPage() {
    var d = state.data;
    $('dataInfo').textContent = '当前数据：' + d.clients.length + ' 家客户 / ' + d.records.length + ' 笔单据 / ' + d.products.length + ' 种商品 / ' + d.invoices.length + ' 张发票 / ' + (d.contracts || []).length + ' 份合同与磅单。原始数据快照保存时间：' + (d.savedAt || '—');
  }
  /* ---------------- 合同生成（基于铁合金 SF 模板） ---------------- */
  function contractNoByDate(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    if (!m) m = /^(\d{4})-(\d{2})-(\d{2})/.exec(new Date().toISOString().slice(0, 10));
    return 'WKHC-SF-' + m[1] + m[2] + m[3];
  }
  function openContractForm(id) {
    var r = (state.data.records || []).filter(function (x) { return x.id === id; })[0];
    if (!r) { toast('未找到该销售单'); return; }
    var d = r.date || new Date().toISOString().slice(0, 10);
    var client = (state.data.clients || []).filter(function (c) { return c.name === r.party; })[0] || {};
    $('c-recordId').value = r.id;
    $('c-no').value = r.contract || r.no || contractNoByDate(d);
    $('c-date').value = d;
    $('c-supplier').value = ISSUER;
    $('c-buyer').value = r.party || '';
    $('c-product').value = r.product || '';
    $('c-spec').value = r.spec || '';
    $('c-qty').value = recQty(r);
    $('c-price').value = num(r.price);
    $('c-bank').value = client.bank || '';
    $('c-bankno').value = client.bankno || '';
    $('c-taxno').value = client.taxno || '';
    $('c-address').value = client.address || '';
    $('c-contact').value = client.contact || '';
    $('c-goods').value = r.note || '';
    calcContract();
    showModal('contractMask');
  }
  function onContractDateChange() {
    var d = $('c-date').value;
    if (d) $('c-no').value = contractNoByDate(d);
  }
  function calcContract() {
    var a = Math.round(num($('c-qty').value) * num($('c-price').value) * 100) / 100;
    $('c-amount').value = '¥' + money(a);
  }
  function generateContractFile(ev) {
    var buyer = ($('c-buyer').value || '').trim();
    if (!buyer) { toast('请填写需方名称'); $('c-buyer').focus(); return; }
    var qty = num($('c-qty').value), price = num($('c-price').value);
    if (qty <= 0 || price <= 0) { toast('数量与单价需大于 0'); return; }
    var payload = {
      record: { id: $('c-recordId').value },
      no: ($('c-no').value || '').trim() || contractNoByDate($('c-date').value),
      date: $('c-date').value || new Date().toISOString().slice(0, 10),
      supplier: ($('c-supplier').value || '').trim(),
      buyer: buyer,
      product: ($('c-product').value || '').trim(),
      spec: ($('c-spec').value || '').trim(),
      gran: ($('c-gran') ? $('c-gran').value : '') || '',
      qty: qty,
      price: price,
      bank: ($('c-bank').value || '').trim(),
      bankno: ($('c-bankno').value || '').trim(),
      taxno: ($('c-taxno').value || '').trim(),
      address: ($('c-address').value || '').trim(),
      contact: ($('c-contact').value || '').trim(),
      goods: ($('c-goods').value || '').trim()
    };
    var btn = ev && ev.target;
    if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
    // 二进制下载需单独处理，不能直接走 api() 的 json 解析
    var sc = '';
    try { var m = /(?:^|[?&])sharecode=([^&#]+)/.exec(window.location.search || ''); if (m) sc = '?sharecode=' + encodeURIComponent(m[1]); } catch (e) {}
    return fetch('/api/contract/generate' + sc, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || '生成失败'); });
      return r.blob().then(function (blob) {
        var cd = r.headers.get('Content-Disposition') || '';
        var fn = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/) || [])[1] || '购销合同.xlsx');
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = fn; document.body.appendChild(a); a.click();
        setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
        toast('合同已生成，已另存到浏览器下载目录');
        closeModal('contractMask');
      });
    }).catch(function (e) { toast('合同生成失败：' + e.message); })
      .then(function () { if (btn) { btn.disabled = false; btn.textContent = '生成并下载 Excel'; } });
  }

  function downloadBlob(content, filename, type) {
    var blob = new Blob([content], { type: type || 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);
  }
  function exportJSON() {
    var out = deepClone(state.data);
    out.savedAt = new Date().toISOString();
    downloadBlob(JSON.stringify(out, null, 2), '纬坤寰宸进销平台_备份_' + today() + '.json', 'application/json');
    toast('备份已导出');
  }
  function importJSON(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var obj = JSON.parse(e.target.result);
        if (!obj.records || !Array.isArray(obj.records)) throw new Error('文件格式不正确，缺少 records 字段');
        state.data = obj; normalize(); saveData(true); renderAll(); toast('数据导入成功');
      } catch (err) { toast('导入失败：' + err.message, true); }
      event.target.value = '';
    };
    reader.readAsText(file, 'utf-8');
  }
  function resetToOriginal() {
    if (!confirmBox('确定恢复到原始数据吗？您后续新增/修改的数据将全部丢失。')) return;
    state.data = initialData(); saveData(true); renderAll(); toast('已恢复原始数据');
  }
  function clearAll() {
    if (!confirmBox('确定清空全部数据吗？此操作不可撤销。')) return;
    state.data = { savedAt: new Date().toISOString(), initialized: true, clients: [], records: [], products: [], invoices: [], contracts: [] };
    saveData(true); renderAll(); toast('数据已清空');
  }

  /* ---------------- 模态框与数据列表 ---------------- */
  function showModal(id) { $(id).classList.add('show'); }
  function closeModal(id) { $(id).classList.remove('show'); }

  function refreshDatalists() {
    function fill(id, arr) {
      var el = $(id); if (!el) return;
      el.innerHTML = arr.filter(function (v) { return v; }).map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join('');
    }
    var clients = state.data.clients.map(function (c) { return c.name; });
    var suppliers = state.data.clients.filter(function (c) { return c.category === '供应商' || c.category === '客户+供应商'; }).map(function (c) { return c.name; });
    // 根据当前单据类型切换往来单位提示
    var type = $('f-type2') ? $('f-type2').value : '采购';
    fill('partyList', type === '采购' ? (suppliers.length ? suppliers : clients) : clients);
    /* 产品名称只允许白名单四类，不再提供自由输入的候选 */
    fill('productList', window.PRODUCT_NAMES);
    // 规格：历史产品名 + 档案中已有值
    var specSet = (window.SPEC_NAMES || []).concat((state.data.products || []).map(function (p) { return p.spec; }));
    (state.data.contracts || []).forEach(function (c) { if (c.spec) specSet.push(c.spec); });
    (state.data.records || []).forEach(function (r) { if (r.spec) specSet.push(r.spec); });
    fill('specList', specSet.filter(function (v, i, a) { return v && a.indexOf(v) === i; }));
    // 粒度：配置清单 + 历史数据中的旧值（旧账仍可编辑，不强行改写）
    var granSet = (window.GRAN_NAMES || []).slice();
    (state.data.contracts || []).forEach(function (c) { if (c.gran) granSet.push(c.gran); });
    (state.data.records || []).forEach(function (r) { if (r.gran) granSet.push(r.gran); });
    (state.data.products || []).forEach(function (p) { if (p.gran) granSet.push(p.gran); });
    var granSel = $('f-gran');
    if (granSel && granSel.tagName === 'SELECT') {
      var curGran = granSel.value;
      var vals = granSet.filter(function (v, i, a) { return v && a.indexOf(v) === i; });
      if (curGran && vals.indexOf(curGran) < 0) vals.push(curGran);
      granSel.innerHTML = vals.map(function (v) {
        return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
      }).join('');
      granSel.value = curGran || '';
    } else {
      fill('granList', granSet.filter(function (v, i, a) { return v && a.indexOf(v) === i; }));
    }
    // 合同列表下拉（制作合同里的合同编号 datalist + 销售单的合同 datalist）
    var conNos = (state.data.contracts || []).filter(function (c) { return c.docType !== 'weigh'; }).map(function (c) { return c.no; }).filter(function (v) { return v; });
    state.data.records.forEach(function (r) { if (r.contract) conNos.push(r.contract); });
    fill('contractList', conNos.filter(function (v, i, a) { return a.indexOf(v) === i; }));
    // 销售/采购单表单的"选择合同"下拉：仅列合同（不含出库磅单）
    var sel = $('f-selectContract');
    if (sel) {
      var cur = sel.value;
      var opts = '<option value="">— 不关联合同 —</option>';
      (state.data.contracts || []).forEach(function (c) {
        if (c.docType === 'weigh') return;
        opts += '<option value="' + esc(c.id) + '">' + esc(c.no) + (c.party ? ' · ' + esc(c.party) : '') + '</option>';
      });
      sel.innerHTML = opts;
      sel.value = cur;
    }
  }

  /* ---------------- 初始化 ---------------- */
  function bindGlobal() {
    document.querySelectorAll('#nav button').forEach(function (b) {
      b.addEventListener('click', function () { navigate(b.dataset.page); });
    });
    document.querySelectorAll('.mask').forEach(function (m) {
      m.addEventListener('click', function (e) { if (e.target === m) closeModal(m.id); });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') document.querySelectorAll('.mask.show').forEach(function (m) { closeModal(m.id); });
    });
    window.addEventListener('resize', function () {
      /* 退出登录 / 试用切换后 state.data 可能为 null，此时不做图表重绘，避免空指针 */
      if (state.page === 'dash' && state.data && Array.isArray(state.data.records)) {
        drawTrendChart($('chartTrend'), state.data.records);
        drawStatusChart($('chartStatus'), state.data.records);
        drawPartyChart($('chartParty'), state.data.records);
      }
    });
  }

  function enterTrialMode() {
    state.user = { name: '试用用户' };
    $('loginScreen').style.display = 'none';
    $('appRoot').style.display = 'flex';
    var badge = $('userBadge');
    if (badge) {
      badge.style.display = 'inline-flex';
      badge.innerHTML = '<span class="ew-avatar"><img src="assets/brand/logo-tile.png" alt=""></span>' + (LOCAL_PREVIEW ? '本地预览（本机）' : '试用模式（本机）');
      badge.style.background = '#fff3cd'; badge.style.color = '#8a6d00';
    }
    var lg = $('btnLogout');
    if (lg) { lg.textContent = LOCAL_PREVIEW ? '返回登录' : '退出试用'; lg.style.display = 'inline-block'; }
    // 本地预览常驻提示条：明确「不会写云端」，避免把测试数据当正式数据
    var bar = $('localPreviewBar');
    if (bar && (LOCAL_PREVIEW || TRIAL)) {
      bar.style.display = 'flex';
      var link = $('localPreviewLink');
      if (link) link.href = publishedUrl();
    }
    return loadData().then(function () {
      navigate('dash');
      toast(LOCAL_PREVIEW ? '本地测试模式：无需登录，数据只存本机' : '试用模式：数据仅存本机浏览器，不会写入云端');
    });
  }

  /* 从登录页点「测试模式进入」：写回 trial=1 后重进，保证状态一致 */
  function enterTrialFromLogin() {
    try {
      var u = new URL(location.href);
      u.searchParams.set('trial', '1');
      location.href = u.toString();
    } catch (e) {
      TRIAL = true;
      enterTrialMode();
    }
  }

  /* 退出测试模式：本地预览 → 跳正式发布地址登录；线上试用 → 清本机数据回登录页 */
  function exitTrialMode() {
    if (LOCAL_PREVIEW) {
      var target = publishedUrl();
      try { window.open(target, '_blank'); } catch (e) {}
      toast('已打开发布地址，请用账号登录（本地测试数据仍保留在本机）');
      return;
    }
    if (!confirmBox('退出试用将清空本机试用数据，确定继续？')) return;
    try { localStorage.removeItem(TRIAL_KEY); } catch (e) {}
    var u = new URL(location.href); u.searchParams.delete('trial');
    location.href = u.pathname + u.search;
  }

  /* 登录页适配：提示本机/局域网的登录方式；WorkBuddy 入口只在能力不足时才禁用 */
  function prepareLoginScreen() {
    var hint = $('loginLocalHint'), tabWb = $('tabWb'), alt = $('btnTrial');
    var pub = $('loginPublishedLink'), barLink = $('localPreviewLink');
    var target = publishedUrl();
    if (pub) pub.href = target;
    if (barLink) barLink.href = target;
    if (hint) hint.style.display = LOCAL_PREVIEW ? 'block' : 'none';
    if (tabWb) {
      /* 标签保持可点：禁用后点击零反馈，用户只会判断「坏了」。
         点了会立刻说明为什么不能走这条路，并给出可直接使用的替代路径。 */
      tabWb.disabled = false;
      tabWb.title = LOGIN_ENV.canOAuth ? '' : LOGIN_ENV.reason;
      var wbHint = $('loginWbHint');
      if (wbHint) {
        wbHint.textContent = LOGIN_ENV.canOAuth
          ? '将跳转到 WorkBuddy 授权页，授权后自动回到本平台。'
          : LOGIN_ENV.reason + '请用「账号登录」，或打开 ' + target + ' 登录。';
      }
    }
    if (alt) alt.textContent = (LOCAL_PREVIEW ? '测试模式进入' : '试用模式进入') + '（免登录，数据存本机）';
  }

  function init() {
    bindGlobal();
    updateHeroDate();
    prepareLoginScreen();

    if (TRIAL) {
      hideCloudLoading();
      enterTrialMode();
      return;
    }

    return checkLocalSession();
  }

  /* 先看本地账号是否已登录：已登录直接进账套；未登录再走云端/登录页 */
  function checkLocalSession() {
    return fetch('/api/session', { credentials: 'same-origin' })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (s) {
        if (s && s.loggedIn && s.user) return enterLocalSession(s.user);
        return startCloudLogin();
      })
      .catch(function () { return startCloudLogin(); });
  }

  function startCloudLogin() {
    cloud = initCloud();
    if (!cloud) {
      $('loginScreen').style.display = 'flex';
      $('appRoot').style.display = 'none';
      /* 账号登录不依赖云组件，不能把云通道的报错红字写到账号面板顶部。
         仅在云端通道（手机验证码 / WorkBuddy）面板内提示，账号面板保持干净。 */
      var cloudMsg = '云端组件未能加载，请检查网络后刷新，或直接使用账号登录';
      var ePhone = $('loginError');
      var eWb = $('loginErrorWb');
      var eAcc = $('loginErrorAcc');
      if (ePhone) ePhone.textContent = cloudMsg;
      if (eWb) eWb.textContent = cloudMsg;
      if (eAcc) eAcc.textContent = '';
      var wbBtn = $('btnWbLogin');
      if (wbBtn) { wbBtn.disabled = true; wbBtn.classList.add('is-disabled'); }
      return;
    }

    showCloudLoading('正在检查登录状态…');
    // 先处理 WorkBuddy OAuth 回调
    var url = new URL(location.href);
    var hasCb = url.searchParams.has('code') || url.searchParams.has('error');
    var provider = url.searchParams.get('provider');

    function continueStartup() {
      cloud.auth.getSession().then(function (r) {
        var session = (r && r.data) || null;
        if (!session) {
          hideCloudLoading();
          $('loginScreen').style.display = 'flex';
          $('appRoot').style.display = 'none';
          return;
        }
        return enterApp(session);
      }).catch(function () {
        hideCloudLoading();
        $('loginScreen').style.display = 'flex';
        $('appRoot').style.display = 'none';
      });
    }

    /* 回调判定放宽：中继回跳在个别情况下不带 provider，旧逻辑要求 provider === 'workbuddy'，
       会把回跳当成普通访问 → 静默回到登录页、无任何报错。这里与 SDK 的宽容判定保持一致。 */
    var isWbCb = hasCb && typeof cloud.auth.handleWorkBuddyCallback === 'function' &&
      (provider === 'workbuddy' || (!provider && url.searchParams.has('state')));

    if (isWbCb) {
      cloud.auth.handleWorkBuddyCallback().then(function (r) {
        var session = (r && r.data) || null;
        var err = (r && r.error) || null;
        ['code', 'state', 'provider'].forEach(function (k) { url.searchParams.delete(k); });
        history.replaceState(null, '', url.pathname + url.search + url.hash);
        if (err || !session) {
          hideCloudLoading(); $('loginScreen').style.display = 'flex';
          var msg = err ? (err.message || '授权未完成') : '授权未完成，请重新点击 WorkBuddy 登录';
          setLoginErr(msg);
          if (window.console && console.error) console.error('[WorkBuddy 登录回调失败]', err || 'no session');
          return;
        }
        return enterApp(session);
      }).catch(function (e) {
        hideCloudLoading();
        $('loginScreen').style.display = 'flex';
        setLoginErr('登录检查失败，请重试');
        if (window.console && console.error) console.error('[WorkBuddy 登录回调异常]', e);
      });
    } else if (hasCb && url.searchParams.has('error')) {
      var em = url.searchParams.get('error_description') || '授权未完成';
      ['code', 'state', 'provider'].forEach(function (k) { url.searchParams.delete(k); });
      history.replaceState(null, '', url.pathname + url.search + url.hash);
      hideCloudLoading(); $('loginScreen').style.display = 'flex'; setLoginErr(em);
    } else {
      continueStartup();
    }
  }

  // 暴露到全局供 HTML onclick 调用
  window.toggleSidebar = toggleSidebar;
  window.quickAdd = quickAdd;
  window.openRecordForm = openRecordForm;
  window.editRecord = editRecord;
  window.delRecord = delRecord;
  window.onTypeChange = onTypeChange;
  window.calcForm = calcForm;
  window.saveRecordForm = saveRecordForm;
  window.renderProducts = renderProducts;
  window.openProductForm = openProductForm;
  window.editProduct = editProduct;
  window.delProduct = delProduct;
  window.saveProductForm = saveProductForm;
  window.renderPurchase = renderPurchase;
  window.renderSales = renderSales;
  window.renderLedger = renderLedger;
  window.renderInventory = renderInventory;
  window.quickStockIn = quickStockIn;
  window.quickStockOut = quickStockOut;
  window.renderReports = renderReports;
  window.exportReportCSV = exportReportCSV;
  window.renderClients = renderClients;
  window.openClientForm = openClientForm;
  window.editClient = editClient;
  window.delClient = delClient;
  window.saveClientForm = saveClientForm;
  window.renderContractMake = renderContractMake;
  window.delContractMake = delContractMake;
  window.applyContractToForm = applyContractToForm;
  window.onContractNoInput = onContractNoInput;
  window.refreshRecordUploadVisibility = refreshRecordUploadVisibility;
  window.useContractForSales = useContractForSales;
  window.renderContracts = renderContracts;
  window.toggleContractRow = toggleContractRow;
  window.toggleAllContractRows = toggleAllContractRows;
  window.renderInvoice = renderInvoice;
  window.openInvoiceForm = openInvoiceForm;
  window.onInvoiceRecordChange = onInvoiceRecordChange;
  window.onInvoiceContractChange = onInvoiceContractChange;
  window.calcInvoiceForm = calcInvoiceForm;
  window.saveInvoiceForm = saveInvoiceForm;
  window.delInvoice = delInvoice;
  window.renderProfit = renderProfit;
  window.exportJSON = exportJSON;
  window.importJSON = importJSON;
  window.resetToOriginal = resetToOriginal;
  window.clearAll = clearAll;
  window.showModal = showModal;
  window.closeModal = closeModal;
  window.doLogout = doLogout;
  window.switchLoginTab = switchLoginTab;
  window.onPhoneInput = onPhoneInput;
  window.sendPhoneCode = sendPhoneCode;
  window.submitPhoneLogin = submitPhoneLogin;
  window.doWorkBuddyLogin = doWorkBuddyLogin;
  window.enterTrialFromLogin = enterTrialFromLogin;
  window.submitAccountLogin = submitAccountLogin;
  window.exitTrialMode = exitTrialMode;
  window.openPasswordForm = openPasswordForm;
  window.savePassword = savePassword;
  window.openContractForm = openContractForm;
  window.onContractDateChange = onContractDateChange;
  window.calcContract = calcContract;
  window.generateContractFile = generateContractFile;
  window.downloadContractAttachment = downloadContractAttachment;
  // 新增合同（模板化管理）与模板管理
  window.navigate = navigate;
  window.openNewContract = openNewContract;
  window.onNewTemplateChange = onNewTemplateChange;
  window.regenNewNo = regenNewNo;
  window.onNewNoInput = onNewNoInput;
  window.saveNewContract = saveNewContract;
  window.exportNewContractXlsx = exportNewContractXlsx;
  window.printNewContract = printNewContract;
  window.downloadNewTemplate = downloadNewTemplate;
  window.uploadNewTemplate = uploadNewTemplate;
  window.onNewAttach = onNewAttach;
  window.openTemplateManager = openTemplateManager;
  window.renderTemplateManager = renderTemplateManager;
  window.uploadTemplateFromManager = uploadTemplateFromManager;
  window.useTemplate = useTemplate;
  window.downloadTemplateById = downloadTemplateById;
  window.deleteTemplate = deleteTemplate;
  window.saveNumberRule = saveNumberRule;
  window.newWeighSlip = newWeighSlip;
  window.syncContractRecords = syncContractRecords;
  // 过磅管理（独立入口）
  window.openWeighEditor = openWeighEditor;
  window.onLinkContractChange = onLinkContractChange;
  window.refreshLinkContractOptions = refreshLinkContractOptions;
  window.uploadContractDoc = uploadContractDoc;
  window.uploadRecordContract = uploadRecordContract;
  window.onRecordNameChange = onRecordNameChange;
  window.syncRecordName = syncRecordName;
  window.applyRecordContractFields = applyRecordContractFields;
  window.openNewWeigh = openNewWeigh;
  window.renderWeigh = renderWeigh;
  window.editWeigh = editWeigh;
  window.viewWeigh = viewWeigh;
  window.viewContractDoc = viewContractDoc;
  window.weighFromContract = weighFromContract;
  window.delWeigh = delWeigh;
  window.printWeigh = printWeigh;
  window.switchTemplateTab = switchTemplateTab;
  // 发票状态与合同详情面板
  window.invoiceStateOf = invoiceStateOf;
  window.openDetailPanel = openDetailPanel;
  window.closeDetailPanel = closeDetailPanel;
  window.renderDetailPanel = renderDetailPanel;
  window.pickDoc = pickDoc;
  window.onDocFileChange = onDocFileChange;
  window.removeDoc = removeDoc;
  window.downloadDoc = downloadDoc;
  window.setDocTab = setDocTab;
  window.openContractOriginal = openContractOriginal;
  window.closeContractOriginal = closeContractOriginal;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
