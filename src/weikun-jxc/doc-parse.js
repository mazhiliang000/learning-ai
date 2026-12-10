/**
 * 合同文件文本解析
 * 支持：PDF（文本型含 ToUnicode CMap；图片型走 Windows 内置 OCR / 云端跨平台 OCR 兜底）、
 *       DOCX / OOXML 型 WPS、DOC / 二进制 WPS（OLE）
 * 返回 { text, chars, format, note }
 */
'use strict';

const zlib = require('zlib');
const path = require('path');
const fs = require('fs');
const cp = require('child_process');

const MAX_TEXT = 40000;
/* 最近一次 OCR 使用的引擎：windows（本机 WinRT）或 tesseract（跨平台云端）。 */
let lastOcrEngine = '';

function extOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

function cleanText(s) {
  return String(s || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function finish(text, format, note) {
  let t = cleanText(text);
  let truncated = false;
  if (t.length > MAX_TEXT) {
    t = t.slice(0, MAX_TEXT) + '\n…（内容过长，已截断）';
    truncated = true;
  }
  const base = note || '';
  const cutNote = '正文过长已截断，可能有内容遗漏，请对照原件核对';
  return {
    text: t,
    chars: t.replace(/\s/g, '').length,
    format: format,
    note: truncated ? (base ? base + '；' + cutNote : cutNote) : base,
    truncated: truncated
  };
}

/* 图片型 PDF 没有文本层；二进制图像流若被当成内容流，会解出大量乱码汉字/假名。
   用「非空白字符中汉字占比极低且拉丁扩展区字符很多」来判定。 */
function looksMoji(text) {
  const raw = String(text || '');
  const nonSpace = raw.replace(/\s/g, '').length;
  if (nonSpace < 40) return false;
  const han = (raw.match(/[\u4e00-\u9fff]/g) || []).length;
  const moji = (raw.match(/[\u00a1-\u00bf\u00c0-\u00ff]/g) || []).length;
  return han / nonSpace < 0.05 && moji > 8;
}

/* OCR 通道：优先 Windows 内置中文 OCR（本机），不可用时回退到随工程附带的
   跨平台 OCR 助手（云端）。两者都失败才返回空串，由调用方给出明确提示。 */
function ocrImage(buf) {
  lastOcrEngine = '';
  if (process.platform === 'win32' && process.env.WK_OCR_BACKEND !== 'tesseract') {
    const winHelper = path.join(__dirname, 'ocr', 'ocr_windows.py');
    if (fs.existsSync(winHelper)) {
      try {
        const env = Object.assign({}, process.env, {
          PYTHONPATH: path.join(__dirname, 'ocr', 'winrt_libs')
        });
        const r = cp.spawnSync(process.env.PYTHON || 'python', [winHelper], {
          input: buf, env: env, timeout: 60000, maxBuffer: 4 * 1024 * 1024,
          windowsHide: true
        });
        if (!r.error && r.status === 0) {
          const text = String(r.stdout || '').trim();
          if (text) { lastOcrEngine = 'windows'; return text; }
        }
      } catch (e) { /* 继续走跨平台通道 */ }
    }
  }
  const crossHelper = path.join(__dirname, 'ocr', 'ocr_tesseract.js');
  if (!fs.existsSync(crossHelper)) return '';
  try {
    const r = cp.spawnSync(process.execPath, [crossHelper], {
      input: buf, timeout: 120000, maxBuffer: 4 * 1024 * 1024, windowsHide: true
    });
    if (r.error || r.status !== 0) return '';
    const text = String(r.stdout || '').trim();
    if (text) lastOcrEngine = 'tesseract';
    return text;
  } catch (e) { return ''; }
}

/* 截图型 PDF 的整页位图多为 FlateDecode 裸像素；转成 PNG 后才能交给 OCR。
   使用纯 Node 实现 PNG 编码，云端不依赖 Python / PIL。 */
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  let crc = 0xffffffff;
  for (let i = 0; i < body.length; i++) {
    crc ^= body[i];
    for (let k = 0; k < 8; k++) crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
  }
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([len, body, crcBuf]);
}

function rawPixelsToPng(raw, width, height, channels) {
  if (!width || !height || (channels !== 3 && channels !== 1)) return null;
  if (raw.length < width * height * channels) return null;
  const stride = width * channels;
  const scan = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.copy(scan, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 3 ? 2 : 0;
  const idat = zlib.deflateSync(scan, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function rawImageToPng(buf, width, height, channels) {
  return rawPixelsToPng(buf, width, height, channels);
}

function tryInflate(buf) {
  const opts = [{}, { finishFlush: zlib.constants.Z_SYNC_FLUSH }];
  for (const o of opts) {
    try { return zlib.inflateSync(buf, o); } catch (e) { /* next */ }
    try { return zlib.inflateRawSync(buf, o); } catch (e) { /* next */ }
  }
  return null;
}

/* PDF 内容流常用 ASCII85Decode + FlateDecode 串联（如 reportlab 生成的合同）。
   不解码时 inflate 会失败，整份 PDF 被误判为「扫描件」。 */
function ascii85Decode(buf) {
  const s = buf.toString('latin1').replace(/\s+/g, '').replace(/^<~/, '');
  const end = s.indexOf('~>');
  const body = end >= 0 ? s.slice(0, end) : s;
  const out = [];
  let g = [];
  function flush(last) {
    if (!g.length) return;
    const pad = last ? 5 - g.length : 0;
    while (g.length < 5) g.push(84);
    let v = 0;
    for (const d of g) v = v * 85 + d;
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    for (let i = 0; i < 4 - pad; i++) out.push(bytes[i]);
    g = [];
  }
  for (const ch of body) {
    if (ch === 'z' && !g.length) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0);
    if (c < 33 || c > 117) continue;
    g.push(c - 33);
    if (g.length === 5) flush(false);
  }
  flush(true);
  return out.length ? Buffer.from(out) : null;
}

/* ============================ PDF ============================ */

function readLiteralString(src, start) {
  // start 指向 '('
  let i = start + 1, depth = 1, out = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1];
      const map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
      if (n in map) { out += map[n]; i += 2; continue; }
      if (n === '\n') { i += 2; continue; }
      if (n === '\r') { i += 3; continue; }
      if (/[0-7]/.test(n)) {
        let oct = '';
        let j = i + 1;
        while (j < src.length && oct.length < 3 && /[0-7]/.test(src[j])) { oct += src[j]; j++; }
        out += String.fromCharCode(parseInt(oct, 8) & 0xff);
        i = j; continue;
      }
      out += n === undefined ? '' : n; i += 2; continue;
    }
    if (c === '(') { depth++; out += c; i++; continue; }
    if (c === ')') { depth--; if (!depth) return { raw: out, end: i + 1 }; out += c; i++; continue; }
    out += c; i++;
  }
  return { raw: out, end: i };
}

function hexToBytes(hex) {
  let h = String(hex).replace(/[^0-9A-Fa-f]/g, '');
  if (h.length % 2) h += '0';
  const b = Buffer.alloc(h.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16);
  return b;
}

function bytesToHex(buf) {
  let s = '';
  for (let i = 0; i < buf.length; i++) s += (buf[i] < 16 ? '0' : '') + buf[i].toString(16);
  return s.toUpperCase();
}

/** 解析 ToUnicode CMap，返回 { hexKey: 文本 } */
function parseCMap(txt, map) {
  map = map || {};
  const hexToStr = function (h) {
    let b = hexToBytes(h);
    if (!b.length) return '';
    if (b.length >= 2) {
      if (b.length % 2) b = Buffer.concat([b, Buffer.from([0])]);
      return b.swap16().toString('utf16le');
    }
    return String.fromCharCode(b[0]);
  };
  // beginbfchar
  const charBlocks = txt.match(/beginbfchar([\s\S]*?)endbfchar/g) || [];
  charBlocks.forEach(function (blk) {
    const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g;
    let m;
    while ((m = re.exec(blk))) {
      const key = m[1].toUpperCase();
      map[key] = hexToStr(m[2]);
    }
  });
  // beginbfrange
  const rangeBlocks = txt.match(/beginbfrange([\s\S]*?)endbfrange/g) || [];
  rangeBlocks.forEach(function (blk) {
    const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<([0-9A-Fa-f]*)>|\[([\s\S]*?)\])/g;
    let m;
    while ((m = re.exec(blk))) {
      const lo = parseInt(m[1], 16), hi = parseInt(m[2], 16);
      const width = m[1].length;
      if (!(hi >= lo) || hi - lo > 65535) continue;
      if (m[4] !== undefined) {
        let dst = hexToBytes(m[4]);
        if (!dst.length) continue;
        if (dst.length === 1) dst = Buffer.concat([dst, Buffer.from([0])]);
        const base = dst.readUInt16BE(0);
        for (let code = lo; code <= hi; code++) {
          const d = Buffer.alloc(dst.length);
          d.writeUInt16BE((base + (code - lo)) & 0xffff, 0);
          map[code.toString(16).toUpperCase().padStart(width, '0')] = d.swap16().toString('utf16le');
        }
      } else if (m[5] !== undefined) {
        const items = m[5].match(/<([0-9A-Fa-f]*)>/g) || [];
        items.forEach(function (it, idx) {
          const code = lo + idx;
          if (code > hi) return;
          const h = it.replace(/[<>]/g, '');
          map[code.toString(16).toUpperCase().padStart(width, '0')] = hexToStr(h);
        });
      }
    }
  });
  return map;
}

