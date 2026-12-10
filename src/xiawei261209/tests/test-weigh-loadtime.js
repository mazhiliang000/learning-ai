/* 过磅单「装车时间」字段 + A4 排版专项验证 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const contract = require('../contract');
const weigh = require('../weigh');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };
const ROOT = path.join(__dirname, '..');

console.log('=== A. 字段定义与表单 ===');
const tplJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/template.js'), 'utf8');
ok(/key: 'loadDate', label: '装车时间', type: 'date'/.test(tplJs), '装车时间字段已定义（date 可点选可输入）');
ok(/cell: 'B5'/.test(tplJs), '装车时间写入模板 B5');

/* ---------- 沙箱加载前端模块 ---------- */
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
['js/product-taxonomy.js', 'js/data.js', 'js/contract-template.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js',
  'js/contract-kit/forms.js', 'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox));
const W = sandbox.window;
const K = W.ContractKit;

console.log('=== B. 录入 / 保存 / 回显 / 列表 ===');
W.openNewWeigh();
ok(/data-ck="loadDate"/.test(els['nc-fields']._html), '磅单表单渲染装车时间输入框');
ok(/可点选日期，也可直接输入/.test(els['nc-fields']._html), '提示支持选择/输入两种方式');

els['nc-no'].value = 'WKHC-SF-20261205-01';
els['nc-date'].value = '2026-12-05';   // 签订日期
overrides.party = '安阳华鑫冶金耐材有限公司';
overrides.product = '硅铁';
overrides.name = '硅铁/袋装';
overrides.gross = '50.96'; overrides.tare = '15.72';
overrides.contact = '张三 13800138000';
overrides.loadDate = '2026-12-04';      // 装车时间（与签订日期不同）
overrides.warehouse = '中宁仓库';
W.saveNewContract();
let saved = JSON.parse(store['wk_trial_data_v1'] || '{}');
const slip = (saved.contracts || []).find(c => c.docType === 'weigh');
ok(!!slip, '磅单已保存');
ok(slip && slip.date === '2026-12-05', '签订日期保持签订合同时间：' + (slip && slip.date));
ok(slip && slip.loadDate === '2026-12-04', '装车时间独立保存：' + (slip && slip.loadDate));

W.editWeigh(slip.id);
ok(/2026-12-04/.test(els['nc-fields']._html), '编辑时装车时间回显');
ok(els['nc-date'].value === '2026-12-05', '编辑时签订日期回显');

W.navigate('weigh');
ok(/<th>装车时间<\/th>/.test(els['tbl-weigh']._html), '过磅列表新增装车时间列');
ok(/2026-12-04/.test(els['tbl-weigh']._html), '过磅列表显示装车时间值');
ok(/<th>签订日期<\/th>/.test(els['tbl-weigh']._html), '过磅列表列名为签订日期（不再误称过磅日期）');

console.log('=== C. A4 预览排版 ===');
const html = K.Export.weighHtml({
  no: 'WKHC-SF-20261205-01', date: '2026-12-05', loadDate: '2026-12-04',
  party: '安阳华鑫冶金耐材有限公司', warehouse: '中宁仓库', carNo: '宁A12345',
  product: '硅铁', spec: '硅粒', gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04,
  contact: '张三 13800138000', note: '测试备注'
});
ok(/class="doc weigh-doc"/.test(html), '磅单 A4 使用专用排版类');
ok(html.includes('签订日期'), 'A4 含签订日期标签');
ok(html.includes('2026年12月5日'), 'A4 签订日期按签订合同时间显示');
ok(html.includes('装车时间') && html.includes('2026年12月4日'), 'A4 显示独立装车时间并格式化为中文日期');
ok(/class="wk-k"/.test(html) && /class="wk-v"/.test(html), '抬头标签/取值分列，便于对齐');
ok(/<colgroup>/.test(html) && /table-layout:fixed/.test(fs.readFileSync(path.join(ROOT, 'js/contract-kit/export.js'), 'utf8')), '网格定宽列，排版统一');
ok(/weigh-summary/.test(html), '大写与备注并排，层级清晰');
const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
ok(/\.nc-paper \.weigh-doc \.weigh-meta/.test(css), '屏幕预览有磅单专用排版样式');
ok(/border-bottom:2px solid #2f6b4f/.test(css), '标题分隔线提升视觉层级');

console.log('=== D. Excel 导出：装车时间 ≠ 签订日期 ===');
const buf = weigh.generateWeighSlip({
  no: 'WKHC-SF-20261205-01', date: '2026-12-05', loadDate: '2026-12-04',
  party: '安阳华鑫冶金耐材有限公司', warehouse: '中宁仓库', phone: '张三 13800138000',
  carNo: '宁A12345', product: '硅铁', spec: '硅粒', gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04
});
const entries = contract.unzip(buf);
const sheet = entries['xl/worksheets/sheet1.xml'].data.toString('utf8');
function serial(ref) {
  const m = new RegExp('<c r="' + ref + '"[^>]*>\\s*<v>([^<]+)</v>').exec(sheet);
  return m ? Number(m[1]) : null;
}
ok(serial('B2') === contract.excelSerial('2026-12-05'), 'B2 = 签订日期 2026-12-05');
ok(serial('B5') === contract.excelSerial('2026-12-04'), 'B5 = 装车时间 2026-12-04');
ok(serial('B5') !== serial('B2'), '两日期各自独立，不再相互覆盖');
const noLoad = contract.unzip(weigh.generateWeighSlip({ date: '2026-12-05', gross: 1, tare: 0 }))['xl/worksheets/sheet1.xml'].data.toString('utf8');
ok(!/<c r="B5"[^>]*>\s*<v>/.test(noLoad), '未填装车时间时 B5 留空，不回落签订日期');
const expJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/export.js'), 'utf8');
ok(/loadDate: values\.loadDate \|\| ''/.test(expJs), '前端导出请求传递真实装车时间');
ok(/weigh-doc \.doc-title/.test(expJs) && /weigh-summary/.test(expJs), '打印/PDF 样式与屏幕同步');
const htmlSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const srvVer = (/SERVER_VERSION\s*=\s*'([^']+)'/.exec(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8')) || [])[1] || '';
const expectVer = srvVer.replace(/-xiawei$/, '');
const htmlVers = [...htmlSrc.matchAll(/\?v=([0-9a-zA-Z.\-]+)/g)].map(m => m[1]).filter(v => v !== '20261129cloud');
ok(expectVer && htmlVers.length > 0 && htmlVers.every(v => v === expectVer), '静态资源版本号与服务端版本一致：' + expectVer);

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
