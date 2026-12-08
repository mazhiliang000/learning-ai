/* 极简 Markdown → HTML（仅用于发布说明归档） */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function inline(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
}

const md = fs.readFileSync(path.join(ROOT, '发布同步说明_20261205f.md'), 'utf8');
const lines = md.split(/\r?\n/);
const out = [];
let inTable = false, inCode = false, list = [];
const flushList = () => { if (list.length) { out.push('<ul>' + list.map(x => '<li>' + x + '</li>').join('') + '</ul>'); list = []; } };

for (const line of lines) {
  if (/^```/.test(line)) {
    if (inCode) { out.push('</pre>'); inCode = false; } else { flushList(); out.push('<pre>'); inCode = true; }
    continue;
  }
  if (inCode) { out.push(esc(line)); continue; }

  if (/^\|/.test(line)) {
    if (/^[-:\s|]+$/.test(line.replace(/\|/g, '').trim())) continue;
    const cells = line.split('|').slice(1, -1).map(c => c.trim());
    if (!inTable) { flushList(); out.push('<table>'); inTable = true; out.push('<tr>' + cells.map(c => '<th>' + inline(c) + '</th>').join('') + '</tr>'); }
    else out.push('<tr>' + cells.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>');
    continue;
  } else if (inTable) { out.push('</table>'); inTable = false; }

  const h = /^(#{1,6})\s+(.*)$/.exec(line);
  if (h) { flushList(); const n = h[1].length; out.push('<h' + n + '>' + inline(h[2]) + '</h' + n + '>'); continue; }
  const li = /^[-*]\s+(.*)$/.exec(line);
  if (li) { list.push(inline(li[1])); continue; }
  if (!line.trim()) { flushList(); continue; }
  flushList(); out.push('<p>' + inline(line) + '</p>');
}
flushList();
if (inTable) out.push('</table>');

const style = [
  'body{font-family:"PingFang SC","Microsoft YaHei UI",sans-serif;max-width:960px;margin:0 auto;padding:30px 22px;color:#1f2a24;line-height:1.7;background:#f7faf8}',
  'h1{font-size:22px;color:#14351f;border-left:5px solid #52b788;padding-left:12px}',
  'h2{font-size:17px;color:#1b4332;margin-top:26px;border-bottom:1px solid #dfe8e2;padding-bottom:6px}',
  'table{border-collapse:collapse;width:100%;font-size:13px;background:#fff}',
  'th{background:#eef2ef;text-align:left;padding:8px 10px;border:1px solid #dfe8e2}',
  'td{padding:7px 10px;border:1px solid #edf2ee}',
  'code{background:#eef5f1;padding:1px 5px;border-radius:4px;font-size:12.5px;color:#2d6a4f}',
  'pre{background:#0f2318;color:#d8f3dc;padding:14px;border-radius:10px;overflow:auto;font-size:12px}',
  'a{color:#2d6a4f}ul{padding-left:20px}b{color:#14351f}'
].join('');

const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
  + '<title>纬坤寰宸进销平台 · 发布同步说明 20261205f</title>'
  + '<style>' + style + '</style></head><body>' + out.join('\n') + '</body></html>';

const dest = path.join(ROOT, '归档打包_20261205f', '发布同步说明_20261205f.html');
fs.writeFileSync(dest, html, 'utf8');
console.log('生成：' + dest + '（' + html.length + ' 字节）');