function decodeBytesCmap(buf, cmap) {
  if (!buf.length) return '';
  const hasMap = Object.keys(cmap).length > 0;
  if (hasMap) {
    // 先尝试 2 字节 CID
    if (buf.length % 2 === 0) {
      let s = '', hit = 0, total = 0;
      for (let i = 0; i < buf.length; i += 2) {
        total++;
        const key = buf.slice(i, i + 2).toString('hex').toUpperCase();
        const alt = parseInt(key, 16).toString(16).toUpperCase();
        const v = cmap[key] !== undefined ? cmap[key] : cmap[alt];
        if (v !== undefined) { s += v; hit++; } else { s += '\ufffd'; }
      }
      if (hit && hit / total > 0.5) return s;
    }
    let s = '', hit = 0;
    for (let i = 0; i < buf.length; i++) {
      const key = buf[i].toString(16).toUpperCase().padStart(2, '0');
      if (cmap[key] !== undefined) { s += cmap[key]; hit++; } else { s += String.fromCharCode(buf[i]); }
    }
    if (hit) return s;
  }
  // 无 CMap：尝试 UTF-16BE
  if (buf.length >= 2 && buf.length % 2 === 0) {
    let cjk = 0;
    for (let i = 0; i < buf.length; i += 2) {
      const cp = (buf[i] << 8) | buf[i + 1];
      if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3000 && cp <= 0x303f)) cjk++;
    }
    if (cjk > 0) return buf.swap16().toString('utf16le');
  }
  return buf.toString('latin1');
}

function extractPdfText(content, cmap) {
  let out = '';
  let i = 0;
  const n = content.length;
  let pending = [];
  let busy = false;
  const flush = function (nl) {
    if (pending.length) {
      pending.forEach(function (b) { out += decodeBytesCmap(b, cmap); });
      pending = [];
    }
    if (nl) out += '\n';
  };
  while (i < n) {
    const c = content[i];
    if (c === '(') {
      const r = readLiteralString(content, i);
      pending.push(Buffer.from(r.raw, 'latin1'));
      i = r.end;
      continue;
    }
    if (c === '<' && content[i + 1] !== '<') {
      const end = content.indexOf('>', i + 1);
      if (end < 0) break;
      pending.push(hexToBytes(content.slice(i + 1, end)));
      i = end + 1;
      continue;
    }
    if (content.startsWith('Tj', i) || content.startsWith('TJ', i)) {
      pending.forEach(function (b) { out += decodeBytesCmap(b, cmap); });
      pending = [];
      busy = true;
      i += 2;
      continue;
    }
    if (c === "'" || (c === '"' && content[i + 1] !== undefined)) {
      pending.forEach(function (b) { out += decodeBytesCmap(b, cmap); });
      pending = [];
      out += '\n';
      busy = true;
      i++;
      continue;
    }
    if (content.startsWith('Td', i) || content.startsWith('TD', i) || content.startsWith('T*', i) || content.startsWith('ET', i)) {
      pending = [];
      if (busy) out += '\n';
      busy = false;
      i += 2;
      continue;
    }
    i++;
  }
  flush(false);
  return out;
}

function parsePdf(buf) {
  const map = {};
  const streams = [];
  let pos = 0;
  const head = buf.toString('latin1');
  while (pos < head.length) {
    const s = head.indexOf('stream', pos);
    if (s < 0) break;
    // 必须是独立 stream 关键字
    if (head.substr(s - 3, 3) === 'end') { pos = s + 6; continue; }
    let start = s + 6;
    if (head[start] === '\r') start++;
    if (head[start] === '\n') start++;
    const e = head.indexOf('endstream', start);
    if (e < 0) break;
    /* 只取本流自己的字典：固定回看 800 字符会把上一个流的 /Filter 带进来，
       导致 ASCII85+Flate 混排 PDF 的 CMap 被错误解码、中文映射丢失。 */
    var ds = head.lastIndexOf('<<', s);
    const dict = ds >= 0 ? head.slice(ds, s) : head.slice(Math.max(0, s - 800), s);
    const raw = buf.slice(start, e);
    streams.push({ dict: dict, raw: raw });
    pos = e + 9;
  }
  const contents = [];
  const images = [];
  streams.forEach(function (st) {
    /* 图像流不参与文本提取：DCTDecode 的 JPEG 字节里可能偶然出现 BT/Tj，
       被当作内容流后会解出整页乱码，掩盖「这是扫描件」的事实。 */
    if (/\/Subtype\s*\/Image/.test(st.dict) || /\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(st.dict)) {
      if (/\/DCTDecode/.test(st.dict) && st.raw.length > 8000) {
        images.push({ buf: st.raw, note: 'jpeg' });
        return;
      }
      /* 截屏 PDF 常见：整页位图以 FlateDecode 裸像素存储。解出后按宽高/色彩空间包装为 PNG。 */
      if (/\/FlateDecode/.test(st.dict) && /\/Subtype\s*\/Image/.test(st.dict)) {
        const wm = st.dict.match(/\/Width\s+(\d+)/);
        const hm = st.dict.match(/\/Height\s+(\d+)/);
        const bpc = st.dict.match(/\/BitsPerComponent\s+(\d+)/);
        const rgb = /\/DeviceRGB/.test(st.dict);
        const gray = /\/DeviceGray/.test(st.dict);
        const w = wm ? Number(wm[1]) : 0;
        const h = hm ? Number(hm[1]) : 0;
        const ch = rgb ? 3 : (gray ? 1 : 0);
        const bits = bpc ? Number(bpc[1]) : 8;
        if (w > 200 && h > 200 && ch && bits === 8) {
          const inf = tryInflate(st.raw);
          if (inf && inf.length >= w * h * ch) {
            const png = rawImageToPng(inf, w, h, ch);
            if (png && png.length > 8000) images.push({ buf: png, note: 'flate-png' });
          }
        }
      }
      return;
    }
    let data = st.raw;
    if (/\/ASCII85Decode/.test(st.dict)) {
      const a85 = ascii85Decode(data);
      if (a85) data = a85;
    }
    if (/\/FlateDecode/.test(st.dict)) {
      const inf = tryInflate(data);
      if (inf) data = inf;
    }
    const t = data.toString('latin1');
    if (/beginbfchar|beginbfrange/.test(t)) parseCMap(t, map);
    if (/\bBT\b/.test(t) && /(Tj|TJ)/.test(t) && !/beginbfchar|beginbfrange/.test(t) && !looksMoji(t)) contents.push(t);
  });
  let text = '';
  contents.forEach(function (c) { text += extractPdfText(c, map) + '\n'; });
  // 去重（部分 PDF 内容流被重复引用）
  const lines = text.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
  const seen = {};
  const uniq = [];
  lines.forEach(function (l) {
    if (l.length > 3 && seen[l]) return;
    if (l.length > 3) seen[l] = 1;
    uniq.push(l);
  });
  let out = uniq.join('\n');
  let note = out ? ('已从 PDF 提取文本（' + Object.keys(map).length + ' 个字符映射）') : 'PDF 未包含可提取的文本层，可能为扫描件或图片型 PDF';

  /* 扫描件兜底：无文本层或文本明显乱码时，取页面 JPEG 走 OCR。
     只取最大的一张（整页扫描图），跳过印章等小图，避免识别噪声。 */
  if ((!out || looksMoji(out)) && images.length) {
    images.sort(function (a, b) { return b.buf.length - a.buf.length; });
    const img = images[0];
    const ocr = ocrImage(img.buf);
    if (ocr) {
      out = normalizeOcrSpacing(ocr);
      const engine = lastOcrEngine === 'tesseract' ? '云端中文 OCR' : 'Windows 内置中文 OCR';
      note = img.note === 'flate-png'
        ? '截屏型 PDF 已通过 ' + engine + ' 识别，请逐项核对识别结果'
        : '图片型 PDF 已通过 ' + engine + ' 识别，请逐项核对识别结果';
    } else {
      out = '';
      note = '图片型 PDF 未能完成 OCR（本机 Windows 中文包或云端识别依赖均不可用）。请手工填写，或将原件保存到「合同制作 → 上传合同」留档';
    }
  }
  return finish(out, 'pdf', note);
}

