/* 解析线程隔离专项测试（20261206f）
   验证：OCR 解析不再阻塞主事件循环、异步与同步结果一致、同步回退开关有效。
   真实扫描件 OCR 冒烟默认跳过，设置 WK_OCR_SMOKE=1 且文件可访问时执行。 */
const fs = require('fs');
const path = require('path');
const dp = require('../doc-parse');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  PASS', l); } else { fail++; console.log('  FAIL', l); } };

const src = fs.readFileSync(path.join(__dirname, '../doc-parse.js'), 'utf8');
const srv = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

console.log('=== A. 静态结构 ===');
ok(/function parseDocAsync\s*\(/.test(src), '提供异步解析入口');
ok(src.includes("process.env.DOC_PARSE_SYNC === '1'"), '支持同步回退开关');
ok(src.includes("require('worker_threads').Worker"), '使用工作线程隔离 OCR');
ok(src.includes('parseDocAsync: parseDocAsync'), '异步入口已导出');
ok(src.includes('parseDoc: parseDoc,'), '同步解析入口保持不变（兼容既有测试）');
ok((srv.match(/await docParse\.parseDocAsync\(/g) || []).length === 2, '两个上传接口均改用异步解析');
ok(src.includes('timeout: 60000'), 'OCR 子进程自身仍保留超时兜底');

console.log('=== B. 行为一致性与事件循环 ===');
const sample = Buffer.from('普通文本内容用于兜底解析测试，长度需超过阈值才能识别');
const syncR = dp.parseDoc(sample, 'sample.txt');
let heartbeats = 0;
const hb = setInterval(function () { heartbeats++; }, 1);

dp.parseDocAsync(sample, 'sample.txt').then(function (asyncR) {
  clearInterval(hb);
  ok(asyncR.text === syncR.text, '异步结果与同步结果文本一致');
  ok(asyncR.chars === syncR.chars, '异步结果与同步结果字符数一致');
  ok(asyncR.format === syncR.format, '异步结果与同步结果格式一致');
  ok(heartbeats > 0, '解析期间主线程心跳未中断（事件循环未阻塞）');

  process.env.DOC_PARSE_SYNC = '1';
  return dp.parseDocAsync(sample, 'sample.txt').then(function (fallbackR) {
    delete process.env.DOC_PARSE_SYNC;
    ok(fallbackR.text === syncR.text, '强制同步回退结果一致');
    return smokeOcr();
  });
}).then(function () {
  console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
}).catch(function (e) {
  clearInterval(hb);
  ok(false, '异步解析异常：' + e.message);
  console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(1);
});

function smokeOcr() {
  const real = 'F:/办公/纬坤寰宸/采购企业/河南砚鑫供应链/261119（硅粉）/261119硅粉合同.pdf';
  if (process.env.WK_OCR_SMOKE !== '1' || !fs.existsSync(real)) {
    console.log('  SKIP 真实扫描件 OCR 冒烟（设置 WK_OCR_SMOKE=1 启用）');
    return Promise.resolve();
  }
  const buf = fs.readFileSync(real);
  const t0 = Date.now();
  let beat = 0;
  const tick = setInterval(function () { beat++; }, 20);
  return dp.parseDocAsync(buf, '261119硅粉合同.pdf').then(function (r) {
    clearInterval(tick);
    ok(r.chars > 0, 'OCR 冒烟：真实扫描件解析出文本');
    ok(beat > 0, 'OCR 期间主线程心跳未中断（事件循环未阻塞）');
    console.log('  INFO OCR chars=' + r.chars + ' elapsed=' + (Date.now() - t0) + 'ms beats=' + beat);
  });
}
