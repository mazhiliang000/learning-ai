/* 取消「新增合同编辑器」专项测试：验证编辑器彻底移除，且简易录入/销售联动/合同履约等保留功能完好 */
const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('css/style.css', 'utf8');
const dataJs = fs.readFileSync('js/data.js', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  PASS', l); } else { fail++; console.log('  FAIL', l); } };

console.log('=== A. 旧版编辑器已移除 / 新版模板化编辑器已接入 ===');
for (const s of ['contractEditorMask', 'ce-prefix', 'ce-file', 'ce-items', 'ce-terms', 'ce-paper', 'openContractEditor()', 'printContractEditor()']) {
  ok(!html.includes(s), 'HTML 不含旧编辑器 ' + s);
}
ok(!css.includes('.ce-') && !css.includes('@media print'), '旧编辑器专用 CSS 已移除');
ok(html.includes('onclick="openNewContract()"'), '工具栏已接入新版「＋ 新增合同」');
ok(html.includes('id="contractNewMask"') && html.includes('id="nc-fields"') && html.includes('id="nc-paper"'), '新版编辑器结构完整');
ok(html.includes('id="templateManagerMask"'), '模板管理入口存在');

console.log('=== B. 编辑器 JS 已彻底移除 ===');
for (const f of ['openContractEditor', 'ceNoAuto', 'ceUpdateNo', 'ceRegenNo', 'ceFillClient', 'ceAddItem', 'ceRemoveItem', 'ceOnItemInput', 'ceRenderItems', 'ceRenderTotals', 'ceRefreshClients', 'ceUploadFile', 'ceRenderFileInfo', 'saveContractEditor', 'downloadEditorExcel', 'printContractEditor', 'getTpl', 'CONTRACT_TERMS', 'amountToCn', 'intToCn']) {
  ok(!new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '函数已移除 ' + f);
}
for (const s of ['ceItems', 'ceEditId', 'ceAttachment', 'window.CONTRACT_TEMPLATE', 'CONTRACT_TEMPLATE', 'CK_DIGITS', 'CN_DIGITS', 'CN_UNITS']) {
  ok(!appJs.includes(s), '标识已移除 ' + s);
}
for (const f of ['openContractEditor', 'ceUpdateNo', 'ceRegenNo', 'ceFillClient', 'ceAddItem', 'ceRemoveItem', 'ceOnItemInput', 'ceUploadFile', 'saveContractEditor', 'printContractEditor', 'downloadEditorExcel']) {
  ok(!appJs.includes('window.' + f), '全局暴露已移除 ' + f);
}

console.log('=== C. 保留功能与新增能力 ===');
for (const f of ['delContractMake', 'renderContractMake', 'useContractForSales', 'downloadContractAttachment', 'generateContractFile', 'openContractForm', 'calcContract']) {
  ok(new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '保留函数 ' + f);
}
for (const f of ['openNewContract', 'saveNewContract', 'exportNewContractXlsx', 'printNewContract', 'openTemplateManager', 'newWeighSlip', 'syncContractRecords', 'uploadRecordContract', 'applyRecordContractFields']) {
  ok(new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '新增函数 ' + f);
}
for (const f of ['openContractMakeForm', 'saveContractMakeForm', 'calcCmForm', 'onCmDateChange', 'onCmNoInput', 'contractNoAuto', 'onOurRoleChange']) {
  ok(!new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '简易录入/身份切换函数已移除 ' + f);
}
ok(!html.includes('onclick="openContractMakeForm()"'), '简易录入入口已移除');
ok(!html.includes('简易录入'), '页面不再出现「简易录入」字样');
ok(!html.includes('id="contractMakeMask"'), '简易录入弹窗已移除');
ok(/openNewContract\(\\'/.test(appJs), '合同列表「编辑」已切到模板化编辑器');
ok(appJs.includes('useContractForSales(') && appJs.includes('用于销售'), '「用于销售」联动保留');
ok(appJs.includes('downloadContractAttachment(') && appJs.includes('附件'), '附件下载保留');
ok(html.includes('?sharecode') === false && appJs.includes('sharecode='), 'sharecode 逻辑保留');
const actionLine = appJs.split('\n').find(l => l.includes("noActions ? '' :"));
ok(actionLine && !actionLine.includes('openContractForm'), '销售表格操作列仍无「合同」按钮');

console.log('=== D. 真实函数执行（DOM 桩，验证保留功能可运行） ===');
function mkEl() {
  return {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, files: [],
    clientWidth: 800, clientHeight: 300, width: 800, height: 300, parentElement: { clientWidth: 800 },
    classList: { _s: new Set(), add(c){this._s.add(c)}, remove(c){this._s.delete(c)}, toggle(){} },
    getAttribute: () => null,
    getContext: () => ({ clearRect(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, arc(){}, closePath(){}, fillText(){}, save(){}, restore(){}, setTransform(){}, scale(){}, translate(){}, rotate(){}, quadraticCurveTo(){}, bezierCurveTo(){}, createLinearGradient: () => ({ addColorStop(){} }), measureText: () => ({ width: 10 }) }),
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; }
  };
}
const els = {};
const store = {};
const localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
const sandbox = {
  console,
  window: {
    location: { search: '?trial=1', pathname: '/', href: 'https://example.test/?trial=1' },
    addEventListener(){}, scrollTo(){}, open: () => ({ document: { write(){}, close(){} }, focus(){}, print(){} })
  },
  localStorage,
  URL, FileReader: function(){ this.readAsDataURL = function(){}; },
  location: { href: 'https://example.test/?trial=1', search: '?trial=1', pathname: '/', assign(){}, reload(){} },
  history: { replaceState(){} },
  document: { readyState: 'complete', getElementById: id => { if (!els[id]) els[id] = mkEl(); return els[id]; }, querySelectorAll: () => [], createElement: () => mkEl(), body: { appendChild(){}, removeChild(){} }, addEventListener(){} },
  fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}), blob: () => Promise.resolve({}) }),
  confirm: () => true, setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, RegExp, encodeURIComponent, decodeURIComponent, isFinite
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(dataJs, sandbox);
vm.runInContext(appJs, sandbox);

ok(sandbox.window.openContractMakeForm === undefined, '简易录入函数不再暴露');
ok(typeof sandbox.window.uploadRecordContract === 'function', '采购单上传合同函数可调用');
ok(typeof sandbox.window.useContractForSales === 'function', '用于销售函数可调用');
ok(typeof sandbox.window.generateContractFile === 'function', 'Excel 合同生成函数可调用');
ok(sandbox.window.openContractEditor === undefined, '编辑器函数未暴露');
ok(sandbox.window.saveContractEditor === undefined, '编辑器保存函数未暴露');
ok(sandbox.window.downloadEditorExcel === undefined, '编辑器下载函数未暴露');
try { sandbox.window.uploadRecordContract(null); ok(true, '上传合同入口空值调用不报错'); }
catch (e) { ok(false, '上传合同入口空值调用不报错：' + e.message); }
ok(!html.includes('contractMakeMask'), '简易录入弹窗不再被打开');

console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
