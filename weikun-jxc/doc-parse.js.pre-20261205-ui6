/**
 * 合同文件文本解析（纯 Node.js 内置模块，无第三方依赖）
 * 支持：PDF（文本型，含 ToUnicode CMap）、DOCX / OOXML 型 WPS、DOC / 二进制 WPS（OLE）
 * 返回 { text, chars, format, note }
 */
'use strict';

const zlib = require('zlib');

const MAX_TEXT = 40000;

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
  if (t.length > MAX_TEXT) t = t.slice(0, MAX_TEXT) + '\n…（内容过长，已截断）';
  return {
    text: t,
    chars: t.replace(/\s/g, '').length,
    format: format,
    note: note || ''
  };
}

function tryInflate(buf) {
  const opts = [{}, { finishFlush: zlib.constants.Z_SYNC_FLUSH }];
  for (const o of opts) {
    try { return zlib.inflateSync(buf, o); } catch (e) { /* next */ }
    try { return zlib.inflateRawSync(buf, o); } catch (e) { /* next */ }
  }
  return null;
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
    const dict = head.slice(Math.max(0, s - 800), s);
    const raw = buf.slice(start, e);
    streams.push({ dict: dict, raw: raw });
    pos = e + 9;
  }
  const contents = [];
  streams.forEach(function (st) {
    let data = st.raw;
    if (/\/FlateDecode/.test(st.dict)) {
      const inf = tryInflate(data);
      if (inf) data = inf;
    }
    const t = data.toString('latin1');
    if (/beginbfchar|beginbfrange/.test(t)) parseCMap(t, map);
    if (/\bBT\b/.test(t) && /(Tj|TJ)/.test(t) && !/beginbfchar|beginbfrange/.test(t)) contents.push(t);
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
  const out = uniq.join('\n');
  const note = out ? ('已从 PDF 提取文本（' + Object.keys(map).length + ' 个字符映射）') : 'PDF 未包含可提取的文本层，可能为扫描件或图片型 PDF';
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

function cnDate(s) {
  var m = String(s || '').match(/(\d{4})\s*[年\-\/\.]\s*(\d{1,2})\s*[月\-\/\.]\s*(\d{1,2})/);
  if (!m) return '';
  var mo = parseInt(m[2], 10), dd = parseInt(m[3], 10);
  if (!(mo >= 1 && mo <= 12) || !(dd >= 1 && dd <= 31)) return '';
  return m[1] + '-' + ('0' + mo).slice(-2) + '-' + ('0' + dd).slice(-2);
}

function numClean(s) {
  var n = parseFloat(String(s == null ? '' : s).replace(/[,，\s]/g, ''));
  return isFinite(n) ? n : 0;
}

function extractContractFields(text) {
  /* 保留换行：字段取值不得跨行；同一行内的多个「标签：值」由 cutValue 切断 */
  var src = flatText(text);
  var fields = {};
  var hits = [];

  function cutValue(v) {
    var s = String(v == null ? '' : v);
    /* 命中下一个「标签：」即截断（如 "硅粒 规格型号：3-10" → "硅粒"） */
    s = s.replace(/[\s\u3000]*[^\s\u3000：:]{2,10}[：:][\s\S]*$/, '');
    s = s.replace(/[\s\u3000，,；;。、:：]+$/, '');
    return s.replace(/^[\s\u3000：:"“”]+/, '').trim();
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

  put('no', pick([
    /(?:合同编号|合同编码|协议编号|合同号|编号)[\s：:]*([A-Za-z0-9][A-Za-z0-9\-_\/\.]{3,39})/
  ]), '合同编号');

  var d = cnDate(pick([
    /(?:签订日期|签订时间|签约日期|签署日期)[\s：:]*([^\s，,；;]{6,24})/,
    /签订于[\s：:]?\s*([^\s，,；;]{6,24})/
  ]));
  put('date', d, '签订日期');

  put('supplier', company(pick([
    /供方[（(]?甲方[)）]?[\s：:]*([^\n，,；;]{2,40})/,
    /甲方[（(]?供方[)）]?[\s：:]*([^\n，,；;]{2,40})/,
    /(?:供方|卖方|供货方)[\s：:]*([^\n，,；;]{2,40})/
  ])), '供方');

  put('party', company(pick([
    /需方[（(]?乙方[)）]?[\s：:]*([^\n，,；;]{2,40})/,
    /乙方[（(]?需方[)）]?[\s：:]*([^\n，,；;]{2,40})/,
    /(?:需方|买方|购货方|客户)[\s：:]*([^\n，,；;]{2,40})/
  ])), '需方');

  put('place', pick([/(?:签订地点|签约地点|签订地)[\s：:]*([^\n，,；;]{2,20})/]), '签订地点');

  put('product', pick([
    /(?:产品名称|货物名称|品名|商品名称)[\s：:]*([^\n，,；;]{1,20})/
  ]), '产品名称');

  put('spec', pick([
    /(?:规格型号|规格|型号)[\s：:]*([^\n，,；;]{1,30})/
  ]), '规格');

  put('gran', pick([/(?:粒度|粒径)[\s：:]*([^\n，,；;]{1,20})/]), '粒度');

  var q = pick([
    /(?:数量|吨位|供货数量|合计数量)[\s：:（(]*([\d,，\.]+)\s*(?:吨|公吨|t\b)/,
    /([\d,，\.]+)\s*(?:吨|公吨)/
  ]);
  if (q) put('qty', numClean(q), '数量');

  var p = pick([
    /(?:单价|价格|含税单价)[^\d]{0,12}([\d,，\.]+)\s*元\s*\/?\s*(?:吨|公吨)/,
    /([\d,，\.]+)\s*元\s*\/\s*(?:吨|公吨)/
  ]);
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

  var raw = String(text || '');
  var bad = (raw.match(/\ufffd/g) || []).length;
  var nonSpace = raw.replace(/\s/g, '').length;
  var han = (raw.match(/[\u4e00-\u9fff]/g) || []).length;
  var moji = (raw.match(/[\u00a1-\u00bf\u00c0-\u00ff]/g) || []).length;
  var warn = '';
  if (!raw.trim()) warn = '未能从文件中提取到文字';
  else if (bad > 0) warn = '文件文字存在缺字，提取结果可能不准确，请逐项核对';
  else if (nonSpace > 40 && han / nonSpace < 0.05 && moji > 8) warn = '文件文字编码异常（疑似中文乱码），提取结果可能不可用，建议改传可复制文字的 PDF 或 WPS 原件';

  return { fields: fields, hits: hits, warn: warn, chars: raw.replace(/\s/g, '').length };
}

/* ============================ 入口 ============================ */

function parseDoc(buf, name) {
  if (!buf || !buf.length) return finish('', 'unknown', '文件为空');
  const ext = extOf(name);
  const four = buf.length >= 4 ? buf.readUInt32BE(0) : 0;
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return parsePdf(buf);
  if (four === 0x04034b50) return parseZipDoc(buf);
  if (four === 0xd0cf11e0) return parseOleDoc(buf);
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

module.exports = {
  parseDoc: parseDoc, parsePdf: parsePdf, parseZipDoc: parseZipDoc, parseOleDoc: parseOleDoc,
  cleanText: cleanText, extractContractFields: extractContractFields, cnDate: cnDate
};
