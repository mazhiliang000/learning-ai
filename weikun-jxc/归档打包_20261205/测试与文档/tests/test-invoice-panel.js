/* 发票信息模块 + 合同详情面板 验证
   覆盖：列表发票状态列 / 详情入口 / 固定面板与内部滚动 / PDF·WPS 格式校验 / 上传状态 / 持久化 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

const html = fs.readFileSync('index.html', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const css = fs.readFileSync('css/style.css', 'utf8');

console.log('=== A. 页面结构与入口 ===');
ok(html.includes('id="detailMask"'), '详情面板遮罩存在');
ok(html.includes('class="detail-panel"'), '固定面板容器存在');
ok(html.includes('id="detailBody"'), '面板内容区存在');
ok(/class="detail-body"[^>]*/.test(html), '内容区带有独立滚动容器类');
ok(html.includes('id="docFileInput"'), '隐藏文件选择器存在');
ok(/accept="\.pdf,\.wps,\.wpt,\.doc,\.docx"/.test(html), '文件选择器仅接受 PDF / WPS 系列');
ok(/onchange="onDocFileChange\(this\)"/.test(html), '文件选择器已绑定上传处理');

console.log('=== B. 列表发票状态与详情入口 ===');
ok(appJs.includes('<th>发票状态</th>'), '表头新增发票状态列');
ok(/openDetailPanel\(' \+ r\.id|openDetailPanel\(\\'' \+ r\.id/.test(appJs) || appJs.includes("openDetailPanel('\\'' + r.id"), '操作列含详情入口');
ok(appJs.includes('invoiceStateOf'), '发票状态判定函数存在');
ok(/label: '已开'/.test(appJs) && /label: '未开'/.test(appJs), '状态取值为「已开 / 未开」二值');
ok(css.includes('.tag.inv-yes') && css.includes('.tag.inv-no'), '两种状态标签样式已定义');

console.log('=== C. 面板定位与滚动约束（CSS） ===');
ok(/\.detail-mask\{[^}]*position:fixed/.test(css), '遮罩 fixed 定位');
ok(/\.detail-mask\{[^}]*overflow:hidden/.test(css), '遮罩裁剪溢出');
ok(/\.detail-panel\{[^}]*height:100vh/.test(css), '面板高度固定为视口高度');
ok(/\.detail-panel\{[^}]*overflow:hidden/.test(css), '面板自身不滚动，交由内容区');
ok(/\.detail-body\{[^}]*flex:1 1 auto/.test(css), '内容区可伸缩');
ok(/\.detail-body\{[^}]*min-height:0/.test(css), '内容区 min-height:0（防止 flex 撑破）');
ok(/\.detail-body\{[^}]*overflow-y:auto/.test(css), '内容区纵向滚动');
ok(/\.detail-body\{[^}]*overscroll-behavior:contain/.test(css), '滚动不穿透到页面');
ok(/\.detail-head\{[^}]*flex:0 0 auto/.test(css) && /\.detail-foot\{[^}]*flex:0 0 auto/.test(css), '头尾固定不随内容滚动');

console.log('=== C2. 操作列固定 ===');
ok(/\.tbl-wrap table\.tbl-sticky-ops th:last-child,\s*\n?\.tbl-wrap table\.tbl-sticky-ops td:last-child\{[^}]*position:sticky/.test(css), '操作列 sticky 定位');
ok(/\.tbl-wrap table\.tbl-sticky-ops th:last-child,[\s\S]{0,200}right:0/.test(css), '操作列吸附右侧');
ok(/\.tbl-wrap table\.tbl-sticky-ops thead th:last-child\{[^}]*z-index:5/.test(css), '表头操作列层级高于内容列');
ok(appJs.includes('<table class="tbl-sticky-ops">'), '单据表格启用固定操作列');

/* ---------- 沙箱 ---------- */
const els = {};
const store = {};
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, files: [], className: '', href: '',
    clientWidth: 800, clientHeight: 300, width: 800, height: 300, parentElement: { clientWidth: 800 },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() { }, contains(c) { return this._s.has(c); } },
    getAttribute: () => null, click() { }, addEventListener() { }, removeEventListener() { },
    getContext: () => ({ clearRect() { }, beginPath() { }, moveTo() { }, lineTo() { }, stroke() { }, fill() { }, fillRect() { }, arc() { }, closePath() { }, fillText() { }, save() { }, restore() { }, setTransform() { }, scale() { }, translate() { }, rotate() { }, quadraticCurveTo() { }, bezierCurveTo() { }, createLinearGradient: () => ({ addColorStop() { } }), measureText: () => ({ width: 10 }) }),
    get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }
  };
  e.querySelector = () => null;
  e.querySelectorAll = () => [];
  return e;
}
function FR() {
  const self = this;
  this.result = '';
  this.onload = null;
  this.onerror = null;
  this.readAsDataURL = function (f) {
    self.result = 'data:application/octet-stream;base64,QUJD';
    if (self.onload) self.onload();
  };
}
const sandbox = {
  console,
  window: { location: { search: '?trial=1', pathname: '/', href: 'https://example.test/?trial=1' }, addEventListener() { }, scrollTo() { }, open: () => ({ document: { write() { }, close() { } }, focus() { }, print() { } }) },
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
  URL: { createObjectURL: () => '', revokeObjectURL() { } },
  FileReader: FR,
  location: { href: 'https://example.test/?trial=1', search: '?trial=1', pathname: '/', assign() { }, reload() { } },
  history: { replaceState() { } },
  document: {
    readyState: 'complete',
    getElementById: id => { if (!els[id]) els[id] = mkEl(); return els[id]; },
    querySelectorAll: () => [], createElement: () => mkEl(),
    body: { style: {}, appendChild() { }, removeChild() { } }, addEventListener() { }
  },
  fetch: (url) => Promise.resolve({ ok: true, json: () => Promise.resolve(String(url).indexOf('/api/doc/parse') >= 0 ? { ok: true, text: '铁合金产品购销合同\n供方（甲方）：宁夏纬坤寰宸工贸有限公司\n需方（乙方）：河南视鑫供应链有限责任公司\n硅粒 35 吨 单价 5450 元', chars: 56, note: '已从 PDF 提取文本' } : { ok: true }), blob: () => Promise.resolve({}) }),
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
['js/product-taxonomy.js', 'js/data.js', 'js/contract-template.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js', 'js/contract-kit/forms.js',
  'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox));

const W = sandbox.window;

function makeRecord(no, invoiced) {
  els['f-id'] = mkEl();
  W.openRecordForm('add', '采购');
  els['f-type2'].value = '采购';
  els['f-date'].value = '2026-11-30';
  els['f-no'].value = no;
  els['f-party'].value = '宁夏合盛丰源新材料科技有限公司';
  els['f-contract'].value = no;
  els['f-product'].value = '硅铁';
  els['f-spec'].value = '硅粒';
  els['f-gran'].value = '3-8';
  els['f-qty'].value = '35';
  els['f-actualQty'].value = '';
  els['f-price'].value = '5620';
  els['f-invoiced'].value = String(invoiced);
  els['f-paid'].value = '196700';
  els['f-invstatus'].value = invoiced > 0 ? '已开票' : '未开票';
  els['f-note'].value = '';
  W.saveRecordForm();
}

console.log('=== D. 发票状态判定 ===');
makeRecord('HS-GT-20261130-01', 0);
makeRecord('HS-GT-20261130-02', 50000);
const data = () => JSON.parse(store['wk_trial_data_v1'] || '{}');
let recs = data().records || [];
ok(recs.filter(r => /^HS-GT-20261130-0[12]$/.test(r.no)).length === 2, '已生成 2 条测试单据（另含种子数据）');
const r0 = recs.find(r => r.no === 'HS-GT-20261130-01');
const r1 = recs.find(r => r.no === 'HS-GT-20261130-02');
ok(W.invoiceStateOf(r0).label === '未开', '未开票单据状态为「未开」');
ok(W.invoiceStateOf(r0).cls === 'inv-no', '未开标签样式类正确');
ok(W.invoiceStateOf(r1).label === '已开', '有开票金额时状态为「已开」');
ok(W.invoiceStateOf(r1).cls === 'inv-yes', '已开标签样式类正确');
ok(/尚余/.test(W.invoiceStateOf(r1).tip), '部分开票在提示中给出剩余金额');

console.log('=== E. 列表渲染 ===');
W.renderPurchase();
const tbl = els['tbl-purchase']._html;
ok(tbl.includes('<th>发票状态</th>'), '采购表渲染出发票状态列');
ok(tbl.includes('inv-no') && tbl.includes('inv-yes'), '两种发票状态标签均已渲染');
ok(tbl.includes('openDetailPanel('), '每行带详情入口');
ok((tbl.match(/<th>/g) || []).length === 16, '表头列数为 16（发货状态 4 列 + 发票状态）');
for (const h of ['已出数量','未出数量','已付','未付','发货状态']) ok(tbl.includes('<th>' + h + '</th>'), '表头含「' + h + '」列');

console.log('=== F. 详情面板 ===');
W.openDetailPanel(r0.id);
ok(els['detailMask'].style.display === 'flex', '面板已打开');
ok(sandbox.document.body.style.overflow === 'hidden', '打开时锁定页面背景滚动');
const body = els['detailBody']._html;
ok(body.includes('基本信息') && body.includes('货物与结算'), '面板展示基本信息与货物结算');
ok(body.includes('款项与发票'), '面板展示款项与发票区');
ok(/已开票金额|未开票金额/.test(body), '展示开票金额口径');
ok(body.includes('发票未开') || body.includes('发票已开'), '面板顶部显示发票状态徽标');
ok(body.includes('合同内容'), '面板含合同内容区');
ok(body.includes('发票文件'), '面板含发票文件归档区');
ok(!body.includes('合同原件') && !body.includes('上传合同文件') && body.includes('上传发票文件'), '单据不再挂合同附件，仅保留发票上传入口');
ok(!/上传合同正文/.test(body), '不再出现「上传合同正文」页签');
ok(/nc-paper/.test(body), '合同正文已渲染（paper 容器存在）');
ok(/依据单据数据生成/.test(body), '无合同档案时用单据数据生成正文并标注来源');
ok(/硅粒/.test(body) && /5620|5,620/.test(body), '派生正文含商品与单价');
ok(/detail-note/.test(body), '正文来源提示条存在');
W.closeDetailPanel();
ok(els['detailMask'].style.display === 'none', '面板已关闭');
ok(sandbox.document.body.style.overflow === '', '关闭后恢复页面滚动');

console.log('=== G. 发票上传格式校验 ===');
W.openDetailPanel(r0.id);
W.pickDoc('invoice');
ok(els['docFileInput'].value === '', '打开选择器前清空旧值');
els['docFileInput'].files = [{ name: '台账.xlsx', size: 2048 }];
W.onDocFileChange(els['docFileInput']);
ok(/格式不支持/.test(els['docStatus-invoice'].textContent), 'xlsx 被拒绝并提示格式不支持');
ok(((data().records.find(r => r.no === 'HS-GT-20261130-01').docs || {}).invoice || []).length === 0, '非法文件未写入数据');

els['docFileInput'].files = [{ name: '超大发票.pdf', size: 4 * 1024 * 1024 }];
W.pickDoc('invoice');
W.onDocFileChange(els['docFileInput']);
ok(/超出 3MB/.test(els['docStatus-invoice'].textContent), '超过 3MB 被拒绝');

console.log('=== H. 发票上传与持久化 ===');
els['docFileInput'].files = [{ name: '专票.pdf', size: 1024 * 64 }];
W.pickDoc('invoice');
W.onDocFileChange(els['docFileInput']);
ok(/已上传|解析完成|当前环境不支持自动解析/.test(els['docStatus-invoice'].textContent), '合法 PDF 发票上传后进入解析流程');
let saved = data().records.find(r => r.no === 'HS-GT-20261130-01');
ok(saved.docs && saved.docs.invoice.length === 1, '文件已写入单据 docs.invoice');
ok(saved.docs.invoice[0].name === '专票.pdf' && saved.docs.invoice[0].ext === 'pdf', '保留文件名与扩展名');
ok(/^data:/.test(saved.docs.invoice[0].dataUrl), '文件以 DataURL 持久化');
ok(!saved.docs.contract || saved.docs.contract.length === 0, '单据不再产生合同附件');

console.log('=== I. 删除与重复打开 ===');
W.renderDetailPanel();
ok(els['detailBody']._html.includes('专票.pdf'), '面板重新渲染后显示已上传发票');
const fid = saved.docs.invoice[0].id;
W.removeDoc('invoice', fid);
saved = data().records.find(r => r.no === 'HS-GT-20261130-01');
ok(saved.docs.invoice.length === 0, '删除后文件从数据中移除');
W.closeDetailPanel();
W.openDetailPanel(r1.id);
ok(els['detailBody']._html.includes('发票已开'), '切换到另一单据时状态正确');
W.closeDetailPanel();

console.log('=== J. 合同附件入口已移除 ===');
ok(appJs.indexOf('contractDocBox') < 0, '单据详情不再渲染合同附件盒');
ok(appJs.indexOf("pickDoc('contract')") < 0, '单据详情不再提供合同附件上传入口');
ok(appJs.indexOf('openContractOriginal') >= 0, '合同原件正文改由「合同制作」查看');
ok(appJs.includes('合同原件正文') && appJs.includes('系统合同正文'), '详情面板可切换关联合同原件正文');
ok(appJs.indexOf('/api/contract/extract') >= 0, '上传合同走提取接口');
ok(appJs.indexOf('contractId: cid || \'\'') >= 0, '单据保存时落库 contractId');

console.log('');
console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
