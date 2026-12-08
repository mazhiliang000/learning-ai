/* 试用模式（?trial=1）端到端逻辑测试：抽取真实源码执行 */
const fs = require('fs');
const vm = require('vm');

const html = fs.readFileSync('index.html', 'utf8');
const dataJs = fs.readFileSync('js/data.js', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  PASS', l); } else { fail++; console.log('  FAIL', l); } };

console.log('=== A. 试用模式源码存在 ===');
ok(/var TRIAL\s*=\s*\/\(\?:.*trial=1/.test(appJs), 'TRIAL 检测（?trial=1）');
ok(appJs.includes("var TRIAL_KEY = 'wk_trial_data_v1'"), '独立 localStorage key');
ok(/function\s+enterTrialMode\s*\(/.test(appJs), 'enterTrialMode 函数存在');
ok(/if \(TRIAL\) \{\s*hideCloudLoading\(\);\s*enterTrialMode\(\);/.test(appJs), 'init 中 trial 分支跳过云端登录');
ok(appJs.includes('state.data = raw ? normalize(JSON.parse(raw)) : initialData()'), 'loadData 本地读取兜底');
ok(appJs.includes('localStorage.setItem(TRIAL_KEY'), 'saveData 本地写入');
ok(/function exitTrialMode[\s\S]{0,400}confirmBox/.test(appJs) && /function exitTrialMode[\s\S]{0,600}removeItem\(TRIAL_KEY\)/.test(appJs), '退出试用清空本地数据');
ok(appJs.includes('if (TRIAL) { exitTrialMode(); return; }'), '退出登录在试用模式转交 exitTrialMode');
ok(appJs.includes("if (TRIAL && !d.contracts)"), '示例合同注入');

console.log('=== B. DOM 桩 + 真实源码执行 ===');
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {},
    clientWidth: 800, clientHeight: 300, width: 800, height: 300,
    parentElement: { clientWidth: 800 },
    classList: { add(){}, remove(){}, toggle(){} },
    getAttribute: () => null,
    getContext: () => ({
      clearRect(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){},
      arc(){}, closePath(){}, fillText(){}, save(){}, restore(){}, setTransform(){}, scale(){},
      createLinearGradient: () => ({ addColorStop(){} }),
      measureText: () => ({ width: 10 })
    }),
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; }
  };
  return e;
}
const els = {};
['loginScreen','appRoot','userBadge','btnLogout','saveStatus','toast','cloudLoading','cloudLoadingText',
 'contractMakeCount','tbl-contractMake','f-selectContract','f-contract','f-party','f-channel','f-product',
 'f-spec','f-gran','f-qty','f-price','f-amount','f-unpaid','f-uninvoiced','formTitle','pageTitle','pageSub',
 'sidebar','cm-kw',
 'cm-id','cm-no','cm-date','cm-supplier','cm-party','cm-product','cm-spec','cm-gran','cm-qty','cm-price','cm-amount','cm-tags','cm-goods','cm-note',
 'contractMakeTitle','toast'].forEach(i => { if (!els[i]) els[i] = mkEl(); });

const store = {};
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
const sandbox = {
  console,
  window: { location: { search: '?trial=1', pathname: '/', href: 'https://weikun-jxc.app.workbuddy.host/?trial=1', protocol: 'https:', hostname: 'weikun-jxc.app.workbuddy.host' }, addEventListener(){}, scrollTo(){}, open(){} },
  localStorage,
  URL, location: { href: 'https://weikun-jxc.app.workbuddy.host/?trial=1', search: '?trial=1', pathname: '/', protocol: 'https:', hostname: 'weikun-jxc.app.workbuddy.host', assign(){}, reload(){} },
  history: { replaceState(){} },
  document: {
    readyState: 'complete',
    getElementById: id => { if (!els[id]) els[id] = mkEl(); return els[id]; },
    querySelectorAll: () => [],
    createElement: () => mkEl(),
    body: { appendChild(){}, removeChild(){} },
    addEventListener(){}
  },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}), blob: () => Promise.resolve({}) }),
  confirm: () => true,
  setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, RegExp, encodeURIComponent, decodeURIComponent
};
sandbox.window.WorkBuddyCloud = undefined; // 云端组件不可用，trial 仍应能进入
sandbox.window.confirm = () => true;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(dataJs, sandbox);
vm.runInContext(appJs, sandbox);

