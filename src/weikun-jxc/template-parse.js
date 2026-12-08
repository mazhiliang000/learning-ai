/**
 * 纬坤寰宸进销平台 - 合同模板解析模块
 * 将上传的 XLSX 模板解析为「可复用的标准字段定义」，并提供按字段映射回填生成文件的能力。
 * 纯 Node.js 内置模块实现，不引入任何第三方依赖；原模板只读，不写回。
 */
'use strict';

const contract = require('./contract');

/* ---------------- 字段词典：标签 → 标准字段 ---------------- */
/* group 仅用于表单分组展示，不参与解析逻辑 */
const FIELD_CATALOG = [
  { key: 'no', labels: ['合同编号', '单号', '编号'], type: 'text', group: 'basic' },
  { key: 'date', labels: ['签订日期', '签订时间', '单据日期', '日期'], type: 'date', group: 'basic' },
  { key: 'supplier', labels: ['供方', '供货方', '卖方', '甲方', '发货单位'], type: 'text', group: 'party' },
  { key: 'party', labels: ['需方', '客户', '买方', '收货单位', '购货单位', '乙方'], type: 'text', group: 'party' },
  { key: 'place', labels: ['签订地点', '交货地点'], type: 'text', group: 'basic' },
  { key: 'product', labels: ['产品名称', '货物名称', '品名', '名称'], type: 'text', group: 'goods' },
  { key: 'spec', labels: ['规格型号', '规格', '型号'], type: 'text', group: 'goods' },
  { key: 'gran', labels: ['粒度'], type: 'text', group: 'goods' },
  { key: 'qty', labels: ['数量', '吨位', '重量', '数量（吨）'], type: 'number', group: 'goods' },
  { key: 'price', labels: ['单价', '单价（元/吨）'], type: 'number', group: 'goods' },
  { key: 'amount', labels: ['结算总价', '合同金额', '价税合计', '金额'], type: 'number', group: 'goods' },
  { key: 'tax', labels: ['税额'], type: 'number', group: 'goods' },
  { key: 'bank', labels: ['开户行'], type: 'text', group: 'account' },
  { key: 'bankno', labels: ['账号'], type: 'text', group: 'account' },
  { key: 'taxno', labels: ['税号'], type: 'text', group: 'account' },
  { key: 'address', labels: ['地址', '地址电话'], type: 'text', group: 'account' },
  { key: 'contact', labels: ['联系人', '联系电话', '运输信息', '运输电话', '电话'], type: 'text', group: 'account' },
  { key: 'carNo', labels: ['车号', '车牌号'], type: 'text', group: 'weigh' },
  { key: 'gross', labels: ['毛重'], type: 'number', group: 'weigh' },
  { key: 'tare', labels: ['皮重'], type: 'number', group: 'weigh' },
  { key: 'net', labels: ['净重'], type: 'number', group: 'weigh' },
  { key: 'impurity', labels: ['扣杂', '杂质'], type: 'number', group: 'weigh' },
  { key: 'packing', labels: ['包装'], type: 'number', group: 'weigh' },
  { key: 'actualWeight', labels: ['结算重量', '实重'], type: 'number', group: 'weigh' },
  { key: 'warehouse', labels: ['仓库'], type: 'text', group: 'weigh' }
];

const LABEL_INDEX = (function () {
  const map = {};
  FIELD_CATALOG.forEach(function (f) {
    f.labels.forEach(function (lb) { if (!map[lb]) map[lb] = f; });
  });
  return map;
})();

const FIELD_LABEL = {
  no: '合同编号', date: '签订日期', supplier: '供方', party: '需方', place: '签订地点',
  product: '产品名称', spec: '规格型号', gran: '粒度', qty: '数量（吨）', price: '单价（元/吨）',
  amount: '合同金额', tax: '税额', bank: '开户行', bankno: '账号', taxno: '税号',
  address: '地址', contact: '联系人', carNo: '车号', gross: '毛重',
  tare: '皮重', net: '净重', impurity: '扣杂', packing: '包装', actualWeight: '结算重量', warehouse: '仓库'
};

