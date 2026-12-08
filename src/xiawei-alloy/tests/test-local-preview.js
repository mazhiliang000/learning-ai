/* 本地地址与登录行为验证（合并版）
 * 合并版行为：
 *   - 本地/局域网地址不再无条件跳过登录，改为先校验 /api/session；
 *     已登录 → 直接进入账套；未登录 → 显示登录页（含账号密码登录）。
 *   - 发布地址仍走云端登录；?trial=1 仍为线上试用。
 */
const fs = require('fs');
const vm = require('vm');

const html = fs.readFileSync('index.html', 'utf8');
const dataJs = fs.readFileSync('js/data.js', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const cfgJs = fs.readFileSync('cloud-config.js', 'utf8');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  PASS', l); } else { fail++; console.log('  FAIL', l); } };

console.log('=== A. 源码与页面结构 ===');
ok(/function resolveLoginEnv\(/.test(appJs), '登录环境判定收敛为单一函数 resolveLoginEnv');
ok(/var LOGIN_ENV = resolveLoginEnv\(\)/.test(appJs), '启动时只计算一次，避免每次点击重复解析');
ok(!/function canUseOAuth\(/.test(appJs), '已移除「按浏览器能力放行」的旧判据（会被平台网关 400）');
ok(!/function detectLocalPreview\(/.test(appJs), '已移除「按地址一刀切」的旧判据');
ok(/if \(!LOGIN_ENV\.canOAuth\) \{[\s\S]{0,200}publishedUrl\(\)/.test(appJs), '非发布域名不发起授权，并给出正式地址');
ok(/function isSafeOAuthUrl\(/.test(appJs), '跳转前校验中继地址与 callback_url');
ok(appJs.includes('return checkLocalSession();'), '本地地址先校验登录态，不再强制进入试用');
ok(appJs.includes('function submitAccountLogin()'), '提供账号密码登录入口');
ok(html.includes('id="loginAccount"') && html.includes('id="loginPassword"'), '登录页含账号密码输入框');
ok(html.includes('id="tabAccount"'), '登录页含账号登录标签');
ok(html.includes('id="loginLocalHint"'), '登录页本地提示块存在');
ok(html.includes('id="btnTrial"'), '登录页免登录入口存在');
ok(html.includes('id="localPreviewBar"'), '应用内常驻提示条存在');
ok(html.includes('id="loginPublishedLink"'), '登录页正式地址链接存在');
ok(cfgJs.includes('shareUrl:'), '云配置含正式发布地址');

/* ---------- 沙箱工厂 ---------- */
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, title: '', href: '',
    clientWidth: 800, clientHeight: 300, width: 800, height: 300,
    parentElement: { clientWidth: 800 },
    classList: { add() {}, remove() {}, toggle() {} },
    getAttribute: () => null,
    getContext: () => ({
      clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, fillRect() {},
      arc() {}, closePath() {}, fillText() {}, save() {}, restore() {}, setTransform() {}, scale() {},
      createLinearGradient: () => ({ addColorStop() {} }), measureText: () => ({ width: 10 })
    }),
    get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }
  };
  return e;
}

function boot(hostname, search, session, opts) {
  opts = opts || {};
  const els = {};
  ['loginScreen', 'appRoot', 'userBadge', 'btnLogout', 'saveStatus', 'toast', 'cloudLoading', 'cloudLoadingText',
    'loginLocalHint', 'btnTrial', 'tabWb', 'loginWbHint', 'btnWbLogin', 'loginPublishedLink', 'localPreviewBar',
    'localPreviewLink', 'loginError', 'loginErrorWb',
    'loginErrorAcc', 'loginAccount', 'loginPassword', 'btnAccLogin',
    'pageTitle', 'pageSub', 'sidebar', 'cm-kw', 'kpis'].forEach(i => { els[i] = mkEl(); });

  const store = {};
  const opened = [];
  const navigated = [];
  const proto = opts.protocol || 'https';
  const href = proto + '://' + hostname + '/' + (search || '');
  const sandbox = {
    console,
    window: {
      location: { search: search || '', pathname: '/', href, protocol: proto + ':', hostname },
      addEventListener() {}, scrollTo() {},
      open(url) { opened.push(url); return { document: { write() {}, close() {} }, focus() {}, print() {} }; }
    },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    URL,
    location: { href, search: search || '', pathname: '/', protocol: proto + ':', hostname, assign(u) { navigated.push(u); }, reload() {} },
    history: { replaceState() {} },
    document: {
      readyState: 'complete',
      getElementById: id => { if (!els[id]) els[id] = mkEl(); return els[id]; },
      querySelectorAll: () => [], createElement: () => mkEl(),
      body: { appendChild() {}, removeChild() {} }, addEventListener() {}
    },
    /* /api/session 的返回内容可注入，用于模拟「已登录」与「未登录」 */
    fetch: (url) => {
      const body = (String(url).indexOf('/api/session') >= 0)
        ? (session || { loggedIn: false })
        : {};
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body), blob: () => Promise.resolve({}) });
    },
    confirm: () => true,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, RegExp, Promise,
    encodeURIComponent, decodeURIComponent
  };
  sandbox.window.confirm = () => true;

  /* 安全上下文（https / localhost）模拟：WebCrypto + sessionStorage + 云端组件齐备，
     用于验证「能力足够时 WorkBuddy 登录应正常发起」，而不是被地址规则挡住 */
  if (opts.secure) {
    const sessStore = {};
    sandbox.window.isSecureContext = true;
    sandbox.window.crypto = { subtle: {} };
    sandbox.window.sessionStorage = {
      setItem: (k, v) => { sessStore[k] = String(v); },
      getItem: k => (k in sessStore ? sessStore[k] : null),
      removeItem: k => { delete sessStore[k]; }
    };
    sandbox.window.WorkBuddyCloud = {
      createWorkBuddyCloud: () => ({
        auth: {
          getSession: () => Promise.resolve({ data: null }),
          signInWithOAuth: () => Promise.resolve({
            data: {
              url: opts.oauthUrl ||
                'https://www.workbuddy.cn/v2/as/genie-baas/oauth/authorize?provider=workbuddy' +
                '&callback_url=' + encodeURIComponent('https://' + hostname + '/')
            }
          })
        }
      })
    };
  }
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(cfgJs, sandbox);
  vm.runInContext(dataJs, sandbox);
  vm.runInContext(appJs, sandbox);
  return { els, store, opened, navigated, sandbox };
}

