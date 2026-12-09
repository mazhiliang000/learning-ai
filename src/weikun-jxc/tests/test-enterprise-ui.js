/* 企业视觉层专项测试（20261206a）
   覆盖：品牌素材、任务栏、导航分组与图标、字体格式层、登录页版式、
        响应式断点，以及不破坏既有业务页面结构。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; }
  else { fail++; console.log('FAIL  ' + name); }
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css/enterprise.css'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const A = p => path.join(ROOT, p);
const has = p => fs.existsSync(A(p));

/* ---------- A. 品牌素材 ---------- */
ok(has('assets/brand/logo-mark.png'), '透明底 logo 图形存在');
ok(has('assets/brand/logo-tile.png'), '白底 logo 头像存在');
ok(has('assets/bg/login-road.jpg'), '登录页背景（远景公路）存在');
ok(has('assets/bg/hero-steel.jpg'), '看板主视觉背景（冶炼）存在');
ok(has('assets/bg/side-road.jpg'), '侧栏底纹背景存在');

const png = A('assets/brand/logo-tile.png');
const buf = fs.readFileSync(png);
ok(buf.length > 20000 && buf.slice(1, 4).toString() === 'PNG', 'logo 头像为有效 PNG 且体积合理');
const mark = fs.readFileSync(A('assets/brand/logo-mark.png'));
ok(mark.slice(25, 26).toString('latin1') === '\u0006' || mark.slice(0, 8).toString('hex').slice(24) === '06',
   'logo 图形带 alpha 通道（PNG-32）');

/* ---------- B. 页面引用 ---------- */
ok(/css\/style\.css\?v=20261206[abcde]/.test(html), '基础样式表版本号已升级');
ok(/css\/enterprise\.css\?v=202612(?:08[abcde]|09[abc])/.test(html), '企业视觉层已引入且带版本号');
ok(html.search(/style\.css\?v=20261206[abcde]/) < html.search(/enterprise\.css\?v=202612(?:08[abcde]|09[abc])/), '企业层在基础样式之后加载（覆盖生效）');
ok(/rel="icon"[^>]*assets\/brand\/logo-tile\.png/.test(html), '浏览器标签图标使用企业 logo');
ok(/<meta name="theme-color" content="#0e261e">/.test(html), '主题色与品牌深绿一致');
ok(/宁夏纬坤寰宸工贸有限公司/.test(html), '页面含企业主体全称');

/* ---------- C. 侧栏品牌区 ---------- */
ok(/class="brand-logo"><img src="assets\/brand\/logo-tile\.png"/.test(html), '品牌区使用 logo 头像（非文字占位）');
ok(/<h1>纬坤寰宸<\/h1>/.test(html), '品牌名称为企业简称');
ok(/class="brand-en">WEIKUN HUANCHEN</.test(html), '品牌区含英文标识');
ok(/宁夏纬坤寰宸工贸有限公司<\/p>/.test(html), '品牌区含企业工商全称');

/* ---------- D. 导航：分组、数量、图标唯一性 ---------- */
const NAV_PAGES = ['dash', 'products', 'clients', 'purchase', 'sales', 'inventory',
  'contractMake', 'weigh', 'contract', 'ledger', 'invoice', 'reports', 'profit', 'data'];
const navBlock = html.slice(html.indexOf('<nav class="nav"'), html.indexOf('</nav>'));
const pages = [...navBlock.matchAll(/data-page="([\w]+)"/g)].map(m => m[1]);
ok(pages.length === 14, '导航入口数量为 14（全部业务页面）');
ok(NAV_PAGES.every(p => pages.includes(p)), '每个业务页面都有导航入口');
ok(new Set(pages).size === pages.length, '导航入口无重复');

const groups = [...navBlock.matchAll(/<div class="nav-title">([^<]+)<\/div>/g)].map(m => m[1]);
ok(JSON.stringify(groups) === JSON.stringify(['经营概览', '业务管理', '合同物流', '财务核算', '经营分析', '系统管理']),
   '导航按企业业务链路分为 6 组');

const icos = [...navBlock.matchAll(/<span class="ico"><svg viewBox="0 0 24 24">([\s\S]*?)<\/svg><\/span>/g)].map(m => m[1]);
ok(icos.length === 14, '每个入口都使用内联矢量图标（无字形符号）');
ok(new Set(icos).size === 14, '14 个图标互不相同（修正原 ▣ / ▤ 重复）');
ok(!/class="ico">[▦▣▼▲◫▤◉✎⚖▥◈⚙]/.test(navBlock), '已移除原字符图标');
ok(/data-group="业务管理"/.test(navBlock) && /data-group="系统管理"/.test(navBlock), '导航项带业务分组属性（供面包屑使用）');

