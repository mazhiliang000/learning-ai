/* 一次性工具：从《过磅单.xlsx》模板中删除「车型」列（B 列），其右侧各列左移一位。
 * 运行：node tools/strip-cartype.js
 * 说明：仅改动工作表结构（单元格引用、合并区域、列宽），样式与共享字符串保持原样。 */
'use strict';
const fs = require('fs');
const path = require('path');
const contract = require('../contract');

const FILE = path.join(__dirname, '..', 'assets', '过磅单.xlsx');

function colToNum(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
  return n;
}
function numToCol(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
/* 被删除的列：B（2）。B 左侧不动，右侧整体左移一位 */
function mapCol(n) { if (n === 2) return null; return n > 2 ? n - 1 : n; }
function mapRef(ref) { return ref.replace(/^([A-Z]+)(\d+)$/, (m, col, row) => {
  const n = mapCol(colToNum(col));
  return n === null ? m : numToCol(n) + row;
}); }
function mapFormula(text) {
  return text.replace(/\b([A-Z]{1,2})(\d{1,3})\b/g, (m, col, row) => {
    const n = mapCol(colToNum(col));
    return n === null ? m : numToCol(n) + row;
  });
}

const buf = fs.readFileSync(FILE);
const entries = contract.unzip(buf);
let sheet = entries['xl/worksheets/sheet1.xml'].data.toString('utf8');

/* 1. 行内单元格重排 */
sheet = sheet.replace(/<row\b([^>]*)>([\s\S]*?)<\/row>/g, (m, attrs, inner) => {
  const cells = [];
  inner.replace(/<c r="([A-Z]+)(\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g, (mm, col, row, rest, tail, body) => {
    const n = mapCol(colToNum(col));
    if (n === null) return '';                    // 删除车型列
    let content = body || '';
    content = content.replace(/<f>([\s\S]*?)<\/f>/g, (fm, f) => '<f>' + mapFormula(f) + '</f>');
    const newRef = numToCol(n) + row;
    cells.push('<c r="' + newRef + '"' + rest + (tail === '/>' ? '/>' : '>' + content + '</c>'));
    return '';
  });
  return '<row' + attrs.replace(/spans="\d+:\d+"/, 'spans="1:10"') + '>' + cells.join('') + '</row>';
});

/* 2. 合并区域 */
sheet = sheet.replace(/<mergeCells count="(\d+)">([\s\S]*?)<\/mergeCells>/, (m, cnt, inner) => {
  const list = [];
  inner.replace(/<mergeCell ref="([A-Z]+\d+):([A-Z]+\d+)"\/>/g, (mm, a, b) => {
    const an = colToNum(a.match(/^[A-Z]+/)[0]), bn = colToNum(b.match(/^[A-Z]+/)[0]);
    const ar = a.match(/\d+$/)[0], br = b.match(/\d+$/)[0];
    const a2 = numToCol(an === 2 ? 2 : (an > 2 ? an - 1 : an)) + ar;
    const b2 = numToCol(bn === 2 ? 2 : (bn > 2 ? bn - 1 : bn)) + br;
    list.push('<mergeCell ref="' + a2 + ':' + b2 + '"/>');
    return '';
  });
  return '<mergeCells count="' + list.length + '">' + list.join('') + '</mergeCells>';
});

/* 3. 列宽与数据区域 */
sheet = sheet.replace(/<cols>[\s\S]*?<\/cols>/, '<cols>' +
  '<col min="1" max="1" width="13.7" style="2" customWidth="1"/>' +
  '<col min="2" max="2" width="14" style="2" customWidth="1"/>' +
  '<col min="3" max="3" width="12" style="2" customWidth="1"/>' +
  '<col min="4" max="9" width="11.7" style="3" customWidth="1"/>' +
  '<col min="10" max="16384" width="9" style="2"/>' +
  '</cols>');
sheet = sheet.replace(/<dimension ref="[^"]+"\/>/, '<dimension ref="A1:J9"/>');

entries['xl/worksheets/sheet1.xml'].data = Buffer.from(sheet, 'utf8');
fs.writeFileSync(FILE, contract.zip(entries));
console.log('已删除「车型」列，输出：' + FILE);
