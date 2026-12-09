/* 生成合同履约项目明细测试数据预览（20261209a）
   目的：在不发布上线、不改动业务数据的前提下，展示新增明细区域、
   固定列与横向滚动效果。测试数据按用户截图中的七条合同构造。 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '测试数据_合同履约项目明细_20261209.html');

const rows = [
  { no: 'AYJH-NXWK202612-7-01', type: '采购', party: '安阳金恒供应链有限公司', date: '2026-12-07', product: '硅铁', spec: '硅粒', gran: '3-10', qty: 105, actualQty: 105, shippedQty: 105, price: 5404, paid: 50000, invoiced: 0 },
  { no: 'HNYX-NXWK202611-19-02', type: '采购', party: '河南砚鑫供应链有限责任公司', date: '2026-11-19', product: '硅铁', spec: '硅粉', gran: '0-3', qty: 100, actualQty: 100, shippedQty: 100, price: 4420, paid: 0, invoiced: 0 },
  { no: 'WKHC-SF-20261119', type: '销售', party: '安阳华鑫冶金耐材有限公司', date: '2026-11-19', product: '硅铁', spec: '硅粉', gran: '0-3', qty: 70, actualQty: 70, shippedQty: 70, price: 4600, paid: 89837.6, invoiced: 0 },
  { no: 'WLXSM-SF-20261119', type: '销售', party: '济宁市弘新铸造材料有限公司', date: '2026-11-19', product: '硅铁', spec: '硅粒', gran: '3-10', qty: 35, actualQty: 35, shippedQty: 35, price: 6200, paid: 217000, invoiced: 434000 },
  { no: 'HS-GT-20261121-01', type: '采购', party: '宁夏合盛丰源新材料科技有限公司', date: '2026-11-21', product: '硅铁', spec: '硅粒', gran: '3-10', qty: 35, actualQty: 35, shippedQty: 35, price: 5620, paid: 196700, invoiced: 196700 },
  { no: 'WKHC-SF-202611126', type: '销售', party: '漯河泰士商贸有限公司', date: '2026-11-26', product: '硅铁', spec: '硅粉', gran: '0-3', qty: 35.05, actualQty: 35.05, shippedQty: 35.05, price: 5500, paid: 192775, invoiced: 0 },
  { no: 'HNYX-NXWK202611-19-01', type: '采购', party: '河南砚鑫供应链有限责任公司', date: '2026-11-19', product: '硅铁', spec: '硅粒', gran: '3-10', qty: 35.05, actualQty: 35.05, shippedQty: 35.05, price: 5450, paid: 191022.5, invoiced: 0 }
];

function money(v) {
  return Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function qty(v) {
  return Number(v || 0).toLocaleString('zh-CN', { maximumFractionDigits: 3 });
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function amount(r) { return Number(r.actualQty || r.qty) * Number(r.price || 0); }
function paidPct(r) { return Math.min(100, Number(r.paid || 0) / amount(r) * 100); }
function invPct(r) { return Number(r.paid || 0) ? Math.min(100, Number(r.invoiced || 0) / Number(r.paid) * 100) : 0; }
function specText(r) { return [r.product, r.spec, r.gran].filter(Boolean).join(' / '); }
function tag(r) { return '<span class="tag ' + (r.type === '销售' ? 'sale' : 'buy') + '">' + r.type + '</span>'; }
function prog(pct) { return '<div class="prog"><i style="width:' + pct.toFixed(1) + '%"></i></div>' + pct.toFixed(0) + '%'; }

let summary = '<table class="preview-summary"><thead><tr><th>合同编号</th><th>类型</th><th>往来单位</th><th>单数</th><th>合同金额</th><th>发货/到货吨位</th><th>已收付款</th><th>收款进度</th><th>已开票</th><th>开票进度</th></tr></thead><tbody>';
rows.forEach(r => {
  summary += '<tr><td class="left"><b>' + esc(r.no) + '</b></td><td>' + tag(r) + '</td><td class="left">' + esc(r.party) + '</td><td>1</td><td class="num">¥' + money(amount(r)) + '</td><td class="num">' + qty(r.actualQty) + ' 吨</td><td class="num">¥' + money(r.paid) + '</td><td>' + prog(paidPct(r)) + '</td><td class="num">¥' + money(r.invoiced) + '</td><td>' + prog(invPct(r)) + '</td></tr>';
});
summary += '</tbody></table>';

let detail = '<table class="tbl-contract-detail"><colgroup><col><col><col><col><col><col><col><col><col><col></colgroup><thead><tr><th>日期</th><th>合同编号</th><th>客户</th><th>产品/规格/粒度</th><th>合同吨位</th><th>结算吨位</th><th>已出数量</th><th>未出数量</th><th title="合同单价，取单据单价">单价</th><th>结算金额</th></tr></thead><tbody>';
let tq = 0, ta = 0, ts = 0, tm = 0;
rows.forEach(r => {
  const left = Number(r.qty) - Number(r.shippedQty);
  tq += Number(r.qty); ta += Number(r.actualQty); ts += Number(r.shippedQty); tm += amount(r);
  detail += '<tr><td>' + esc(r.date) + '</td><td class="left"><b>' + esc(r.no) + '</b></td><td class="left ck-ell" title="' + esc(r.party) + '">' + esc(r.party) + '</td><td class="left ck-ell" title="' + esc(specText(r)) + '">' + esc(specText(r)) + '</td><td class="num">' + qty(r.qty) + '</td><td class="num">' + qty(r.actualQty) + '</td><td class="num">' + qty(r.shippedQty) + '</td><td class="num">' + qty(left) + '</td><td class="num">' + money(r.price) + '</td><td class="num"><b>¥' + money(amount(r)) + '</b></td></tr>';
});
detail += '</tbody><tfoot><tr><td colspan="4">合计</td><td class="num">' + qty(tq) + '</td><td class="num">' + qty(ta) + '</td><td class="num">' + qty(ts) + '</td><td class="num">' + qty(tq - ts) + '</td><td></td><td class="num">¥' + money(tm) + '</td></tr></tfoot></table>';

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>合同履约项目明细测试数据预览 · 20261209b</title>
  <link rel="stylesheet" href="css/style.css?v=20261206e">
  <link rel="stylesheet" href="css/enterprise.css?v=20261209b">
  <style>
    body{background:#f3f6f4}
    .preview-page{max-width:1280px;margin:24px auto;padding:0 20px 40px}
    .preview-banner{background:#0e261e;color:#fff;border-radius:10px;padding:18px 22px;margin-bottom:16px}
    .preview-banner h1{margin:0 0 6px;font-size:20px;color:#fff}
    .preview-banner p{margin:0;font-size:13px;color:#d9e8df}
    .preview-card{padding:18px}
    .preview-title{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 10px;font-size:14px;font-weight:600;color:var(--green-900)}
    .preview-summary{min-width:1380px;width:100%;border-collapse:collapse}
    .preview-section{margin-bottom:18px}
    .preview-note{font-size:12.5px;color:#56616e;line-height:1.7;margin:8px 0 0}
  </style>
</head>
<body>
  <div class="preview-page">
    <header class="preview-banner">
      <h1>合同履约项目明细 · 测试数据预览</h1>
      <p>版本 20261209b；测试数据仅用于确认字段、格式、固定列、横向滚动与统一版式效果，不代表真实业务数据。</p>
    </header>
    <section class="card preview-card">
      <div class="preview-section">
        <div class="preview-title"><span>合同履约汇总（原功能保持不变）</span><span class="count-info">共 ${rows.length} 个合同</span></div>
        <div class="tbl-wrap">${summary}</div>
      </div>
      <div class="preview-section">
        <div class="detail-section-title">
          <span>项目明细</span>
          <span class="count-info">共 ${rows.length} 条明细</span>
          <span class="detail-hint">前 3 列固定，横向滑动查看其余字段；字段口径与采购/销售明细一致。</span>
        </div>
        <div class="tbl-wrap contract-detail-wrap">${detail}</div>
        <p class="preview-note">验收提示：拖动明细区域底部横向滚动条时，日期、合同编号、客户三列保持原位；结算吨位、已出数量、未出数量、单价、结算金额随内容横向移动。</p>
      </div>
    </section>
  </div>
</body>
</html>`;

fs.writeFileSync(OUT, html, 'utf8');
console.log('WROTE ' + OUT);
console.log('ROWS ' + rows.length);
