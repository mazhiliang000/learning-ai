/* 过磅单 Excel 模板：车型列已移除，列位左移后取值正确 */
const fs = require('fs');
const path = require('path');
const contract = require('../contract');
const weigh = require('../weigh');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

const buf = weigh.generateWeighSlip({
  no: 'WKHC-SF-20261130-01', date: '2026-11-30', party: '河南视鑫供应链有限责任公司',
  supplier: '宁夏纬坤寰宸工贸有限公司', warehouse: '中宁仓库', phone: '15822667930',
  carNo: '宁A12345', product: '硅铁', spec: '硅粒', gran: '3-10',
  gross: 50.96, tare: 15.72, impurity: 0, packing: 0.04, note: '测试备注'
});
const entries = contract.unzip(buf);
const sheet = entries['xl/worksheets/sheet1.xml'].data.toString('utf8');
const ssRaw = entries['xl/sharedStrings.xml'].data.toString('utf8');
const strs = [...ssRaw.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));

function val(ref) {
  const m = new RegExp('<c r="' + ref + '"[^>]*?(?:/>|>([\\s\\S]*?)</c>)').exec(sheet);
  if (!m) return null;
  const raw = m[1] || '';
  const isStr = /t="s"/.test(m[0]);
  const vm = raw.match(/<v>([\s\S]*?)<\/v>/);
  const v = vm ? vm[1] : undefined;
  if (v === undefined) return raw.replace(/<[^>]+>/g, '').trim() || null;
  return isStr ? strs[Number(v)] : Number(v);
}

console.log('=== A. 表头列序 ===');
const heads = ['A6', 'B6', 'C6', 'D6', 'E6', 'F6', 'G6', 'H6', 'I6'].map(val);
ok(heads.join(',') === '车号,名称,规格,毛重,皮重,净重,扣杂,包装,结算重量', '表头为 9 列且无车型，实重已改为结算重量：' + heads.join(','));
ok(!/车型/.test(sheet), '工作表中不再出现车型');

console.log('=== B. 数据落在对应列 ===');
ok(String(val('A7')) === '宁A12345', '车号 → A7');
ok(String(val('B7')) === '硅铁', '名称 → B7（产品名称）');
ok(String(val('C7')) === '硅粒 3-10', '规格 → C7（规格 + 粒度）');
ok(val('D7') === 50.96 && val('E7') === 15.72, '毛重/皮重 → D7/E7');
ok(val('F7') === 35.24, '净重 → F7（保留两位小数）');
ok(val('I7') === 35.2, '结算重量 → I7（净重−扣杂−包装）');
ok(String(val('B8')).indexOf('叁拾伍点贰肆') >= 0, '净重大写 → B8');
ok(String(val('B9')) === '测试备注', '备注 → B9');

console.log('=== C. 表头信息与合并区域 ===');
ok(String(val('F3')) === '中宁仓库', '仓库 → F3');
ok(String(val('F4')) === '15822667930', '运输信息 → F4');
ok(String(strs.join('|')).indexOf('运输信息') >= 0 && String(strs.join('|')).indexOf('运输电话') < 0, '表头「运输电话」已改为「运输信息」');
const merges = (sheet.match(/<mergeCells[\s\S]*?<\/mergeCells>/) || [''])[0];
ok(/A1:I1/.test(merges) && /B2:D2/.test(merges) && /F3:I3/.test(merges), '合并区域随列删除同步收缩');
ok(/<dimension ref="A1:J9"\/>/.test(sheet), '数据区域更新为 A1:J9');

console.log('=== D. 模板文件可直接解析 ===');
ok(fs.existsSync(path.join(__dirname, '..', 'assets', '过磅单.xlsx')), '模板文件存在');
ok(Buffer.from(buf).slice(0, 2).toString() === 'PK', '生成结果为有效 XLSX 包');

