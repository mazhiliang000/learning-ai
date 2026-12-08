/**
 * 纬坤寰宸进销平台 - 出库磅单生成模块
 * 以《过磅单.xlsx》为只读模板，按销售单据/合同数据填充后返回 XLSX Buffer。
 * 模板原件不改写；生成结果仅作为下载内容返回浏览器。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const contract = require('./contract');
const taxonomy = require('./js/product-taxonomy');

const WEIGH_TEMPLATE = path.join(__dirname, 'assets', '过磅单.xlsx');

/* 净重大写：整数部分用中文大写，小数部分逐位读取，如 35.24 → 叁拾伍点贰肆 */
function weightToCn(value) {
  const v = Math.round((Number(value) || 0) * 1000) / 1000;
  if (!isFinite(v) || v === 0) return '零';
  const s = String(v);
  const parts = s.split('.');
  const intPart = contract.intToCn(Number(parts[0]));
  if (!parts[1]) return intPart;
  const digits = parts[1].split('').map(function (d) { return contract.CN_DIGITS[Number(d)]; }).join('');
  return intPart + '点' + digits;
}

/**
 * 模板表头文字口径统一：实重→结算重量、杂质→扣杂、运输电话→运输信息。
 * 只改共享字符串里的这 3 个标签，单元格位置、公式、样式与版式均保持原样。
 */
function patchLabels(xml) {
  return String(xml)
    .replace(/(<t[^>]*>)实重(<\/t>)/g, '$1结算重量$2')
    .replace(/(<t[^>]*>)杂质(<\/t>)/g, '$1扣杂$2')
    .replace(/(<t[^>]*>)运输电话(<\/t>)/g, '$1运输信息$2');
}

/**
 * 生成出库磅单 XLSX
 * @param {Object} p {date, no, party, supplier, warehouse, phone, loadDate, cert,
 *                    carNo, product, spec, gross, tare, net, impurity, packing, actual, note}
 * date = 签订日期（签订合同时间，保持不变）；loadDate = 装车时间（独立录入，写入 B5）
 */
function generateWeighSlip(p) {
  p = p || {};
  const raw = fs.readFileSync(WEIGH_TEMPLATE);
  const entries = contract.unzip(raw);
  let sheet = entries['xl/worksheets/sheet1.xml'].data.toString('utf8');
  if (entries['xl/sharedStrings.xml']) {
    const ss = entries['xl/sharedStrings.xml'].data.toString('utf8');
    entries['xl/sharedStrings.xml'].data = Buffer.from(patchLabels(ss), 'utf8');
  }

  const date = p.date || new Date().toISOString().slice(0, 10);
  /* 装车时间独立取 p.loadDate，不再回落到签订日期；未填则留空 */
  const loadDate = p.loadDate || '';
  const gross = contract.round2(p.gross);
  const tare = contract.round2(p.tare);
  const impurity = contract.round2(p.impurity);
  const packing = contract.round2(p.packing);
  const net = p.net !== undefined && p.net !== '' && p.net !== null
    ? contract.round2(p.net)
    : contract.round2(gross - tare);
  const actual = p.actual !== undefined && p.actual !== '' && p.actual !== null
    ? contract.round2(p.actual)
    : contract.round2(net - impurity - packing);

  /* 抬头固定为纬坤寰宸工贸：途径企业已下线，忽略外部传入的其他主体，避免导出串企业 */
  sheet = contract.setCell(sheet, 'A1', '宁夏纬坤寰宸工贸有限公司 出 库 磅 单', 'text');
  sheet = contract.setCell(sheet, 'B2', contract.excelSerial(date), 'number');
  if (p.no) sheet = contract.setCell(sheet, 'B3', p.no, 'text');
  if (p.party) sheet = contract.setCell(sheet, 'B4', p.party, 'text');
  if (p.warehouse) sheet = contract.setCell(sheet, 'F3', p.warehouse, 'text');
  if (p.phone) sheet = contract.setCell(sheet, 'F4', p.phone, 'text');
  if (loadDate) sheet = contract.setCell(sheet, 'B5', contract.excelSerial(loadDate), 'number');
  if (p.cert) sheet = contract.setCell(sheet, 'F5', p.cert, 'text');
  if (p.carNo) sheet = contract.setCell(sheet, 'A7', p.carNo, 'text');
  /* 名称/规格以所选品种为准，历史连字符写法先归一为「品类/规格」再拆列，
     保证 Excel 与页面磅单预览的字段、格式完全一致。 */
  const combined = taxonomy.normalizeName(p.name || taxonomy.combineName(p.product, p.spec));
  const parts = taxonomy.splitName(combined);
  const product = parts.product || String(p.product || '').trim();
  const spec = parts.spec || String(p.spec || '').trim();
  if (product) sheet = contract.setCell(sheet, 'B7', product, 'text');
  /* 模板只有「规格」一列；粒度无独立列，合并为「规格 粒度」输出，避免丢信息 */
  const specText = taxonomy.formatSpec(spec, p.gran);
  if (specText) sheet = contract.setCell(sheet, 'C7', specText, 'text');
  sheet = contract.setCell(sheet, 'D7', gross, 'number');
  sheet = contract.setCell(sheet, 'E7', tare, 'number');
  sheet = contract.setCell(sheet, 'F7', net, 'number');
  sheet = contract.setCell(sheet, 'G7', impurity, 'number');
  sheet = contract.setCell(sheet, 'H7', packing, 'number');
  // I7 原为公式 =F7-G7-H7，保留公式并写入缓存值，Excel/WPS 打开会自动重算
  sheet = contract.setCell(sheet, 'I7', actual, 'formulaCache');
  // B8 原为 TEXT 公式，直接写入规范大写文本，避免依赖公式在非中文环境下的解析差异
  sheet = contract.setCell(sheet, 'B8', weightToCn(net), 'text');
  if (p.note) sheet = contract.setCell(sheet, 'B9', p.note, 'text');

  entries['xl/worksheets/sheet1.xml'].data = Buffer.from(sheet, 'utf8');
  return contract.zip(entries);
}

module.exports = { generateWeighSlip: generateWeighSlip, weightToCn: weightToCn };
