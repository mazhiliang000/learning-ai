/* 20261209g 合同履约「单列表」专项：
   一个合同一行，行内直接看发货状态；行首按钮就地展开该合同的订单明细，
   展开区嵌在同一张表内，列表容器高度固定，面板位置不跳动。
   同时校验侧栏字号放大与主数据区紧凑化的关键变量。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const html = read('index.html');
const js = read('js/app.js');
const css = read('css/enterprise.css');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  PASS  ' + msg); }
  else { fail++; console.log('  FAIL  ' + msg); }
}

console.log('== 20261209g 合同履约单列表与版式专项 ==');

/* ---------- A. 结构：只有一个列表 ---------- */
ok(/<div class="tbl-wrap contract-list-wrap" id="tbl-contract"><\/div>/.test(html), '合同履约只有一个列表容器');
ok(!/id="tbl-contract-detail"/.test(html), '已移除独立的项目明细表容器');
ok(!/detail-section-title/.test(html), '已移除「项目明细」分隔标题');
ok(/toggleAllContractRows\(true\)/.test(html) && /toggleAllContractRows\(false\)/.test(html), '提供展开全部 / 收起全部入口');
ok(/contract-merge-wrap/.test(html), '列表仍位于原合并卡片内（位置不变）');

/* ---------- B. 表头：一个列表看全发货状态与收付款 ---------- */
const headMatch = js.match(/<th class="ct-exp-col">明细<\/th><th>([\s\S]*?)<\/tr><\/thead>/);
ok(!!headMatch, '存在单表头定义');
if (headMatch) {
  const heads = headMatch[1].match(/<th>([^<]+)<\/th>/g).map((s) => s.replace(/<\/?th>/g, ''));
  ok(heads.join('|') === '类型|往来单位|合同金额|发货状态|已付 / 未付|开票',
    '明细列之后的 6 列为：' + heads.join(' / '));
  ok(/已付\/未付/.test(js) && /ct-unpaid/.test(js), '收付款列以「已付/未付」金额形式展示');
  ok(/var unPaid = m\.amount - m\.paid;/.test(js), '未付金额 = 合同金额 − 已付金额（仅展示，不回写数据）');
  ok(heads.includes('发货状态'), '表头包含「发货状态」');
}
ok(/ct-ship/.test(js) && /已出 /.test(js) === false, '发货状态由进度条 + 已出/总量文本构成');
ok(/未出 /.test(js), '发货状态内显示未出吨位');
ok(/pcell-money/.test(js), '收付款 / 开票为金额 + 进度 + 百分比同格');

/* ---------- C. 展开：嵌在同一张表内 ---------- */
ok(/ct-sub/.test(js), '存在就地展开的明细行');
ok(/colspan="8"/.test(js), '展开行跨满 8 列（含明细列）');
ok(/ct-sub-tbl/.test(js), '展开内容使用内嵌明细表');
ok(/toggleContractRow/.test(js) && /function toggleContractRow/.test(js), '存在行级展开函数');
ok(/window\.toggleContractRow = toggleContractRow/.test(js) && /window\.toggleAllContractRows = toggleAllContractRows/.test(js), '展开函数已暴露给页面');
ok(/hidden/.test(js) && /ctOpen\[it\.no\] = open/.test(js), '展开状态按合同编号记忆，筛选后保持');
ok(/aria-expanded/.test(js), '展开按钮带无障碍状态');
ok(/ctSubTable\(/.test(js) && /<th>日期<\/th><th>产品 \/ 规格 \/ 粒度<\/th>/.test(js), '明细表列包含日期与产品规格粒度');

/* ---------- D. 版式：高度固定、行高统一 ---------- */
ok(/--wk-row-h:42px/.test(css), '数据行高统一为 42px');
ok(/--wk-cell-x:12px/.test(css) && /--wk-cell-y:10px/.test(css), '单元格内边距统一为 10×12');
ok(/\.contract-list-wrap\{[\s\S]*?max-height:calc\(var\(--wk-row-h\) \* 11 \+ 2px\)/.test(css), '列表容器高度固定，内容内部滚动');
ok(/\.ct-table thead th\{height:42px/.test(css), '表头与数据行同为 42px');
ok(/\.ct-table\{min-width:1104px/.test(css), '单列表在 1440 宽下可完整呈现');
ok(/\.ct-sub\[hidden\]\{display:none\}/.test(css), '收起时明细行不占位');

/* ---------- E. 侧栏放大 + 主数据区紧凑 ---------- */
ok(/\.nav button\{font-size:14px;height:36px/.test(css), '侧栏导航字号放大到 14px');
ok(/\.nav-title\{font-size:11\.5px/.test(css), '侧栏分组标题字号 11.5px');
ok(/\.brand h1\{font-size:16px/.test(css), '侧栏品牌字号 16px');
ok(/\.btn\{height:var\(--wk-ctl-h\);padding:0 13px;font-size:13px/.test(css), '按钮统一 32px 高度');
ok(/\.tbl-wrap td\{font-size:14px;padding:10px 12px\}/.test(css), '表格正文 14px、内边距 10×12');
ok(/\.card\{padding:16px 18px\}/.test(css), '卡片内边距收紧到 16×18');

/* ---------- F. 窄屏 ---------- */
ok(/\.ct-sub-in\{position:sticky;left:0;width:calc\(100vw - 30px\)/.test(css), '窄屏明细贴视口并限宽');
ok(/overflow-x:auto/.test(css), '窄屏明细可自身横向滑动');

console.log('RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
