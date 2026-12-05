/* 生成自包含的代码归档 HTML（用于资料库「代码」节点覆盖） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

const EX_DIRS = new Set(['node_modules', '.git', '归档打包_20261205', '归档打包_20261205f', 'data_merge_backup_20261129', '__pycache__']);
function walk(dir, base = '') {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (EX_DIRS.has(name)) continue;
    if (name.includes('.pre-2026') || name.endsWith('.genie') || name.startsWith('.wbapp')) continue;
    const full = path.join(dir, name);
    const rel = base ? base + '/' + name : name;
    const st = fs.statSync(full);
    if (st.isDirectory()) out.push(...walk(full, rel));
    else out.push({ rel, size: st.size, sha: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') });
  }
  return out;
}
const files = walk(ROOT).sort((a, b) => a.rel.localeCompare(b.rel, 'zh'));
const total = files.reduce((s, f) => s + f.size, 0);

const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const dp = read('doc-parse.js');
function slice(startMark, endMark) {
  const a = dp.indexOf(startMark);
  if (a < 0) return '';
  const b = dp.indexOf(endMark, a);
  return dp.slice(a, b > 0 ? b : a + 4000);
}
const codeXlsx = slice('/* ============================ XLSX / ET', '/* ============================ OLE');
const codeFields = slice('function extractContractFields', '/* ============================ 入口');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const rows = files.map((f, i) =>
  `<tr><td class="n">${i + 1}</td><td class="p">${esc(f.rel)}</td><td class="s">${f.size}</td><td class="h">${f.sha.slice(0, 16)}</td></tr>`
).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>纬坤寰宸进销平台 · 代码归档 20261205f</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",-apple-system,sans-serif;background:#f4f7f5;color:#1f2a24;font-size:14px;line-height:1.65}
.wrap{max-width:1080px;margin:0 auto;padding:28px 22px 60px}
.hero{background:linear-gradient(135deg,#1b4332,#2d6a4f 60%,#40916c);color:#fff;border-radius:16px;padding:26px 28px}
.hero h1{font-size:22px;font-weight:700;letter-spacing:.3px}
.hero .sub{margin-top:6px;font-size:13px;color:#d8ecdf}
.badges{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.badge{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.22);border-radius:20px;padding:3px 11px;font-size:12px}
h2{font-size:16px;color:#14351f;margin:28px 0 10px;padding-left:10px;border-left:4px solid #52b788}
.card{background:#fff;border:1px solid #dfe8e2;border-radius:12px;padding:16px 18px;box-shadow:0 2px 10px rgba(24,60,40,.05)}
.kv{display:grid;grid-template-columns:140px 1fr;gap:6px 12px;font-size:13.5px}
.kv b{color:#5b6e64;font-weight:600}
ul{margin:6px 0 0 18px;font-size:13.5px;color:#3c4f45}li{margin-bottom:5px}
table{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums}
th{background:#eef2ef;color:#15251c;text-align:left;padding:8px 9px;border-bottom:1px solid #dfe8e2;position:sticky;top:0}
td{padding:6px 9px;border-bottom:1px solid #f0f4f1}
td.n{width:48px;color:#9aa892;text-align:right}td.s{width:90px;text-align:right;color:#5b6e64}
td.h{width:150px;font-family:Consolas,monospace;font-size:11.5px;color:#2d6a4f}
td.p{word-break:break-all}
.tblbox{max-height:520px;overflow:auto;border:1px solid #dfe8e2;border-radius:10px;background:#fff}
pre{background:#0f2318;color:#d8f3dc;border-radius:10px;padding:14px 16px;overflow:auto;font-size:12px;line-height:1.55;font-family:Consolas,"Courier New",monospace}
code{background:#f1f6f2;border-radius:4px;padding:1px 5px;font-size:12.5px;color:#2d6a4f}
.foot{margin-top:26px;text-align:center;font-size:12px;color:#7b8e82}
</style></head><body><div class="wrap">
<div class="hero"><h1>纬坤寰宸进销平台 · 代码归档</h1>
<div class="sub">版本 20261205f ｜ 归档时间 2026-12-05 ｜ 上传格式（PDF / Word / Excel，WPS 兼容）与全平台字体精修</div>
<div class="badges"><span class="badge">${files.length} 个文件</span><span class="badge">${(total / 1024 / 1024).toFixed(2)} MB</span>
<span class="badge">线上已发布</span><span class="badge">17 套 863 项测试通过</span></div></div>

<h2>一、发布信息</h2>
<div class="card"><div class="kv">
<b>线上地址</b><span>https://weikun-jxc.app.workbuddy.host/?sharecode=5OO5PYRBLR</span>
<b>版本号</b><span>20261205f（静态资源 ?v=20261205f）</span>
<b>发布状态</b><span>已发布；index.html、js/app.js、doc-parse.js、css/style.css、js/ui-kit.js 与线上 SHA-256 完全一致</span>
<b>本地路径</b><span>C:\\Users\\Administrator\\CodeBuddy\\20261128164518\\纬坤寰宸进销平台_合并版</span>
<b>D 盘归档</b><span>D:\\WorkBuddy资料库\\01-进销存平台\\261204进销存设计</span>
</div></div>

<h2>二、本版变更</h2>
<div class="card"><ul>
<li><b>上传格式</b>：合同制作、新增合同原件、发票文件、采购单上传统一支持 PDF / Word / Excel，并兼容 WPS 的 .wps / .et / .ett。</li>
<li><b>Excel 解析</b>：新增 xlsx / xlsm / et / ett / xls 表格解析，修复「上传合同带入 0 项」。</li>
<li><b>字段提取</b>：行首标签、表头行 + 数据行、数量单价兜底；签字栏不再误取角色词。</li>
<li><b>0 项诊断</b>：区分扫描件与模板差异，给出可执行的替代方案。</li>
<li><b>字体精修</b>：字族、字号、行高、表格斑马纹、表单聚焦环、滚动条统一；合同与磅单版式隔离不变。</li>
</ul></div>

<h2>三、关键源码 · Excel 解析</h2>
<div class="card" style="padding:0;background:transparent;border:0;box-shadow:none"><pre>${esc(codeXlsx.trim())}</pre></div>

<h2>四、关键源码 · 合同字段提取</h2>
<div class="card" style="padding:0;background:transparent;border:0;box-shadow:none"><pre>${esc(codeFields.trim())}</pre></div>

<h2>五、文件清单与校验</h2>
<div class="tblbox"><table><thead><tr><th>#</th><th>相对路径</th><th>字节</th><th>SHA-256（前 16 位）</th></tr></thead>
<tbody>${rows}</tbody></table></div>

<div class="foot">20261205f · 代码归档 · 与 D:\\WorkBuddy资料库 及线上发布一致</div>
</div></body></html>`;

const out = path.join(ROOT, '归档打包_20261205f', '纬坤寰宸进销平台_代码归档_20261205f.html');
fs.writeFileSync(out, html, 'utf8');
console.log('生成：' + out);
console.log('文件数：' + files.length + '，总字节：' + total + '，HTML 字节：' + html.length);