console.log('=== E. 抬头固定公司名（途径企业已删除） ===');
const alt = weigh.generateWeighSlip({
  no: 'WKHC-SF-20261130-02', date: '2026-11-30', party: '漯河泰士商贸有限公司',
  supplier: '宁夏蔚莱馨商贸有限公司', product: '硅粒', spec: '3-10',
  gross: 40, tare: 10, impurity: 0, packing: 0
});
const altSheet = contract.unzip(alt)['xl/worksheets/sheet1.xml'].data.toString('utf8');
const altSs = contract.unzip(alt)['xl/sharedStrings.xml'].data.toString('utf8');
const altStrs = [...altSs.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
function altVal(ref) {
  const m = new RegExp('<c r="' + ref + '"[^>]*?(?:/>|>([\\s\\S]*?)</c>)').exec(altSheet);
  if (!m) return null;
  const raw = m[1] || '';
  const isStr = /t="s"/.test(m[0]);
  const vm = raw.match(/<v>([\s\S]*?)<\/v>/);
  if (!vm) return raw.replace(/<[^>]+>/g, '').trim() || null;
  return isStr ? altStrs[Number(vm[1])] : Number(vm[1]);
}
ok(String(altVal('A1')).indexOf('宁夏纬坤寰宸工贸有限公司') >= 0, '即使传入旧途径企业，抬头仍固定公司：' + altVal('A1'));
ok(String(altVal('A1')).indexOf('宁夏蔚莱馨商贸有限公司') < 0, '抬头不再出现途径企业');
ok(String(altVal('A1')).indexOf('出 库 磅 单') >= 0, '抬头保留磅单名称');
ok(String(val('A1')).indexOf('宁夏纬坤寰宸工贸有限公司') >= 0, '未指定时沿用模板默认主体：' + val('A1'));

console.log('=== F. 合同货表：与模板列序一致 ===');
const ctBuf = contract.generateContract({
  no: 'WKHC-SF-20261204-01', date: '2026-12-04', buyer: '安阳华鑫冶金耐材有限公司',
  product: '硅铁', spec: '硅粒', gran: '3-10', qty: 35, price: 4600, place: '网签'
});
const ctEnt = contract.unzip(ctBuf);
const ctSheet = ctEnt['xl/worksheets/sheet1.xml'].data.toString('utf8');
const ctSs = ctEnt['xl/sharedStrings.xml'].data.toString('utf8');
const ctStrs = [...ctSs.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => m[1].replace(/<[^>]+>/g, ''));
function ctVal(ref) {
  const m = new RegExp('<c r="' + ref + '"[^>]*?(?:/>|>([\\s\\S]*?)</c>)').exec(ctSheet);
  if (!m) return null;
  const raw = m[1] || '';
  const isStr = /t="s"/.test(m[0]);
  const vm2 = raw.match(/<v>([\s\S]*?)<\/v>/);
  const v = vm2 ? vm2[1] : undefined;
  if (v === undefined) return raw.replace(/<[^>]+>/g, '').trim() || null;
  return isStr ? ctStrs[Number(v)] : Number(v);
}
const ctHeads = ['A6', 'B6', 'C6', 'E6', 'G6', 'H6', 'I6', 'J6'].map(ctVal);
ok(ctHeads.join(',') === '产品名称,规格型号,数量（吨）,单价（元/吨）,税额,折税金额,结算总价,货物说明',
  '合同货表列序与模板一致：' + ctHeads.join(','));
ok(ctVal('A7') === '硅铁', '产品名称 → A7');
ok(ctVal('B7') === '硅粒 3-10', '规格型号 → B7（规格 + 粒度）');
ok(ctVal('C7') === 35, '数量 → C7（C:D 合并）');
ok(ctVal('E7') === 4600, '单价 → E7（E:F 合并）');
ok(ctVal('I7') === 161000, '结算总价 → I7');
ok(ctVal('H7') === 142477.88 && ctVal('G7') === 18522.12, '折税金额/税额 → H7/G7');
ok(String(ctVal('B3')) === '宁夏纬坤寰宸工贸有限公司', '供方固定为公司');


console.log('');
console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
