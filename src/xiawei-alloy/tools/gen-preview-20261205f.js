/* 生成 20261205f 测试预览页：上传格式、Excel 合同解析结果、0 项诊断、全局字体优化对照 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

const dp = require(path.join(ROOT, 'doc-parse.js'));
const xlsxName = '测试数据_合同上传_Excel示例_20261205f.xlsx';
const parsed = dp.parseDoc(fs.readFileSync(path.join(ROOT, xlsxName)), xlsxName);
const fields = dp.extractContractFields(parsed.text);

/* 用生产同一渲染函数生成 A4 合同，确保预览与线上一致 */
const sandbox = { window: {}, console: console };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/contract-kit/export.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/contract-template.js'), 'utf8'), sandbox);
const K = sandbox.window.ContractKit;
const sample = {
  no: fields.fields.no, date: fields.fields.date, supplier: fields.fields.supplier,
  party: fields.fields.party, place: fields.fields.place, product: fields.fields.product,
  spec: fields.fields.spec, gran: '3-10', qty: fields.fields.qty, price: fields.fields.price,
  goods: '单价含运输，吨袋包装', bank: '中国银行安阳分行', bankno: '255912345678',
  taxno: '91410500MA9F00001A', address: '河南省安阳市殷都区', contact: '焦好运',
  prepayDate: '2026-11-22', deliverDate: '2026-12-05', transportParty: '供方'
};
const contractBody = K.Export.contractHtml(sample, { mark: false });
const printCss = K.Export.PRINT_CSS;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rows = Object.keys(fields.fields).map(k => {
  const label = {
    no: '合同编号', date: '签订日期', supplier: '供方', party: '需方', place: '签订地点',
    product: '产品名称', spec: '规格', gran: '粒度', qty: '合同吨位', price: '单价',
    bank: '开户行', bankno: '账号', taxno: '税号', address: '地址', contact: '联系人',
    prepayDate: '付款截止', deliverDate: '交付截止'
  }[k] || k;
  return `<tr><td>${esc(label)}</td><td><code>${esc(k)}</code></td><td class="v">${esc(fields.fields[k])}</td></tr>`;
}).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>20261205f 测试预览 · 上传格式与全局字体优化</title>
<style>
:root{--green:#2d6a4f;--green2:#40916c;--green3:#52b788;--ink:#1f2a24;--ink2:#5b6e64;--line:#dfe8e2;--bg:#f4f7f5}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",-apple-system,sans-serif;background:var(--bg);color:var(--ink);font-size:14px;line-height:1.65;-webkit-font-smoothing:antialiased}
.wrap{max-width:1120px;margin:0 auto;padding:28px 22px 60px}
.hero{background:linear-gradient(135deg,#1b4332,#2d6a4f 60%,#40916c);color:#fff;border-radius:16px;padding:26px 28px;box-shadow:0 12px 34px rgba(27,67,50,.22)}
.hero h1{font-size:23px;letter-spacing:.4px;font-weight:700}
.hero p{margin-top:8px;font-size:13.5px;color:#d8ecdf;max-width:820px}
.hero .tagline{display:inline-flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.chip{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.22);border-radius:20px;padding:4px 12px;font-size:12px}
h2{font-size:17px;color:#14351f;margin:30px 0 12px;padding-left:11px;border-left:4px solid var(--green3);line-height:1.4}
.card{background:#fff;border:1px solid var(--line);border-radius:12px;padding:18px 20px;box-shadow:0 2px 10px rgba(24,60,40,.05);margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
.k{font-size:12px;color:var(--ink2);font-weight:600;letter-spacing:.03em;margin-bottom:6px}
.v{font-weight:600}
ul{margin:8px 0 0 18px;font-size:13.5px;color:#3c4f45}
li{margin-bottom:6px}
table{width:100%;border-collapse:collapse;font-size:13px}
th{background:#eef2ef;color:#15251c;font-weight:700;text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);letter-spacing:.03em}
td{padding:8px 10px;border-bottom:1px solid #eef2ef;vertical-align:top}
td code{background:#f1f6f2;border-radius:4px;padding:1px 6px;font-size:12px;color:#2d6a4f}
td.v{font-weight:600}
.badge{display:inline-block;background:#d8f3dc;color:#1b4332;border-radius:10px;padding:1px 8px;font-size:11.5px;font-weight:700}
.badge.warn{background:#fff6e0;color:#b9770e}
.badge.red{background:#fdecea;color:#c0392b}
.note{background:#f1f8f4;border:1px solid #d9e8df;border-left:4px solid var(--green2);border-radius:9px;padding:12px 15px;font-size:13px;color:#46604f;margin-top:10px}
.filelist{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.file{background:#f7faf8;border:1px dashed #b9d3c3;border-radius:8px;padding:8px 11px;font-size:12.5px;color:#2d6a4f;font-weight:600}
iframe{width:100%;height:920px;border:1px solid var(--line);border-radius:10px;background:#fff}
.cmp{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.cmp .box{border:1px solid var(--line);border-radius:10px;overflow:hidden}
.cmp .hd{background:#f2f6f3;font-size:12px;font-weight:700;padding:8px 12px;color:#2d6a4f;letter-spacing:.03em}
.cmp .bd{padding:12px 14px;font-size:13px;line-height:1.8}
.old{font-family:"Microsoft YaHei","SimSun",sans-serif;letter-spacing:0}
.new{font-family:"PingFang SC","Microsoft YaHei UI",sans-serif;letter-spacing:.01em}
.foot{margin-top:26px;font-size:12px;color:#7b8e82;text-align:center}
@media(max-width:760px){.cmp{grid-template-columns:1fr}iframe{height:760px}}
</style></head>
<body><div class="wrap">

<div class="hero">
  <h1>20261205f 测试预览 · 上传格式放开与全平台字体精修</h1>
  <p>合同 / 发票上传统一支持 PDF、Word、Excel，并兼容 WPS 的 .wps / .et；服务端新增 Excel 表格解析，解决「带入 0 项」。同时完成全平台字族、字号、行高、表格与表单密度精修，合同与磅单版式保持原样。</p>
  <div class="tagline">
    <span class="chip">PDF / Word / Excel</span>
    <span class="chip">WPS 兼容</span>
    <span class="chip">Excel 合同解析</span>
    <span class="chip">0 项可诊断</span>
    <span class="chip">全局字体精修</span>
  </div>
</div>

<h2>一、上传格式（全部入口已统一）</h2>
<div class="card">
  <div class="grid">
    <div><div class="k">合同制作 · 上传合同</div><div class="v">PDF / Word / Excel</div></div>
    <div><div class="k">新增合同 · 合同原件</div><div class="v">PDF / Word / Excel（≤5MB）</div></div>
    <div><div class="k">发票文件</div><div class="v">PDF 为主，兼顾 Word / Excel（≤3MB）</div></div>
    <div><div class="k">采购单 · 上传合同</div><div class="v">解析后代入字段（≤12MB）</div></div>
  </div>
  <div class="filelist">
    <span class="file">.pdf</span><span class="file">.doc</span><span class="file">.docx</span>
    <span class="file">.wps</span><span class="file">.wpt</span><span class="file">.xls</span>
    <span class="file">.xlsx</span><span class="file">.xlsm</span><span class="file">.et</span><span class="file">.ett</span><span class="file">.csv</span>
  </div>
  <div class="note">WPS 的 .et 有两种存储：新版为 OOXML（zip），旧版为 OLE 复合文档；两种都已分流解析，不会再把表格误当 Word 读出空白。</div>
</div>

<h2>二、Excel 合同解析结果（实测样本）</h2>
<div class="card">
  <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
    <span class="badge">format = ${esc(parsed.format)}</span>
    <span class="badge">提取 ${esc(parsed.chars)} 字</span>
    <span class="badge">识别 ${fields.hits.length} 项</span>
    <span class="badge">${esc(xlsxName)}</span>
  </div>
  <table><thead><tr><th style="width:132px">字段</th><th style="width:110px">键名</th><th>解析值</th></tr></thead>
  <tbody>${rows}</tbody></table>
  <div class="note">解析出的 9 项会带入采购单的合同层字段：合同编号、往来单位（需方）、产品名称、规格、粒度、合同吨位、单价；<b>实际吨位仍由手动输入</b>，业务日期、已付、开票等一律不覆盖。</div>
</div>

<h2>三、「带入 0 项」现在会说明原因</h2>
<div class="card">
  <table><thead><tr><th style="width:220px">场景</th><th>提示</th></tr></thead><tbody>
    <tr><td>扫描件 / 图片型 PDF<br><span class="badge red">无可提取文字</span></td><td>未能读取《文件名》的文字：多为扫描件/图片型 PDF。请改传可复制文字的 PDF，或用 WPS「另存为」Word / Excel 后重试；也可直接手动填写。</td></tr>
    <tr><td>有文字但模板差异大<br><span class="badge warn">识别 0 项</span></td><td>已读取 N 字，但未识别到合同字段（模板差异较大）。请手动填写；如合同为 Word / Excel，可优先上传原文件。</td></tr>
    <tr><td>正常识别<br><span class="badge">≥1 项</span></td><td>已从《文件名》带入 N 项，请核对；实际吨位请手动输入。</td></tr>
  </tbody></table>
</div>

<h2>四、全平台字体与格式</h2>
<div class="card">
  <div class="cmp">
    <div class="box"><div class="hd">优化前</div><div class="bd old">
      <div style="font-size:13.5px;color:#1f2a24">宁夏纬坤寰宸工贸有限公司</div>
      <div style="font-size:13.5px;color:#1f2a24;margin-top:4px">结算金额 1,234,567.89 元</div>
      <div style="margin-top:8px;font-size:12.5px;color:#5b6e64">表格 12.5px · 行高 1.6 · 无斑马纹</div>
    </div></div>
    <div class="box"><div class="hd">优化后</div><div class="bd new">
      <div style="font-size:13.5px;color:#1f2a24">宁夏纬坤寰宸工贸有限公司</div>
      <div style="font-size:13.5px;color:#1f2a24;margin-top:4px;font-variant-numeric:tabular-nums;font-weight:600">结算金额 1,234,567.89 元</div>
      <div style="margin-top:8px;font-size:12.5px;color:#5b6e64">字族统一 · 行高 1.62 · 斑马纹 + 悬停</div>
    </div></div>
  </div>
  <ul>
    <li><b>字族</b>：中文优先苹方 / 微软雅黑，西文数字走 SF Pro Display / Inter，金额与数量统一等宽数字，跨行对齐不跳动。</li>
    <li><b>层级</b>：页面标题、卡片标题、弹窗标题统一字重与字距；表头渐变 + 加粗，长表格加斑马纹与悬停底色。</li>
    <li><b>密度</b>：表格单元格纵向留白加大到 9.5px，表单控件统一过渡与 3px 柔和聚焦环，按钮增加按下位移与焦点可见。</li>
    <li><b>隔离</b>：合同 <code>.contract-doc</code> 与磅单 <code>.weigh-doc</code> 样式完全不动，打印仍按原 A4 口径。</li>
  </ul>
</div>

<h2>五、合同 A4 预览（生产同源渲染，未受字体精修影响）</h2>
<iframe id="pv" title="合同 A4 预览"></iframe>

<div class="foot">20261205f 测试版 · 未发布 · 验收后再上线并同步资料库 / 仓库 / D 盘</div>
</div>
<script>
var css = ${JSON.stringify(printCss)};
var body = ${JSON.stringify(contractBody)};
document.getElementById('pv').srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + css +
  'body{margin:0;padding:14mm 12mm;background:#fff}.doc{width:100%}</style></head><body>' + body + '</body></html>';
</script>
</body></html>`;

const out = path.join(ROOT, '测试数据_上传格式与字体优化预览_20261205f.html');
fs.writeFileSync(out, html, 'utf8');
console.log('生成：' + out + '（' + html.length + ' 字节）');
console.log('解析字段数：' + fields.hits.length + '，格式：' + parsed.format);