/* ============================ ZIP (DOCX / OOXML-WPS) ============================ */

function readZipEntries(buf) {
  let eocd = -1;
  const min = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = {};
  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    entries[name] = { method: method, data: buf.slice(dataStart, dataStart + csize) };
    off += 46 + nameLen + extraLen + commLen;
  }
  return entries;
}

function zipEntryText(entry) {
  if (!entry) return '';
  if (entry.method === 0) return entry.data.toString('utf8');
  const inf = tryInflate(entry.data);
  if (!inf) {
    try { return zlib.inflateRawSync(entry.data).toString('utf8'); } catch (e) { return ''; }
  }
  return inf.toString('utf8');
}

const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXmlEntities(s) {
  return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, function (all, g) {
    if (g[0] === '#') {
      const code = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      return isNaN(code) ? all : String.fromCodePoint(code);
    }
    return XML_ENT[g] !== undefined ? XML_ENT[g] : all;
  });
}

function ooxmlToText(xml) {
  if (!xml) return '';
  let s = xml;
  // 只保留 <w:t> 内容，避免把样式/域代码当正文
  if (/<w:t[\s>]/.test(s)) {
    const parts = [];
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab[^>]*\/>|<w:br[^>]*\/>|<w:cr[^>]*\/>|<\/w:p>|<\/w:tc>/g;
    let m;
    while ((m = re.exec(s))) {
      if (m[1] !== undefined) parts.push(decodeXmlEntities(m[1]));
      else if (m[0].indexOf('<w:tab') === 0) parts.push('\t');
      else if (m[0].indexOf('<w:tc') === 0) parts.push('\t');
      else if (m[0] === '</w:p>') parts.push('\n');
      else if (m[0] === '</w:tc>') parts.push('\t');
      else parts.push('\n');
    }
    return parts.join('');
  }
  s = s.replace(/<w:tab[^>]*\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n');
  s = s.replace(/<[^>]+>/g, '');
  return decodeXmlEntities(s);
}

function parseZipDoc(buf) {
  const entries = readZipEntries(buf);
  if (!entries) return finish('', 'zip', '压缩结构损坏，无法解析');
  const prefer = ['word/document.xml', 'wps/document.xml', 'content.xml', 'word/content.xml'];
  let xml = '';
  for (const p of prefer) {
    if (entries[p]) { xml = zipEntryText(entries[p]); if (xml) break; }
  }
  if (!xml) {
    const keys = Object.keys(entries).filter(function (k) { return /document.*\.xml$/i.test(k); });
    for (const k of keys) { xml = zipEntryText(entries[k]); if (/<w:t[\s>]/.test(xml)) break; }
  }
  const text = ooxmlToText(xml);
  return finish(text, 'docx', text ? '已解析 Word/WPS 文档正文' : '文档正文为空或结构无法识别');
}

/* ============================ XLSX / ET (OOXML 表格) ============================ */
/* 合同、发票以 WPS 为主：.xlsx / .xlsm / .et（新版 OOXML）都是 zip + XML。
 * 表格文本按「行」聚合、单元格用制表符分隔，字段提取才能按标签就近取值。 */

function parseSheetXml(xml, sst) {
  const rows = [];
  const rowRe = /<row[\s>]([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const rowXml = rm[1];
    const cells = [];
    const cellRe = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rowXml))) {
      const attr = cm[1] || '';
      const inner = cm[2] || '';
      const t = (attr.match(/\bt="([^"]+)"/) || [])[1] || '';
      let val = '';
      if (t === 'inlineStr') {
        const its = inner.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) || [];
        val = its.map(function (x) { return decodeXmlEntities(x.replace(/<[^>]+>/g, '')); }).join('');
      } else if (t === 's') {
        const idx = parseInt(((inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1] || ''), 10);
        val = isFinite(idx) && sst[idx] !== undefined ? sst[idx] : '';
      } else {
        const vs = inner.match(/<v>([\s\S]*?)<\/v>/g) || [];
        val = vs.map(function (x) { return decodeXmlEntities(x.replace(/<[^>]+>/g, '')); }).join(' ');
      }
      cells.push(String(val).replace(/\s+/g, ' ').trim());
    }
    const line = cells.filter(function (x) { return x !== ''; }).join('\t');
    if (line) rows.push(line);
  }
  return rows.join('\n');
}

function parseXlsx(buf) {
  const entries = readZipEntries(buf);
  if (!entries) return null;
  const sst = [];
  const ssKey = Object.keys(entries).find(function (k) { return /sharedStrings\.xml$/i.test(k); });
  if (ssKey) {
    const xml = zipEntryText(entries[ssKey]);
    const siRe = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(xml))) {
      const parts = [];
      const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
      let tm;
      while ((tm = tRe.exec(m[1]))) parts.push(decodeXmlEntities(tm[1]));
      sst.push(parts.join(''));
    }
  }
  let sheetKeys = Object.keys(entries).filter(function (k) { return /worksheets\/sheet\d+\.xml$/i.test(k); });
  if (!sheetKeys.length) {
    sheetKeys = Object.keys(entries).filter(function (k) { return /\.xml$/i.test(k) && /<worksheet[\s>]/.test(zipEntryText(entries[k]).slice(0, 4000)); });
  }
  if (!sheetKeys.length) return null;
  sheetKeys.sort(function (a, b) {
    const na = parseInt((a.match(/sheet(\d+)/) || [])[1] || '0', 10);
    const nb = parseInt((b.match(/sheet(\d+)/) || [])[1] || '0', 10);
    return na - nb;
  });
  const blocks = [];
  sheetKeys.slice(0, 6).forEach(function (k) {
    const rows = parseSheetXml(zipEntryText(entries[k]), sst);
    if (rows) blocks.push(rows);
  });
  const text = blocks.join('\n');
  return finish(text, 'xlsx', text ? '已解析 Excel / WPS 表格内容' : '表格内容为空或结构无法识别');
}

/* ============================ XLS（BIFF8 二进制表格，WPS 兼容） ============================ */

function parseXls(buf) {
  let streams = null;
  try { streams = readOleStreams(buf); } catch (e) { streams = null; }
  const wb = streams && (streams['Workbook'] || streams['Book']);
  if (!wb || wb.length < 8) return null;
  const sst = [];
  const rowCells = {};
  let p = 0;
  while (p + 4 <= wb.length) {
    const type = wb.readUInt16LE(p);
    const len = wb.readUInt16LE(p + 2);
    const data = wb.slice(p + 4, Math.min(p + 4 + len, wb.length));
    if (type === 0x00FC) { // SST
      let o = 8; // total + unique
      const uniq = data.readUInt32LE(4) || 0;
      for (let i = 0; i < uniq && o + 3 <= data.length; i++) {
        const cch = data.readUInt16LE(o); o += 2;
        const grbit = data.readUInt8(o); o += 1;
        const high = !!(grbit & 0x01);
        const rich = !!(grbit & 0x08);
        const ext = !!(grbit & 0x04);
        let run = 0, extLen = 0;
        if (rich && o + 2 <= data.length) { run = data.readUInt16LE(o); o += 2; }
        if (ext && o + 4 <= data.length) { extLen = data.readUInt32LE(o); o += 4; }
        const need = high ? cch * 2 : cch;
        if (o + need > data.length) break;
        sst.push(high ? data.slice(o, o + cch * 2).toString('utf16le') : data.slice(o, o + cch).toString('latin1'));
        o += need + run * 4 + extLen;
      }
    } else if (type === 0x00FD && data.length >= 10) { // LABELSST
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      const idx = data.readUInt32LE(6);
      if (sst[idx] !== undefined) {
        if (!rowCells[row]) rowCells[row] = {};
        rowCells[row][col] = sst[idx];
      }
    }
    p += 4 + len;
  }
  const rowKeys = Object.keys(rowCells).map(Number).sort(function (a, b) { return a - b; });
  let text = '';
  if (rowKeys.length) {
    text = rowKeys.map(function (r) {
      const cells = rowCells[r];
      return Object.keys(cells).map(Number).sort(function (a, b) { return a - b; })
        .map(function (c) { return cells[c]; }).join('\t');
    }).join('\n');
  } else if (sst.length) {
    // 没有 LABELSST 时退回字符串表，每 6 项换行便于标签就近匹配
    for (let i = 0; i < sst.length; i += 6) text += sst.slice(i, i + 6).join('\t') + '\n';
  }
  return finish(text, 'xls', text ? '已解析 Excel / WPS 二进制表格' : '表格内容为空或结构无法识别');
}

/* ============================ OLE (DOC / 二进制 WPS) ============================ */

