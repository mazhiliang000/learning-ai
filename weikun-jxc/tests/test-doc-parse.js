/* 合同文件正文解析验证：PDF（ToUnicode）/ DOCX（OOXML）/ 异常输入 */
const zlib = require('zlib');
const dp = require('../doc-parse');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

/* ---------- 构造测试 PDF ---------- */
function makePdf() {
  const chars = [['0001', '94C1'], ['0002', '5408'], ['0003', '91D1'], ['0004', '4EA7'], ['0005', '54C1'], ['0006', 'FF1A']];
  const cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
    chars.length + ' beginbfchar\n' + chars.map(c => '<' + c[0] + '> <' + c[1] + '>').join('\n') + '\nendbfchar\nendcmap\nend\nend';
  const content = 'BT /F1 14 Tf 72 760 Td <0001><0002><0003><0004><0005><0006> Tj ET';
  const cs = zlib.deflateSync(Buffer.from(content, 'latin1'));
  const ms = zlib.deflateSync(Buffer.from(cmap, 'latin1'));
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n',
    '4 0 obj\n<< /Length ' + cs.length + ' /Filter /FlateDecode >>\nstream\n' + cs.toString('latin1') + '\nendstream\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /SimSun /Encoding /Identity-H /ToUnicode 6 0 R >>\nendobj\n',
    '6 0 obj\n<< /Length ' + ms.length + ' /Filter /FlateDecode >>\nstream\n' + ms.toString('latin1') + '\nendstream\nendobj\n'
  ];
  return Buffer.from('%PDF-1.4\n' + objs.join('') + 'trailer\n<< /Root 1 0 R /Size 7 >>\n%%EOF\n', 'latin1');
}

/* ---------- 构造测试 DOCX（stored ZIP） ---------- */
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  Object.keys(files).forEach(name => {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(files[name], 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8); lh.writeUInt32LE(0, 10); lh.writeUInt32LE(0, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10); ch.writeUInt32LE(0, 12);
    ch.writeUInt32LE(0, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  });
  const localBuf = Buffer.concat(locals);
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(localBuf.length, 16);
  return Buffer.concat([localBuf, centralBuf, eocd]);
}

function makeDocx() {
  const xml = '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>铁合金产品购销合同</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>供方（甲方）：宁夏纬坤寰宸工贸有限公司</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>需方（乙方）：河南视鑫供应链有限责任公司</w:t></w:r></w:p>' +
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>硅粒</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>35 吨</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
    '</w:body></w:document>';
  return makeZip({ 'word/document.xml': xml });
}

console.log('=== A. PDF 文本提取 ===');
const pdf = dp.parseDoc(makePdf(), '合同.pdf');
ok(pdf.format === 'pdf', '识别为 PDF');
ok(pdf.text.indexOf('铁合金产品') >= 0, '通过 ToUnicode 还原中文正文');
ok(pdf.chars === 6, '字符数统计正确');
ok(/提取文本/.test(pdf.note), '给出解析说明');

console.log('=== B. DOCX 文本提取 ===');
const docx = dp.parseDoc(makeDocx(), '合同.docx');
ok(docx.format === 'docx', '识别为 DOCX');
ok(docx.text.indexOf('宁夏纬坤寰宸工贸有限公司') >= 0, '提取出正文中文');
ok(docx.text.split('\n').length >= 3, '段落保留换行');
ok(docx.text.indexOf('硅粒') >= 0 && docx.text.indexOf('35 吨') >= 0, '表格单元格内容可读');

console.log('=== C. 异常与降级 ===');
let threw = false;
[[Buffer.alloc(0), 'a.pdf'], [Buffer.from('x'), 'a.pdf'], [Buffer.from('%PDF-1.4 broken'), 'a.pdf'],
[Buffer.from('PK\u0003\u0004junk'), 'a.docx'], [Buffer.from('D0CF11E0', 'hex'), 'a.wps']].forEach(pair => {
  try { dp.parseDoc(pair[0], pair[1]); } catch (e) { threw = true; console.log('  THROW', pair[1], e.message); }
});
ok(!threw, '损坏或空文件不抛异常');
const empty = dp.parseDoc(Buffer.alloc(0), 'a.pdf');
ok(empty.text === '' && /为空/.test(empty.note), '空文件返回空文本与提示');
const badPdf = dp.parseDoc(Buffer.from('%PDF-1.4 broken'), 'a.pdf');
ok(badPdf.text === '' && /扫描件|文本层/.test(badPdf.note), '无文本层 PDF 给出明确提示');
const txt = dp.parseDoc(Buffer.from('普通文本内容用于兜底解析测试，长度需超过阈值才能识别'), 'a.txt');
ok(txt.format === 'text' && txt.text.indexOf('兜底') >= 0, '纯文本兜底解析');

console.log('=== D. 文本清洗 ===');
ok(dp.cleanText('  a  \n\n\n  b  ') === 'a\n\nb', '折叠多余空行与首尾空白');
const long = dp.parseDoc(Buffer.from('合'.repeat(50000)), 'big.txt');
ok(long.text.length <= 40050 && /截断/.test(long.text), '超长文本截断');

