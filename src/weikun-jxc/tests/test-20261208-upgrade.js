/* 20261208 升级专项测试：上传能力、编号口径、排版、数据完整性。
   只读校验源码与样式，不启动服务、不写业务数据。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  PASS ' + msg); }
  else { fail++; console.log('  FAIL ' + msg); }
}
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

console.log('== 20261208 升级专项 ==');
const app = read('js/app.js');
const ui = read('js/ui-kit.js');
const dp = read('doc-parse.js');
const css = read('css/enterprise.css');
const html = read('index.html');
const helper = read('ocr/raw_image_to_png.py');

console.log('-- 1. 上传能力 --');
ok(/rawImageToPng\s*\(/.test(dp), '位图转 PNG 函数存在');
ok(dp.split('\n').some(function (line) {
  return line.includes('FlateDecode/.test(st.dict)') && line.includes('Subtype') && line.includes('Image/.test(st.dict)');
}), 'FlateDecode 图像流被识别');
ok(/\/Width\\s\+\(\\d\+\)/.test(dp) && /\/Height\\s\+\(\\d\+\)/.test(dp), '解析图像宽高');
ok(/DeviceRGB/.test(dp) && /DeviceGray/.test(dp), '支持 RGB 与灰度位图');
ok(/截屏型 PDF 已通过 ' \+ engine \+ ' 识别/.test(dp) && /云端中文 OCR/.test(dp), '截屏 OCR 成功提示区分本机与云端引擎');
ok(/images\.sort\(function \(a, b\) \{ return b\.buf\.length - a\.buf\.length; \}\)/.test(dp), '按实际图像大小排序');
ok(/frombytes\(mode, \(width, height\), data\[:need\]\)/.test(helper), 'PIL 位图转 PNG 实现存在');
ok(/\.png,\.jpg,\.jpeg,\.webp,\.bmp,\.gif/.test(html), 'HTML 接受图片格式');
ok(/pdf\|wps\|wpt\|doc\|docx\|xls\|xlsx\|xlsm\|et\|ett\|csv\|png\|jpg\|jpeg\|webp\|bmp\|gif/.test(app), 'JS 扩展名白名单含图片');
ok(/未识别出可带入的字段/.test(app), '上传失败提示改为可操作指引');

console.log('-- 2. 单据编号移除 --');
ok(!/单据编号/.test(app), 'app.js 无单据编号展示');
ok(!/label:\s*'单据编号'/.test(ui), 'ui-kit.js 无单据编号表单字段');
ok(!/id: 'f-no'/.test(ui), '表单 f-no 字段已移除');
ok(/no: id \? \(\(state\.data\.records\.find/.test(app), '编辑保存时保留历史 no 字段');
ok((app.match(/kvItem\('合同编号'/g) || []).length >= 1, '合同编号在详情中保留');
ok(/var rows = \[\['类型', '日期', '合同编号'/.test(app), 'CSV 导出以合同编号为核心');

console.log('-- 3. 排版与字体 --');
ok(/20261208 可读性与排版增强/.test(css), '排版增强层存在');
ok(/--font-sans:"Inter"/.test(css), '字体栈加入 Inter');
ok(/font-size:15px;line-height:1\.7/.test(css), '正文 15px / 行高 1.7');
ok(/font-size:13\.5px;font-weight:600;color:#fff/.test(css), '深绿表头统一白字，保证各窗口可读性');
ok(/text-align:center;white-space:nowrap/.test(css), '表头居中对齐');
ok(/vertical-align:middle;text-align:center/.test(css), '常规单元格居中对齐');
ok(/text-align:right;font-variant-numeric:tabular-nums/.test(css), '数字列保持等宽右对齐');
ok(/#1f5a80/.test(css), '主按钮色与参考版一致');
ok((css.match(/\{/g) || []).length === (css.match(/\}/g) || []).length, 'CSS 大括号平衡');

console.log('-- 4. 数据完整性 --');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/appdata.json'), 'utf8'));
let records = 0, withNo = 0, withContract = 0;
Object.keys(data).forEach(function (uid) {
  (data[uid].records || []).forEach(function (r) {
    records++;
    if (r.no) withNo++;
    if (r.contract) withContract++;
  });
});
ok(records > 0, '已录入数据存在（' + records + ' 笔）');
ok(withNo === records, '历史单据编号字段完整保留（' + withNo + '/' + records + '）');
ok(withContract > 0, '合同编号字段存在（' + withContract + ' 笔）');

console.log('-- 5. 云端 OCR 兜底 --');
const pkg = read('package.json');
ok(fs.existsSync(path.join(ROOT, 'ocr', 'ocr_tesseract.js')), '跨平台 OCR 助手存在');
ok(fs.existsSync(path.join(ROOT, 'ocr', 'lang', 'chi_sim.traineddata.gz')), '中文语言包随项目附带');
ok(/ocr_tesseract\.js/.test(dp), '解析链路接入跨平台 OCR 兜底');
ok(/function rawPixelsToPng\(/.test(dp), '位图转 PNG 改为纯 Node 实现');
ok(!/process\.platform !== 'win32'\) return null/.test(dp), '位图转换不再限定 Windows');
ok(/tesseract\.js/.test(pkg), 'OCR 依赖已在 package.json 声明');

console.log('结果: PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
