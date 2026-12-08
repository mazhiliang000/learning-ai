/* 需方客户搜索下拉 + 过磅管理独立入口 验证 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

const html = fs.readFileSync('index.html', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const formsJs = fs.readFileSync('js/contract-kit/forms.js', 'utf8');

console.log('=== A. 页面与源码结构 ===');
ok(/data-page="weigh"/.test(html), '侧边栏有「过磅管理」入口');
ok(html.includes('id="page-weigh"') && html.includes('id="tbl-weigh"'), '过磅管理页面与列表容器存在');
ok(html.includes('openNewWeigh()') && html.includes('weighFromContract()'), '过磅页有新增/从合同开磅按钮');
ok(html.includes('id="tm-tab-contract"') && html.includes('id="tm-tab-weigh"'), '模板管理拆为合同/过磅单双标签');
ok(!html.includes('id="cm-doctype"'), '合同制作页已移除单据类型混排下拉');
ok(/function matchClient\(/.test(formsJs) && /CLIENT_FILL/.test(formsJs), '表单模块含客户匹配与带入映射');
ok(/function renderWeigh\(/.test(appJs) && /function openWeighEditor\(/.test(appJs), '过磅渲染与编辑器函数存在');

/* ---------- 沙箱 ---------- */
const els = {};
const store = {};
const overrides = {};
function attrValue(h, key) {
  const m = new RegExp('data-ck="' + key + '"[^>]*value="([^"]*)"').exec(h);
  return m ? m[1] : '';
}
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, files: [], className: '', href: '',
    clientWidth: 800, clientHeight: 300, width: 800, height: 300, parentElement: { clientWidth: 800 },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() { }, contains(c) { return this._s.has(c); } },
    getAttribute: () => null,
    getContext: () => ({ clearRect() { }, beginPath() { }, moveTo() { }, lineTo() { }, stroke() { }, fill() { }, fillRect() { }, arc() { }, closePath() { }, fillText() { }, save() { }, restore() { }, setTransform() { }, scale() { }, translate() { }, rotate() { }, quadraticCurveTo() { }, bezierCurveTo() { }, createLinearGradient: () => ({ addColorStop() { } }), measureText: () => ({ width: 10 }) }),
    get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }
  };
  e.querySelector = function (sel) {
    const m = /data-ck="([^"]+)"/.exec(sel);
    if (!m) return null;
    const key = m[1];
    return {
      get value() { return key in overrides ? overrides[key] : attrValue(e._html, key); },
      set value(v) { overrides[key] = v; }
    };
  };
  return e;
}
const sandbox = {
  console,
  window: { location: { search: '?trial=1', pathname: '/', href: 'https://example.test/?trial=1' }, addEventListener() { }, scrollTo() { }, open: () => ({ document: { write() { }, close() { } }, focus() { }, print() { } }) },
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
  URL: { createObjectURL: () => '', revokeObjectURL: () => { } },
  FileReader: function () { this.readAsDataURL = function () { }; },
  location: { href: 'https://example.test/?trial=1', search: '?trial=1', pathname: '/', assign() { }, reload() { } },
  history: { replaceState() { } },
  document: {
    readyState: 'complete',
    getElementById: id => { if (!els[id]) els[id] = mkEl(); return els[id]; },
    querySelectorAll: () => [], createElement: () => mkEl(),
    body: { appendChild() { }, removeChild() { } }, addEventListener() { }
  },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }), blob: () => Promise.resolve({}) }),
  confirm: () => true, prompt: () => '', alert: () => { },
  setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, isFinite, RegExp,
  encodeURIComponent, decodeURIComponent, Promise, Uint8Array
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = function () { };
sandbox.scrollTo = function () { };
sandbox.open = function () { return { document: { write() { }, close() { } }, focus() { }, print() { } }; };
vm.createContext(sandbox);
['js/product-taxonomy.js', 'js/data.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js', 'js/contract-kit/forms.js',
  'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox));

const W = sandbox.window;
const CK = sandbox.ContractKit;

console.log('=== B. 需方搜索下拉 ===');
W.openNewContract();
const formHtml = els['nc-fields']._html;
ok(/ck-combo/.test(formHtml), '需方渲染为可搜索下拉组件');
ok(/data-ck="party"/.test(formHtml), '仍保留 data-ck="party"（可正常取值）');
ok(/客户档案/.test(formHtml), '显示客户档案数量提示');

ok(CK.Forms.matchClient({ name: '安阳华鑫冶金耐材有限公司' }, '华鑫') === true, '按名称模糊匹配');
ok(CK.Forms.matchClient({ name: '济宁弘新', contact: '孔勇' }, '孔勇') === true, '按联系人匹配');
ok(CK.Forms.matchClient({ name: '济宁弘新', taxno: '91370882MADLPQ0R80' }, '91370882') === true, '按税号匹配');
ok(CK.Forms.matchClient({ name: '济宁弘新' }, '不存在的客户') === false, '无匹配时返回 false');

// 选择客户后自动带入账户字段
overrides.bank = ''; overrides.bankno = ''; overrides.taxno = ''; overrides.address = ''; overrides.contact = '';
const client = {
  id: 'c-test', name: '安阳华鑫冶金耐材有限公司', contact: '夏', phone: '13800000000',
  address: '安阳市龙安区龙泉镇', taxno: '91410506565136538L', bank: '中国工商银行一中支行', account: '1706020309200022270'
};
const filled = CK.Forms.autofill(els['nc-fields'], client, CK.Forms._lastFields);
ok(overrides.bank === client.bank, '带入开户行');
ok(overrides.bankno === client.account, '带入账号（客户档案 account）');
ok(overrides.taxno === client.taxno, '带入税号');
ok(overrides.address === client.address, '带入地址');
ok(overrides.contact === client.contact, '带入联系人');
ok(filled.indexOf('bank') >= 0 && filled.indexOf('taxno') >= 0, '返回带入字段清单：' + filled.join(','));

console.log('=== C. 过磅管理独立入口 ===');
// 先造一份合同（走编辑器保存）
overrides.date = ''; overrides.no = '';
['party', 'product', 'spec', 'gran', 'qty', 'price', 'supplier', 'place', 'bank', 'bankno', 'taxno', 'address', 'contact'].forEach(k => { overrides[k] = ''; });
W.openNewContract();
els['nc-no'].value = 'WKHC-SF-20261130-88';
els['nc-date'].value = '2026-11-30';
overrides.party = client.name;
overrides.product = '硅铁';
overrides.spec = '硅粒';
overrides.gran = '3-8';
overrides.qty = '30';
overrides.price = '9000';
overrides.supplier = '宁夏纬坤寰宸工贸有限公司';
overrides.place = '网签';
W.saveNewContract();
let saved = JSON.parse(store['wk_trial_data_v1'] || '{}');
const contract = (saved.contracts || []).find(c => c.no === 'WKHC-SF-20261130-88');
ok(!!contract, '合同已保存：WKHC-SF-20261130-88');

W.newWeighSlip(contract.id);
ok(els['nc-no'].value === contract.no, '开磅单带入合同编号');
ok(/出库磅单/.test(els['nc-title'].textContent), '标题为出库磅单');
ok(/ck-combo/.test(els['nc-fields']._html), '磅单客户同样可搜索选择');

els['nc-date'].value = '2026-11-30';
overrides.carNo = '宁A12345';
overrides.carType = '半挂';
overrides.gross = '48.5';
overrides.tare = '18.5';
overrides.warehouse = '中宁仓库';
W.saveNewContract();
saved = JSON.parse(store['wk_trial_data_v1'] || '{}');
const weighDoc = (saved.contracts || []).find(c => c.docType === 'weigh');
ok(!!weighDoc, '磅单已保存到数据中');
ok(weighDoc && weighDoc.contractId === contract.id, '磅单保留合同关联 contractId');
ok(weighDoc && Number(weighDoc.net) === 30, '净重自动计算 30 吨，实际：' + (weighDoc && weighDoc.net));

W.navigate('weigh');
ok(/宁A12345/.test(els['tbl-weigh']._html), '过磅管理列表显示车号');
ok(/30/.test(els['tbl-weigh']._html), '过磅管理列表显示净重');
ok(/硅粒 3-8/.test(els['tbl-weigh']._html), '过磅列表规格列显示「规格 粒度」');
ok(/硅粒 3-8/.test(CK.Export.weighHtml(weighDoc)), '磅单预览规格列显示「规格 粒度」');
ok(new RegExp(contract.no).test(els['tbl-weigh']._html), '过磅列表显示关联合同编号');
ok(/共 1 张磅单/.test(els['weighCount'].textContent), '统计：' + els['weighCount'].textContent);

// 合同制作页不再混排磅单
W.navigate('contractMake');
ok(!/宁A12345/.test(els['tbl-contractMake']._html), '合同制作页不显示磅单');
ok(new RegExp(contract.no).test(els['tbl-contractMake']._html), '合同制作页显示合同');

// 查看（只读）
overrides.gross = '99'; // 若只读仍被写入，说明未生效
W.viewWeigh(weighDoc.id);
ok(els['nc-save-btn'].style.display === 'none', '查看模式隐藏保存按钮');
ok(/只读/.test(els['nc-title'].textContent), '标题标注只读：' + els['nc-title'].textContent);
W.saveNewContract();
saved = JSON.parse(store['wk_trial_data_v1'] || '{}');
const still = (saved.contracts || []).find(c => c.id === weighDoc.id);
ok(still && Number(still.gross) === 48.5, '只读模式不会改坏数据');

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
