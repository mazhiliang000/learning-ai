/* 跨平台中文 OCR 助手。
   从 stdin 读取图像字节（JPEG / PNG），stdout 输出识别文本。
   与 Windows 内置 OCR 并行存在：云端运行时没有 Windows WinRT，因此走这一通道。
   语言包随项目放在 ocr/lang/chi_sim.traineddata.gz，运行时不依赖外网。 */
'use strict';

const path = require('path');

const chunks = [];
process.stdin.on('data', function (c) { chunks.push(c); });
process.stdin.on('end', async function () {
  try {
    const createWorker = require('tesseract.js').createWorker;
    const worker = await createWorker('chi_sim', 1, {
      langPath: path.join(__dirname, 'lang'),
      gzip: true,
      logger: function () {}
    });
    let text = '';
    try {
      const result = await worker.recognize(Buffer.concat(chunks));
      text = String((result && result.data && result.data.text) || '');
    } finally {
      await worker.terminate();
    }
    process.stdout.write(text.replace(/\u0000/g, ''));
  } catch (e) {
    process.stderr.write(String((e && e.message) || e));
    process.exitCode = 1;
  }
});
