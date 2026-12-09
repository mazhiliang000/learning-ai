/* 20261209c 合同履约窗口合并专项：合并容器、原位置、固定列、间距样式。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { console.log('  PASS  ' + msg); pass++; }
  else { console.error('  FAIL  ' + msg); fail++; }
}
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css/enterprise.css'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

console.log('== 20261209c 合同履约窗口合并专项 ==');
ok(/<div class="contract-merge-wrap" id="contractMergeWrap">[\s\S]*?id="tbl-contract"[\s\S]*?detail-section-title[\s\S]*?id="tbl-contract-detail"[\s\S]*?<\/div>/.test(html), '汇总表与项目明细位于同一个合并容器');
ok(html.indexOf('id="tbl-contract"') < html.indexOf('detail-section-title') && html.indexOf('detail-section-title') < html.indexOf('id="tbl-contract-detail"'), '项目明细保持在汇总表下方原位置');
ok(/\.contract-merge-wrap\{[^}]*border:1px solid var\(--wk-line\)/.test(cssNoComments), '合并窗口使用统一卡片边框');
ok(/\.contract-merge-wrap>\.tbl-wrap\{[^}]*border:0/.test(cssNoComments), '合并窗口内部表格不再各自成卡片');
ok(/\.contract-summary-wrap\{max-height:calc\(var\(--wk-row-h\) \* 6\)\}/.test(cssNoComments) && /\.contract-detail-wrap\{max-height:calc\(var\(--wk-row-h\) \* 6\)\}/.test(cssNoComments), '汇总区与明细节高度按同一行高公式统一（整行不露半行）');
ok(/\.contract-merge-wrap \.tbl-wrap th\{[^}]*padding:12px 12px/.test(cssNoComments), '表头行距与列距已调整');
ok(/\.contract-merge-wrap \.tbl-wrap td\{[^}]*padding:12px 12px/.test(cssNoComments), '单元格行距与列距已调整');
ok(/\.contract-merge-wrap \.tbl-contract-detail\{[^}]*min-width:1654px/.test(cssNoComments), '明细列宽按内容长度重排');
ok(/\.tbl-contract-detail thead th:nth-child\(-n\+3\)[\s\S]*?position:sticky/.test(cssNoComments), '明细前 3 列继续固定');
ok(/function renderContractDetail\(records\)/.test(app) && /renderContractDetail\(detail\)/.test(app), '筛选后明细联动未改变');

console.log('RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