/* ---------------- 基础工具 ---------------- */
function unescapeXml(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCodePoint(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (m, d) { return String.fromCodePoint(parseInt(d, 10)); })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function colToNum(col) {
  let n = 0;
  for (let i = 0; i < col.length; i++) n = n * 26 + (col.charCodeAt(i) - 64);
  return n;
}
function numToCol(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
function splitRef(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(String(ref || '').toUpperCase());
  if (!m) return null;
  return { col: colToNum(m[1]), row: Number(m[2]), colName: m[1] };
}

/* ---------------- XLSX 读取 ---------------- */
function readSharedStrings(entries) {
  const file = entries['xl/sharedStrings.xml'];
  if (!file) return [];
  const xml = file.data.toString('utf8');
  const out = [];
  xml.replace(/<si>([\s\S]*?)<\/si>/g, function (m, inner) {
    const parts = [];
    inner.replace(/<t[^>]*>([\s\S]*?)<\/t>/g, function (mm, t) { parts.push(t); return ''; });
    out.push(unescapeXml(parts.join('')));
    return '';
  });
  return out;
}

function readSheet(entries, sheetFile, shared) {
  const file = entries[sheetFile];
  if (!file) return {};
  const xml = file.data.toString('utf8');
  const cells = {};
  const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const refM = /r="([A-Z]+\d+)"/.exec(attrs);
    if (!refM) continue;
    const ref = refM[1];
    const tM = /\bt="([^"]*)"/.exec(attrs);
    const type = tM ? tM[1] : '';
    let text = '';
    if (type === 's') {
      const vM = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (vM) text = shared[Number(vM[1])] || '';
    } else if (type === 'inlineStr') {
      const parts = [];
      inner.replace(/<t[^>]*>([\s\S]*?)<\/t>/g, function (mm, t) { parts.push(t); return ''; });
      text = unescapeXml(parts.join(''));
    } else {
      const vM = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (vM) text = unescapeXml(vM[1]);
    }
    cells[ref] = { ref: ref, text: String(text == null ? '' : text).trim(), type: type };
  }
  return cells;
}

/* ---------------- 标签识别 ---------------- */
function normalizeLabel(text) {
  return String(text || '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[:：*]/g, '')
    .replace(/[一二三四五六七八九十]+、/g, '')
    .trim();
}
function matchField(labelText) {
  const norm = normalizeLabel(labelText);
  if (!norm) return null;
  if (LABEL_INDEX[norm]) return LABEL_INDEX[norm];
  // 允许「合同编号（大写）」等前缀匹配，但限制长度避免误判
  const keys = Object.keys(LABEL_INDEX);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (norm.indexOf(k) === 0 && norm.length <= k.length + 4) return LABEL_INDEX[k];
  }
  return null;
}

/**
 * 解析模板 Buffer，返回标准字段定义
 * @returns {{title:string,type:string,fields:Array,sheetFile:string,stats:Object}}
 */