/* ---------- E. 任务栏与面包屑 ---------- */
ok(/id="pageCrumb"/.test(html), '任务栏含面包屑容器');
ok(/class="ew-crumb-home">纬坤寰宸进销平台/.test(html), '面包屑首级为平台名');
ok(/<main class="main">/.test(html), '主区结构保持不变');
ok(/id="pageTitle"/.test(html) && /id="pageSub"/.test(html), '页面标题与副标题挂载点保留');

/* ---------- F. 看板主视觉 ---------- */
const dashIdx = html.indexOf('id="page-dash"');
ok(dashIdx > 0 && html.indexOf('class="ew-hero"', dashIdx) > dashIdx, '看板页含主视觉横幅');
ok(/千度淬炼　方成其钢/.test(html), '主视觉文案与品牌海报一致');
ok(/FERROALLOY &amp; CARBON ADDITIVE/.test(html), '主视觉含英文业务线标语');
ok(/id="heroToday"/.test(html), '主视觉含日期占位（由脚本填充）');

/* ---------- G. 登录页版式 ---------- */
ok(/class="ew-login-media"/.test(html), '登录页含左侧品牌视觉区');
ok(/class="ew-login-panel"/.test(html), '登录页含右侧登录表单区');
ok(/路虽远　行则将至/.test(html), '登录页使用企业精神标语');
ok(/TRADE　\|　LOGISTICS　\|　HEDGING/.test(html), '登录页含供应链英文副标');
ok(!/🔑|📱/.test(html), '登录标签已去除表情符号（企业口径）');
['loginAccount', 'loginPassword', 'tabAccount', 'tabPhone', 'tabWb', 'btnTrial', 'loginPublishedLink', 'loginLocalHint']
  .forEach(id => ok(html.includes('id="' + id + '"'), '登录功能入口保留：' + id));

/* ---------- H. 样式层要点 ---------- */
ok(/--wk-side-w:248px/.test(css), '侧栏宽度变量已定义');
ok(/--wk-gold:#c9a45c/.test(css), '辅色（品牌金）与海报一致');
ok(/\.brand-logo img\{[^}]*object-fit:cover/.test(css), '品牌头像按容器裁切不变形');
ok(/\.nav button \.ico svg\{[^}]*stroke:currentColor/.test(css), '导航图标随状态继承颜色');
ok(/\.user-badge \.ew-avatar/.test(css), '账号区展示 logo 头像');
ok(/\.ew-hero\{[\s\S]*?hero-steel\.jpg/.test(css), '主视觉引用冶炼背景图');
ok(/\.ew-login-media\{[\s\S]*?login-road\.jpg/.test(css), '登录左栏引用远景公路图');
ok(/\.sidebar::before\{[\s\S]*?hero-steel\.jpg/.test(css), '侧栏底部植入低透明度底纹');
ok(/@media\(max-height:880px\)/.test(css), '低分辨率屏幕有密度适配');
ok(/@media\(max-width:820px\)/.test(css), '移动端断点保留');

/* ---------- I. 脚本接线 ---------- */
ok(/function updateBreadcrumb\(page\)/.test(appJs), 'app.js 实现面包屑刷新');
ok(/updateBreadcrumb\(page\);/.test(appJs), '导航切换时刷新面包屑');
ok(/function updateHeroDate\(\)/.test(appJs) && /updateHeroDate\(\);/.test(appJs), '主视觉日期已接入初始化');
ok(/assets\/brand\/logo-tile\.png/.test(appJs), '账号徽标使用企业 logo 头像');
ok(!/querySelector\('#nav button\[data-page/.test(appJs), '面包屑不依赖单节点查询（兼容测试桩）');

/* ---------- J. 既有业务结构未破坏 ---------- */
['page-purchase', 'page-sales', 'page-inventory', 'page-reports', 'page-contractMake',
 'page-weigh', 'page-contract', 'page-invoice', 'page-profit', 'page-data', 'page-clients',
 'page-products', 'contractNewMask', 'templateManagerMask', 'detailMask', 'docFileInput']
  .forEach(id => ok(html.includes('id="' + id + '"'), '业务区块保留：' + id));
ok(/css\/style\.css\?v=20261206[abcde]/.test(html) && fs.existsSync(path.join(ROOT, 'css/style.css')), '基础样式表未被替换');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
