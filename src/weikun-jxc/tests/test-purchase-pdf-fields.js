/* 20261206b 专项：采购单 PDF 字段带入 + 品类-规格名称口径 + 粒度清单
 * 覆盖：PDF 正文提取 → ToUnicode 解码 → 采购字段识别 → 未匹配返回；
 *       产品口径配置的规格/粒度、组合名拆分、表单字段接线。 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');
const dp = require('../doc-parse');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

/* ASCII85 编码（用于覆盖 ASCII85Decode + FlateDecode 串联的 PDF 内容流） */
function ascii85Encode(buf) {
  let out = '';
  for (let i = 0; i < buf.length; i += 4) {
    const n = Math.min(4, buf.length - i);
    let v = 0;
    for (let j = 0; j < 4; j++) v = v * 256 + (buf[i + j] || 0);
    const g = [];
    for (let j = 0; j < 5; j++) { g.unshift(String.fromCharCode(33 + (v % 85))); v = Math.floor(v / 85); }
    out += g.join('').slice(0, n === 4 ? 5 : n + 1);
  }
  return '<~' + out + '~>';
}

/* ---------- 构造带 ToUnicode 的单页 PDF，走真实 parseDoc 链路 ---------- */
function makePdf(lines, useA85) {
  const text = lines.join('\n');
  const chars = [];
  for (const ch of text) if (ch !== '\n' && chars.indexOf(ch) < 0) chars.push(ch);
  const cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
    '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' + chars.length + ' beginbfchar\n' +
    chars.map((ch, i) => {
      const code = (i + 1).toString(16).toUpperCase().padStart(4, '0');
      const cp = ch.codePointAt(0);
      const dst = cp > 0xffff
        ? [0xD800 + (cp - 0x10000 >> 10), 0xDC00 + ((cp - 0x10000) & 0x3FF)]
          .map(n => n.toString(16).toUpperCase().padStart(4, '0')).join('')
        : cp.toString(16).toUpperCase().padStart(4, '0');
      return '<' + code + '> <' + dst + '>';
    }).join('\n') + '\nendbfchar\nendcmap\nend\nend';
  const content = lines.map((line, idx) => {
    const codes = Array.from(line).map(ch => {
      const i = chars.indexOf(ch);
      return '<' + (i + 1).toString(16).toUpperCase().padStart(4, '0') + '>';
    }).join('');
    return 'BT /F1 12 Tf 72 ' + (760 - idx * 20) + ' Td ' + codes + ' Tj ET';
  }).join('\n');
  const deflated = zlib.deflateSync(Buffer.from(content, 'latin1'));
  const cs = useA85 ? Buffer.from(ascii85Encode(deflated), 'latin1') : deflated;
  const streamFilter = useA85 ? '/ASCII85Decode /FlateDecode' : '/FlateDecode';
  const ms = zlib.deflateSync(Buffer.from(cmap, 'latin1'));
  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n',
    '4 0 obj\n<< /Length ' + cs.length + ' /Filter ' + streamFilter + ' >>\nstream\n' + cs.toString('latin1') + '\nendstream\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /SimSun /Encoding /Identity-H /ToUnicode 6 0 R >>\nendobj\n',
    '6 0 obj\n<< /Length ' + ms.length + ' /Filter /FlateDecode >>\nstream\n' + ms.toString('latin1') + '\nendstream\nendobj\n'
  ];
  return Buffer.from('%PDF-1.4\n' + objs.join('') + 'trailer\n<< /Root 1 0 R /Size 7 >>\n%%EOF\n', 'latin1');
}

console.log('=== A. 产品口径配置（品类-规格 / 粒度） ===');
const T = require('../js/product-taxonomy');
const SPEC = {
  '硅铁': ['袋装', '散装', '标块', '硅粒', '硅粉', '除尘粉'],
  '煤质增碳剂': ['90', '92'],
  '硅锰': ['袋装', '标块', '硅粒', '硅锰粉']
};
ok(JSON.stringify(T.SPEC_BY_PRODUCT) === JSON.stringify(SPEC), '三类规格清单与确认口径一致');
ok(JSON.stringify(T.GRAN_NAMES) === JSON.stringify(['0-3', '1-3', '3-8', '3-10', '10-60', '3-5', '自然块', '10-70', '0.2-0.8']), '九档可选粒度齐全且顺序一致');
ok(T.NAME_OPTIONS.indexOf('硅铁/袋装') >= 0 && T.NAME_OPTIONS.indexOf('煤质增碳剂/90') >= 0, '名称下拉含品类-规格组合值');
ok(T.NAME_OPTIONS.every(n => n.indexOf('硅锰粉粉') < 0), '硅锰粉粉已更正为硅锰粉');
ok(JSON.stringify(T.splitName('硅锰-硅锰粉')) === JSON.stringify({ product: '硅锰', spec: '硅锰粉' }), '组合名拆回品类与规格');
ok(T.combineName('煤质增碳剂', '90') === '煤质增碳剂/90', '品类与规格拼回名称');

