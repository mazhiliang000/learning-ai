/* 20261205f 专项：上传格式（PDF / Word / Excel，WPS 兼容）+ Excel 合同解析 + 全局字体精修 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) pass++;
  else { fail++; console.log('FAIL  ' + name); }
}

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const uiKit = fs.readFileSync(path.join(ROOT, 'js/ui-kit.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
const dp = require('../doc-parse.js');

const ACCEPT = '.pdf,.doc,.docx,.wps,.wpt,.xls,.xlsx,.xlsm,.et,.ett,.csv,.png,.jpg,.jpeg,.webp,.bmp,.gif';

console.log('=== A. 文件选择器格式 ===');
const accepts = (html.match(/accept="([^"]*)"/g) || []);
ok(accepts.filter(x => x.indexOf('.pdf,.doc,.docx') >= 0).length >= 3, '三处上传入口均支持 PDF / Word / Excel');
ok(html.indexOf('id="cm-upload-file" accept="' + ACCEPT + '"') >= 0, '合同制作页上传入口格式完整');
ok(html.indexOf('id="nc-attach" accept="' + ACCEPT + '"') >= 0, '新增合同原件入口格式完整');
ok(html.indexOf('id="docFileInput" accept="' + ACCEPT + '"') >= 0, '发票上传入口格式完整');
ok(uiKit.indexOf("accept: '" + ACCEPT + "'") >= 0, '采购单上传控件同步格式');
ok(/xls\|xlsx\|xlsm\|et\|ett\|csv/.test(appJs), '前端白名单含 Excel / WPS 表格格式');
ok(/var DOC_EXT = \[[^\]]*'xlsx'[^\]]*'et'[^\]]*\]/.test(appJs), '发票 DOC_EXT 含 xlsx / et');
ok(html.indexOf('PDF / Word / Excel（WPS 兼容）') >= 0, '页面提示已说明 PDF / Word / Excel');

console.log('=== B. 服务端 Excel 解析 ===');
const xlsxBuf = fs.readFileSync(path.join(ROOT, 'assets/铁合金SF合同模板.xlsx'));
const xr = dp.parseDoc(xlsxBuf, '261119硅粉合同.xlsx');
ok(xr.format === 'xlsx', 'xlsx 走表格解析（format=xlsx，实际 ' + xr.format + '）');
ok(xr.chars > 200, 'xlsx 提取到正文（chars=' + xr.chars + '）');
ok(/产品名称/.test(xr.text) && /供方/.test(xr.text), '表格正文含合同要素标签');

const xf = dp.extractContractFields(xr.text);
ok(xf.fields.no && /^WKHC-/.test(xf.fields.no), 'Excel 合同识别出合同编号');
ok(xf.fields.supplier === '宁夏纬坤寰宸工贸有限公司', '供方识别为本公司（不再误取签字栏「需方」）');
ok(xf.fields.product === '硅铁', '表头+数据行识别出产品名称');
ok(xf.fields.spec === '袋装自然块', '表头+数据行识别出规格');
ok(!xf.fields.party || xf.fields.party !== '需方', '需方不会误填角色词');

console.log('=== C. 文本合同字段（数量 / 单价 / 需方） ===');
const txt = '铁合金产品购销合同\n'
  + '供方： 宁夏纬坤寰宸工贸有限公司 合同编号： WKHC-SF-20261119-03\n'
  + '需方： 河南砚鑫供应链有限责任公司 签订地点： 网签\n'
  + '产品名称 规格型号 数量（吨） 单价（元/吨）\n'
  + '硅铁 硅粉 35.5 6200\n'
  + '签订时间： 2026年11月19日';
const tf = dp.extractContractFields(txt).fields;
ok(tf.party === '河南砚鑫供应链有限责任公司', '需方名称正确');
ok(tf.qty === 35.5, '数量 35.5 吨');
ok(tf.price === 6200, '单价 6200 元/吨');
ok(tf.date === '2026-11-19', '签订日期归一为 2026-11-19');
ok(tf.product === '硅铁' && tf.spec === '硅粉', '旧口径「硅粉」落在规格');

console.log('=== D. 0 项提示可诊断 ===');
ok(/未识别出可带入的字段/.test(appJs), '无可提取文字时提示扫描件并给出替代方案');
ok(/未识别到合同字段/.test(appJs), '有文字但无字段时提示模板差异');
ok(/优先上传原文件|Word \/ Excel 原件识别率更高/.test(appJs) || /Word \/ Excel/.test(appJs), '引导优先上传 Word / Excel 原件');

console.log('=== E. 全局字体与格式 ===');
ok(/--font-sans:"PingFang SC","Microsoft YaHei UI"/.test(css), '字族优先苹方 / 微软雅黑');
ok(/--font-num:"SF Pro Display","Inter"/.test(css), '数字使用等宽数字字族');
ok(/\.tbl-wrap tbody tr:nth-child\(even\)\{background:#fbfdfb\}/.test(css), '表格斑马纹提升长表可读性');
ok(/\.tbl-wrap thead th\{background:linear-gradient/.test(css), '表头渐变统一视觉层级');
ok(/font-feature-settings:"kern" 1/.test(css), '开启字距调整与连字');
ok(/\.btn:focus-visible/.test(css), '按钮键盘焦点可见');
ok(/\.nc-paper \.contract-doc\{font-size:12px/.test(css), '合同纸张样式未被全局精修破坏');
ok(/\.nc-paper \.weigh-doc \.doc-title/.test(css), '磅单专用版式仍独立');

console.log('=== F. 版本号 ===');
ok(/\?v=20261206e/.test(html), '静态资源版本号 20261206e');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