console.log('=== E. 合同字段提取 ===');
const FULL = `铁合金产品购销合同
合同编号：WKHC-SF-20261130-01
签订日期：2026年11月30日
签订地点：网签
供方（甲方）：宁夏纬坤寰宸工贸有限公司
需方（乙方）：河南视鑫供应链有限责任公司
产品名称：硅粒
规格型号：3-10mm
粒度：3-10
数量：35吨
单价：5450元/吨
三、结算方式：先款后货。乙方应于2026年12月10日(含)前将合同全部货款电汇至甲方指定账户；并且于2026年12月20日（含）前交付完成。
开户行：中国邮政储蓄银行中卫市滨河支行
账号：964057013001141939
纳税人识别号：91640500MAKFGEX45Y
地址：宁夏中卫市沙坡头区应理南街与平安大道交汇处
联系人：马志亮`;
const e1 = dp.extractContractFields(FULL).fields;
ok(e1.no === 'WKHC-SF-20261130-01', '提取合同编号');
ok(e1.date === '2026-11-30', '签订日期归一化为 YYYY-MM-DD');
ok(e1.supplier === '宁夏纬坤寰宸工贸有限公司', '提取供方');
ok(e1.party === '河南视鑫供应链有限责任公司', '提取需方');
ok(e1.place === '网签', '提取签订地点');
ok(e1.product === '硅粒', '提取产品名称');
ok(e1.spec === '3-10mm', '提取规格');
ok(e1.gran === '3-10', '提取粒度');
ok(e1.qty === 35, '提取数量为数字');
ok(e1.price === 5450, '提取单价为数字');
ok(e1.prepayDate === '2026-12-10', '提取付款截止日期');
ok(e1.deliverDate === '2026-12-20', '提取交付完成日期');
ok(e1.bank.indexOf('邮政储蓄') >= 0, '提取开户行');
ok(e1.bankno === '964057013001141939', '提取银行账号');
ok(e1.taxno === '91640500MAKFGEX45Y', '提取税号');
ok(e1.contact === '马志亮', '提取联系人');

console.log('=== F. 版式变化容错 ===');
const e2 = dp.extractContractFields('合同编号 WKHC-SF-20261130-02\n甲方（供方）：宁夏纬坤寰宸工贸有限公司\n乙方（需方）: 河南视鑫供应链有限责任公司\n品名：硅粒\n规格：0-3\n供货数量：120 吨\n含税单价 5300 元/吨').fields;
ok(e2.no === 'WKHC-SF-20261130-02', '无冒号编号可提取');
ok(e2.supplier === '宁夏纬坤寰宸工贸有限公司', '甲方（供方）写法可识别');
ok(e2.party === '河南视鑫供应链有限责任公司', '乙方（需方）写法可识别');
ok(e2.product === '硅粒' && e2.spec === '0-3', '品名/规格简写可识别');
ok(e2.qty === 120 && e2.price === 5300, '带空格的数量与单价可识别');

const e3 = dp.extractContractFields('合同编号:WKHC-SF-20261128-03 签订日期:2026年11月28日 供方:宁夏纬坤寰宸工贸有限公司 需方:河南视鑫供应链有限责任公司 产品名称:硅粒 规格:3-10 数量:35吨 单价:5450元/吨').fields;
ok(e3.no === 'WKHC-SF-20261128-03' && e3.date === '2026-11-28', '单行表格版式可提取编号与日期');
ok(e3.product === '硅粒' && e3.spec === '3-10', '单行版式字段不串位');
ok(e3.qty === 35 && e3.price === 5450, '单行版式数量单价正确');

const e4 = dp.extractContractFields('乙方应于2026年12月5日前付清全部货款，甲方于2026年12月15日前交货。').fields;
ok(e4.prepayDate === '2026-12-05' && e4.deliverDate === '2026-12-15', '同句两个日期不互相串位');

console.log('=== G. 边界与告警 ===');
const e5 = dp.extractContractFields('');
ok(Object.keys(e5.fields).length === 0 && /未能/.test(e5.warn), '空文本无字段且有提示');
const e6 = dp.extractContractFields('¹èÁ£¹ºÏúºÏÍ¬ÖÐÎÄÂÒÂë²âÊÔ£¬ÕâÊÇÒ»¶Î±È½Ï³¤µÄÂÒÂëÎÄ±¾ÄÚÈÝÓÃÓÚ¼ì²â');
ok(/编码异常|乱码/.test(e6.warn), '乱码文本给出编码告警');
const legalKeys = ['no', 'date', 'supplier', 'party', 'place', 'product', 'spec', 'gran', 'qty', 'price', 'prepayDate', 'deliverDate', 'bank', 'bankno', 'taxno', 'address', 'contact'];
ok(Object.keys(e1).every(k => legalKeys.indexOf(k) >= 0), '提取字段均为模板可识别字段');

console.log('');
console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