function readOleStreams(buf) {
  if (buf.length < 512 || buf.readUInt32BE(0) !== 0xd0cf11e0) return null;
  const secSize = 1 << buf.readUInt16LE(0x1e);
  const miniSecSize = 1 << buf.readUInt16LE(0x20);
  const numFat = buf.readUInt32LE(0x2c);
  const dirStart = buf.readUInt32LE(0x30);
  const miniCutoff = buf.readUInt32LE(0x38);
  const miniFatStart = buf.readUInt32LE(0x3c);
  const numMiniFat = buf.readUInt32LE(0x40);
  const difatStart = buf.readUInt32LE(0x44);
  const numDifat = buf.readUInt32LE(0x48);

  const secOff = function (s) { return (s + 1) * secSize; };
  const readSec = function (s) {
    const o = secOff(s);
    return buf.slice(o, Math.min(o + secSize, buf.length));
  };

  // DIFAT
  const fatSectors = [];
  for (let i = 0; i < 109; i++) {
    const v = buf.readInt32LE(0x4c + i * 4);
    if (v >= 0) fatSectors.push(v);
  }
  let d = difatStart;
  let guard = 0;
  while (d >= 0 && d !== 0xfffffffe && guard++ < 1000 && fatSectors.length < numFat + 8) {
    const sec = readSec(d);
    const per = secSize / 4;
    for (let i = 0; i < per - 1; i++) {
      const v = sec.readInt32LE(i * 4);
      if (v >= 0 && v !== 0xfffffffe) fatSectors.push(v);
    }
    d = sec.readInt32LE((per - 1) * 4);
    if (d === 0xfffffffe || d === 0xffffffff) break;
  }

  const fat = [];
  fatSectors.forEach(function (s) {
    const sec = readSec(s);
    for (let i = 0; i < secSize / 4; i++) {
      if (i * 4 + 4 <= sec.length) fat.push(sec.readInt32LE(i * 4));
    }
  });

  const chain = function (start, table) {
    const out = [];
    let cur = start, g = 0;
    while (cur >= 0 && cur !== 0xfffffffe && cur !== 0xffffffff && g++ < 100000) {
      out.push(cur);
      cur = table[cur];
      if (cur === undefined) break;
    }
    return out;
  };

  const readChain = function (start) {
    const secs = chain(start, fat);
    return Buffer.concat(secs.map(function (s) { return readSec(s); }));
  };

  const dirBuf = readChain(dirStart);
  const dirs = [];
  for (let o = 0; o + 128 <= dirBuf.length; o += 128) {
    const nameLen = dirBuf.readUInt16LE(o + 0x40);
    if (nameLen < 2 || nameLen > 64) { dirs.push(null); continue; }
    const name = dirBuf.slice(o, o + nameLen - 2).toString('utf16le');
    dirs.push({
      name: name,
      type: dirBuf.readUInt8(o + 0x42),
      start: dirBuf.readUInt32LE(o + 0x74),
      size: dirBuf.readUInt32LE(o + 0x78)
    });
  }
  const root = dirs.find(function (x) { return x && x.type === 5; });
  const miniStream = root ? readChain(root.start).slice(0, root.size) : Buffer.alloc(0);

  // miniFAT
  const miniFat = [];
  if (miniFatStart >= 0 && numMiniFat > 0) {
    const mf = readChain(miniFatStart);
    for (let i = 0; i * 4 + 4 <= mf.length; i++) miniFat.push(mf.readInt32LE(i * 4));
  }
  const readMini = function (start, size) {
    const secs = chain(start, miniFat);
    const buf2 = Buffer.concat(secs.map(function (s) {
      const o = s * miniSecSize;
      return miniStream.slice(o, o + miniSecSize);
    }));
    return buf2.slice(0, size);
  };

  const streams = {};
  dirs.forEach(function (it) {
    if (!it || it.type !== 2) return;
    try {
      streams[it.name] = it.size < miniCutoff ? readMini(it.start, it.size) : readChain(it.start).slice(0, it.size);
    } catch (e) { /* skip */ }
  });
  return streams;
}

function wordOleText(streams) {
  const wd = streams['WordDocument'];
  if (!wd || wd.length < 512) return '';
  const flags = wd.readUInt16LE(0x0a);
  const tableName = (flags & 0x0200) ? '1Table' : '0Table';
  const tbl = streams[tableName] || streams['1Table'] || streams['0Table'];
  if (!tbl) return '';
  const ccpText = wd.readUInt32LE(0x4c);
  const fcClx = wd.readUInt32LE(0x01a2);
  const lcbClx = wd.readUInt32LE(0x01a6);
  if (!lcbClx || fcClx + lcbClx > tbl.length) return '';
  const clx = tbl.slice(fcClx, fcClx + lcbClx);
  let p = 0;
  while (p < clx.length) {
    if (clx[p] === 0x01) {
      const cb = clx.readUInt16LE(p + 1);
      p += 3 + cb;
      continue;
    }
    if (clx[p] === 0x02) {
      const lcb = clx.readUInt32LE(p + 1);
      const plc = clx.slice(p + 5, p + 5 + lcb);
      const n = (lcb - 4) / 12;
      if (n <= 0) return '';
      const cps = [];
      for (let i = 0; i <= n; i++) cps.push(plc.readUInt32LE(i * 4));
      const pcdBase = (n + 1) * 4;
      let text = '';
      for (let i = 0; i < n; i++) {
        const fcRaw = plc.readUInt32LE(pcdBase + i * 8 + 2);
        const compressed = !!(fcRaw & 0x40000000);
        let fc = fcRaw & 0x3fffffff;
        const count = cps[i + 1] - cps[i];
        if (count <= 0 || count > 2000000) continue;
        if (compressed) {
          fc = fc / 2;
          const bytes = wd.slice(fc, fc + count);
          text += bytes.toString('latin1');
        } else {
          const bytes = wd.slice(fc, fc + count * 2);
          text += bytes.toString('utf16le');
        }
      }
      return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, function (ch) {
        if (ch === '\r') return '\n';
        if (ch === '\u0007') return '\t';
        return '';
      });
    }
    break;
  }
  return '';
}

function heuristicOleText(buf) {
  // 从二进制里挑出较长的 UTF-16LE 可读片段（兜底）
  const parts = [];
  let cur = '';
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const cp = buf.readUInt16LE(i);
    const ok = (cp >= 0x20 && cp < 0x7f) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3000 && cp <= 0x303f) || cp === 0x0d || cp === 0x0a;
    if (ok) {
      cur += String.fromCharCode(cp === 0x0d ? 0x0a : cp);
    } else {
      if (cur.replace(/\s/g, '').length >= 8) parts.push(cur);
      cur = '';
    }
  }
  if (cur.replace(/\s/g, '').length >= 8) parts.push(cur);
  return parts.join('\n');
}

function parseOleDoc(buf) {
  let text = '';
  try {
    const streams = readOleStreams(buf);
    if (streams) text = wordOleText(streams);
  } catch (e) { text = ''; }
  if (!text || text.replace(/\s/g, '').length < 8) text = heuristicOleText(buf);
  const ok = text && text.replace(/\s/g, '').length >= 8;
  return finish(ok ? text : '', 'doc', ok ? '已解析 Word/WPS 二进制文档正文' : '该文件为二进制 Word/WPS 格式，正文提取失败，可下载原件查看');
}

/* ============================ 合同字段提取 ============================ */
/* 从解析出的合同正文中抽取关键要素，用于「上传合同 → 自动带入新增合同对话框」。
 * 原则：只做建议、不做判定；抽不到就留空，由用户核对补填。 */

function flatText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(function (l) { return l.replace(/[ \t\u00a0\u3000]+/g, ' ').trim(); })
    .filter(Boolean)
    .join('\n');
}

function halfWidth(s) {
  return String(s == null ? '' : s).replace(/[\uFF10-\uFF19]/g, function (c) {
    return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
  }).replace(/[．。]/g, '.').replace(/[，]/g, ',');
}

/* Windows OCR 会在每个汉字后加空格，并把编号里的分隔符读成「· / 、 / ．」。
   这里只做无损归并；空白类均排除换行，避免把不同行合并导致行首锚点失效。

   20261210 增补两条针对 Windows OCR 的归并（缺一即产生错误业务数据）：
   1) 连字符「-」被读成中文「一」：仅在两侧都是 ASCII 字母数字时还原，
      因此「统一」「第一」等真实中文不受影响；数字区间 3一5 还原为 3-5 亦符合原意。
   2) 千分位「5 ， 900」被插入空格：仅当逗号后恰为 3 位数字时合并，
      避免把「35，900」这类两个独立数字误拼。 */
