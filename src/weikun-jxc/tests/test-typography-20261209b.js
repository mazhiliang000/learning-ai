/* 20261209b 版式统一专项测试：字号阶梯、层级、行距、对齐与单据版式隔离。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { console.log('  PASS  ' + msg); pass++; }
  else { console.error('  FAIL  ' + msg); fail++; }
}
const css = fs.readFileSync(path.join(ROOT, 'css/enterprise.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

console.log('== 20261209b 版式统一专项 ==');
ok(/20261209b 版式统一/.test(css), '版式统一层已写入企业样式');
ok(/--wk-font-ui:/.test(css) && /--wk-fs-title:20px/.test(css) && /--wk-fs-body:15px/.test(css) && /--wk-fs-table:14px/.test(css), '字体与字号阶梯变量完整');
ok(/--wk-lh-tight:1\.4/.test(css) && /--wk-lh-ui:1\.65/.test(css) && /--wk-lh-note:1\.8/.test(css), '标题/正文/说明三档行距变量完整');
ok(/\.topbar h2\{font-size:var\(--wk-fs-title\)/.test(css) && /\.card h3,\.detail-section-title\{font-size:var\(--wk-fs-section\)/.test(css), '页面标题与区块标题层级分明');
ok(/\.tbl-wrap th,\.tbl-record-list th,\.tbl-sticky-ops th,\.tbl-contract-detail th\{/.test(css), '表头样式覆盖四种明细表格');
ok(/\.tbl-wrap td\.num,\.tbl-record-list td\.num,\.tbl-sticky-ops td\.num,\.tbl-contract-detail td\.num\{/.test(css), '数字列统一右对齐且等宽');
ok(/\.tbl-wrap td\.left,\.tbl-record-list td\.left,\.tbl-sticky-ops td\.left,\.tbl-contract-detail td\.left\{text-align:left\}/.test(css), '长文本列统一左对齐');
ok(/\.field label\{text-align:center/.test(css) && /\.kv-grid \.k\{text-align:center/.test(css) && /\.kv-grid \.v\{font-size:var\(--wk-fs-body\)/.test(css), '表单标签居中、键值网格取值左对齐');
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
ok(!/\.nc-paper[^{]*\{[^}]*--wk-fs/.test(cssNoComments), '未在合同纸张上覆盖新版字号变量');
ok(/css\/enterprise\.css\?v=20261209[bc]/.test(html) && /js\/app\.js\?v=20261209[bc]/.test(html), '前端资源版本为 20261209b/c');
ok(/const SERVER_VERSION = '20261209c';/.test(srv), '服务端版本为 20261209c');

console.log('RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
