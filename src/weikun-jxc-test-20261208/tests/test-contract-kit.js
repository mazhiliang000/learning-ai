/* 合同模块（模板/编号/表单/导出/联动）单元 + 接口测试 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { spawn } = require('child_process');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) pass++; else { fail++; console.log('  FAIL', l); } };

const html = fs.readFileSync('index.html', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const serverJs = fs.readFileSync('server.js', 'utf8');
const files = ['template', 'numbering', 'forms', 'export', 'link'];

/* ---------------- A. 结构与接线 ---------------- */
console.log('=== A. 页面结构与模块接线 ===');
ok(html.includes('onclick="openNewContract()"'), '工具栏含「＋ 新增合同」');
ok(html.includes('id="contractNewMask"'), '新增合同弹窗存在');
ok(html.includes('id="templateManagerMask"'), '模板管理弹窗存在');
ok(html.includes('id="nc-template"') && html.includes('id="nc-fields"') && html.includes('id="nc-paper"'), '模板/表单/预览容器齐全');
ok(html.includes('id="nc-no"') && html.includes('id="nc-prefix"'), '编号与前缀控件存在');
ok(html.includes('id="tm-prefixes"') && html.includes('id="tm-seqlen"') && html.includes('id="tm-sep"'), '编号规则可配置');
ok(new RegExp('function\\s+saveNumberRule\\s*\\(').test(appJs), '编号规则保存函数存在');
for (const f of files) ok(html.includes('js/contract-kit/' + f + '.js'), '引入模块 ' + f);
for (const f of ['openNewContract', 'saveNewContract', 'exportNewContractXlsx', 'printNewContract', 'openTemplateManager', 'newWeighSlip', 'syncContractRecords']) {
  ok(new RegExp('function\\s+' + f + '\\s*\\(').test(appJs), '函数定义 ' + f);
  ok(appJs.includes('window.' + f + ' = ' + f), '全局暴露 ' + f);
}
ok(appJs.includes('ContractKit.Link.validateRecord'), '单据保存接入一致性校验');
ok(appJs.includes('ContractKit.Link.describe'), '冲突提示含字段明细');
ok(serverJs.includes('/api/template/parse'), '后端模板解析接口');
ok(serverJs.includes('/api/template/fill'), '后端模板回填接口');
ok(serverJs.includes('/api/contract/number'), '后端编号分配接口');
ok(serverJs.includes('/api/weigh/generate'), '后端磅单生成接口');
ok(fs.existsSync('assets/过磅单.xlsx'), '过磅单源模板已入库');

/* ---------------- 沙箱加载模块 ---------------- */
const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Math, Date, JSON, Number, String,
  Array, Object, parseInt, parseFloat, isNaN, isFinite, RegExp, encodeURIComponent, decodeURIComponent,
  Uint8Array, Blob: function () { }, URL: { createObjectURL: () => '', revokeObjectURL: () => { } },
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64'),
  document: { createElement: () => ({ style: {}, click() { }, appendChild() { } }), body: { appendChild() { }, removeChild() { } } },
  fetch: null
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.CK_API = function (p) { return p; };
vm.createContext(sandbox);
files.forEach(f => vm.runInContext(fs.readFileSync('js/contract-kit/' + f + '.js', 'utf8'), sandbox));
const K = sandbox.ContractKit;
ok(!!K && !!K.Template && !!K.Numbering && !!K.Forms && !!K.Export && !!K.Link, '五大模块挂载到 window.ContractKit');

/* ---------------- B. 模板管理 ---------------- */
console.log('=== B. 模板管理 ===');
const data = { records: [], clients: [], invoices: [], bankflows: [], products: [], contracts: [] };
K.Template.ensure(data);
K.Numbering.ensure(data);
ok(Array.isArray(data.contractTemplates), 'ensure 补齐 contractTemplates');
ok(data.contractNoConfig && data.contractNoConfig.defaultPrefix === 'WKHC-SF', 'ensure 补齐编号配置');
const tplList = K.Template.list(data);
ok(tplList.length === 2, '内置模板 2 个');
ok(tplList.some(t => t.type === 'contract') && tplList.some(t => t.type === 'weigh'), '内置合同与磅单模板');
ok(K.Template.defaultFor(data, 'weigh').id === 'builtin-weigh', '按类型取默认模板');
ok(K.Template.get(data, 'builtin-contract').fields.length >= 15, '合同模板字段定义完整');
ok((K.Template.get(data, 'builtin-weigh').fields || []).some(f => f.key === 'gross'), '磅单模板含毛重字段');

