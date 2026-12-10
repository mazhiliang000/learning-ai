/* 生成 20261205e 测试版预览页（本地查看用，不发布）
 * 内容：变更清单 + 需方联动示意 + 采购单上传合同示意 + 真实 A4 合同预览（可打印核验页数） */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const sandbox = { window: {}, console };
sandbox.window = sandbox;
vm.createContext(sandbox);
['js/contract-template.js', 'js/contract-kit/export.js'].forEach(f => vm.runInContext(read(f), sandbox));
const K = sandbox.window.ContractKit;

/* 取出与生产完全一致的打印样式表 */
const src = read('js/contract-kit/export.js');
const m = /var PRINT_CSS = (\[[\s\S]*?\])\.join\(''\);/.exec(src);
if (!m) throw new Error('未找到 PRINT_CSS');
const PRINT_CSS = vm.runInNewContext(m[1]).join('');

/* 样例合同：与真实新增合同弹窗同一渲染函数 */
const v = {
  no: 'WKHC-SF-20261205-01', date: '2026-12-05',
  supplier: '宁夏纬坤寰宸工贸有限公司', party: '河南砚鑫供应链有限责任公司',
  place: '网签', product: '硅铁', spec: '硅粒', gran: '3-10',
  qty: 35, price: 6200, goods: '单价含运输，吨袋包装',
  bank: '中国银行安阳分行', bankno: '255912345678', taxno: '91410500MA9F00001A',
  address: '河南省安阳市殷都区', contact: '焦好运',
  prepayDate: '2026-12-08', deliverDate: '2026-12-20', transportParty: '供方'
};
const contractHtml = K.Export.contractHtml(v, { mark: false });
const a4Doc = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
  '<title>铁合金产品购销合同 · A4 预览</title><style>' + PRINT_CSS + '</style></head><body>' +
  contractHtml + '</body></html>';

