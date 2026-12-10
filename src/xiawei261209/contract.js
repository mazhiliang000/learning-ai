/**
 * 夏伟合金业务 - 合同生成模块
 * 纯 Node.js 内置模块实现：读取 XLSX 模板副本 → 填充单元格 → 重新打包输出。
 * 原合同模板文件只读，绝不写回；生成结果仅作为下载内容返回浏览器。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TEMPLATE_FILE = path.join(__dirname, 'assets', '铁合金SF合同模板.xlsx');

/* ---------------- CRC32 ---------------- */
const CRC_TABLE = (function () {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/* ---------------- ZIP 解压 / 打包 ---------------- */
function unzip(buf) {
  let eocd = -1;
  const lower = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= lower; i--) {
    if (buf.readUInt32LE(i) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('XLSX 结构无效：未找到 EOCD');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014B50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.slice(dataStart, dataStart + compSize);
    let data;
    try { data = method === 8 ? zlib.inflateRawSync(comp) : Buffer.from(comp); }
    catch (e) { data = Buffer.from(comp); }
    out[name] = { data: data, method: method };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  Object.keys(entries).forEach(function (name) {
    const ent = entries[name];
    const data = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(String(ent.data), 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const method = ent.method || 8;
    const comp = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014B50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    centrals.push(cd, nameBuf);

    offset += local.length + nameBuf.length + comp.length;
  });
  const cdSize = centrals.reduce(function (s, b) { return s + b.length; }, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat(locals.concat(centrals, [eocd]));
}

/* ---------------- XML 单元格工具 ---------------- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/**
 * 设置单元格值，保留原样式 s 属性与公式 f（若有）。
 * kind: 'text' | 'number' | 'formulaCache'
 */
function setCell(xml, ref, value, kind, asStringCache) {
  const start = xml.indexOf('<c r="' + ref + '"');
  if (start < 0) throw new Error('模板缺少单元格 ' + ref);
  const attrsEnd = xml.indexOf('>', start);
  const attrs = xml.slice(start + 3, attrsEnd);
  const selfClose = attrs.charAt(attrs.length - 1) === '/';
  let end;
  if (selfClose) end = attrsEnd + 1;
  else end = xml.indexOf('</c>', attrsEnd) + 4;
  if (end < attrsEnd) throw new Error('单元格闭合异常 ' + ref);

  let cleanAttrs = attrs.replace(/\/$/, '').replace(/\s+t="[^"]*"/g, '').trim();
  let inner = '';
  let tAttr = '';
  if (kind === 'text') {
    tAttr = ' t="inlineStr"';
    inner = '<is><t>' + esc(value) + '</t></is>';
  } else if (kind === 'number') {
    const num = Number(value);
    inner = '<v>' + (isFinite(num) ? num : 0) + '</v>';
  } else if (kind === 'formulaCache') {
    const oldInner = selfClose ? '' : xml.slice(attrsEnd + 1, end - 4);
    const fm = oldInner.match(/<f[^>]*>[\s\S]*?<\/f>|<f[^>]*\/>/);
    inner = (fm ? fm[0] : '') + '<v>' + esc(value) + '</v>';
    if (asStringCache) tAttr = ' t="str"';
  }
  const replacement = '<c ' + cleanAttrs + tAttr + '>' + inner + '</c>';
  return xml.slice(0, start) + replacement + xml.slice(end);
}

/* ---------------- 日期与金额 ---------------- */
function excelSerial(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  if (!m) return excelSerial(new Date().toISOString().slice(0, 10));
  return Math.floor((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000);
}
function cnDay(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  if (!m) return cnDay(new Date().toISOString().slice(0, 10));
  return m[1] + '年' + (+m[2]) + '月' + (+m[3]) + '日';
}
function contractNo(dateStr, suffix) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
  const d = m ? (m[1] + m[2] + m[3]) : new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return 'XW-' + d + (suffix ? '-' + suffix : '');
}

const CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const CN_UNITS = ['', '拾', '佰', '仟'];
function intToCn(n) {
  if (n === 0) return '零';
  let s = String(Math.floor(n));
  let out = '';
  let zeroFlag = false;
  for (let i = 0; i < s.length; i++) {
    const d = +s.charAt(i);
    const pos = s.length - i - 1;
    if (d === 0) {
      if (!zeroFlag && pos > 0) { out += '零'; zeroFlag = true; }
    } else {
      out += CN_DIGITS[d] + CN_UNITS[pos % 4];
      zeroFlag = false;
    }
    if (pos % 4 === 0 && pos > 0) out += pos >= 8 ? '亿' : '万';
  }
  return out.replace(/零+/g, '零').replace(/零$/, '');
}
function amountToCn(amount) {
  const v = Math.round(Number(amount || 0) * 100) / 100;
  if (!isFinite(v) || v <= 0) return '零元整';
  const yuan = Math.floor(v);
  const jiao = Math.floor((v - yuan) * 10 + 0.0001);
  const fen = Math.round((v - yuan) * 100) - jiao * 10;
  let s = intToCn(yuan) + '元';
  if (jiao === 0 && fen === 0) return s + '整';
  if (jiao > 0) s += CN_DIGITS[jiao] + '角';
  else if (fen > 0) s += '零';
  if (fen > 0) s += CN_DIGITS[fen] + '分';
  else if (jiao === 0) s += '整';
  return s;
}

/* ---------------- 主生成函数 ---------------- */
function round2(v) { return Math.round((Number(v) || 0) * 100) / 100; }

/**
 * 生成合同 XLSX Buffer
 * @param {Object} p 参数：
 *   date 签订日期 YYYY-MM-DD；no 合同编号；supplier 供方；buyer 需方；
 *   product 产品名称；spec 规格；qty 数量；price 单价；
 *   bank/bankno/taxno/address/contact 需方账户信息；goods 货物说明；place 签订地点
 */
/* '2026-12-05' → '2026年12月05日'（与合同条款写法一致） */
function cnSlashToCn(v) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(v || '').trim());
  if (!m) return String(v || '').trim();
  const mm = ('0' + m[2]).slice(-2);
  const dd = ('0' + m[3]).slice(-2);
  return m[1] + '年' + mm + '月' + dd + '日';
}

/* 在 sharedStrings 的富文本 run 中替换条款占位日期（保持原 run 的字体、下划线等格式）
 * 源模板形如： <t>2026</t> … <t>年</t> … <t>00</t> … <t>月</t> … <t>00</t> … <t>日</t>
 */
function fillTermDates(ss, preText, delText) {
  // 末段「日」可能与后续文字同处一个 run（<t>日（含）…</t>），故只匹配 <t>日 前缀
  const re = /<t>\d{4}<\/t>(?:(?!<t>)[\s\S])*?<t>年<\/t>(?:(?!<t>)[\s\S])*?<t>\d{2}<\/t>(?:(?!<t>)[\s\S])*?<t>月<\/t>(?:(?!<t>)[\s\S])*?<t>\d{2}<\/t>(?:(?!<t>)[\s\S])*?<t>日/g;
  let idx = 0;
  return ss.replace(re, (m) => {
    idx++;
    const use = idx === 1 ? preText : (idx === 2 ? delText : '');
    if (!use) return m;
    const parts = /^(\d{4})年(\d{2})月(\d{2})日$/.exec(use);
    if (!parts) return m;
    let monthDone = false;
    return m.replace(/<t>(\d{4}|\d{2})<\/t>/g, (mm, val) => {
      if (val.length === 4) return '<t>' + parts[1] + '</t>';
      // 两处两位数字：先月、后日
      const out = monthDone ? parts[3] : parts[2];
      monthDone = true;
      return '<t>' + out + '</t>';
    });
  });
}

/* 在共享字符串中替换运输提供方占位符（保持原 run 的字体/下划线格式） */
function fillTransportParty(ss, party) {
  const val = esc(String(party || '供方').trim() || '供方');
  // 模板中是「交货地点为供方指定厂库，运输由{{transportParty}}提供。」所在的富文本 run，只替换占位符本体
  return ss.replace(/\{\{transportParty\}\}/g, val);
}

function generateContract(p) {
  p = p || {};
  const date = p.date || new Date().toISOString().slice(0, 10);
  const qty = round2(p.qty);
  const price = round2(p.price);
  const amount = round2(qty * price);
  const tax = round2(amount - amount / 1.13);
  const noTax = round2(amount / 1.13);
  const no = p.no || contractNo(date);
  /* 供方按录入值生成（不再固定本公司），留空时回落到内置主体；
     需方为客户，对方账户统一写入 H 区。 */
  const DEFAULT_ISSUER = '宁夏纬坤寰宸工贸有限公司';
  const supplier = String(p.supplier == null ? '' : p.supplier).trim() || DEFAULT_ISSUER;
  const buyer = p.buyer || '';

  const raw = fs.readFileSync(TEMPLATE_FILE);
  const entries = unzip(raw);
  let sheet = entries['xl/worksheets/sheet1.xml'].data.toString('utf8');
  let ss = entries['xl/sharedStrings.xml'].data.toString('utf8');

  // 签订日期、合同编号、签订地点
  sheet = setCell(sheet, 'I5', excelSerial(date), 'number');
  sheet = setCell(sheet, 'I3', no, 'formulaCache', true);
  if (p.place) {
    // 签订地点 I4 为共享字符串索引 6，改为内联文本
    sheet = setCell(sheet, 'I4', p.place, 'text');
  }

  // 供方（含两处公式缓存联动）
  sheet = setCell(sheet, 'B3', supplier, 'text');
  sheet = setCell(sheet, 'B17', supplier, 'formulaCache', true);
  sheet = setCell(sheet, 'B26', supplier, 'formulaCache', true);

  // 供方账户：客户档案有资料时按档案写入；内置主体沿用模板固定值；
  // 其他主体且无档案资料时清空，避免把别家账户打到合同上。
  if (p.supplierBank && typeof p.supplierBank === 'object') {
    const sb = p.supplierBank;
    if (sb.bank) sheet = setCell(sheet, 'B18', sb.bank, 'text');
    if (sb.account) sheet = setCell(sheet, 'B19', sb.account, 'text');
    if (sb.taxno) sheet = setCell(sheet, 'B20', sb.taxno, 'text');
    if (sb.addr) sheet = setCell(sheet, 'B27', sb.addr, 'text');
    if (sb.legal) sheet = setCell(sheet, 'B28', sb.legal, 'text');
  } else if (supplier !== DEFAULT_ISSUER) {
    ['B18', 'B19', 'B20', 'B27', 'B28'].forEach(function (ref) { sheet = setCell(sheet, ref, '', 'text'); });
  }

  // 需方（含两处公式缓存联动）
  sheet = setCell(sheet, 'B4', buyer, 'text');
  sheet = setCell(sheet, 'H17', buyer, 'formulaCache', true);
  sheet = setCell(sheet, 'H26', buyer, 'formulaCache', true);

  // 产品、规格、数量、单价、货物说明
  // 模板只有「规格型号」一列，粒度没有独立列：按「规格 粒度」合并输出，避免导出丢粒度
  const specText = [String(p.spec || '').trim(), String(p.gran || '').trim()].filter(Boolean).join(' ');
  sheet = setCell(sheet, 'A7', p.product || '硅铁', 'text');
  sheet = setCell(sheet, 'B7', specText, 'text');
  sheet = setCell(sheet, 'C7', qty, 'number');
  sheet = setCell(sheet, 'E7', price, 'number');
  sheet = setCell(sheet, 'J7', p.goods || '', 'text');

  // 金额公式缓存值（公式保留，Excel/WPS 打开会自动重算）
  sheet = setCell(sheet, 'I7', amount, 'formulaCache');
  sheet = setCell(sheet, 'H7', noTax, 'formulaCache');
  sheet = setCell(sheet, 'G7', tax, 'formulaCache');
  sheet = setCell(sheet, 'C9', qty, 'formulaCache');
  sheet = setCell(sheet, 'I9', amount, 'formulaCache');
  // 模板 C10 的 TEXT(...,"[dbnum2]") 公式缺少格式主体，Excel 打开会重算成「元整」。
  // 合同为生成即固定的文件，直接写入正确大写金额文本，避免依赖该缺陷公式。
  sheet = setCell(sheet, 'C10', amountToCn(amount), 'text');

  // 对方（需方）账户信息：统一写 H 区；供方账户沿用模板固定值
  [['H18', p.bank], ['H19', p.bankno], ['H20', p.taxno], ['H27', p.address], ['H28', p.contact]]
    .forEach(function (pair) { if (pair[1]) sheet = setCell(sheet, pair[0], pair[1], 'text'); });

  // 结算条款中的两处日期：优先取合同可改字段（付款截止日 / 交付完成日），
  // 未填时沿用签订日期（保持原导出行为）。模板把日期拆成多个 <t> 片段，
  // 因此按 run 序列替换，原有加粗/下划线格式不变。
  const preText = cnSlashToCn(p.prepayDate) || cnSlashToCn(date);
  const delText = cnSlashToCn(p.deliverDate) || cnSlashToCn(date);
  ss = fillTermDates(ss, preText, delText);
  // 运输提供方：默认「供方」（场景二），可由合同可改字段指定
  ss = fillTransportParty(ss, p.transportParty);

  entries['xl/worksheets/sheet1.xml'].data = Buffer.from(sheet, 'utf8');
  entries['xl/sharedStrings.xml'].data = Buffer.from(ss, 'utf8');
  return zip(entries);
}

module.exports = {
  generateContract: generateContract,
  contractNo: contractNo,
  amountToCn: amountToCn,
  excelSerial: excelSerial,
  // 供模板解析、过磅单生成等模块复用（只读工具，不改变原有行为）
  unzip: unzip,
  zip: zip,
  setCell: setCell,
  esc: esc,
  round2: round2,
  intToCn: intToCn,
  CN_DIGITS: CN_DIGITS
};