function normalizeOcrSpacing(s) {
  const G = '[ \\t\\u00a0\\u3000]';
  return String(s == null ? '' : s)
    .replace(new RegExp('([\\u4e00-\\u9fff])' + G + '+(?=[\\u4e00-\\u9fff])', 'g'), '$1')
    .replace(new RegExp('([\\u4e00-\\u9fff])' + G + '*([：:，,。；;）)])' + G + '*', 'g'), '$1$2')
    .replace(new RegExp('([：:，,。；;（(])' + G + '+(?=[\\u4e00-\\u9fff])', 'g'), '$1')
    .replace(new RegExp('([A-Za-z0-9])' + G + '*[·．、]' + G + '*(?=[A-Za-z0-9])', 'g'), '$1-')
    .replace(new RegExp('([A-Za-z0-9])' + G + '*\\u4e00' + G + '*(?=[A-Za-z0-9])', 'g'), '$1-')
    .replace(new RegExp('(\\d)' + G + '*[，,]' + G + '*(?=\\d{3}(?!\\d))', 'g'), '$1,')
    .replace(new RegExp('([A-Za-z0-9])' + G + '+([A-Za-z0-9])', 'g'), '$1$2');
}

function cnDate(s) {
  var m = halfWidth(s).match(/(\d{4})\s*[年\-\/\.]\s*(\d{1,2})\s*[月\-\/\.]\s*(\d{1,2})/);
  if (!m) return '';
  var mo = parseInt(m[2], 10), dd = parseInt(m[3], 10);
  if (!(mo >= 1 && mo <= 12) || !(dd >= 1 && dd <= 31)) return '';
  return m[1] + '-' + ('0' + mo).slice(-2) + '-' + ('0' + dd).slice(-2);
}

function numClean(s) {
  var n = parseFloat(halfWidth(s).replace(/[,\s]/g, ''));
  return isFinite(n) ? n : 0;
}

/* OCR 痕迹修复：只处理两类会改变数值的失真，不做其他归并。
   与 normalizeOcrSpacing 的区别：后者含「汉字间空格合并」等版式归并，
   只适合 OCR 原始输出；这里供 extractContractFields 直接调用，
   因此对来自 PDF 文本层、Word、Excel 的正常文本必须零影响。

   1) 连字符「-」被 OCR 读成中文「一」：仅当两侧都是 ASCII 字母数字时还原。
      「统一」「第一」「合金」等真实中文两侧不是 ASCII，故不受影响。
   2) 千分位「5 ， 900」被插入空格：仅当逗号后恰为 3 位数字时合并，
      「35，900」这类两数并列不会被误拼。 */
function repairOcrArtifacts(s) {
  const G = '[ \\t\\u00a0\\u3000]';
  return String(s == null ? '' : s)
    .replace(new RegExp('([A-Za-z0-9])' + G + '*\\u4e00' + G + '*(?=[A-Za-z0-9])', 'g'), '$1-')
    .replace(new RegExp('(\\d)' + G + '*[，,]' + G + '*(?=\\d{3}(?!\\d))', 'g'), '$1,');
}

