/* 合同制作 + 销售联动 端到端逻辑测试（抽取真实源码执行） */
const fs = require('fs');
const vm = require('vm');

/* 表单已迁移至 js/ui-kit.js 的字段配置，这里把配置里的 id 归一为 DOM 写法，
   使原有「页面含某字段」的断言继续有效 */
const uiKitSrc = fs.readFileSync('js/ui-kit.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8') + '\n' + uiKitSrc.replace(/\{ id: '([\w-]+)'/g, 'id="$1"');
const appJs = fs.readFileSync('js/app.js', 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

console.log('=== A. HTML 结构 ===');
ok(html.includes('data-page="contractMake"'), '导航含合同制作入口');
ok(html.includes('id="page-contractMake"'), '合同制作页面区块存在');
ok(html.includes('id="contractMakeMask"'), '合同制作弹窗存在');
ok(html.includes('id="f-selectContract"'), '销售表单含选择合同下拉');
ok(html.includes('id="f-gran"'), '销售表单含粒度字段');
for (const f of ['cm-no','cm-date','cm-supplier','cm-party','cm-product','cm-spec','cm-gran','cm-qty','cm-price','cm-tags']) {
  ok(html.includes('id="' + f + '"'), '合同表单字段 ' + f);
}

console.log('=== B. 源码函数完整性 ===');
for (const f of ['contractNoAuto','openContractMakeForm','saveContractMakeForm','delContractMake','renderContractMake','applyContractToForm','useContractForSales','onCmDateChange','calcCmForm']) {
  ok(new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '函数定义 ' + f);
  if (f !== 'contractNoAuto') ok(appJs.includes('window.' + f + ' = ' + f), '全局暴露 ' + f);
}
ok(appJs.includes('if (!d.contracts) d.contracts = []'), 'normalize 补 contracts 字段');
ok(appJs.includes("p === 'contractMake'"), 'renderAll 路由 contractMake');
ok(appJs.includes('gran: $(\'f-gran\').value.trim()'), 'saveRecordForm 保存粒度');

console.log('=== C. 真实函数执行 ===');
// 构造 DOM 桩
function mkEl() {
  const e = { _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {},
    classList: { add(){}, remove(){}, toggle(){} },
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; } };
  return e;
}
const els = {};
const ids = ['cm-id','cm-no','cm-date','cm-supplier','cm-party','cm-product','cm-spec','cm-gran','cm-qty','cm-price','cm-amount','cm-tax','cm-noTax','cm-tags','cm-goods','cm-note','cm-kw','cm-product','cm-spec','cm-gran','cm-party','contractMakeCount','tbl-contractMake','f-selectContract','f-contract','f-party','f-channel','f-product','f-spec','f-gran','f-qty','f-price','f-amount','f-unpaid','f-uninvoiced','f-qty-tip'];
ids.push('contractMakeTitle','formTitle');
ids.forEach(i => { if (!els[i]) els[i] = mkEl(); });
// 筛选下拉用独立元素（cm-product 等与表单冲突，测试里简化：表单与筛选同名会共用，仅测逻辑）

const state = {
  page: 'contractMake',
  data: {
    records: [], clients: [], invoices: [], bankflows: [], products: [],
    contracts: [
      { id:'ct1', no:'WKHC-SF-20261129-01', date:'2026-11-29', supplier:'宁夏纬坤寰宸工贸有限公司', party:'安阳华鑫冶金耐材有限公司', product:'硅铁', spec:'袋装自然块', gran:'3-10', qty:70, price:4600, amount:322000, tags:'重点客户,现款', goods:'单价含运输', note:'' },
      { id:'ct2', no:'WKHC-SF-20261128-01', date:'2026-11-28', supplier:'宁夏纬坤寰宸工贸有限公司', party:'济宁市弘新铸造材料有限公司', product:'硅锰', spec:'硅粒', gran:'0-3', qty:35, price:6200, amount:217000, tags:'长期合作', goods:'', note:'' }
    ]
  }
};

// 抽取真实函数源码
function extract(name) {
  const re = new RegExp('function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{');
  const m = re.exec(appJs);
  if (!m) throw new Error('未找到 ' + name);
  let i = m.index + m[0].length - 1, depth = 0;
  for (; i < appJs.length; i++) {
    if (appJs[i] === '{') depth++;
    else if (appJs[i] === '}') { depth--; if (depth === 0) { i++; break; } }
  }
  return appJs.slice(m.index, i);
}

const sandbox = {
  console, state,
  $: id => els[id] || null,
  num: v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; },
  qty: v => Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 3 }),
  money: v => Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  uid: p => (p || 'id') + '-' + Math.random().toString(36).slice(2, 8),
  today: () => '2026-11-29',
  toast: () => {},
  confirmBox: () => true,
  showModal: () => {}, closeModal: () => {},
  saveData: () => {}, renderAll: () => {}, navigate: () => {},
  openRecordForm: () => {}, calcForm: () => {},
  refreshDatalists: () => {},
  ISSUER: '宁夏纬坤寰宸工贸有限公司',
  PRODUCT_NAMES: ['硅铁', '硅锰', '煤质增碳剂', '低氮增碳剂'],
  window: { CHANNEL_NAMES: ['宁夏纬坤寰宸工贸有限公司'] }
};
sandbox.window = Object.assign(sandbox, sandbox.window);
vm.createContext(sandbox);
for (const f of ['contractNoAuto','onCmDateChange','calcCmForm','openContractMakeForm','saveContractMakeForm','delContractMake','renderContractMake','applyContractToForm','useContractForSales']) {
  vm.runInContext(extract(f), sandbox);
}