/* ---------------- C. 编号生成 ---------------- */
console.log('=== C. 编号生成 ===');
const cfg = K.Numbering.config(data);
ok(K.Numbering.build('WKHC-SF', '2026-12-01', 3, cfg) === 'WKHC-SF-20261201-03', '编号格式正确');
ok(K.Numbering.validate('WKHC-SF-20261201-03', cfg) === true, '合法编号校验通过');
ok(K.Numbering.validate('ABC', cfg) === false, '非法编号校验失败');
data.contracts = [
  { id: 'c1', no: 'WKHC-SF-20261201-01', docType: 'contract' },
  { id: 'c2', no: 'WKHC-SF-20261201-02', docType: 'contract' },
  { id: 'c3', no: 'WKHC-SF-20261201-02', docType: 'weigh' }
];
ok(K.Numbering.scanMax(data, 'WKHC-SF', '2026-12-01') === 2, '扫描同日最大序号（忽略磅单）');
ok(K.Numbering.preview(data, { prefix: 'WKHC-SF', date: '2026-12-01' }) === 'WKHC-SF-20261201-03', '预生成顺延');
ok(K.Numbering.exists(data, 'WKHC-SF-20261201-01') === true, '重复编号可检出');
ok(K.Numbering.exists(data, 'WKHC-SF-20261201-02', 'c2') === false, '排除自身后不误判');

let seq = 10;
sandbox.fetch = function () {
  seq++;
  return Promise.resolve({ json: () => Promise.resolve({ ok: true, no: 'WKHC-SF-20261201-' + String(seq).padStart(2, '0'), seq: seq }) });
};
K.Numbering.ensureUnique(data, 'WKHC-SF-20261201-01', null, { prefix: 'WKHC-SF', date: '2026-12-01' })
  .then(no => {
    ok(no !== 'WKHC-SF-20261201-01' && no !== 'WKHC-SF-20261201-02', '编号冲突自动顺延为 ' + no);

    /* ---------------- D. 表单生成 ---------------- */
    console.log('=== D. 表单生成 ===');
    const container = {
      _html: '',
      set innerHTML(v) { this._html = v; },
      get innerHTML() { return this._html; },
      querySelector: sel => {
        const m = /data-ck="([^"]+)"/.exec(sel);
        if (!m) return null;
        const mm = new RegExp('data-ck="' + m[1] + '"[^>]*value="([^"]*)"').exec(container._html);
        return { value: mm ? mm[1] : '' };
      }
    };
    const fields = K.Template.CONTRACT_FIELDS;
    K.Forms.render(container, fields, { party: '测试需方', product: '硅铁', qty: 35, price: 6200 });
    ok(/data-ck="party"/.test(container._html), '渲染需方字段');
    ok(/data-ck="qty"/.test(container._html), '渲染数量字段');
    const read = K.Forms.read(container, fields);
    ok(read.party === '测试需方' && read.qty === 35 && read.price === 6200, '读取表单值');
    const c2 = K.Forms.compute(fields, { qty: 35, price: 6200 });
    ok(c2.amount === 217000, '金额自动计算');
    const errs = K.Forms.validate(fields, { no: '', date: '', party: '', product: '', qty: 0, price: 0 });
    ok(errs.length >= 3, '必填校验发现缺失项（' + errs.length + ' 项）');
    const wv = K.Forms.compute(K.Template.WEIGH_FIELDS, { gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04 });
    ok(wv.net === 35.24, '净重自动计算 ' + wv.net);
    ok(wv.actualWeight === 35.2, '实重自动计算 ' + wv.actualWeight);

    /* ---------------- E. 文件导出 ---------------- */
    console.log('=== E. 文件导出 ===');
    ok(K.Export.amountToCn(322000) === '叁拾贰万贰仟元整', '金额大写正确');
    ok(K.Export.amountToCn(217000) === '贰拾壹万柒仟元整', '金额大写（21.7万）');
    ok(K.Export.weightToCn(35.24) === '叁拾伍点贰肆', '净重大写正确');
    const ch = K.Export.contractHtml({ no: 'WKHC-SF-20261201-01', date: '2026-12-01', supplier: '宁夏纬坤寰宸工贸有限公司', party: '测试需方', product: '硅铁', spec: '袋装自然块', qty: 35, price: 6200 });
    ok(ch.includes('合同编号：WKHC-SF-20261201-01'), '合同 A4 含编号');
    ok(ch.includes('贰拾壹万柒仟元整'), '合同 A4 含大写金额');
    ok(ch.includes('账户信息（供方）'), '合同 A4 含双方账户区');
    const wh = K.Export.weighHtml({ no: 'WKHC-SF-20261201-01', party: '测试需方', carNo: '津CD2789', gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04 });
    ok(wh.includes('出 库 磅 单'), '磅单 A4 标题');
    ok(wh.includes('叁拾伍点贰肆'), '磅单 A4 净重大写');

    /* ---------------- F. 购销联动与一致性 ---------------- */
    console.log('=== F. 购销联动与一致性 ===');
    const contract = { no: 'WKHC-SF-20261201-01', party: '测试需方', channel: '宁夏纬坤寰宸工贸有限公司', product: '硅铁', spec: '袋装自然块', gran: '3-10', price: 6200 };
    const recOk = { party: '测试需方', channel: '宁夏纬坤寰宸工贸有限公司', product: '硅铁', spec: '袋装自然块', gran: '3-10', price: 6200 };
    ok(K.Link.validateRecord(recOk, contract).length === 0, '一致单据无冲突');
    const recBad = Object.assign({}, recOk, { price: 6100, product: '硅粒' });
    const cf = K.Link.validateRecord(recBad, contract);
    ok(cf.length === 2, '冲突检测命中 2 项');
    ok(K.Link.describe(cf).includes('单价') && K.Link.describe(cf).includes('产品名称'), '冲突描述含字段名');
    const d2 = { records: [Object.assign({ id: 'r1', contract: 'WKHC-SF-20261201-01' }, recBad)] };
    ok(K.Link.statsFor(d2, contract).mismatch === 1, '统计不一致单据数');
    const n = K.Link.syncRecords(d2, contract);
    ok(n === 1 && d2.records[0].price === 6200 && d2.records[0].product === '硅铁', '显式同步写回合同字段');

    /* ---------------- G. 数据兼容 ---------------- */
    console.log('=== G. 历史数据兼容 ===');
    const legacy = { records: [{ id: 'r-old', no: 'OLD-1', party: '老客户', product: '硅铁', type: '销售' }], clients: [], invoices: [], bankflows: [], products: [], contracts: [{ id: 'old-ct', no: 'WKHC-SF-20260101-01', party: '老需方' }] };
    K.Template.ensure(legacy); K.Numbering.ensure(legacy);
    ok(legacy.contracts.length === 1 && legacy.contracts[0].no === 'WKHC-SF-20260101-01', '历史合同未被改动');
    ok(legacy.records[0].id === 'r-old', '历史单据未被改动');
    ok(Array.isArray(legacy.contractTemplates), '新增模板容器不影响旧结构');
    ok(legacy.contractNoConfig.seqLength === 2, '默认编号规则可配置且已写入');

    return runHttpTests();
  })
  .catch(e => { console.log('  ERROR', e.message); fail++; return runHttpTests(); });