console.log('=== C. 免登录进入验证 ===');
ok(els.loginScreen.style.display === 'none', '登录页被隐藏');
ok(els.appRoot.style.display === 'flex', '应用主界面显示');
ok(els.userBadge.innerHTML.includes('试用模式'), '显示试用模式标识');
ok(els.btnLogout.textContent === '退出试用', '退出按钮改为退出试用');

console.log('=== D. 数据读写验证（通过真实"保存合同"动作触发） ===');
setTimeout(() => {
  // 先确认进入时空数据已注入示例合同
  ok(els.appRoot.style.display === 'flex' && els.loginScreen.style.display === 'none', '首次进入直接显示应用主界面');
  ok(!!store['wk_trial_data_v1'] === false, '未操作前 localStorage 为空（首次进入用种子数据）');

  // 用真实暴露的保存函数新增一份合同，触发 saveData 写本地
  const g = sandbox.window;
  els['cm-id'].value = '';
  els['cm-no'].value = 'WKHC-SF-20261129-09';
  els['cm-date'].value = '2026-11-29';
  els['cm-supplier'].value = '宁夏纬坤寰宸工贸有限公司';
  els['cm-party'].value = '测试需方公司';
  els['cm-product'].value = '硅铁';
  els['cm-spec'].value = '袋装自然块';
  els['cm-gran'].value = '3-8';
  els['cm-qty'].value = '10';
  els['cm-price'].value = '9000';
  els['cm-tags'].value = '测试';
  els['cm-goods'].value = '测试货物';
  els['cm-note'].value = '';
  g.saveContractMakeForm();

  setTimeout(() => {
    ok(!!store['wk_trial_data_v1'], 'localStorage 已写入试用数据');
    const saved = JSON.parse(store['wk_trial_data_v1']);
    ok(Array.isArray(saved.records), '保存数据含 records');
    ok(Array.isArray(saved.contracts), '保存数据含 contracts');
    ok(saved.contracts.length >= 2, '示例合同仍在（' + saved.contracts.length + ' 份）');
    ok(saved.contracts.some(c => c.no === 'WKHC-SF-20261129-09'), '新增合同已写入本机');
    ok(els.saveStatus.textContent.includes('试用数据已存本机'), '保存状态显示本机存储');

    console.log('=== E. 销售联动验证 ===');
    const target = saved.contracts.find(c => c.no === 'WKHC-SF-20261129-09');
    els['f-selectContract'].value = target.id;
    g.applyContractToForm && g.applyContractToForm();
    ok(els['f-contract'].value === target.no, '联动：合同编号');
    ok(els['f-party'].value === target.party, '联动：需方');
    ok(els['f-channel'] === undefined || els['f-channel'].value === '', '联动：不再写途径企业');
    ok(els['f-product'].value === target.product, '联动：产品');
    ok(els['f-spec'].value === target.spec, '联动：规格');
    ok(els['f-gran'].value === target.gran, '联动：粒度');
    ok(String(els['f-qty'].value) === String(target.qty), '联动：吨位');
    ok(String(els['f-price'].value) === String(target.price), '联动：单价');

    console.log('=== F. 云端隔离验证 ===');
    ok(!sandbox.cloud, '未初始化云端客户端');
    const cloudCalls = Object.keys(store).filter(k => k.indexOf('wk_trial') !== 0);
    ok(cloudCalls.length === 0, '未写入任何云端/其他存储 key');

    console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }, 30);
}, 50);
