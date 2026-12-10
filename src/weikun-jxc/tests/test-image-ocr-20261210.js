/* 2026-12-10：图片上传 OCR 链路与识别准确性（任务3 专项）
   覆盖：图片必须走 OCR 而非当文本读、编号连字符还原、千分位还原、
        标签词不得作为字段值、伪造编号防护、既有文本解析不受影响 */
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok  ', l); } else { fail++; console.log('  FAIL', l); } };

const dp = require('../doc-parse.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'doc-parse.js'), 'utf8');

/* 构造最小 PNG（1x1），用于验证「图片不落纯文本兜底」 */
function tinyPng() {
  return Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4' +
    '890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
}

console.log('=== A. 图片必须走 OCR，不得当纯文本读取二进制 ===');
ok(/function imageKind\(/.test(src), '存在图片魔数判定函数 imageKind');
ok(/function parseImage\(/.test(src), '存在图片解析分支 parseImage');
ok(/if \(imgKind\) return parseImage\(buf, imgKind\)/.test(src), 'parseDoc 优先按魔数分流图片（先于一切文本兜底）');
ok(/const imgKind = imageKind\(buf\);/.test(src), '图片判定基于文件头而非扩展名');

const r1 = dp.parseDoc(tinyPng(), '合同.png');
ok(r1.format === 'image', 'PNG 被识别为 image 格式（不再是 text）');
ok(!/PNG|IHDR|IDAT/.test(r1.text), '图片内容不再作为二进制文本吐出');
ok(/OCR/.test(r1.note), '图片解析给出 OCR 相关说明');

/* 改名后的图片仍按魔数识别，避免扩展名不可靠 */
const r1b = dp.parseDoc(tinyPng(), '合同.pdf');
ok(r1b.format === 'image', '改名为 .pdf 的 PNG 仍按魔数走图片分支');

console.log('=== B. 编号连字符被 OCR 读成「一」时必须还原 ===');
const t2 = '采购合同\n合同编号：WKHC 一 SF 一 20261210 一 01\n产品名称：硅铁\n规格型号：硅粒\n粒度：3 一 8\n数量：35 吨\n单价：5 ， 900 元 / 吨';
const e2 = dp.extractContractFields(t2);
ok(e2.fields.no === 'WKHC-SF-20261210-01', '合同编号完整还原（含连字符），不再截断为 WKHC');
ok(e2.fields.gran === '3-8', '粒度 3-8 还原（不再变成「3 一 8」）');
ok(e2.fields.price === 5900, '单价 5900 正确（不再被千分位空格截断成 900）');
ok(e2.fields.qty === 35, '数量 35 正确');

console.log('=== C. 真实中文「一」不得被误改 ===');
const t3 = '供方：宁夏荣鑫铁合金有限公司\n需方：宁夏纬坤寰宸工贸有限公司\n备注：统一配送，第一批到货';
const e3 = dp.extractContractFields(t3);
ok(e3.fields.supplier === '宁夏荣鑫铁合金有限公司', '「合金」等含一字的词不受影响');
/* 需方是本公司时必须被排除（避免把自己当成往来单位带入台账），
   因此 party 为 undefined 或空都属正确行为 */
ok(!e3.fields.party, '需方为本公司时被正确排除，不带入往来单位');
ok(!/-/.test(e3.fields.supplier || ''), '公司名中未凭空插入连字符');

console.log('=== D. 千分位合并的边界 ===');
const e4 = dp.extractContractFields('单价：5 ， 900 元 / 吨');
ok(e4.fields.price === 5900, '「5 ， 900」合并为 5900');
const e5 = dp.extractContractFields('数量：35 吨\n单价：900 元 / 吨');
ok(e5.fields.qty === 35 && e5.fields.price === 900, '独立的 35 与 900 不被误拼');
const e6 = dp.extractContractFields('单价：12 ， 3456 元 / 吨');
ok(e6.fields.price !== 123456, '逗号后非 3 位数字时不合并（避免误拼）');

console.log('=== E. 标签词不得作为字段值（防止污染台账） ===');
const e7 = dp.extractContractFields('货物名称\n规格型号\n标块\n合同数量\n70 吨\n含税单价\n4600 元 / 吨');
ok(e7.fields.product !== '规格型号', '品类不取成「规格型号」');
ok(!e7.fields.product || !/规格型号|数量|单价/.test(e7.fields.product), '品类字段不含标签词');
ok(e7.fields.spec === '标块', '规格仍正确取到「标块」');
ok(e7.fields.qty === 70 && e7.fields.price === 4600, '数量与单价正确');

const e8 = dp.extractContractFields('粒度：数量 （吨） 单价 （元 / 吨）');
ok(!e8.fields.gran || !/数量|单价/.test(e8.fields.gran), '粒度不取成表头文字');

console.log('=== F. 二进制乱码不得产出伪造编号 ===');
const junk = dp.parseDoc(Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe, 0x89, 0x50, 0x4e, 0x47]), 'x.bin');
ok(junk.chars === 0 || !/^[A-Z]{2,8}-/.test(dp.extractContractFields(junk.text).fields.no || ''),
  '乱码文本不产生形如 CW-go 的伪造合同编号');

console.log('=== G. 既有文本解析链路不受影响 ===');
const t9 = '合同编号：WKHC-SF-20261210-01\n供方：宁夏荣鑫铁合金有限公司\n需方：宁夏纬坤寰宸工贸有限公司\n产品名称：硅铁\n规格型号：硅粒\n粒度：3-8\n数量：35 吨\n单价：5,900 元/吨';
const e9 = dp.extractContractFields(t9);
ok(e9.fields.no === 'WKHC-SF-20261210-01', '标准文本：合同编号正常');
ok(e9.fields.qty === 35 && e9.fields.price === 5900, '标准文本：数量与单价正常');
ok(e9.fields.gran === '3-8' && e9.fields.spec === '硅粒', '标准文本：粒度与规格正常');
ok(e9.unmatched.length === 0, '标准文本：七个采购字段全部命中');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