/* ---------------- H. 接口端到端 ---------------- */
function runHttpTests() {
  console.log('=== H. 后端接口端到端 ===');
  const port = 3100;
  const child = spawn(process.execPath, ['server.js'], { cwd: __dirname + '/..', env: Object.assign({}, process.env, { PORT: String(port) }), stdio: 'ignore' });
  const base = 'http://localhost:' + port;
  function wait(n) {
    return fetch(base + '/').then(r => { if (!r.ok) throw new Error('bad'); return true; })
      .catch(() => n > 0 ? new Promise(res => setTimeout(res, 200)).then(() => wait(n - 1)) : Promise.reject(new Error('服务未启动')));
  }
  return wait(25).then(() => {
    const b64 = fs.readFileSync('assets/铁合金SF合同模板.xlsx').toString('base64');
    return fetch(base + '/api/template/parse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x.xlsx', dataBase64: b64 }) })
      .then(r => r.json()).then(j => {
        ok(j.ok === true && j.fields.length >= 13, '模板解析接口返回字段 ' + (j.fields || []).length);
        ok(j.type === 'contract', '识别为合同模板');
        return fetch(base + '/api/template/fill', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataBase64: b64, fileName: '测试合同', fields: j.fields, values: { no: 'WKHC-SF-20261201-09', party: '接口测试需方', product: '硅铁', qty: 10, price: 100 } }) });
      }).then(r => { ok(r.status === 200, '模板回填接口 200'); return r.arrayBuffer(); })
      .then(buf => { ok(Buffer.from(buf).slice(0, 2).toString() === 'PK', '回填结果为有效 XLSX'); })
      .then(() => {
        const jobs = Array.from({ length: 8 }, () => fetch(base + '/api/contract/number', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'WLXSM-SF', date: '2026-12-02', seqLength: 2, separator: '-' }) }).then(r => r.json()));
        return Promise.all(jobs);
      })
      .then(rs => {
        ok(new Set(rs.map(r => r.no)).size === rs.length, '8 并发编号无重复');
        return fetch(base + '/api/weigh/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ no: 'WKHC-SF-20261202-01', date: '2026-12-02', party: '测试客户', product: '硅铁', gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04 }) });
      })
      .then(r => { ok(r.status === 200, '磅单生成接口 200'); return r.arrayBuffer(); })
      .then(buf => { ok(Buffer.from(buf).slice(0, 2).toString() === 'PK', '磅单为有效 XLSX'); })
      .then(() => fetch(base + '/api/contract/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ record: { id: 't' }, no: 'WKHC-SF-20261202-02', buyer: '测试', qty: 1, price: 1 }) }))
      .then(r => ok(r.status === 200, '合同生成接口 200'))
      .then(() => fetch(base + '/api/template/parse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'bad.xlsx', dataBase64: 'AAAA' }) }))
      .then(r => ok(r.status === 400, '非法模板被拒绝（400）'))
      .then(() => finish())
      .catch(e => { console.log('  ERROR', e.message); fail++; finish(); });
  }).catch(e => { console.log('  ERROR', e.message); fail++; finish(); });

  function finish() {
    try { child.kill(); } catch (e) { }
    console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }
}