const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  /* ---------- B. 本地未登录 → 显示登录页 ---------- */
  console.log('=== B. 本地地址（127.0.0.1，未登录） ===');
  const local = boot('127.0.0.1', '');
  await wait(80);
  ok(local.els.loginScreen.style.display === 'flex', '显示登录页（不再无条件跳过登录）');
  ok(local.els.tabWb.disabled === false, '本地 WorkBuddy 入口不再被硬禁用（保持可点击）');
  ok(local.els.loginLocalHint.style.display === 'block', '显示本地提示块');

  /* ---------- C. 本地已登录 → 直接进入账套 ---------- */
  console.log('=== C. 本地地址（已有本地账号会话） ===');
  const localIn = boot('127.0.0.1', '', { loggedIn: true, user: { id: 'u1', username: 'admin', displayName: '管理员' } });
  await wait(80);
  ok(localIn.els.loginScreen.style.display === 'none', '已登录直接进入平台');
  ok(localIn.els.appRoot.style.display === 'flex', '主界面已显示');
  ok(localIn.els.userBadge.innerHTML.includes('管理员'), '顶部显示登录账号');

  /* ---------- D. 本地地址：不发起跳转，并给出可执行的替代路径 ---------- */
  console.log('=== D. 本地地址点击 WorkBuddy：不跳转，说明原因 ===');
  local.els.loginError.textContent = '';
  local.sandbox.window.doWorkBuddyLogin();
  ok(local.navigated.length === 0, '不发起跳转（避免被平台网关 400 接管整页）');
  ok(/只支持已发布网址/.test(local.els.loginError.textContent),
    '提示点明真实限制：' + local.els.loginError.textContent.slice(0, 26) + '…');
  ok(/weikun-jxc\.app\.workbuddy\.host/.test(local.els.loginError.textContent),
    '提示里带出可直接使用的正式地址');
  ok(/本地/.test(local.els.loginWbHint.textContent), 'WorkBuddy 面板内也写明限制');

  /* ---------- D2. 关键回归：localhost 有 WebCrypto 也不能发起 ----------
     平台只受理「已发布应用的 https 回调」，localhost 满足浏览器能力却违反平台白名单，
     一旦放行就会整页跳到 400 错误页（此前线上出现的白页即此原因）。 */
  console.log('=== D2. 安全上下文 localhost：仍不得发起授权 ===');
  const secureLocal = boot('127.0.0.1', '', null, { secure: true });
  await wait(150);
  ok(secureLocal.els.tabWb.disabled === false, '入口保持可点（不禁用，避免「点了没反应」）');
  secureLocal.els.loginError.textContent = '';
  secureLocal.sandbox.window.doWorkBuddyLogin();
  await wait(150);
  ok(secureLocal.navigated.length === 0, 'localhost 下不发起跳转（不再撞平台 400 错误页）');
  ok(secureLocal.els.loginError.textContent.length > 0, '给出可见提示，而非静默');

  /* ---------- D3. 发布域名 + https + WebCrypto → 正常发起 ---------- */
  console.log('=== D3. 发布域名下 WorkBuddy 登录正常发起 ===');
  const pubSecure = boot('weikun-jxc.app.workbuddy.host', '', null, { secure: true });
  await wait(150);
  pubSecure.els.loginError.textContent = '';
  pubSecure.sandbox.window.doWorkBuddyLogin();
  await wait(150);
  ok(pubSecure.navigated.length === 1, '已发起授权跳转');
  ok(/workbuddy\.cn\/v2\/as\/genie-baas\/oauth\/authorize/.test(pubSecure.navigated[0] || ''),
    '跳转目标是平台授权地址');
  ok(/callback_url=https%3A%2F%2Fweikun-jxc\.app\.workbuddy\.host/.test(pubSecure.navigated[0] || ''),
    '回调地址指向发布域名');

  /* ---------- D4. 回调被改写 → 中止跳转 ---------- */
  console.log('=== D4. 回调地址被改写成本地地址时中止 ===');
  const badCb = boot('weikun-jxc.app.workbuddy.host', '', null, {
    secure: true,
    oauthUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth/authorize?provider=workbuddy' +
      '&callback_url=' + encodeURIComponent('http://127.0.0.1:8080/')
  });
  await wait(150);
  badCb.els.loginError.textContent = '';
  badCb.sandbox.window.doWorkBuddyLogin();
  await wait(150);
  ok(badCb.navigated.length === 0, '回调非发布域名时不跳转');
  ok(/校验未通过/.test(badCb.els.loginError.textContent), '提示授权地址异常');

  /* ---------- D5. 内网 http → 不发起 ---------- */
  console.log('=== D5. 内网 http 地址：不发起授权 ===');
  const lan = boot('192.168.1.16', '', null, { secure: true, protocol: 'http' });
  await wait(150);
  lan.els.loginError.textContent = '';
  lan.sandbox.window.doWorkBuddyLogin();
  await wait(150);
  ok(lan.navigated.length === 0, '内网 http 下不跳转');
  ok(lan.els.loginError.textContent.length > 0, '给出提示');

  /* ---------- E. 本地退出 → 引导到发布地址 ---------- */
  console.log('=== E. 本地退出登录 → 引导到发布地址 ===');
  local.sandbox.window.exitTrialMode();
  ok(local.opened.length === 1 && /weikun-jxc\.app\.workbuddy\.host/.test(local.opened[0]), '新窗口打开发布地址');
  ok(/sharecode=/.test(local.opened[0]), '发布地址带 sharecode');

  /* ---------- F. 发布地址未登录 → 登录页 ---------- */
  console.log('=== F. 发布地址（无会话）仍走登录 ===');
  const pub = boot('weikun-jxc.app.workbuddy.host', '');
  await wait(80);
  ok(pub.els.tabWb.disabled === false, '发布地址 WorkBuddy 登录可用');
  ok(pub.els.localPreviewBar.style.display !== 'flex', '发布地址不显示本地提示条');
  ok(pub.els.loginLocalHint.style.display === 'none', '发布地址不显示本地提示块');
  ok(pub.els.loginScreen.style.display === 'flex' || pub.els.appRoot.style.display === 'flex',
    '发布地址正常进入登录/已登录状态');

  /* ---------- G. ?trial=1 仍为线上试用 ---------- */
  console.log('=== G. 发布地址 ?trial=1 仍为线上试用 ===');
  const pubTrial = boot('weikun-jxc.app.workbuddy.host', '?trial=1');
  await wait(80);
  ok(pubTrial.els.appRoot.style.display === 'flex', '线上试用可直接进入');
  ok(pubTrial.els.userBadge.innerHTML.includes('试用模式'), '线上试用标识为「试用模式」');
  ok(pubTrial.els.btnLogout.textContent === '退出试用', '线上试用按钮为「退出试用」');

  console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