/* 最长公共子序列长度：用于判定 OCR 拆字后的公司名是否仍指向本公司 */
function lcsLen(a, b) {
  var x = String(a || ''), y = String(b || '');
  var n = x.length, m = y.length;
  if (!n || !m) return 0;
  var prev = new Array(m + 1).fill(0), cur = new Array(m + 1).fill(0);
  for (var i = 1; i <= n; i++) {
    for (var j = 1; j <= m; j++) {
      cur[j] = x.charAt(i - 1) === y.charAt(j - 1) ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    var tmp = prev; prev = cur; cur = tmp;
    for (var k = 0; k <= m; k++) cur[k] = 0;
  }
  return prev[m];
}

function extractContractFields(text) {
  /* 先修复 OCR 数值/编号失真，再进入既有解析链，保证两条入口口径一致 */
  text = repairOcrArtifacts(text);
  /* 本公司固定为供方；兜底识别时用来排除「自己」 */
  var ISSUER_NAME = '宁夏纬坤寰宸工贸有限公司';
  /* OCR 漏字（如「工有限公司」少一个「贸」）时也要把本公司排除，避免误代入往来单位 */
  function nearIssuer(v) {
    var s = String(v || '').replace(/\s/g, '');
    if (!s) return false;
    if (s === ISSUER_NAME || ISSUER_NAME.indexOf(s) >= 0 || s.indexOf(ISSUER_NAME) >= 0) return true;
    /* 严格比对：长度差 ≤ 1 且最多差一个字（OCR 漏字，如「工有限公司」少一个「贸」） */
    if (Math.abs(s.length - ISSUER_NAME.length) <= 1) {
      var i = 0, miss = 0;
      for (var j = 0; j < ISSUER_NAME.length && i < s.length; j++) {
        if (ISSUER_NAME.charAt(j) === s.charAt(i)) i++;
        else miss++;
      }
      if (miss + (s.length - i) <= 1) return true;
    }
    /* 20261210：OCR 还会把字拆成异体串（如「有限公司」→「有阝艮公司」），
       严格比对必然失败，但字符顺序高度重合。要求含「公司」且长度差 ≤ 6，
       再按最长公共子序列比例判定，避免把本公司误当成往来单位写进台账。 */
    if (s.indexOf('公司') < 0) return false;
    if (Math.abs(s.length - ISSUER_NAME.length) > 6) return false;
    return lcsLen(s, ISSUER_NAME) >= Math.ceil(ISSUER_NAME.length * 0.7);
  }  /* 保留换行：字段取值不得跨行；同一行内的多个「标签：值」由 cutValue 切断 */
  var src = flatText(text);
  var fields = {};
  var hits = [];

  /* 表格类合同（Excel / Word 表格）的标签与值常落在相邻单元格，中间只有空格或制表符，
   * 没有冒号。截断时要同时认「标签 + 冒号」和「空白 + 标签」两种边界。 */
  var LABELS = ['合同编号', '合同编码', '协议编号', '合同号', '签订日期', '签订时间', '签约日期',
    '签订地点', '签约地点', '供方', '需方', '卖方', '买方', '供货方', '购货方',
    '产品名称', '货物名称', '品名', '商品名称', '规格型号', '规格', '型号', '粒度', '粒径',
    '数量', '吨位', '供货数量', '单价', '价格', '含税单价', '金额', '总价',
    '开户行', '开户银行', '账号', '帐号', '税号', '纳税人识别号', '地址', '联系人', '电话'];

  function cutValue(v) {
    var s = String(v == null ? '' : v);
    /* 命中下一个「标签：」即截断（如 "硅粒 规格型号：3-10" → "硅粒"） */
    s = s.replace(/[\s\u3000]*[^\s\u3000：:]{2,10}[：:][\s\S]*$/, '');
    /* 再按标签词截断：值里出现「空格 + 标签」说明已进入下一栏 */
    for (var i = 0; i < LABELS.length; i++) {
      var idx = s.indexOf(LABELS[i]);
      if (idx > 0 && /[\s\u3000\t]/.test(s.charAt(idx - 1))) { s = s.slice(0, idx); break; }
    }
    s = s.replace(/[\s\u3000，,；;。、:：]+$/, '');
    return s.replace(/^[\s\u3000：:"“”]+/, '').trim();
  }
  function companyName(v) {
    var s = String(v || '').replace(/^[\s：:]+/, '').trim();
    var m = s.match(/[\u4e00-\u9fa5（）()]{2,30}?(?:有限责任公司|股份有限公司|有限公司|集团|厂|公司)/);
    if (m) return m[0].replace(/[，,；;。:：]$/, '');
    return company(s);
  }
  function pickCompanyCompany() {
    var all = String(src).match(/[\u4e00-\u9fa5（）()]{2,30}?(?:有限责任公司|股份有限公司|有限公司|集团)/g) || [];
    var out = [];
    all.forEach(function (x) {
      var n = companyName(x);
      if (n && !nearIssuer(n) && out.indexOf(n) < 0) out.push(n);
    });
    return out;
  }
  function pick(pats) {
    for (var i = 0; i < pats.length; i++) {
      var m = src.match(pats[i]);
      if (m) {
        var v = cutValue(m[1] !== undefined ? m[1] : m[0]);
        if (v) return v;
      }
    }
    return '';
  }
  function put(key, val, label) {
    if (val === undefined || val === null) return;
    if (typeof val === 'string') val = val.trim();
    if (val === '' || val === 0) return;
    fields[key] = val;
    hits.push(label);
  }
  /* 公司名：截到第一个空白或括号前，避免把后续条款拖进来 */
  function company(v) {
    var s = String(v || '').split(/[\s　]/)[0];
    s = s.replace(/[（(].*$/, '').replace(/[，,；;。:：]$/, '');
    if (s.length < 2 || s.length > 40) return '';
    if (/^(地址|电话|联系人|开户|账号|税号)/.test(s)) return '';
    return s;
  }

  var noVal = pick([
    /(?:合同编号|合同编码|协议编号|合同号)[\s：:]*([A-Za-z0-9][A-Za-z0-9\-_\/\.]{3,39})/,
    /(?:编号)[\s：:]*([A-Za-z0-9][A-Za-z0-9\-_\/\.]{3,39})/
  ]);
  if (!noVal) {
    /* 编号常单独占一格：取形如 WKHC-SF-20261119-01 的字母+短横串 */
    var noM = src.match(/([A-Z]{2,8}(?:-[A-Za-z0-9]{1,12}){1,6})/);
    if (noM) noVal = noM[1];
  }
  /* Windows OCR 常把该字体下的 W 读成 vK；仅修正「NXWK」这一固定前缀，不改动其他编号 */
  if (noVal) noVal = noVal.replace(/(NX)[-.]?vK(?=\d)/i, '$1WK');
  put('no', noVal, '合同编号');

  var d = cnDate(pick([
    /(?:签订日期|签订时间|签约日期|签署日期)[\s：:]*([^\s，,；;]{6,24})/,
    /签订于[\s：:]?\s*([^\s，,；;]{6,24})/
  ]));
  put('date', d, '签订日期');

  /* 行首锚点很关键：文末签字栏「供方（甲方） 需方（乙方）」若先被匹配，
     会把「需方」当成供方名称。标签必须位于行首（允许前导空白）。 */
  function linePick(pats) {
    for (var i = 0; i < pats.length; i++) {
      var re = new RegExp('(?:^|\\n)[\\s\\u3000]*(?:' + pats[i] + ')', 'gm');
      var m;
      while ((m = re.exec(src))) {
        var v = cutValue(m[1]);
        /* 签字栏「供方（甲方） 需方（乙方）」容易误取角色词，直接跳过 */
        if (v && !/^(需方|乙方|供方|甲方|买方|卖方)/.test(v)) return v;
      }
    }
    return '';
  }

  put('supplier', companyName(linePick([
    '供方[（(]?甲方[)）]?[\\s：:]*([^\\n，,；;]{2,40})',
    '甲方[（(]?供方[)）]?[\\s：:]*([^\\n，,；;]{2,40})',
    '(?:供方|卖方|供货方)[：:]\\s*([^\\n，,；;]{2,40})',
    '(?:供方|卖方|供货方)\\s+([^\\n，,；;]{2,40})'
  ])) || (src.indexOf(ISSUER_NAME) >= 0 ? ISSUER_NAME : ''), '供方');

  var partyName = companyName(linePick([
    '需方[（(]?乙方[)）]?[\\s：:]*([^\\n，,；;]{2,40})',
    '乙方[（(]?需方[)）]?[\\s：:]*([^\\n，,；;]{2,40})',
    '(?:需方|买方|购货方|客户)[：:]\\s*([^\\n，,；;]{2,40})',
    '(?:需方|买方|购货方|客户)\\s+([^\\n，,；;]{2,40})'
  ]));
  if (!partyName) {
    /* 表格合同常把公司名单独放一格，没有「需方：」前缀：取文中第一家公司名（排除本公司） */
    var comps = pickCompanyCompany();
    if (comps.length) partyName = comps[0];
  }
  if (partyName && nearIssuer(partyName)) partyName = '';
  put('party', partyName, '需方');

  put('place', pick([/(?:签订地点|签约地点|签订地)[\s：:]*([^\n，,；;]{2,20})/]), '签订地点');

  /* 表格型合同（Excel / Word 表格）：表头行「产品名称 规格型号 数量 单价」+ 下一行数据。
     表头与数据分行的写法很常见，只靠「产品名称：值」会取到标题行或表头文字。 */
  function tablePick() {
    var lines = String(text || '').split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var h = lines[i];
      if (!/产品名称/.test(h) || !/(规格|数量|单价)/.test(h)) continue;
      for (var j = i + 1; j < Math.min(i + 4, lines.length); j++) {
        var tokens = lines[j].split(/\t+|\s+/).map(function (x) { return x.trim(); }).filter(Boolean);
        if (!tokens.length) continue;
        if (/^(合计|金额|产品名称|规格|数量|单价)/.test(tokens[0])) continue;
        if (!/(硅铁|硅锰|增碳剂|硅粉|硅粒|硅块|硅渣)/.test(tokens[0])) continue;
        return { product: tokens[0], spec: tokens[1] || '', qty: tokens[2] || '', price: tokens[3] || '' };
      }
    }
    return null;
  }
  var tp = tablePick();

  /* 20261210：OCR 拆行版式下「标签行 + 下一行」可能取到下一个标签本身
     （实测「货物名称」下一行被读成「规格型号」，粒度被读成表头「数量（吨）单价（元/吨）」）。
     任何字段值若整体就是标签词或含单位括注，一律判为无效，留空由人工补填，
     绝不写入台账。 */
  var LABEL_ONLY = /^(?:产品名称|货物名称|商品名称|物料名称|品名|规格型号|规格|型号|粒度|粒径|数量|吨位|合同数量|供货数量|采购数量|合计数量|单价|价格|含税单价|金额|总价|合同金额|合计|备注|签订日期|签订时间|签约日期|签署日期|签订地点|签约地点|合同编号|合同编码|协议编号|合同号|采购单号|订单号|编号|供方|需方|卖方|买方|供货方|购货方|供应商|采购单位|购货单位|客户|甲方|乙方|开户行|开户银行|收款银行|账号|帐号|银行账号|银行帐号|税号|纳税人识别号|统一社会信用代码|地址|注册地址|通讯地址|住所|联系人|委托代理人|经办人|电话)$/;
  function looksLikeLabel(v) {
    var s = String(v == null ? '' : v).replace(/[\s\u3000（）()：:]/g, '');
    if (!s) return false;
    if (LABEL_ONLY.test(s)) return true;
    /* 「数量（吨）单价（元/吨）」这类多标签连读：含两个以上标签词即判为表头 */
    var hits = (s.match(/(?:产品名称|货物名称|规格型号|规格|粒度|数量|吨位|单价|金额|合计)/g) || []).length;
    if (hits >= 2) return true;
    /* 单个标签 + 单位括注（如「数量（吨）」「单价（元/吨）」）：
       去掉标签词与计量单位后若无实质内容，仍是表头而非字段值 */
    if (hits >= 1) {
      var rest = s
        .replace(/(?:产品名称|货物名称|商品名称|物料名称|品名|规格型号|规格|型号|粒度|粒径|数量|吨位|合同数量|供货数量|采购数量|合计数量|单价|价格|含税单价|金额|总价|合同金额|合计)/g, '')
        .replace(/[吨元公斤克\/／]/g, '');
      if (!rest) return true;
    }
    return false;
  }
  function notLabel(v) { return looksLikeLabel(v) ? '' : v; }

  var productVal = (tp && tp.product) || pick([
    /(?:产品名称|货物名称|品名|商品名称)[\s：:]*([^\n，,；;]{1,20})/
  ]);
  /* 标题行「一、产品名称、规格、数量…」会被误取，过滤以顿号/逗号开头或本身是标签的值 */
  if (productVal && (/^[、，,]/.test(productVal) || /^(规格|型号|数量|单价|金额)/.test(productVal))) productVal = '';
  productVal = notLabel(productVal);
  if (!productVal) {
    /* 表格 / 老合同常直接写「硅粉」「硅粒」：按关键词兜底，具体归类交给前端白名单映射 */
    var pm = src.match(/(低氮增碳剂|煤质增碳剂|增碳剂|硅铁|硅锰|硅粉|硅粒|硅块|硅渣)/);
    if (pm) productVal = pm[1];
  }
  put('product', productVal, '产品名称');

  /* OCR 表格会把相邻格的大写金额读成规格；这类中文金额串不是有效规格，直接留空 */
  function validSpec(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    return /^[零壹贰叁肆伍陆柒捌玖拾佰仟万亿元整角分]+$/.test(s) ? '' : s;
  }
  var specVal = (tp && tp.spec) || pick([
    /(?:规格型号|规格|型号)[\s：:]*([^\n，,；;]{1,30})/
  ]);
  put('spec', notLabel(validSpec(specVal)), '规格');

  put('gran', notLabel(pick([/(?:粒度|粒径)[\s：:]*([^\n，,；;]{1,20})/])), '粒度');

  var q = (tp && tp.qty) || pick([
    /(?:数量|吨位|供货数量|合计数量)[\s：:（(]*([\d,，\.]+)\s*(?:吨|公吨|t\b)/,
    /([\d,，\.]+)\s*(?:吨|公吨)/
  ]);
  if (!q) q = pick([/(?:数量|吨位|供货数量)[^\d\n]{0,12}([\d,，\.]{1,10})/]);
  if (q) put('qty', numClean(q), '数量');

  var p = (tp && tp.price) || pick([
    /(?:单价|价格|含税单价)[^\d]{0,12}([\d,，\.]+)\s*元\s*\/?\s*(?:吨|公吨)/,
    /([\d,，\.]+)\s*元\s*\/\s*(?:吨|公吨)/
  ]);
  if (!p) p = pick([/(?:单价|含税单价)[^\d\n]{0,12}([\d,，\.]{3,10})/]);
  if (p) put('price', numClean(p), '单价');

  /* 「日前」「日（含）前」「日(含当日)之前」「日以前」都视为截止日 */
  var BEFORE = '\\s*(?:[（(]\\s*含(?:当日)?\\s*[)）]\\s*)?(?:之?前|以前)';
  var DATE = '(\\d{4}\\s*年\\s*\\d{1,2}\\s*月\\s*\\d{1,2}\\s*日)';
  var pre = cnDate(pick([
    new RegExp(DATE + '\\s*' + BEFORE + '[^\\n。；;\\d]{0,18}(?:电汇|付清|支付|付款|结清|汇入)')
  ]));
  if (pre) put('prepayDate', pre, '付款截止日期');

  var del = cnDate(pick([
    new RegExp(DATE + '\\s*' + BEFORE + '[^\\n。；;\\d]{0,18}(?:交付|交货|送达|发运|提货|装车)'),
    new RegExp('(?:交付|交货|送达|发运)[^\\n。；;\\d]{0,18}' + DATE)
  ]));
  if (del) put('deliverDate', del, '交付完成日期');

  put('bank', pick([/(?:开户行|开户银行|收款银行)[\s：:]*([^\n，,；;]{3,40})/]), '开户行');
  put('bankno', pick([/(?:银行账号|银行帐号|账号|帐号)[\s：:]*([0-9][0-9\s\-]{7,39})/]), '账号');
  put('taxno', pick([/(?:纳税人识别号|统一社会信用代码|税号)[\s：:]*([0-9A-Za-z]{15,20})/]), '税号');
  put('address', pick([/(?:注册地址|通讯地址|地址|住所)[\s：:]*([^\n，,；;]{4,60})/]), '地址');
  put('contact', pick([/(?:联系人|委托代理人|经办人)[\s：:]*([^\n，,；;]{2,20})/]), '联系人');

  /* ---------- 第二遍：采购单版式容错 ----------
     PDF 常把标签字距拉开（如「合 同 编 号」），或把标签与值拆在相邻两行。
     第一遍只认「标签：值」，这里补齐这两类版式；只填仍为空的字段，不覆盖已识别结果。 */
  function spacedLabels(labels) {
    return labels.map(function (word) {
      return String(word).split('').map(function (ch) {
        /* 括号等正则元字符必须转义，否则会占用捕获组，导致 kv() 取错值 */
        return /[\u4e00-\u9fff]/.test(ch) ? ch + '[\\s\\u3000]*' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('');
    }).join('|');
  }
  function kv(labels, valuePat) {
    var pat = spacedLabels(labels);
    var val = valuePat || '[^\\n]{1,60}';
    var re = new RegExp('(?:^|\\n)[\\s\\u3000]*(?:' + pat + ')[\\s\\u3000]*[:：]?[\\s\\u3000]*(' + val + ')', 'gm');
    var m;
    while ((m = re.exec(src))) {
      var v = cutValue(m[1]);
      if (v) return v;
    }
    /* 标签单独占一行、值在下一行：PDF 表格拆行时常见 */
    var re2 = new RegExp('(?:^|\\n)[\\s\\u3000]*(?:' + pat + ')[\\s\\u3000]*[:：]?[\\s\\u3000]*\\n[\\s\\u3000]*(' + val + ')', 'gm');
    while ((m = re2.exec(src))) {
      var v2 = cutValue(m[1]);
      if (v2) return v2;
    }
    return '';
  }
  /* 标签行带单位、数值独占下一行时，按行号直接取下一行的数字 */
  function kvNextNum(labels) {
    var lines = src.split('\n');
    for (var i = 0; i < lines.length - 1; i++) {
      var hit = labels.some(function (l) { return lines[i].indexOf(l) >= 0; });
      if (!hit || /\d/.test(lines[i])) continue;
      var m = lines[i + 1].match(/^\s*([\d\uFF10-\uFF19,，．.]{1,12})/);
      if (m) return m[1];
    }
    return '';
  }
  function kvCompany(labels) {
    var v = companyName(kv(labels, '[^\\n，,；;]{2,40}'));
    if (v && !/^(需方|乙方|供方|甲方|买方|卖方)/.test(v)) return v;
    return '';
  }
  function fill(key, val, label) { if (!fields[key] && val) put(key, notLabel(val), label); }
  fill('no', kv(['采购合同编号', '合同编号', '合同编码', '协议编号', '采购单号', '订单号', '合同号', '编号'], '[A-Za-z0-9][A-Za-z0-9\\-_\\/.]{3,39}'), '合同编号');
  fill('date', cnDate(kv(['签订日期', '签订时间', '签约日期', '签署日期', '采购日期', '制单日期'], '[^\\n]{6,24}')), '签订日期');
  /* 公司名显式标签优先于第一遍的「取文中第一家公司」启发式：
     启发式会把采购合同里的供方误记为需方，导致带入的往来单位相反。 */
  var supLabel = kvCompany(['供货单位', '供应商', '供方', '卖方', '甲方']);
  var partyLabel = kvCompany(['采购单位', '购货单位', '需方', '买方', '客户', '乙方']);
  /* 供方可以是本公司（销售合同），只有需方才排除本公司 */
  if (partyLabel && nearIssuer(partyLabel)) partyLabel = '';
  if (supLabel) { fields.supplier = supLabel; if (hits.indexOf('供方') < 0) hits.push('供方'); }
  if (partyLabel) { fields.party = partyLabel; if (hits.indexOf('需方') < 0) hits.push('需方'); }
  fill('product', kv(['产品名称', '货物名称', '商品名称', '物料名称', '品名'], '[^\\n]{1,20}'), '产品名称');
  fill('spec', validSpec(kv(['规格型号', '规格', '型号'], '[^\\n]{1,30}')), '规格');
  fill('gran', kv(['粒度', '粒径'], '[^\\n]{1,20}'), '粒度');
  fill('qty', numClean(kv(['合同数量', '供货数量', '采购数量', '合同吨位', '数量', '吨位'], '[\\d\\uFF10-\\uFF19,，．.]{1,12}')) || '', '数量');
  fill('price', numClean(kv(['含税单价', '单价', '价格'], '[\\d\\uFF10-\\uFF19,，．.]{1,12}')) || '', '单价');

  /* OCR 表格常把「单价（元／吨）」「数量（吨）」和数值拆成上下两行；
     标签里带单位时也要一起匹配，否则下一行取值的分支不会命中。 */
  if (!fields.qty) {
    fill('qty', numClean(kv(['合同数量', '数量（吨）', '数量(吨)', '数量', '吨位'], '[\\d\\uFF10-\\uFF19,，．.]{1,12}') || kvNextNum(['数量'])) || '', '数量');
  }
  if (!fields.price) {
    fill('price', numClean(kv(['含税单价', '单价（元／吨）', '单价(元/吨)', '单价'], '[\\d\\uFF10-\\uFF19,，．.]{1,12}') || kvNextNum(['单价'])) || '', '单价');
  }

  var raw = String(text || '');
  var bad = (raw.match(/\ufffd/g) || []).length;
  var nonSpace = raw.replace(/\s/g, '').length;
  var han = (raw.match(/[\u4e00-\u9fff]/g) || []).length;
  var moji = (raw.match(/[\u00a1-\u00bf\u00c0-\u00ff]/g) || []).length;
  var warn = '';
  if (!raw.trim()) warn = '未能从文件中提取到文字';
  else if (bad > 0) warn = '文件文字存在缺字，提取结果可能不准确，请逐项核对';
  else if (nonSpace > 40 && han / nonSpace < 0.05 && moji > 8) warn = '文件文字编码异常（疑似中文乱码），提取结果可能不可用，建议改传可复制文字的 PDF 或 WPS 原件';

  /* 采购单落库需要的七个字段：未匹配项明确返回，由前端列出并留空手工补填 */
  var RECORD_KEYS = ['no', 'party', 'product', 'spec', 'gran', 'qty', 'price'];
  var unmatched = RECORD_KEYS.filter(function (k) {
    if (k === 'party') {
      return !fields.party && !(fields.supplier && fields.supplier !== ISSUER_NAME);
    }
    return !fields[k];
  });
  if (!warn && unmatched.length === RECORD_KEYS.length) {
    warn = '已读取正文，但未匹配到采购单关键字段（合同编号 / 往来单位 / 品类 / 规格 / 粒度 / 合同吨位 / 单价）';
  }

  /* ---------- 20261210：扫描完整性核对（防遗漏 / 防错值） ----------
     suspect：正文里出现了该字段的标签，却没取到值 —— 属于「可能遗漏」，必须提示人工补填；
     checks ：需要人工核对的事项（遗漏、数值交叉校验不符），只提示不改值。 */
  var LABEL_OF = { no: '合同编号', party: '往来单位', product: '品类', spec: '规格', gran: '粒度', qty: '合同吨位', price: '单价' };
  var SRC_LABEL = {
    no: ['合同编号', '合同编码', '协议编号', '合同号', '采购单号', '订单号'],
    party: ['需方', '买方', '购货方', '客户', '采购单位', '购货单位', '供应商', '供货单位', '供方', '卖方'],
    product: ['产品名称', '货物名称', '品名', '商品名称', '物料名称'],
    spec: ['规格型号', '规格', '型号'],
    gran: ['粒度', '粒径'],
    qty: ['数量', '吨位', '合同数量', '供货数量', '采购数量'],
    price: ['单价', '含税单价', '价格']
  };
  var checks = [];
  var suspect = [];
  RECORD_KEYS.forEach(function (k) {
    if (unmatched.indexOf(k) < 0) return;
    var has = SRC_LABEL[k].some(function (w) { return src.indexOf(w) >= 0; });
    if (has) suspect.push(k);
  });
  if (suspect.length) {
    checks.push({
      level: 'warn',
      msg: '正文出现「' + suspect.map(function (k) { return LABEL_OF[k]; }).join('、') +
           '」字样但未取到值，可能遗漏，请对照原件补填'
    });
  }
  /* 金额交叉校验：数量 × 单价 应与正文金额一致，偏差过大说明有漏位或错位 */
  var amountVal = 0;
  var am = src.match(/(?:合同金额|总金额|价税合计|金额|总价|合计)[^\d\n]{0,12}([\d,，．.]{3,14})/);
  if (am) amountVal = numClean(am[1]);
  if (fields.qty && fields.price && amountVal > 0) {
    var calcAmt = Number(fields.qty) * Number(fields.price);
    if (calcAmt > 0 && Math.abs(calcAmt - amountVal) / amountVal > 0.01) {
      checks.push({
        level: 'warn',
        msg: '数量×单价（' + calcAmt.toFixed(2) + '）与正文金额（' + amountVal.toFixed(2) +
             '）不一致，可能有漏位或错位，请核对'
      });
    }
  }

  return {
    fields: fields, hits: hits, warn: warn, chars: raw.replace(/\s/g, '').length,
    matched: RECORD_KEYS.filter(function (k) { return unmatched.indexOf(k) < 0; }),
    unmatched: unmatched,
    suspect: suspect,
    checks: checks,
    amount: amountVal > 0 ? amountVal : 0
  };
}

/* ============================ 入口 ============================ */

/* 图片魔数判定：按文件头而非扩展名，避免改名后的图片被当成纯文本读取二进制。
   PNG / JPEG / GIF / BMP / WEBP(RIFF....WEBP)。 */
function imageKind(buf) {
  if (!buf || buf.length < 4) return '';
  if (buf.length >= 8 && buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.slice(0, 6).toString('latin1'))) return 'gif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  if (buf.length >= 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' &&
      buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return '';
}

/* 直接上传的图片：走 OCR 通道。
   此前 parseDoc 没有图片分支，PNG/JPG 会落到「纯文本兜底」把二进制当文本读，
   既识别不出字段，又会被编号兜底正则从乱码里凑出形如 "CW-go" 的假合同编号。 */
function parseImage(buf, kind) {
  const ocr = ocrImage(buf);
  if (ocr) {
    const engine = lastOcrEngine === 'tesseract' ? '云端中文 OCR' : 'Windows 内置中文 OCR';
    return finish(normalizeOcrSpacing(ocr), 'image',
      '图片已通过 ' + engine + ' 识别，请逐项核对识别结果');
  }
  return finish('', 'image',
    '图片未能完成 OCR（本机 Windows 中文包或云端识别依赖均不可用）。请手工填写，或上传可复制文字的 PDF / Word / Excel 原件');
}

function parseDoc(buf, name) {
  if (!buf || !buf.length) return finish('', 'unknown', '文件为空');
  const ext = extOf(name);
  const four = buf.length >= 4 ? buf.readUInt32BE(0) : 0;
  const isSheet = /^(xlsx|xlsm|xlsb|xls|et|ett|csv)$/.test(ext);
  /* 图片优先于一切文本兜底：图片的二进制内容绝不能当文本解析 */
  const imgKind = imageKind(buf);
  if (imgKind) return parseImage(buf, imgKind);
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return parsePdf(buf);
  /* WinZip 头：可能是 DOCX / XLSX / 新版 WPS(.et)，按内容再分流，避免把表格当 Word 解析 */
  if (four === 0x04034b50) {
    if (isSheet) {
      const sx = parseXlsx(buf);
      if (sx && sx.text) return sx;
    }
    return parseZipDoc(buf);
  }
  /* OLE 复合文档：DOC / XLS / 旧版 WPS(.et) 共用头部，靠扩展名区分 */
  if (four === 0xd0cf11e0) {
    if (isSheet) {
      const sl = parseXls(buf);
      if (sl && sl.text) return sl;
    }
    return parseOleDoc(buf);
  }
  if (ext === 'csv') return finish(buf.toString('utf8'), 'csv', '已按 CSV 文本解析');
  if (isSheet) {
    const sx2 = parseXlsx(buf) || parseXls(buf);
    if (sx2) return sx2;
  }
  if (ext === 'pdf') return parsePdf(buf);
  if (ext === 'docx' || ext === 'wps' || ext === 'wpt') {
    if (buf.slice(0, 4).toString('latin1') === 'PK\u0003\u0004') return parseZipDoc(buf);
    return parseOleDoc(buf);
  }
  if (ext === 'doc') return parseOleDoc(buf);
  // 纯文本兜底
  const t = buf.toString('utf8');
  const printable = t.replace(/[^\x20-\x7e\u4e00-\u9fff\u3000-\u303f\n\r\t]/g, '');
  if (printable.length >= 10) return finish(t, 'text', '按纯文本解析');
  return finish('', ext || 'unknown', '暂不支持解析该格式');
}

/* 异步解析：把可能触发 Windows OCR（spawnSync，最长 60 秒）的解析放到工作线程，
   避免阻塞主事件循环，使 /api/health 等业务请求在 OCR 期间仍可即时响应。
   DOC_PARSE_SYNC=1 可强制回退同步解析；工作线程不可用时自动回退。 */
function parseDocAsync(buf, name) {
  if (process.env.DOC_PARSE_SYNC === '1') return Promise.resolve(parseDoc(buf, name));
  const helperPath = path.join(__dirname, 'doc-parse.js').replace(/\\/g, '/');
  const code = "const { parentPort, workerData } = require('worker_threads');\n" +
    "const dp = require(" + JSON.stringify(helperPath) + ");\n" +
    "try { parentPort.postMessage({ ok: true, r: dp.parseDoc(Buffer.from(workerData.buf), workerData.name) }); }\n" +
    "catch (e) { parentPort.postMessage({ ok: false, error: String(e && e.message || e) }); }\n";
  return new Promise(function (resolve, reject) {
    let w;
    try {
      w = new (require('worker_threads').Worker)(code, {
        eval: true, workerData: { buf: buf, name: String(name || '') }
      });
    } catch (e) {
      return resolve(parseDoc(buf, name));
    }
    let settled = false;
    const timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      try { w.terminate(); } catch (e) { /* ignore */ }
      reject(new Error('文档解析超时（90 秒）'));
    }, 90000);
    if (timer.unref) timer.unref();
    function finish(err, val) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { w.terminate(); } catch (e) { /* ignore */ }
      if (err) reject(err); else resolve(val);
    }
    w.on('message', function (m) {
      if (m && m.ok) finish(null, m.r);
      else finish(new Error((m && m.error) || '解析线程返回错误'));
    });
    w.on('error', function () { finish(null, parseDoc(buf, name)); });
    w.on('exit', function () { finish(null, parseDoc(buf, name)); });
  });
}

module.exports = {
  parseDoc: parseDoc, parseDocAsync: parseDocAsync, parsePdf: parsePdf, parseZipDoc: parseZipDoc, parseOleDoc: parseOleDoc,
  cleanText: cleanText, extractContractFields: extractContractFields, cnDate: cnDate,
  ascii85Decode: ascii85Decode
};
