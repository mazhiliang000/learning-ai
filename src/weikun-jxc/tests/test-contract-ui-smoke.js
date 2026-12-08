/* 新增合同 UI 冒烟测试：真实加载 app.js + 五大模块，验证打开/生成编号/保存链路 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

const els = {};
const store = {};
const overrides = {};

function attrValue(html, key) {
  const m = new RegExp('data-ck="' + key + '"[^>]*value="([^"]*)"').exec(html);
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

const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
const sandbox = {
  console,
  window: { location: { search: '?trial=1', pathname: '/', href: 'https://example.test/?trial=1' }, addEventListener() { }, scrollTo() { }, open: () => ({ document: { write() { }, close() { } }, focus() { }, print() { } }) },
  localStorage,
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
  confirm: () => true, setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, isFinite, RegExp,
  encodeURIComponent, decodeURIComponent, Promise, Uint8Array
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
// window === sandbox，浏览器全局方法需挂在 sandbox 上
sandbox.addEventListener = function () { };
sandbox.scrollTo = function () { };
sandbox.open = function () { return { document: { write() { }, close() { } }, focus() { }, print() { } }; };
vm.createContext(sandbox);

['js/data.js', 'js/contract-template.js',
  'js/contract-kit/template.js', 'js/contract-kit/numbering.js', 'js/contract-kit/forms.js',
  'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox));

const W = sandbox.window;

console.log('=== A. 打开新增合同 ===');
ok(typeof W.openNewContract === 'function', 'openNewContract 可调用');
W.openNewContract();
ok(/data-ck="party"/.test(els['nc-fields']._html), '动态表单已渲染需方字段');
ok(/data-ck="qty"/.test(els['nc-fields']._html), '动态表单已渲染数量字段');
ok(/合同编号：/.test(els['nc-paper']._html), 'A4 预览已渲染合同编号');
ok(els['nc-no'].value.indexOf('WKHC-SF-') === 0, '默认编号前缀 WKHC-SF：' + els['nc-no'].value);
ok(els['contractNewMask'].classList.contains('show'), '弹窗已打开');
ok(/条款要素（可修改）/.test(els['nc-fields']._html), '表单出现「条款要素（可修改）」分组');
ok(/data-ck="prepayDate"[^>]*type="date"/.test(els['nc-fields']._html), '付款截止日期为日期控件');
ok(/data-ck="deliverDate"[^>]*type="date"/.test(els['nc-fields']._html), '交付完成日期为日期控件');
ok((els['nc-fields']._html.match(/ck-edit-badge/g) || []).length === 3, '三处「可改」角标');
ok(!/data-ck="ourRole"/.test(els['nc-fields']._html), '「我方身份」多余选项不再渲染');
ok(/data-ck="supplier"/.test(els['nc-fields']._html), '供方字段固定渲染');
ok(/doc-slot[^>]*data-slot="prepayDate"/.test(els['nc-paper']._html), '预览中付款日为可点标记');
ok(/doc-slot empty/.test(els['nc-paper']._html), '未填日期显示醒目占位');
ok(/结算方式：先款后货/.test(els['nc-paper']._html), '条款正文保持原样');

console.log('=== B. 编号与预览联动 ===');
els['nc-prefix'].value = 'WLXSM-SF';
els['nc-date'].value = '2026-12-05';
W.regenNewNo();
ok(els['nc-no'].value.indexOf('WLXSM-SF-20261205-') === 0, '切换前缀与日期后重生成：' + els['nc-no'].value);
ok(els['nc-no-tip'].textContent.indexOf('已按规则重新生成') >= 0, '编号提示已更新');

console.log('=== C. 保存合同 ===');
overrides.party = '冒烟测试需方';
overrides.product = '硅铁';
overrides.spec = '袋装自然块';
overrides.qty = '35';
overrides.price = '6200';
els['nc-tags'].value = '冒烟,现款';
overrides.prepayDate = '2026-12-05';
overrides.deliverDate = '2026-12-20';
W.saveNewContract();
const saved = store['wk_trial_data_v1'] ? JSON.parse(store['wk_trial_data_v1']) : null;
ok(!!saved, '数据已写入本机存储');
const list = (saved && saved.contracts) || [];
const ct = list.find(c => c.party === '冒烟测试需方');
ok(!!ct, '合同已保存（新增 1 份）');
ok(list.length >= 3, '历史示例合同未被覆盖（共 ' + list.length + ' 份）');
ok(ct && ct.party === '冒烟测试需方', '需方字段正确');
ok(ct && ct.amount === 217000, '合同金额自动计算 ' + (ct && ct.amount));
ok(ct && ct.prepayDate === '2026-12-05', '付款截止日期已随合同保存');
ok(ct && ct.deliverDate === '2026-12-20', '交付完成日期已随合同保存');
ok(ct && ct.qty === 35 && ct.price === 6200, '原有业务字段未被可改字段影响');
ok(ct && ct.docType === 'contract', '单据类型为合同');
ok(ct && ct.templateId === 'builtin-contract', '记录模板来源');
ok(ct && !!ct.createdAt, '记录创建时间');

console.log('=== D. 模板管理 ===');
W.openTemplateManager('contract');
ok(/铁合金产品购销合同/.test(els['tm-list']._html), '合同模板标签含内置合同模板');
ok(!/出库磅单/.test(els['tm-list']._html), '合同模板标签不含磅单模板（已拆分）');
ok(/内置/.test(els['tm-list']._html), '内置模板已标注');
W.switchTemplateTab('weigh');
ok(/出库磅单/.test(els['tm-list']._html), '过磅单标签含内置磅单模板');
ok(!/铁合金产品购销合同/.test(els['tm-list']._html), '过磅单标签不含合同模板');
W.switchTemplateTab('contract');

console.log('=== E. 磅单复用合同编号 ===');
W.newWeighSlip(ct.id);
ok(els['nc-no'].value === ct.no, '磅单复用合同编号');
ok(/出库磅单/.test(els['nc-title'].textContent), '标题切换为出库磅单');
ok(/data-ck="gross"/.test(els['nc-fields']._html), '渲染毛重字段');

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