function parseTemplate(buf, fileName) {
  const entries = contract.unzip(buf);
  const shared = readSharedStrings(entries);
  const sheetFiles = Object.keys(entries).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort();
  const sheetFile = sheetFiles[0];
  if (!sheetFile) throw new Error('模板缺少工作表');
  const cells = readSheet(entries, sheetFile, shared);
  const refs = Object.keys(cells);

  // 标题：优先 A1，其次前 3 行内最靠上、最长的文本
  let title = '';
  if (cells['A1'] && cells['A1'].text) title = cells['A1'].text;
  if (!title) {
    const headCandidates = refs.filter(function (r) { const p = splitRef(r); return p && p.col <= 3 && p.row <= 3 && cells[r].text; });
    headCandidates.sort(function (a, b) {
      const pa = splitRef(a), pb = splitRef(b);
      if (pa.row !== pb.row) return pa.row - pb.row;
      return cells[b].text.length - cells[a].text.length;
    });
    if (headCandidates.length) title = cells[headCandidates[0]].text;
  }
  if (!title) {
    title = refs.filter(function (r) { return cells[r].text; })
      .map(function (r) { return cells[r].text; })
      .sort(function (a, b) { return b.length - a.length; })[0] || (fileName || '合同模板');
  }

  // 字段识别：区分「标签-值同行」与「表头行（值在下一行同列）」两种版式
  // 先统计每行的标签数量：同一行出现 3 个及以上标签，判定为表头行
  const labelRowCount = {};
  refs.forEach(function (ref) {
    const cell = cells[ref];
    if (!cell.text || cell.text.length > 24) return;
    if (!matchField(cell.text)) return;
    const p = splitRef(ref);
    if (!p) return;
    labelRowCount[p.row] = (labelRowCount[p.row] || 0) + 1;
  });
  const headerRows = {};
  Object.keys(labelRowCount).forEach(function (r) { if (labelRowCount[r] >= 3) headerRows[r] = true; });

  const found = {};
  refs.forEach(function (ref) {
    const cell = cells[ref];
    if (!cell.text || cell.text.length > 24) return;
    const field = matchField(cell.text);
    if (!field) return;
    const p = splitRef(ref);
    if (!p) return;
    if (found[field.key]) return;
    let valueRef = null;
    if (headerRows[p.row]) {
      const belowRef = numToCol(p.col) + (p.row + 1);
      if (cells[belowRef]) valueRef = belowRef;
    } else {
      for (let step = 1; step <= 4; step++) {
        const cand = numToCol(p.col + step) + p.row;
        if (cells[cand]) { valueRef = cand; break; }
      }
    }
    found[field.key] = {
      key: field.key,
      label: FIELD_LABEL[field.key] || field.labels[0],
      type: field.type,
      group: field.group,
      required: ['no', 'party', 'product', 'qty', 'price'].indexOf(field.key) >= 0,
      labelCell: ref,
      cell: valueRef
    };
  });

  const fields = Object.keys(found).map(function (k) { return found[k]; }).sort(function (a, b) {
    const order = FIELD_CATALOG.map(function (f) { return f.key; });
    return order.indexOf(a.key) - order.indexOf(b.key);
  });

  const allText = refs.map(function (r) { return cells[r].text; }).join(' ');
  const weighKeys = ['carNo', 'gross', 'tare', 'net', 'impurity', 'actualWeight'];
  const weighHits = weighKeys.filter(function (k) { return !!found[k]; }).length;
  const type = (/磅单/.test(title) || weighHits >= 3) ? 'weigh' : 'contract';

  return {
    title: title,
    type: type,
    fields: fields,
    sheetFile: sheetFile,
    stats: { cells: refs.length, strings: shared.length, fields: fields.length, merged: (entries[sheetFile].data.toString('utf8').match(/<mergeCell /g) || []).length }
  };
}

/**
 * 按字段映射回填模板，返回新的 XLSX Buffer（原模板不变）
 * @param {Buffer} buf 模板文件
 * @param {Array} fields parseTemplate 返回的字段（需含 cell）
 * @param {Object} values {字段key: 值}
 */
function fillTemplate(buf, fields, values) {
  const entries = contract.unzip(buf);
  const sheetFiles = Object.keys(entries).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); }).sort();
  const sheetFile = (fields && fields.sheetFile) || sheetFiles[0];
  if (!sheetFile || !entries[sheetFile]) throw new Error('模板缺少工作表');
  let sheet = entries[sheetFile].data.toString('utf8');
  const filled = [];
  (fields || []).forEach(function (f) {
    if (!f.cell) return;
    const raw = values ? values[f.key] : '';
    if (raw === undefined || raw === null || raw === '') return;
    if (sheet.indexOf('<c r="' + f.cell + '"') < 0) return;
    if (f.type === 'number') {
      const n = Number(raw);
      if (!isFinite(n)) return;
      sheet = contract.setCell(sheet, f.cell, n, 'number');
    } else {
      sheet = contract.setCell(sheet, f.cell, String(raw), 'text');
    }
    filled.push(f.key);
  });
  entries[sheetFile].data = Buffer.from(sheet, 'utf8');
  return { buffer: contract.zip(entries), filled: filled, sheetFile: sheetFile };
}

module.exports = {
  parseTemplate: parseTemplate,
  fillTemplate: fillTemplate,
  FIELD_CATALOG: FIELD_CATALOG,
  FIELD_LABEL: FIELD_LABEL
};
