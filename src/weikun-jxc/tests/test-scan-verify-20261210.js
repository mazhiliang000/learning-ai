/* 20261210 裁决2：加强文字版内容的扫描与核对（完整性 / 准确性 / 防遗漏）
   覆盖：
   A. 本公司名 OCR 拆字容错（不得把本公司写成往来单位）
   B. 遗漏提示：正文出现标签但未取到值 → suspect + checks
   C. 数值交叉校验：数量 × 单价 与正文金额不一致 → 提示核对
   D. 正文截断标记：超长正文必须提示可能遗漏
   E. 前端与服务端接线：原文对照面板、核对清单透传、库存管理归入系统管理
   F. 不猜值原则：未命中字段仍为空 */
'use strict';
const fs = require('fs');
const path = require('path');
const dp = require('../doc-parse.js');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ok   ' + msg); }
  else { fail++; console.log('  FAIL ' + msg); }
}
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

console.log('=== A. 本公司名 OCR 拆字容错 ===');
const a1 = dp.extractContractFields(
  '供方：宁夏荣鑫铁合金有限公司\n需方：宁夏纬坤寰宸工贸有阝艮公司\n产品名称：硅铁\n规格型号：硅粒\n粒度：3-8\n数量：35 吨\n单价：5,900 元/吨');
ok(!a1.fields.party, 'OCR 拆字后的本公司名不会被写成往来单位');
ok(a1.fields.supplier === '宁夏荣鑫铁合金有限公司', '供方仍正常识别');
const a2 = dp.extractContractFields('供方：宁夏纬坤寰宸工贸有限公司\n需方：龙口中冶经贸有限公司\n产品名称：硅铁');
ok(a2.fields.party === '龙口中冶经贸有限公司', '真实客户 1 不被误排除');
const a3 = dp.extractContractFields('供方：宁夏纬坤寰宸工贸有限公司\n需方：宁夏某某工贸有限公司\n产品名称：硅铁');
ok(a3.fields.party === '宁夏某某工贸有限公司', '真实客户 2（与本公司仅部分字相同）不被误排除');
const a4 = dp.extractContractFields('供方：宁夏纬坤寰宸工贸有限公司\n需方：河南砚鑫新材料有限公司\n产品名称：硅铁');
ok(a4.fields.party === '河南砚鑫新材料有限公司', '真实客户 3 不被误排除');
const a5 = dp.extractContractFields('供方：宁夏荣鑫铁合金有限公司\n需方：宁夏纬坤寰宸工有限公司\n产品名称：硅铁');
ok(!a5.fields.party, 'OCR 漏字的本公司名同样被排除');

console.log('=== B. 遗漏提示（标签出现但未取到值） ===');
const b1 = dp.extractContractFields('合同编号：WKHC-SF-20261210-01\n产品名称：硅铁\n规格型号：硅粒\n粒度：3-8\n数量：35 吨\n单价：');
ok(Array.isArray(b1.suspect) && b1.suspect.indexOf('price') >= 0, '单价标签存在但无值 → 列入 suspect');
ok(b1.checks.some(function (c) { return /单价/.test(c.msg) && /遗漏/.test(c.msg); }), '生成「可能遗漏」核对项');
ok(!b1.fields.price, '未取到值时字段保持为空，不写猜测值');
const b2 = dp.extractContractFields('合同编号：WKHC-SF-20261210-01\n产品名称：硅铁\n规格型号：硅粒\n粒度：3-8\n数量：35 吨\n单价：5,900 元/吨\n供方：宁夏荣鑫铁合金有限公司');
ok(b2.suspect.length === 0, '字段齐全时无遗漏提示');

console.log('=== C. 数值交叉校验 ===');
const c1 = dp.extractContractFields('数量：35 吨\n单价：5,900 元/吨\n金额：206,500 元');
ok(c1.amount === 206500, '正文金额被读取用于交叉校验');
ok(c1.checks.length === 0, '数量×单价与金额一致时不报警');
const c2 = dp.extractContractFields('数量：35 吨\n单价：5,900 元/吨\n金额：20,650 元');
ok(c2.checks.some(function (c) { return /不一致/.test(c.msg); }), '金额少一位时提示「可能有漏位或错位」');
const c3 = dp.extractContractFields('数量：35 吨\n单价：5,900 元/吨');
ok(c3.checks.length === 0, '正文无金额时不产生误报');

console.log('=== D. 正文截断标记 ===');
const big = Buffer.from(('合同编号：WKHC-SF-20261210-01\n').repeat(3000), 'utf8');
const d1 = dp.parseDoc(big, 'big.csv');
ok(d1.truncated === true, '超长正文标记 truncated=true');
ok(/遗漏/.test(d1.note || ''), '截断时 note 明确提示可能遗漏');
const d2 = dp.parseDoc(Buffer.from('合同编号：WKHC-SF-20261210-01', 'utf8'), 'small.csv');
ok(d2.truncated === false, '正常长度正文不标记截断');

console.log('=== E. 前端与服务端接线 ===');
const app = read('js/app.js');
const srv = read('server.js');
const html = read('index.html');
ok(/function renderScanRaw\(/.test(app), 'app.js 提供识别原文对照面板');
ok(/function scanCheckMsgs\(/.test(app), 'app.js 提供核对清单消息提取');
ok(/resetScanRaw\('f-upload-tip'\)/.test(app), '打开单据表单时重置原文面板，避免与上一单混淆');
ok(/renderScanRaw\('f-upload-tip', res, name\)/.test(app), '采购单上传后渲染原文面板');
ok(/scanMsgs\.length/.test(app), '合同制作上传同样显示核对结果');
ok(/checks: checks/.test(srv) && /suspect: ex\.suspect/.test(srv), '服务端透传 checks / suspect');
ok(/truncated: !!r\.truncated/.test(srv), '服务端透传截断标记');
ok(/r\.truncated\) \{[\s\S]{0,120}checks\.unshift/.test(srv), '截断时服务端补一条核对提示');
const css = read('css/enterprise.css');
ok(/\.scan-raw\{/.test(css) && /\.scan-text\{/.test(css), '样式包含原文对照面板');

console.log('=== F. 库存管理归入系统管理（裁决1） ===');
const nav = html.slice(html.indexOf('<nav class="nav"'), html.indexOf('</nav>'));
ok(/data-page="inventory" data-group="系统管理"/.test(nav), '库存管理入口归入「系统管理」');
ok(!/data-page="inventory" data-group="业务管理"/.test(nav), '业务管理分组不再出现库存管理');
ok(/id="page-inventory"/.test(html), '库存管理页面本身保留（不删除）');
ok(/function renderInventory\(/.test(app), '库存管理渲染逻辑保留');
ok((nav.match(/data-page="/g) || []).length === 14, '导航入口仍为 14 个');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