// C1 合同编号自动生成
const no1 = sandbox.contractNoAuto('2026-11-29');
ok(no1 === 'WKHC-SF-20261129-02', '自动编号递增到 -02（已有 -01）');
console.log('  自动编号:', no1);

// C2 计算金额
els['cm-qty'].value = '35.06'; els['cm-price'].value = '5450';
sandbox.calcCmForm();
ok(els['cm-amount'].value === '191077.00', '合同金额=35.06×5450');

// C3 打开合同表单回填
sandbox.openContractMakeForm('ct1');
ok(els['cm-no'].value === 'WKHC-SF-20261129-01', '编辑回填合同编号');
ok(els['cm-gran'].value === '3-10', '编辑回填粒度');
ok(els['cm-amount'].value === '322000.00', '编辑回填金额');

// C4 销售联动：选择 ct2 后字段同步
els['f-selectContract'].value = 'ct2';
sandbox.applyContractToForm();
ok(els['f-contract'].value === 'WKHC-SF-20261128-01', '联动同步合同编号');
ok(els['f-party'].value === '济宁市弘新铸造材料有限公司', '联动同步需方');
ok(!/id="f-channel"/.test(html), '途径企业字段已从界面删除');
ok(els['f-product'].value === '硅锰', '联动同步产品名称');
ok(els['f-spec'].value === '硅粒', '联动同步规格');
ok(els['f-gran'].value === '0-3', '联动同步粒度');
ok(Number(els['f-qty'].value) === 35, '联动同步吨位');
ok(Number(els['f-price'].value) === 6200, '联动同步单价');

// C5 合同保存（新增）
els['cm-id'].value = '';
els['cm-no'].value = 'WKHC-SF-20261129-03';
els['cm-date'].value = '2026-11-29';
els['cm-party'].value = '测试公司'; els['cm-product'].value = '硅锰';
els['cm-spec'].value = '袋装'; els['cm-gran'].value = '1-3';
els['cm-qty'].value = '10'; els['cm-price'].value = '5000';
els['cm-tags'].value = '新客户'; els['cm-goods'].value = ''; els['cm-note'].value = '';
sandbox.saveContractMakeForm();
ok(state.data.contracts.length === 3, '新合同已保存');
ok(state.data.contracts[2].amount === 50000, '新合同金额正确');

// C6 重复编号拦截
const before = state.data.contracts.length;
sandbox.openContractMakeForm();
els['cm-id'].value = ''; els['cm-no'].value = 'WKHC-SF-20261129-03';
els['cm-party'].value = 'X'; els['cm-product'].value = 'Y';
sandbox.saveContractMakeForm();
ok(state.data.contracts.length === before, '重复编号被拦截');

// C7 删除合同
sandbox.delContractMake('ct2');
ok(state.data.contracts.length === before - 1, '合同删除成功');

console.log('\n结果：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
