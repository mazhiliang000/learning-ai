/* 合同列表 + 采购单联动 端到端逻辑测试（抽取真实源码执行）
 * 20261205e：「简易录入」已下线，本测试改为验证其彻底移除，
 * 同时保留合同列表 / 删除 / 销售联动 / 采购单上传合同代入的覆盖。 */
const fs = require('fs');
const vm = require('vm');

const uiKitSrc = fs.readFileSync('js/ui-kit.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8') + '\n' + uiKitSrc.replace(/\{ id: '([\w-]+)'/g, 'id="$1"');
const appJs = fs.readFileSync('js/app.js', 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

console.log('=== A. HTML 结构（简易录入已移除） ===');
ok(html.includes('data-page="contractMake"'), '导航含合同列表入口');
ok(html.includes('id="page-contractMake"'), '合同列表页面区块存在');
ok(!html.includes('id="contractMakeMask"'), '简易录入弹窗已移除');
ok(!html.includes('onclick="openContractMakeForm()"'), '简易录入按钮已移除');
ok(!html.includes('简易录入'), '页面无「简易录入」字样');
ok(html.includes('id="f-selectContract"'), '单据表单含选择合同下拉');
ok(html.includes('id="f-gran"'), '单据表单含粒度字段');
ok(html.includes('id="f-uploadContract"'), '单据表单含「上传合同」控件');
ok(/wrapId: 'f-uploadContract-wrap'/.test(uiKitSrc), '上传合同控件带显隐容器');
ok(!html.includes('id="cm-no"'), '合同简易录入字段 id 已移除');
ok(/accept: '\.pdf,\.doc,\.docx,\.wps,\.wpt,\.xls,\.xlsx,\.xlsm,\.et,\.ett,\.csv,\.png,\.jpg,\.jpeg,\.webp,\.bmp,\.gif'/.test(uiKitSrc), '上传控件支持 PDF / Word / Excel（WPS 兼容）');

console.log('=== B. 源码函数完整性 ===');
for (const f of ['delContractMake', 'renderContractMake', 'applyContractToForm', 'useContractForSales',
  'uploadRecordContract', 'applyRecordContractFields', 'refreshRecordUploadVisibility']) {
  ok(new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '函数定义 ' + f);
  ok(appJs.includes('window.' + f + ' = ' + f), '全局暴露 ' + f);
}
for (const f of ['openContractMakeForm', 'saveContractMakeForm', 'calcCmForm', 'onCmDateChange', 'onCmNoInput', 'contractNoAuto', 'onOurRoleChange']) {
  ok(!new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '已移除函数 ' + f);
}
ok(appJs.includes('if (!d.contracts) d.contracts = []'), 'normalize 补 contracts 字段');
ok(appJs.includes("p === 'contractMake'"), 'renderAll 路由 contractMake');
ok(appJs.includes("gran: $('f-gran').value.trim()"), 'saveRecordForm 保存粒度');

console.log('=== C. 真实函数执行 ===');
function mkEl() {
  const e = { _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {},
    classList: { add(){}, remove(){}, toggle(){} },
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; } };
  return e;
}
const els = {};
const ids = ['cm-kw','cmf-product','cmf-spec','cmf-gran','cmf-party','contractMakeCount','tbl-contractMake',
  'f-selectContract','f-contract','f-party','f-product','f-spec','f-gran','f-qty','f-actualQty','f-price',
  'f-amount','f-unpaid','f-uninvoiced','f-qty-tip','f-upload-tip','f-uploadContract-wrap','f-type2',
  'f-shippedQty','f-shipped-tip','f-paid','f-invoiced','formTitle'];
ids.forEach(i => { if (!els[i]) els[i] = mkEl(); });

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
  ProductTaxonomy: { mapProduct: n => (/硅锰/.test(n) ? '硅锰' : '硅铁'), PRODUCT_NAMES: ['硅铁', '硅锰', '煤质增碳剂', '低氮增碳剂'] },
  CHANNEL_NAMES: ['宁夏纬坤寰宸工贸有限公司']
};
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['delContractMake','renderContractMake','applyContractToForm','useContractForSales',
  'applyRecordContractFields','refreshRecordUploadVisibility',
  'setSelectValue','fillRecordFromContract','onContractNoInput']) {
  vm.runInContext(extract(f), sandbox);
}

// C1 合同列表渲染（简易录入移除后仍正常）
sandbox.renderContractMake();
ok(/WKHC-SF-20261129-01/.test(els['tbl-contractMake']._html), '合同列表渲染出合同编号');
ok(els['contractMakeCount'].textContent === '共 2 份合同', '合同数量统计正确');

// C2 销售联动：选择 ct2 后字段同步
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

// C3 「用于销售」联动
sandbox.useContractForSales('ct1');
ok(els['f-selectContract'].value === 'ct1', '用于销售自动选中合同');

// C4 上传合同解析代入（实际吨位保持手动）
els['f-actualQty'].value = '33.88';
const filled = sandbox.applyRecordContractFields({
  no: 'HNYX-NXWK20261205-01', supplier: '宁夏纬坤寰宸工贸有限公司',
  party: '河南砚鑫供应链有限责任公司', product: '硅粒', spec: '3-10',
  qty: 35, price: 5450
});
ok(filled === 7, '共带入 7 个合同字段（实际吨位不在其中）');
ok(els['f-contract'].value === 'HNYX-NXWK20261205-01', '带入合同编号');
ok(els['f-party'].value === '河南砚鑫供应链有限责任公司', '供方是本公司时取需方作为往来单位');
ok(els['f-product'].value === '硅铁', '旧产品名「硅粒」归入白名单「硅铁」');
ok(els['f-spec'].value === '硅粒', '原产品名迁到规格');
ok(els['f-gran'].value === '3-10', '原规格迁到粒度');
ok(Number(els['f-qty'].value) === 35, '带入合同吨位');
ok(Number(els['f-price'].value) === 5450, '带入单价');
ok(els['f-actualQty'].value === '33.88', '实际吨位未被覆盖，仍由用户手动输入');

// C5 上传入口只在采购单显示
els['f-type2'].value = '采购';
sandbox.refreshRecordUploadVisibility();
ok(els['f-uploadContract-wrap'].style.display === '', '采购单显示上传合同');
els['f-type2'].value = '销售';
sandbox.refreshRecordUploadVisibility();
ok(els['f-uploadContract-wrap'].style.display === 'none', '销售单隐藏上传合同');

// C6 删除合同
const before = state.data.contracts.length;
sandbox.delContractMake('ct2');
ok(state.data.contracts.length === before - 1, '合同删除成功');

console.log('\n结果：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