const page = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>纬坤进销 · 20261205e 测试版预览</title>
<style>
:root{--g:#1b4332;--g2:#2d6a4f;--line:#dfe8e2;--ink:#1f2a24;--muted:#5b6e64;--bg:#f4f7f5}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font-family:"Microsoft YaHei","PingFang SC",sans-serif;line-height:1.7;font-size:14px}
.wrap{max-width:1080px;margin:0 auto;padding:28px 22px 60px}
h1{font-size:24px;color:var(--g);margin:0 0 6px}
.sub{color:var(--muted);font-size:13px;margin-bottom:22px}
.badge{display:inline-block;background:#fff3cd;color:#8a5a00;border:1px solid #f2d79b;border-radius:12px;padding:2px 11px;font-size:12px;font-weight:600;margin-left:8px}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin-bottom:18px;box-shadow:0 2px 10px rgba(30,70,45,.04)}
h2{font-size:16px;color:var(--g2);margin:0 0 12px;padding-bottom:8px;border-bottom:1px dashed var(--line)}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
th{background:#f1f8f4;color:var(--g);font-weight:700;width:22%}
td.old{color:#8a5a00;background:#fffaf0}
td.new{color:#1b5e3a;background:#f4fbf6}
ul{margin:6px 0 0 18px;padding:0}li{margin:4px 0}
.demo{background:#fbfdfb;border:1px solid var(--line);border-radius:8px;padding:14px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.fld{display:flex;flex-direction:column;gap:3px;margin-bottom:9px}
.fld label{font-size:12px;color:var(--muted)}
.fld .box{border:1px solid var(--line);border-radius:7px;padding:7px 10px;background:#fff;font-size:13px;min-height:33px}
.fld .box.ro{background:#f4f6f4;color:#2d6a4f;font-weight:600}
.fld .box.file{border-style:dashed;border-color:var(--g2);color:var(--g2)}
.hint{font-size:11.5px;color:var(--muted);margin-top:4px}
.a4bar{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap}
button{border:0;border-radius:7px;background:var(--g2);color:#fff;padding:8px 16px;font-size:13px;font-family:inherit;cursor:pointer}
button:hover{background:var(--g)}
#a4{width:100%;height:1080px;border:1px solid var(--line);border-radius:6px;background:#fff}
.note{font-size:12.5px;color:var(--muted);margin-top:10px;line-height:1.8}
.ok{color:#1b5e3a;font-weight:600}
@media(max-width:760px){.grid2{grid-template-columns:1fr}th{width:auto}}
</style>
</head>
<body>
<div class="wrap">
  <h1>纬坤进销 · 20261205e 测试版预览 <span class="badge">仅本地测试 · 未发布上线</span></h1>
  <div class="sub">生成时间：2026-12-05 ｜ 访问地址：<b>http://localhost:8080/</b> ｜ 本页用于确认变更点与 A4 合同版式，确认后再发布</div>

  <div class="card">
    <h2>一、本次变更点（6 项）</h2>
    <table>
      <tr><th>项目</th><th>调整前</th><th>调整后</th></tr>
      <tr><td>我方身份</td><td class="old">新增合同弹窗含「我方身份」下拉（供方 / 需方），驱动字段与账户换位</td><td class="new">整项移除；供方固定为宁夏纬坤寰宸工贸有限公司且只读，需方为客户，账户字段统一表示需方账户</td></tr>
      <tr><td>运输提供方</td><td class="old">供方 / 需方 / 需方或供方（三种口径）</td><td class="new">只保留「供方」「需方」二选一，默认供方；条款四文本不变</td></tr>
      <tr><td>需方资料联动</td><td class="old">仅点击下拉候选时才带入，手输完整名称不带入</td><td class="new">点选候选 <b>或</b> 手动输入完整客户名称，失焦即按名称精确匹配客户档案，自动带入开户行 / 账号 / 税号 / 地址 / 联系人，并即时刷新 A4 预览</td></tr>
      <tr><td>简易录入</td><td class="old">合同页工具栏有「简易录入」按钮与独立弹窗，只登记关键字段</td><td class="new">按钮、弹窗 DOM、配套 JS 逻辑与表单配置全部移除；合同统一走「＋ 新增合同」或「上传合同」</td></tr>
      <tr><td>合同 A4 排版</td><td class="old">10.5pt 正文 / 条款 9.5pt·行高 1.9 / 页边距 14mm，长条款容易溢出到第 2 页</td><td class="new">宋体正文＋无衬线数字、细线标题层级、条款 8.5pt·行高 1.5、页边距 10mm / 12mm；屏幕预览与打印同口径，目标一张 A4。磅单版式完全隔离不受影响</td></tr>
      <tr><td>采购单上传合同</td><td class="old">无此入口，只能手填或选择已登记合同</td><td class="new">新增采购单表单增加「上传合同（自动带入字段）」，解析 PDF / WPS / DOC / DOCX 后代入合同编号、往来单位、产品名称、规格、粒度、合同吨位、单价；<b>实际吨位仍由手动输入</b>，其余业务字段一律不覆盖</td></tr>
    </table>
  </div>

  <div class="card">
    <h2>二、需方资料联动示意</h2>
    <div class="demo grid2">
      <div>
        <div class="fld"><label>供方（固定只读）</label><div class="box ro">宁夏纬坤寰宸工贸有限公司</div></div>
        <div class="fld"><label>需方（输入或选择客户名称）</label><div class="box">河南砚鑫供应链有限责任公司</div><div class="hint">供应商 · 焦好运 · 16692256659（客户档案候选）</div></div>
        <div class="fld"><label>运输提供方（只保留二选一）</label><div class="box">供方 ▾</div></div>
      </div>
      <div>
        <div class="fld"><label>需方开户行</label><div class="box">中国银行安阳分行</div></div>
        <div class="fld"><label>需方账号</label><div class="box">255912345678</div></div>
        <div class="fld"><label>需方税号 / 地址 / 联系人</label><div class="box">91410500MA9F00001A · 河南省安阳市殷都区 · 焦好运</div></div>
      </div>
    </div>
    <div class="note"><span class="ok">说明：</span>手动输入完整名称后失焦（change）即精确匹配客户档案并带入；未匹配到档案时不会覆盖已填内容。该项已由 <code>tests/test-ui7-contract.js</code> 端到端验证 32 项。</div>
  </div>

  <div class="card">
    <h2>三、新增采购单：上传合同 → 代入字段示意</h2>
    <div class="demo grid2">
      <div>
        <div class="fld"><label>业务类型</label><div class="box">采购</div></div>
        <div class="fld"><label>上传合同（采购单专用）</label><div class="box file">📄 选择文件　支持 PDF / WPS / DOC / DOCX</div><div class="hint">销售单自动隐藏该项；打开表单时重置提示</div></div>
        <div class="fld"><label>合同编号（自动带入，可手改）</label><div class="box">HNYX-NXWK20261205-01</div></div>
        <div class="fld"><label>往来单位</label><div class="box">河南砚鑫供应链有限责任公司</div></div>
      </div>
      <div>
        <div class="fld"><label>产品名称 / 规格 / 粒度</label><div class="box">硅铁 · 硅粒 · 3-10</div><div class="hint">旧口径「硅粒」按白名单归入硅铁，原规格迁到粒度</div></div>
        <div class="fld"><label>合同吨位 / 单价</label><div class="box">35 吨 · ¥5,450.00 / 吨</div></div>
        <div class="fld"><label>实际吨位（手动输入）</label><div class="box">留空或由用户填写</div><div class="hint">解析结果绝不写入此字段，结算口径按用户手动录入</div></div>
      </div>
    </div>
  </div>

  <div class="card">
    <h2>四、新版合同 A4 预览（可调打印预览核验页数）</h2>
    <div class="a4bar">
      <div class="note" style="margin:0">下方为 <b>生产环境同一渲染函数</b> 输出的合同，套用与「另存为 PDF」完全一致的打印样式。</div>
      <button onclick="document.getElementById('a4').contentWindow.focus();document.getElementById('a4').contentWindow.print()">打印 / 另存为 PDF</button>
    </div>
    <iframe id="a4" title="合同 A4 预览"></iframe>
    <div class="note"><span class="ok">单页估算：</span>条款去空白共 1662 字，按 A4 版心 186mm / 8.5pt 约 61 字每行 ≈ 28 行；连同抬头、货表、账户与签署区约 685pt，小于 10mm 页边距下可用高度约 785pt，理论上可收进一张 A4。当前环境无浏览器内核，最终页数请在打印预览中确认。</div>
  </div>

  <div class="card">
    <h2>五、验证与交付状态</h2>
    <ul>
      <li>全量回归：16 套测试 / 830 项断言全部通过，0 失败（新增 <code>tests/test-ui7-contract.js</code>，重写 <code>test-contract-make.js</code> 等 5 套断言）。</li>
      <li>本地开发服务 8080 端口复用中（PID 5408），静态资源实时读盘，版本号已升 <code>?v=20261205e</code>。</li>
      <li>线上应用、资料库、库房、D 盘归档<b>均未改动</b>；等待确认后再发布与同步。</li>
    </ul>
  </div>
</div>
<script>
document.getElementById('a4').srcdoc = ${JSON.stringify(a4Doc)};
</script>
</body>
</html>
`;

const out = path.join(root, '测试数据_合同与采购单改动预览_20261205e.html');
fs.writeFileSync(out, page, 'utf8');
console.log('已生成:', out, fs.statSync(out).size, 'bytes');
