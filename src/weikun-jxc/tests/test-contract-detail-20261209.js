/* 合同履约项目明细专项测试（20261209a）
   验证：明细区域存在、字段口径与采购/销售一致、前 3 列固定且可横向滚动、
   原合同履约汇总功能未被移除。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) pass++;
  else { fail++; console.log('FAIL  ' + name); }
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const enterprise = fs.readFileSync(path.join(ROOT, 'css/enterprise.css'), 'utf8');
const base = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
const preview = path.join(ROOT, '测试数据_合同履约项目明细_20261209.html');

/* A. 页面挂载点 */
ok(html.includes('id="tbl-contract"'), '合同履约原汇总表容器保留');
ok(html.includes('id="tbl-contract-detail"'), '项目明细表容器已新增');
ok(html.includes('id="contractDetailCount"'), '项目明细节数标识已新增');
ok(html.includes('前 3 列固定'), '页面提示明确说明固定列');
ok(/css\/enterprise\.css\?v=[A-Za-z0-9._-]+/.test(html), '企业样式版本号已更新');
ok(/js\/app\.js\?v=[A-Za-z0-9._-]+/.test(html), '脚本版本号已更新');

/* B. 渲染逻辑 */
ok(app.includes('function renderContractDetail(records)'), '项目明细渲染函数存在');
ok(app.includes('renderContractDetail(detail);'), '合同履约渲染后联动刷新明细');
const required = ['日期', '合同编号', '客户', '产品/规格/粒度', '合同吨位', '结算吨位', '已出数量', '未出数量', '单价', '结算金额'];
ok(required.every(h => app.includes('<th>' + h + '</th>') || app.includes('<th title="合同单价，取单据单价">' + h + '</th>')), '明细表头包含采购/销售明细口径字段');
ok(app.includes('recAmount(r)') && app.includes('recQty(r)') && app.includes('recShipped(r)') && app.includes('recUnshipped(r)'), '明细金额与数量口径复用现有计算函数');
ok(app.includes('<th>合同编号</th><th>类型</th><th>往来单位</th><th>单数</th><th>合同金额</th><th>发货/到货吨位</th><th>已收付款</th><th>收款进度</th><th>已开票</th><th>开票进度</th>'), '原合同履约汇总表头保持不变');
ok(app.includes('renderContractDetail([]);'), '无汇总数据时明细清空，避免残留');

/* C. 固定列与横向滚动 */
ok(enterprise.includes('.tbl-contract-detail{'), '明细表专用样式已定义');
ok(enterprise.includes('table-layout:fixed;min-width:1538px'), '明细表固定列宽并留出横向滚动空间');
ok(enterprise.includes('thead th:nth-child(-n+3)'), '前 3 列表头固定规则存在');
ok(enterprise.includes('tbody td:nth-child(-n+3)'), '前 3 列数据行固定规则存在');
ok(enterprise.includes('tfoot td:nth-child(-n+3)'), '前 3 列合计行固定规则存在');
ok(enterprise.includes('left:calc(var(--cd-w1) + var(--cd-w2))'), '第 3 列固定偏移按前两列宽度计算');
ok(enterprise.includes('.contract-detail-wrap{max-height:360px}'), '明细区域设置独立可视高度');
ok(base.includes('.tbl-wrap{') && base.includes('overflow:auto'), '复用现有 .tbl-wrap 横向/纵向滚动容器');

/* D. 测试数据预览 */
ok(fs.existsSync(preview), '测试数据预览 HTML 已生成');
if (fs.existsSync(preview)) {
  const pv = fs.readFileSync(preview, 'utf8');
  ok((pv.match(/<tr><td>2026-/g) || []).length === 7, '预览包含 7 条测试数据');
  ok(pv.includes('前 3 列固定，横向滑动查看其余字段'), '预览说明包含固定列验收点');
  ok(pv.includes('tbl-contract-detail'), '预览使用同一明细表样式类');
}

console.log('PASS ' + pass + ' FAIL ' + fail);
process.exit(fail ? 1 : 0);