console.log('=== B. 表单接线：采购 / 销售 / 过磅 ===');
const uiKit = fs.readFileSync(path.join(ROOT, 'js/ui-kit.js'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const tplJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/template.js'), 'utf8');
const formsJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/forms.js'), 'utf8');
const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
ok(/id: 'f-name', label: '名称（品类\/规格）', type: 'select'/.test(uiKit), '采购/销售单名称字段为组合下拉');
ok(/id: 'f-product', type: 'hidden'/.test(uiKit) && /id: 'f-spec', type: 'hidden'/.test(uiKit), '品类与规格改为隐藏字段，保存口径不变');
ok(/id: 'f-gran', label: '粒度', type: 'select'/.test(uiKit), '粒度改为固定选项下拉');
ok(/function onRecordNameChange\s*\(/.test(appJs) && /function syncRecordName\s*\(/.test(appJs), '组合名与隐藏字段双向同步已接线');
ok(/key: 'name', label: '名称（品类\/规格）', type: 'name'/.test(tplJs), '磅单名称字段为组合下拉');
ok(/key: 'product', type: 'hidden'/.test(tplJs) && /key: 'spec', type: 'hidden'/.test(tplJs), '磅单品类与规格隐藏保存');
ok(/key: 'gran', label: '粒度', type: 'select'/.test(tplJs), '磅单新增九档粒度下拉');
ok(/f\.type === 'hidden'/.test(formsJs) && /f\.type === 'name'/.test(formsJs), '表单渲染器支持隐藏与组合名字段');
ok(/matched: ex\.matched,\s*unmatched: ex\.unmatched/.test(serverJs), '解析接口返回命中与未命中字段');

console.log('=== C. PDF 正文 → 采购字段（字距被拉开） ===');
const SPACED = [
  '采购合同编号：WKHC-SF-20261206-07',
  '供 方：宁夏荣鑫铁合金有限公司',
  '需 方：宁夏纬坤寰宸工贸有限公司',
  '品 名：硅铁',
  '规 格：袋装',
  '粒 度：3-8',
  '数 量：120 吨',
  '单 价：5,200 元/吨'
];
const pdf = dp.parseDoc(makePdf(SPACED), '采购合同.pdf');
ok(pdf.format === 'pdf' && pdf.text.indexOf('采购合同编号') >= 0, 'PDF 正文经 ToUnicode 还原');
const e1 = dp.extractContractFields(pdf.text);
ok(e1.fields.no === 'WKHC-SF-20261206-07', 'PDF：合同编号带入');
ok(e1.fields.supplier === '宁夏荣鑫铁合金有限公司', 'PDF：供方（采购对手方）带入');
ok(e1.fields.product === '硅铁' && e1.fields.spec === '袋装', 'PDF：品类与规格带入');
ok(e1.fields.gran === '3-8' && e1.fields.qty === 120 && e1.fields.price === 5200, 'PDF：粒度、数量、单价带入');
ok(e1.unmatched.indexOf('no') < 0 && e1.unmatched.indexOf('qty') < 0, '已识别字段不出现在未匹配清单');
const a85 = dp.parseDoc(makePdf(SPACED, true), '采购合同_A85.pdf');
const e1b = dp.extractContractFields(a85.text);
ok(a85.chars > 0 && e1b.fields.no === 'WKHC-SF-20261206-07', 'ASCII85+Flate 复合编码 PDF 同样可识别');

console.log('=== D. 标签与值拆行 + 全角数字 ===');
const SPLIT = [
  '采购单号',
  'HNYX20261206-01',
  '供应商',
  '宁夏某商贸有限公司',
  '货物名称',
  '硅锰',
  '规格型号',
  '标块',
  '合同数量',
  '８０ 吨',
  '含税单价',
  '６２００ 元/吨'
];
const e2 = dp.extractContractFields(SPLIT.join('\n'));
ok(e2.fields.no === 'HNYX20261206-01', '拆行版式：单号带入');
ok(e2.fields.supplier === '宁夏某商贸有限公司', '拆行版式：供应商带入');
ok(e2.fields.product === '硅锰' && e2.fields.spec === '标块', '拆行版式：品类与规格带入');
ok(e2.fields.qty === 80 && e2.fields.price === 6200, '全角数字归一为 80 与 6200');

console.log('=== E. 解析失败 / 字段无法匹配 ===');
const e3 = dp.extractContractFields('本文件为通用说明文档，未包含采购要素。');
ok(e3.unmatched.length === 7, '未匹配时返回七个采购关键字段');
ok(/未匹配到采购单关键字段/.test(e3.warn), '未匹配时给出明确告警');
const e4 = dp.extractContractFields('合同编号：WKHC-SF-20261206-09\n品名：硅铁');
ok(e4.unmatched.indexOf('no') < 0 && e4.unmatched.indexOf('price') >= 0, '部分匹配时只列出真正缺失的字段');
const empty = dp.parseDoc(Buffer.alloc(0), '空.pdf');
ok(empty.text === '' && /为空/.test(empty.note), '空文件不抛异常并给出提示');
const noText = dp.parseDoc(Buffer.from('%PDF-1.4 broken'), '扫描件.pdf');
ok(noText.text === '' && /扫描件|文本层/.test(noText.note), '图片型 PDF 给出明确提示');

console.log('');
console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
