/**
 * 原始数据快照 — 完整保留源文件中的业务数据，未做任何修改。
 * 来源：进销经营平台_本地版.html 中 <script id="APP_DB"> 节点。
 * 新增字段 products 为在原始数据基础上派生的商品档案（由历史单据中的产品名称+规格去重生成）。
 */
/* 夏伟合金业务 — 空白初始账套：客户、产品、单据、发票、合同均为空 */
window.ORIGINAL_DB = {
  "savedAt": new Date().toISOString(),
  "initialized": true,
  "clients": [],
  "invoices": [],
  "records": [],
  "contracts": []
};

/* 产品口径统一由 product-taxonomy.js 提供（唯一事实来源）：
 *   产品名称 = 硅铁 / 硅锰 / 煤质增碳剂 / 低氮增碳剂
 *   规格     = 原产品名称（硅粒、硅粉…）
 *   粒度     = 原规格（3-10、0-3…） */
window.PRODUCT_NAMES = (window.ProductTaxonomy || {}).PRODUCT_NAMES || ["硅铁","硅锰","煤质增碳剂","低氮增碳剂"];
window.SPEC_NAMES = (window.ProductTaxonomy || {}).LEGACY_PRODUCT_NAMES || ["硅粒","硅粉","硅渣"];
window.GRAN_NAMES = (window.ProductTaxonomy || {}).GRAN_NAMES || ["0-3","3-5","3-8","3-10"];
/* 夏伟合金业务 — 独立账套，不设途径企业；保留常量仅为兼容旧代码引用 */
window.CHANNEL_NAMES = [];

/**
 * 基于原始单据派生商品档案（不修改原始记录）。
 * 每种 (产品名称 + 规格 + 粒度) 组合生成一条商品，记录其历史采购/销售单价用于参考。
 */
window.deriveProducts = function (records) {
  var map = {};
  records.forEach(function (r) {
    var key = [r.product || '', r.spec || '', r.gran || ''].join('|');
    if (!map[key]) map[key] = { id: 'p-' + Object.keys(map).length, name: r.product, spec: r.spec || '', gran: r.gran || '', unit: '吨', category: '', note: '', buyPrice: 0, sellPrice: 0, buyCount: 0, sellCount: 0 };
    var p = Number(r.price) || 0;
    if (r.type === '采购') { map[key].buyCount++; if (p > map[key].buyPrice) map[key].buyPrice = p; }
    else { map[key].sellCount++; if (p > map[key].sellPrice) map[key].sellPrice = p; }
  });
  return Object.keys(map).map(function (k) { return map[k]; });
};
