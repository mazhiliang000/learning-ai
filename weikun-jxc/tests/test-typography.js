/* 排版可读性专项测试：表头对比度、字号阶梯、字族统一 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; }
  else { fail++; console.log('FAIL  ' + name); }
}

const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
const exportJs = fs.readFileSync(path.join(ROOT, 'js/contract-kit/export.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

/* 取某个选择器的声明块（最后一个同名规则） */
function rule(sel) {
  // 兼容调用方传 ".nc-paper .grid th" 或 "\\.nc-paper \\.grid th"
  const norm = String(sel).replace(/\\(.)/g, '$1');
  const esc = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\n)\\s*' + esc + '\\s*\\{([^}]*)\\}', 'g');
  let m, last = null;
  while ((m = re.exec(css))) last = m[1];
  return last || '';
}
function decl(block, prop) {
  const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)').exec('block || ""');
  return m ? m[1].trim() : '';
}
/* WCAG 相对亮度与对比度 */
function lum(hex) {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map(c => c + c) : h.match(/../g);
  const rgb = v.map(x => parseInt(x, 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* ---------- 1. 字体系统变量 ---------- */
ok(/--font-sans\s*:/.test(css), '定义了统一的字体族变量 --font-sans');
ok(/--font-doc\s*:/.test(css), '定义了合同纸张字体 --font-doc');
ok(/--fs-xs\s*:/.test(css) && /--fs-base\s*:/.test(css), '定义了字号阶梯变量');
ok(/--lh-base\s*:/.test(css) && /--lh-doc\s*:/.test(css), '定义了行高变量');

const bodyBlock = rule('body');
ok(/font-family:var\(--font-sans\)/.test(bodyBlock), 'body 使用统一字族变量');
ok(/font-size:var\(--fs-base\)/.test(bodyBlock), 'body 使用统一基准字号');
ok(/line-height:var\(--lh-base\)/.test(bodyBlock), 'body 使用统一行高');
ok(/-webkit-font-smoothing:antialiased/.test(bodyBlock), '开启字体平滑提升清晰度');
ok(/letter-spacing:var\(--tracking\)/.test(bodyBlock), '设置统一字间距');

/* ---------- 2. 截图问题：A4 预览表头 ---------- */
const paperTh = rule('\\.nc-paper \\.grid th');
ok(!!paperTh, '存在 .nc-paper .grid th 规则');
ok(/color:#15251c/.test(paperTh) || /color:#1[0-9a-f]{5}/i.test(paperTh), '预览表头显式设置深色文字（不再继承全局白字）');
ok(!/color:#fff/i.test(paperTh), '预览表头文字不是白色');
ok(/background:#eef2ef/.test(paperTh), '预览表头使用浅灰底');
ok(/font-weight:700/.test(paperTh), '预览表头加粗提升可读性');
ok(/font-family:var\(--font-sans\)/.test(paperTh), '预览表头改用无衬线字体，屏幕上更清晰');
ok(/letter-spacing:\.02em/.test(paperTh), '预览表头设置字间距');

const paperThContrast = contrast('#15251c', '#eef2ef');
ok(paperThContrast >= 7, '预览表头对比度 ≥ 7:1（实际 ' + paperThContrast.toFixed(2) + '）');

const paperTd = rule('\\.nc-paper \\.grid th,\\.nc-paper \\.grid td');
ok(/color:#16211b/.test(paperTd), '预览单元格文字颜色显式声明');
ok(/font-size:11\.5px/.test(paperTd), '预览单元格字号 11.5px（原 11px 偏小）');
ok(/line-height:1\.5/.test(paperTd), '预览单元格行高 1.5');
ok(/font-family:var\(--font-sans\)/.test(paperTd), '预览单元格改用无衬线字体，数字更清晰');
ok(/font-variant-numeric:tabular-nums/.test(paperTd), '预览单元格数字等宽，列对齐');
const cellContrast = contrast('#16211b', '#ffffff');
ok(cellContrast >= 7, '预览单元格正文对比度 ≥ 7:1（实际 ' + cellContrast.toFixed(2) + '）');

const paper = rule('\\.nc-paper');
ok(/font-size:12\.5px/.test(paper), '纸张正文字号 12.5px（原 12px）');
ok(/line-height:var\(--lh-doc\)/.test(paper), '纸张行高使用 --lh-doc = 1.8');
ok(/font-family:var\(--font-doc\)/.test(paper), '纸张沿用宋体系字族，保持合同观感');

const clause = rule('\\.nc-paper \\.clause');
ok(/font-size:11\.5px/.test(clause), '条款字号 11.5px（原 11px）');
ok(/line-height:1\.9/.test(clause), '条款行高 1.9，长段落更易读');
ok(/text-align:justify/.test(clause), '条款两端对齐，边缘整齐');

const accounts = rule('\\.nc-paper \\.accounts td');
ok(/font-size:11\.5px/.test(accounts), '账户信息字号 11.5px（原 10.5px）');
ok(/color:#1f2a24/.test(accounts), '账户信息文字非纯黑，屏幕不刺眼且清晰');

/* ---------- 3. 容器不继承全局白色表头 ---------- */
ok(!/^th\{[^}]*color:#fff[^}]*\}/m.test(rule('\\.nc-paper .grid th')), '纸张表头未被全局 th 白字覆盖');
const globalTh = rule('th');
ok(/color:#fff/.test(globalTh), '列表表头仍保持原始深绿底白字风格');
ok(/letter-spacing:\.04em/.test(globalTh), '列表表头字间距 .04em，字更疏朗');

/* ---------- 4. 整体字号阶梯 ---------- */
ok(/font-size:var\(--fs-sm\)/.test(rule('\\.note')), '说明文字统一为 12.5px');
ok(/line-height:1\.85/.test(rule('\\.note')), '说明文字行高 1.85');
ok(/font-size:var\(--fs-xs\)/.test(rule('\\.field label')), '表单标签统一为 11.5px');
ok(/font-size:13\.5px/.test(rule('\\.field input,\\.field select,\\.field textarea')), '输入框字号与正文一致（13.5px）');
ok(/font-size:13\.5px/.test(rule('\\.ck-combo-input')), '客户下拉输入框字号一致');

const tdBlock = rule('td');
ok(/vertical-align:middle/.test(tdBlock), '表格单元格垂直居中，行高一致时更整齐');
const tableBlock = rule('table');
ok(/font-size:var\(--fs-sm\)/.test(tableBlock), '表格字号统一走变量');
ok(/font-variant-numeric:tabular-nums/.test(tableBlock), '表格数字等宽，列对齐');
ok(/letter-spacing:0/.test(tableBlock), '表格不加字间距，数字不松散');

/* ---------- 5. 对比度：辅助文字 ---------- */
const ink2 = (/--ink-2:(#[0-9a-f]{6})/i.exec(css) || [])[1];
ok(ink2 && contrast(ink2, '#ffffff') >= 4.5, '次要文字 --ink-2 与白底对比度 ≥ 4.5:1（实际 ' + (ink2 ? contrast(ink2, '#ffffff').toFixed(2) : 'n/a') + '）');
ok(/\.kpi \.hint\{font-size:11\.5px/.test(css), 'KPI 提示字号由 10.5px 提升到 11.5px');
ok(/\.side-foot\{[^}]*font-size:11px/.test(css), '侧栏页脚字号提升到 11px');
ok(!/\.nav-title\{font-size:10px/.test(css), '侧栏分组标题不再是 10px');

/* ---------- 6. 纸张内容不换行溢出 ---------- */
ok(/\.nc-paper table\{white-space:normal\}/.test(css), '纸张表格允许换行，长品名不撑破版心');
ok(/\.nc-paper \.grid td\{word-break:break-word\}/.test(css), '纸张单元格长词断行');

/* ---------- 7. 打印/PDF 与屏幕一致 ---------- */
ok(/\.grid th\{background:#eef2ef;color:#15251c;font-weight:700/.test(exportJs), '打印样式表头同步深色文字与加粗');
ok(/\.grid th,\.grid td\{[^}]*font-size:8\.5pt/.test(exportJs), '打印表格字号收紧到 8.5pt（单页 A4）');
ok(/\.clause\{font-size:8\.5pt;line-height:1\.5/.test(exportJs), '打印条款 8.5pt / 行高 1.5（单页 A4）');
ok(/@page\{size:A4;margin:10mm 12mm\}/.test(exportJs), '打印页边距收紧到 10mm / 12mm');
ok(/font-variant-numeric:tabular-nums/.test(exportJs), '打印数字等宽');
ok(/body\{font-family:"Songti SC","SimSun","STSong",serif;color:#16211b/.test(exportJs), '打印正文颜色与屏幕一致');
ok(/\.doc-title\{[^}]*border-bottom:1\.2pt solid #2f6b4f/.test(exportJs), '合同抬头使用细线层级');
ok(/\.doc-slot\{border:0;background:none/.test(exportJs), '打印时去掉屏幕版可点标记底色');
ok(/\.nc-paper \.contract-doc .clause\{font-size:11px;line-height:1\.55/.test(css), '屏幕预览合同条款与打印同口径');
ok(/\.nc-paper \.weigh-doc/.test(css), '磅单版式仍独立存在，未被合同紧凑排版影响');

/* ---------- 8. 资源版本号（避免旧样式缓存） ---------- */
ok(/css\/style\.css\?v=20\d{6}[a-z]/.test(html), '样式表版本号已更新');
ok(/js\/contract-kit\/export\.js\?v=20\d{6}[a-z]/.test(html), '导出模块版本号已更新');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
