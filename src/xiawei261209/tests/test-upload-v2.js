/* 20261206e：真实扫描 PDF 上传、命名口径、磅单品种带入、粒度显示与 Excel 导出专项测试 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ROOT = path.join(__dirname, '..');
const T = require(path.join(ROOT, 'js/product-taxonomy.js'));
const dp = require(path.join(ROOT, 'doc-parse.js'));
const weigh = require(path.join(ROOT, 'weigh.js'));
const contract = require(path.join(ROOT, 'contract.js'));

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ok   ' + msg); }
  else { fail++; console.log('  FAIL ' + msg); }
}

console.log('=== A. 命名与品种口径 ===');
ok(T.NAME_OPTIONS.every(function (n) { return n.indexOf('-') < 0; }), '所有名称选项不含连字符');
ok(T.NAME_OPTIONS.indexOf('硅铁/硅粒') >= 0, '硅铁-硅粒 已改为 硅铁/硅粒');
ok(JSON.stringify(T.specOptions('煤质增碳剂')) === JSON.stringify(['90', '92']), '煤质增碳剂仅 90、92 两个品种');
ok(T.NAME_OPTIONS.filter(function (n) { return n.indexOf('煤质增碳剂/') === 0; }).length === 2, '新增合同下拉中煤质增碳剂只有两项');
ok(JSON.stringify(T.splitName('煤质增碳剂90')) === JSON.stringify({ product: '煤质增碳剂', spec: '90' }), '不带分隔符的品种写法可识别');
ok(T.normalizeName('硅铁-硅粒') === '硅铁/硅粒', '历史连字符名称归一为斜杠');
ok(T.normalizeName('煤质增碳剂-90/92') === '煤质增碳剂/90/92', '历史规格保留、仅分隔符归一');
const uiKit = fs.readFileSync(path.join(ROOT, 'js/ui-kit.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const tplJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/template.js'), 'utf8');
const expJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/export.js'), 'utf8');
ok(/label: '名称（品类\/规格）'/.test(uiKit) && /label: '名称（品类\/规格）'/.test(tplJs), '采购/销售与磅单表单标签一致');
ok(!/硅铁-硅粒/.test(uiKit + appJs + tplJs + expJs), '源码中不再出现 硅铁-硅粒');
ok(/normalizeName/.test(appJs), '导入时执行名称归一');
ok(/name: values\.name/.test(expJs), '磅单 Excel 导出携带组合名称');
ok(T.formatSpec('硅粉', '0-3') === '硅粉 0-3', '规格列格式化为「规格 粒度」');
ok(T.formatSpec('硅粉', '') === '硅粉' && T.formatSpec('', '0-3') === '0-3', '缺粒度或规格时不产生多余空格');
const weighJs = fs.readFileSync(path.join(ROOT, 'weigh.js'), 'utf8');
ok(/T\.formatSpec/.test(appJs) && /T\.formatSpec/.test(expJs) && /taxonomy\.formatSpec/.test(weighJs), '列表/预览/Excel 三处共用粒度格式化口径');

console.log('=== B. 真实扫描 PDF 的 OCR 与字段带入 ===');
const PDF = 'F:/办公/纬坤寰宸/采购企业/河南砚鑫供应链/261119（硅粉）/261119硅粉合同.pdf';
ok(fs.existsSync(PDF), '用户提供的扫描合同存在');
if (fs.existsSync(PDF)) {
  const parsed = dp.parseDoc(fs.readFileSync(PDF), '261119硅粉合同.pdf');
  ok(/OCR/.test(parsed.note) && parsed.chars > 100, '图片型 PDF 走 OCR 并产出文字（chars=' + parsed.chars + '）');
  const ex = dp.extractContractFields(parsed.text);
  ok(ex.fields.no === 'HNYX-NXWK202611-19-02', '合同编号识别正确');
  ok(ex.fields.product === '硅铁', '品类识别为硅铁');
  ok(ex.fields.qty === 100 && ex.fields.price === 4420, '合同吨位与单价识别正确');
  ok(ex.fields.supplier === '河南砚鑫供应链有限责任公司', '供方识别为对方公司');
  ok(!ex.fields.party || ex.fields.party !== '宁夏纬坤寰宸工有限公司', '不会把本公司（含 OCR 漏字）当作往来单位');
  ok(ex.unmatched.indexOf('no') < 0 && ex.unmatched.indexOf('qty') < 0 && ex.unmatched.indexOf('price') < 0, '关键字段不出现在未匹配清单');
  ok(ex.unmatched.indexOf('spec') >= 0 && ex.unmatched.indexOf('gran') >= 0, '无法识别的规格/粒度明确列入未匹配清单');
}

console.log('=== C. 磅单品种带入与 Excel 格式 ===');
const b = weigh.generateWeighSlip({
  name: '煤质增碳剂/90', date: '2026-12-06', party: '河南砚鑫供应链有限责任公司',
  carNo: '宁A12345', product: '煤质增碳剂', spec: '90', gran: '0-3',
  gross: 10, tare: 2, net: 8, impurity: 0, packing: 0
});
const sheet = contract.unzip(b)['xl/worksheets/sheet1.xml'].data.toString('utf8');
function cell(ref) {
  const m = new RegExp('<c r="' + ref + '"[^>]*>([\\s\\S]*?)</c>').exec(sheet);
  return m ? (/<t>([\s\S]*?)<\/t>/.exec(m[1]) || [])[1] || '' : '';
}
ok(cell('B7') === '煤质增碳剂', 'Excel 名称列取用品类');
ok(cell('C7') === '90 0-3', 'Excel 规格列沿用平台磅单「规格 粒度」格式');
ok(cell('A7') === '宁A12345', '车号按模板字段写入');
ok(/<c r="I7"/.test(sheet), '结算重量列保留模板公式单元格');
const legacy = weigh.generateWeighSlip({ name: '硅铁-硅粒', date: '2026-12-06', product: '硅铁', spec: '硅粒' });
const legacySheet = contract.unzip(legacy)['xl/worksheets/sheet1.xml'].data.toString('utf8');
ok(!/硅铁-硅粒/.test(legacySheet), '历史连字符名称不会写入 Excel');
ok(/<t>硅粒<\/t>/.test(legacySheet), '历史名称仍正确拆出规格');

console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
if (fail) process.exit(1);
