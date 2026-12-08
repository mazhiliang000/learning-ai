/* 构造纯净发布版本 20261205c：
 * 基线 = 线上 20261204c（download 到 /tmp/online-baseline，带 sharecode 下载）
 * 只叠加「过磅单装车时间 + A4 排版」任务的改动；
 * 严格排除「合同运输条款 / 我方身份」任务（未确认）的所有改动。
 */
const fs = require('fs');
const cp = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TMP = cp.execSync('cygpath -w /tmp/online-baseline').toString().trim();
const OUT = path.resolve(ROOT, '../纬坤寰宸进销平台_合并版_发布包_20261205c');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const rd = f => fs.readFileSync(path.join(TMP, f), 'utf8');
const wr = (f, s) => { const p = path.join(OUT, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const copyLocal = f => { const p = path.join(OUT, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), p); };
function rep(s, from, to, label) {
  if (!s.includes(from)) throw new Error('MISS anchor: ' + label);
  if (s.split(from).length !== 2) throw new Error('AMBIGUOUS anchor: ' + label);
  return s.replace(from, to);
}

/* ---- 1. 全部基线文件（线上 20261204c） ---- */
const baseFiles = [
  'index.html', 'js/app.js', 'js/product-taxonomy.js', 'js/ui-kit.js', 'js/data.js',
  'js/contract-template.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js',
  'js/contract-kit/forms.js', 'js/contract-kit/export.js', 'js/contract-kit/link.js',
  'weigh.js', 'contract.js', 'css/style.css'
];
baseFiles.forEach(f => wr(f, rd(f)));

/* ---- 2. 服务端 / 资源 / 数据：保持线上一致（这些文件过磅单任务未改） ---- */
['server.js', 'package.json', 'doc-parse.js', 'template-parse.js', 'cloud-config.js', 'cloud-sdk.js',
 'assets/过磅单.xlsx', 'assets/铁合金SF合同模板.xlsx',
 'data/appdata.json', 'data/seed.json', 'data/users.json', 'data/contract-seq.json'].forEach(copyLocal);

/* ---- 3. index.html：版本号 20261204c -> 20261205b（仅过磅单上线标记，与测试版一致） ---- */
let idx = rd('index.html');
idx = idx.replace(/\?v=20261204c/g, '?v=20261205b');
wr('index.html', idx);

/* ---- 4. app.js：线上版 + 4 处过磅单 UI/存储改动 ---- */
let app = rd('js/app.js');
app = rep(app,
  "[w.no, w.party, w.product, w.spec, w.gran, w.carNo, w.contact, w.warehouse].join(' ')",
  "[w.no, w.party, w.product, w.spec, w.gran, w.carNo, w.contact, w.warehouse, w.loadDate].join(' ')",
  'app:search');
app = rep(app,
  '<th>磅单编号</th><th>过磅日期</th><th>客户</th>',
  '<th>磅单编号</th><th>签订日期</th><th>装车时间</th><th>客户</th>',
  'app:header');
const dateRowLine = "        '<td>' + esc(w.date || '-') + '</td>' +";
app = rep(app, dateRowLine,
  dateRowLine + "\n        '<td>' + esc(w.loadDate || '-') + '</td>' +",
  'app:row');
app = rep(app,
  "    if (st) st.textContent = '金额大写：' + (K.Export.amountToCn(num(v.qty) * num(v.price)));",
  "    if (st) st.textContent = ncState.template.type === 'weigh'\n" +
  "      ? '净重大写：' + K.Export.weightToCn(v.net !== '' && v.net !== undefined && v.net !== null ? num(v.net) : num(v.gross) - num(v.tare))\n" +
  "      : '金额大写：' + (K.Export.amountToCn(num(v.qty) * num(v.price)));",
  'app:status');
app = rep(app,
  "        warehouse: v.warehouse || '', carNo: v.carNo || '',",
  "        warehouse: v.warehouse || '', carNo: v.carNo || '',\n" +
  "        /* 装车时间：独立字段，与 date（签订日期 / 签订合同时间）分开存储 */\n" +
  "        loadDate: v.loadDate || '',",
  'app:save');
wr('js/app.js', app);

/* ---- 5. template.js：线上版 + WEIGH_FIELDS 新增 loadDate ---- */
let tpl = rd('js/contract-kit/template.js');
const contactAnchor = "    { key: 'contact', label: '运输信息', type: 'text', group: 'basic', cell: 'F4',";
// 确认锚点只出现在 WEIGH_FIELDS（合同字段的 contact label 是「需方联系人」）
if (tpl.split(contactAnchor).length !== 2) throw new Error('template anchor ambiguous');
tpl = rep(tpl, contactAnchor,
  "    /* 装车时间：独立于「签订日期」，可点选日期也可直接输入，写入模板 B5 */\n" +
  "    { key: 'loadDate', label: '装车时间', type: 'date', group: 'basic', cell: 'B5',\n" +
  "      hint: '可点选日期，也可直接输入（YYYY-MM-DD）；与签订日期各自独立' },\n" +
  contactAnchor, 'tpl:loadDate');
wr('js/contract-kit/template.js', tpl);

/* ---- 6. export.js：线上版 + loadDate 参数 + 过磅单 A4 段落 + PRINT_CSS ---- */
let exp = rd('js/contract-kit/export.js');
exp = rep(exp,
  'phone: values.contact, loadDate: values.date, cert: values.cert,',
  '/* date=签订日期；loadDate=装车时间（独立录入），两者不可混用 */\n' +
  '          phone: values.contact, loadDate: values.loadDate || \'\', cert: values.cert,',
  'export:xlsx-loadDate');
// 用当前本地版本的 weighHtml..PRINT_CSS 段落整体替换线上同名段落（纯过磅单改动）
const curExp = fs.readFileSync(path.join(ROOT, 'js/contract-kit/export.js'), 'utf8');
function tail(s) { const i = s.indexOf('/* 出库磅单 A4 HTML'); return i >= 0 ? s.slice(i) : (() => { const j = s.indexOf('weighHtml: function'); return j >= 0 ? s.slice(Math.max(0, j - 40)) : null; })(); }
// 线上锚点：从「/* 出库磅单 A4 HTML */」到文件末尾（含 PRINT_CSS 定义）
const onTailIdx = exp.indexOf('/* 出库磅单 A4 HTML */');
const curTailIdx = curExp.indexOf('/* 出库磅单 A4 HTML');
if (onTailIdx < 0 || curTailIdx < 0) throw new Error('export tail anchor missing');
exp = exp.slice(0, onTailIdx) + curExp.slice(curTailIdx);
wr('js/contract-kit/export.js', exp);

/* ---- 7. weigh.js / css/style.css：当前版本即纯过磅单改动（pre-loadtime 备份 == 线上） ---- */
copyLocal('weigh.js');
copyLocal('css/style.css');

/* ---- 8. 自检：发布包不得含第一个任务标记 ---- */
const forbidden = ['ourRole', 'transportParty', 'fixedPartyKey', 'ourRoleOf', 'counterpartKey'];
['js/app.js', 'js/contract-kit/template.js', 'js/contract-kit/export.js', 'js/contract-template.js', 'contract.js'].forEach(f => {
  const s = fs.readFileSync(path.join(OUT, f), 'utf8');
  forbidden.forEach(k => { if (s.includes(k)) throw new Error('FORBIDDEN marker ' + k + ' in ' + f); });
});
// 必须含过磅单标记
['loadDate', '装车时间', 'weigh-doc'].forEach(k => {
  const hit = ['js/app.js', 'js/contract-kit/template.js', 'js/contract-kit/export.js', 'css/style.css', 'weigh.js']
    .some(f => fs.readFileSync(path.join(OUT, f), 'utf8').includes(k));
  if (!hit) throw new Error('MISSING weigh marker ' + k);
});

console.log('OK release package built at:', OUT);
console.log('files:', fs.readdirSync(OUT).length);
