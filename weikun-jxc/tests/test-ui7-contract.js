/* 20261205e 专项：合同弹窗精简 / 需方资料联动 / 采购单上传合同 / 单页 A4 排版
 * 用真实源码 + DOM 桩端到端验证「输入需方名称 → 自动代入账户资料」链路。 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

const html = fs.readFileSync('index.html', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const tplJs = fs.readFileSync('js/contract-kit/template.js', 'utf8');
const formsJs = fs.readFileSync('js/contract-kit/forms.js', 'utf8');
const exportJs = fs.readFileSync('js/contract-kit/export.js', 'utf8');
const css = fs.readFileSync('css/style.css', 'utf8');
const uiKitSrc = fs.readFileSync('js/ui-kit.js', 'utf8');

console.log('=== A. 静态：字段精简与上传合同入口 ===');
ok(!/data-ck="ourRole"|key: 'ourRole'/.test(tplJs), '模板不再定义「我方身份」字段');
ok(!/ourRole|fixedPartyKey|onOurRoleChange/.test(appJs), 'app.js 我方身份逻辑已彻底移除');
const tpLine = tplJs.split('\n').find(l => l.includes("key: 'transportParty'"));
ok(/options: \['供方', '需方'\]/.test(tplJs), '运输提供方只保留供方 / 需方');
ok(!/需方或供方/.test(tplJs), '模板不再出现「需方或供方」');
ok(/key: 'supplier'[\s\S]{0,160}固定为宁夏纬坤寰宸工贸有限公司/.test(tplJs), '供方固定为本公司');
ok(!html.includes('简易录入') && !html.includes('contractMakeMask'), '简易录入入口与弹窗已移除');
ok(/id: 'f-uploadContract'/.test(uiKitSrc), '采购单表单配置含「上传合同」控件');
ok(/wrapId: 'f-uploadContract-wrap'/.test(uiKitSrc), '上传控件带显隐容器 id');
ok(/uploadRecordContract\(this\)/.test(uiKitSrc), '上传控件绑定解析函数');
ok(/function uploadRecordContract\(/.test(appJs) && /function applyRecordContractFields\(/.test(appJs), '解析与代入函数已实现');
ok(/f-actualQty/.test(uiKitSrc) && !/set\('f-actualQty'/.test(appJs), '实际吨位仍由用户手动输入，不被解析结果覆盖');

console.log('=== B. 静态：合同 A4 单页排版 ===');
ok(/@page\{size:A4;margin:10mm 12mm\}/.test(exportJs), '打印页边距收紧');
ok(/\.clause\{font-size:8\.5pt;line-height:1\.5/.test(exportJs), '条款字号/行高收紧以容纳一页');
ok(/\.doc-title\{[^}]*border-bottom:1\.2pt solid #2f6b4f/.test(exportJs), '抬头细线层级');
ok(/\.doc contract-doc|'<\/div>';/.test(exportJs), '合同根节点带 contract-doc 样式作用域');
ok(/class="doc contract-doc"/.test(exportJs), 'A4 输出标记 contract-doc');
ok(/\.nc-paper \.contract-doc \.clause\{font-size:11px;line-height:1\.55/.test(css), '屏幕预览与打印同口径');
ok(/\.field-file input\[type=file\]/.test(css), '上传控件有专属样式');
ok(/css\/style\.css\?v=2026120[56][a-h]/.test(html), '资源版本号已升到 20261206a');

console.log('=== C. 端到端：输入需方名称 → 联动代入账户资料 ===');
const els = {};
const overrides = {};
function attrValue(h, key) {
  const m = new RegExp('data-ck="' + key + '"[^>]*value="([^"]*)"').exec(h);
  return m ? m[1] : '';
}
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, files: [],
    clientWidth: 800, clientHeight: 300, addEventListener() { },
    classList: { _s: new Set(), add(c){this._s.add(c);}, remove(c){this._s.delete(c);}, contains(c){return this._s.has(c);} },
    getAttribute: () => null,
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; }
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
const client = {
  id: 'c1', name: '河南砚鑫供应链有限责任公司', category: '供应商',
  contact: '焦好运', phone: '16692256659', taxno: '91410500MA9F00001A',
  bank: '中国银行安阳分行', account: '255912345678', bankno: '',
  address: '河南省安阳市殷都区'
};
const store = { wk_trial_data_v1: JSON.stringify({ clients: [client], records: [], contracts: [], invoices: [] }) };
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
    querySelectorAll: () => [], createElement: () => mkEl(),
    body: { appendChild() { }, removeChild() { } }, addEventListener() { }
  },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }), blob: () => Promise.resolve({}) }),
  confirm: () => true, setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, isFinite, RegExp,
  encodeURIComponent, decodeURIComponent, Promise, Uint8Array
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = function () { };
sandbox.scrollTo = function () { };
sandbox.open = function () { return { document: { write() { }, close() { } }, focus() { }, print() { } }; };
vm.createContext(sandbox);
['js/data.js', 'js/contract-template.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js',
  'js/contract-kit/forms.js', 'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox));
const W = sandbox.window;

W.openNewContract();
ok(!/data-ck="ourRole"/.test(els['nc-fields']._html), '弹窗不再渲染「我方身份」');
ok(/data-ck="supplier"/.test(els['nc-fields']._html), '供方字段正常渲染');
ok(overrides.supplier === '宁夏纬坤寰宸工贸有限公司', '供方被固定为本公司');
const tpSel = els['nc-fields']._html.slice(els['nc-fields']._html.indexOf('data-ck="transportParty"'));
ok(/<option value="供方"/.test(tpSel) && /<option value="需方"/.test(tpSel) && !/需方或供方/.test(tpSel), '表单只有供方 / 需方两个运输选项');

// 模拟用户在需方输入框里手动敲入完整客户名称后失焦（change）
els['nc-fields'].onchange({
  target: { getAttribute: () => 'party', value: '河南砚鑫供应链有限责任公司' }
});
ok(overrides.bank === '中国银行安阳分行', '联动带入需方开户行');
ok(overrides.bankno === '255912345678', '联动带入需方账号');
ok(overrides.taxno === '91410500MA9F00001A', '联动带入需方税号');
ok(overrides.address === '河南省安阳市殷都区', '联动带入需方地址');
ok(overrides.contact === '焦好运', '联动带入需方联系人');
ok(/中国银行安阳分行/.test(els['nc-paper']._html), 'A4 预览同步显示需方账户');
ok(/供方（甲方）：宁夏纬坤寰宸工贸有限公司/.test(els['nc-paper']._html), 'A4 预览供方固定本公司');
ok(/class="doc contract-doc"/.test(els['nc-paper']._html), 'A4 预览使用合同专用排版作用域');

// 未匹配到档案的名称不应误带入
const before = overrides.bank;
els['nc-fields'].onchange({ target: { getAttribute: () => 'party', value: '不存在的公司名' } });
ok(overrides.bank === before, '未匹配客户时不覆盖已填账户资料');

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
