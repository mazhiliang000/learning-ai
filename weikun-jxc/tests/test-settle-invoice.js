/* 本次需求验证：
   A. 「实重」改为「结算重量」，净重/扣杂/包装变化时自动计算并回填
   B. 「运输电话」改为「运输信息」，格式统一为「姓名+电话」
   C. 发票登记保留原有字段，选择合同后自动带出产品名称、规格、单价、结算金额
   说明：断言按需求口径写死（非反推实现），失败即代表需求未达成。 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

const html = fs.readFileSync('index.html', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const formsJs = fs.readFileSync('js/contract-kit/forms.js', 'utf8');
const tplJs = fs.readFileSync('js/contract-kit/template.js', 'utf8');
const exportJs = fs.readFileSync('js/contract-kit/export.js', 'utf8');
const uiKit = fs.readFileSync('js/ui-kit.js', 'utf8');

console.log('=== A. 字段口径：结算重量 / 扣杂 / 包装 ===');
ok(/label: '结算重量（吨）'/.test(tplJs), '磅单字段标签为「结算重量」');
ok(/key: 'actualWeight'[\s\S]{0,120}readonly: true/.test(tplJs), '结算重量为自动计算（只读）');
ok(/label: '扣杂（吨）'/.test(tplJs) && /label: '包装（吨）'/.test(tplJs), '扣杂、包装字段命名与公式一致');
ok(!/label: '实重'/.test(tplJs), '不再出现「实重」标签');
ok(!/实重/.test(appJs) && !/实重/.test(exportJs), '列表/打印不再出现「实重」');
ok(exportJs.includes('<th>净重</th><th>扣杂</th><th>包装</th><th>结算重量</th>'), '打印表头同步为结算重量口径');
ok(appJs.includes('<th>结算重量</th>'), '过磅列表表头为「结算重量」');

console.log('=== B. 计算与回填 ===');
/* ---------- 沙箱：真实加载 app.js 与五大模块 ---------- */
const els = {};
const store = {};
const overrides = {};
function attrValue(h, key) {
  const m = new RegExp('data-ck="' + key + '"[^>]*value="([^"]*)"').exec(h);
  return m ? m[1] : '';
}
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, files: [],
    clientWidth: 800, clientHeight: 300, width: 800, height: 300, parentElement: { clientWidth: 800 },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() { }, contains(c) { return this._s.has(c); } },
    getAttribute: () => null,
    getContext: () => ({ clearRect() { }, beginPath() { }, moveTo() { }, lineTo() { }, stroke() { }, fill() { }, fillRect() { }, arc() { }, closePath() { }, fillText() { }, save() { }, restore() { }, setTransform() { }, scale() { }, translate() { }, rotate() { }, quadraticCurveTo() { }, bezierCurveTo() { }, createLinearGradient: () => ({ addColorStop() { } }), measureText: () => ({ width: 10 }) }),
    get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }
  };
  const attrs = {};
  e.querySelector = function (sel) {
    const m = /data-ck="([^"]+)"/.exec(sel);
    if (!m) return null;
    const key = m[1];
    return {
      get value() { return key in overrides ? overrides[key] : attrValue(e._html, key); },
      /* 模拟用户输入：写入即视为手改，清除自动推导标记（与浏览器行为一致） */
      set value(v) { overrides[key] = v; delete attrs[key + ':data-auto']; },
      getAttribute(k) { return k === 'data-ck' ? key : (attrs[key + ':' + k] || null); },
      setAttribute(k, v) { attrs[key + ':' + k] = String(v); },
      removeAttribute(k) { delete attrs[key + ':' + k]; }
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
    querySelectorAll: () => [],
    createElement: () => mkEl(),
    body: { appendChild() { }, removeChild() { } },
    addEventListener() { }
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
['js/product-taxonomy.js', 'js/data.js', 'js/contract-template.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js',
  'js/contract-kit/forms.js', 'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox));

const W = sandbox.window;
const K = W.ContractKit;
const WF = K.Template.WEIGH_FIELDS;

const c1 = K.Forms.compute(WF, { gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04 });
ok(c1.net === 35.24, '净重 = 毛重 − 皮重：' + c1.net);
ok(c1.actualWeight === 35.2, '结算重量 = 净重 − 扣杂 − 包装：' + c1.actualWeight);
const c2 = K.Forms.compute(WF, { gross: 50.96, tare: 15.72, impurity: 0.5, packing: 0.04 });
ok(c2.actualWeight === 34.7, '扣杂 0.5 后重算：' + c2.actualWeight);
const c3 = K.Forms.compute(WF, { net: '', gross: '', tare: '', impurity: '', packing: '' });
ok(c3.actualWeight === '', '未录入净重时结算重量保持空值，不显示 0');
const c4 = K.Forms.compute(WF, { net: 30, impurity: 0.1, packing: 0.2 });
ok(c4.actualWeight === 29.7, '直接录入净重也按公式结算：' + c4.actualWeight);

console.log('=== C. 过磅界面：输入即回填 ===');
W.openNewWeigh();
ok(/data-ck="actualWeight"/.test(els['nc-fields']._html), '磅单表单渲染结算重量字段');
ok(/data-ck="actualWeight"[^>]*readonly/.test(els['nc-fields']._html), '结算重量为只读自动字段');
ok(/data-ck="contact"[^>]*placeholder="姓名\+电话/.test(els['nc-fields']._html), '运输信息带「姓名+电话」占位提示');
overrides.gross = '50.96';
els['nc-fields'].oninput();          // 逐项输入：先填毛重
ok(String(overrides.net) === '50.96', '仅填毛重时净重暂为 50.96：' + overrides.net);
overrides.tare = '15.72';
overrides.packing = '0.04';
els['nc-fields'].oninput();
ok(String(overrides.net) === '35.24', '补填皮重后净重自动修正（不被首次推导值锁死）：' + overrides.net);
ok(String(overrides.actualWeight) === '35.2', '结算重量已回填到输入框：' + overrides.actualWeight);
overrides.impurity = '0.5';
els['nc-fields'].oninput();
ok(String(overrides.actualWeight) === '34.7', '修改扣杂后结算重量即时更新：' + overrides.actualWeight);
ok(els['nc-paper']._html.indexOf('34.7') >= 0, '右侧磅单预览同步显示新结算重量');

console.log('=== D. 运输信息统一格式 ===');
ok(K.Forms.normalizeTransport('张三13800138000') === '张三 13800138000', '无分隔符自动补空格');
ok(K.Forms.normalizeTransport('张三，13800138000') === '张三 13800138000', '中文逗号归一为空格');
ok(K.Forms.normalizeTransport('张三/13800138000') === '张三 13800138000', '斜杠归一为空格');
ok(K.Forms.normalizeTransport('  张三   13800138000 ') === '张三 13800138000', '多余空白压缩');
ok(K.Forms.normalizeTransport('') === '', '空值不产生占位字符');
ok(!/运输电话/.test(exportJs) && !/运输电话/.test(tplJs), '录入与打印均不再出现「运输电话」');
ok(appJs.includes('运输信息'), '过磅列表含「运输信息」列');

/* 保存一张磅单，校验落库口径 */
overrides.party = '结算重量测试客户';
overrides.product = '硅铁';
overrides.spec = '硅粒';
overrides.gran = '3-10';
overrides.contact = '张三，13800138000';
els['nc-no'].value = 'WKHC-SF-20261204-90';
els['nc-date'].value = '2026-12-04';
W.saveNewContract();
let data = JSON.parse(store['wk_trial_data_v1'] || '{}');
const ws = (data.contracts || []).find(c => c.docType === 'weigh' && c.party === '结算重量测试客户');
ok(!!ws, '磅单已保存');
ok(ws && ws.actualWeight === 34.7, '磅单落库结算重量 34.7：' + (ws && ws.actualWeight));
ok(ws && ws.net === 35.24, '磅单落库净重 35.24：' + (ws && ws.net));
ok(ws && ws.contact === '张三 13800138000', '运输信息按「姓名 电话」落库：' + (ws && ws.contact));

console.log('=== E. 发票：选择合同带出产品信息 ===');
/* 1) 先建一份合同 */
W.openNewContract();
overrides.party = '发票联动客户';
overrides.product = '硅铁';
overrides.spec = '硅粒';
overrides.gran = '3-10';
overrides.qty = '35';
overrides.price = '5500';
els['nc-no'].value = 'WKHC-SF-20261204-91';
els['nc-date'].value = '2026-12-04';
W.saveNewContract();
data = JSON.parse(store['wk_trial_data_v1'] || '{}');
const ct = (data.contracts || []).find(c => c.party === '发票联动客户' && c.docType === 'contract');
ok(!!ct, '合同已建立');
ok(ct && ct.amount === 192500, '合同金额 192500：' + (ct && ct.amount));

/* 2) 建一张关联该合同的销售单据 */
overrides.party = '';
overrides.product = '';
overrides.spec = '';
overrides.qty = '';
overrides.price = '';
W.openRecordForm('add', '销售');
els['f-date'].value = '2026-12-04';
els['f-contract'].value = 'XS-20261204-91';
els['f-selectContract'].value = ct.id;
els['f-party'].value = '发票联动客户';
els['f-product'].value = '硅铁';
els['f-spec'].value = '硅粒';
els['f-gran'].value = '3-10';
els['f-qty'].value = '35';
els['f-actualQty'].value = '';
els['f-price'].value = '5500';
els['f-invoiced'].value = '0';
els['f-paid'].value = '0';
els['f-note'].value = '';
W.saveRecordForm();
data = JSON.parse(store['wk_trial_data_v1'] || '{}');
const rec = (data.records || []).find(r => r.contract === 'XS-20261204-91');
ok(!!rec, '关联合同的单据已保存');
ok(rec && rec.contractId === ct.id, '单据落库 contractId 指向合同');

/* 3) 打开发票弹窗：原有字段保留 + 合同下拉可得 */
W.openInvoiceForm();
ok(/选择合同/.test(uiKit), '发票表单含「选择合同」字段');
ok(els['ivf-contract']._html.indexOf('WKHC-SF-20261204-91') >= 0, '合同下拉已列出该合同');
ok(els['ivf-record']._html.indexOf('发票联动客户') >= 0, '原有「选择单据」下拉保留并列出该单据');
ok(els['ivf-no'].value === '' && els['ivf-tax'].value === 13, '原有发票号码/税率字段保留');

/* 4) 选择合同 → 自动带出 + 自动匹配单据 */
els['ivf-contract'].value = ct.id;
W.onInvoiceContractChange();
ok(els['ivf-product'].value === '硅铁', '带出产品名称：' + els['ivf-product'].value);
ok(els['ivf-spec'].value === '硅粒', '带出规格：' + els['ivf-spec'].value);
ok(els['ivf-gran'].value === '3-10', '带出粒度：' + els['ivf-gran'].value);
ok(String(els['ivf-price'].value) === '5500', '带出单价：' + els['ivf-price'].value);
ok(String(els['ivf-settle'].value) === '192500', '带出结算金额：' + els['ivf-settle'].value);
ok(els['ivf-record'].value === rec.id, '自动匹配对应单据');
ok(els['ivf-remain'].value === '192500.00', '可开票余额同步：' + els['ivf-remain'].value);
ok(String(els['ivf-amount'].value) === '192500', '开票金额默认取可开票余额：' + els['ivf-amount'].value);
ok(els['ivf-direction'].value === 'out', '销售合同方向为销项');

/* 5) 保存发票：产品信息随票落库，单据已开票金额累加 */
els['ivf-no'].value = '06432109';
W.saveInvoiceForm();
data = JSON.parse(store['wk_trial_data_v1'] || '{}');
const inv = (data.invoices || []).find(v => v.no === '06432109');
ok(!!inv, '发票已登记');
ok(inv && inv.product === '硅铁' && inv.spec === '硅粒' && inv.gran === '3-10', '发票保存产品、规格与粒度');
ok(inv && inv.price === 5500 && inv.settleAmount === 192500, '发票保存单价与结算金额');
ok(inv && inv.contractId === ct.id && inv.contractNo === 'WKHC-SF-20261204-91', '发票保存合同关联');
const rec2 = (data.records || []).find(r => r.contract === 'XS-20261204-91');
ok(rec2 && rec2.invoiced === 192500, '单据已开票金额累加：' + (rec2 && rec2.invoiced));
W.renderInvoice();
ok(els['tbl-invoice']._html.indexOf('<th>产品/规格/粒度</th>') >= 0, '发票列表新增产品/规格/粒度列');
ok(els['tbl-invoice']._html.indexOf('硅铁 / 硅粒 / 3-10') >= 0, '发票列表展示产品、规格与粒度');
ok(els['tbl-invoice']._html.indexOf('合同 WKHC-SF-20261204-91') >= 0, '发票列表展示关联合同');

console.log('=== F. 手填净重优先（不被 毛重−皮重 覆盖） ===');
W.openNewWeigh();
overrides.gross = '50.96';
overrides.tare = '15.72';
els['nc-fields'].oninput();
const netInput = els['nc-fields'].querySelector('[data-ck="net"]');
netInput.value = '30';                    // 模拟用户手工改写净重
els['nc-fields'].oninput();
ok(String(overrides.net) === '30', '手填净重保持不变：' + overrides.net);
ok(String(overrides.actualWeight) === '29.46', '结算重量按手填净重重算（30 − 0.5 − 0.04）：' + overrides.actualWeight);

console.log('');
console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
