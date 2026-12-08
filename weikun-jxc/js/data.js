/**
 * 原始数据快照 — 完整保留源文件中的业务数据，未做任何修改。
 * 来源：进销经营平台_本地版.html 中 <script id="APP_DB"> 节点。
 * 新增字段 products 为在原始数据基础上派生的商品档案（由历史单据中的产品名称+规格去重生成）。
 */
window.ORIGINAL_DB = {
  "savedAt": "2026-11-21T04:25:01.350Z",
  "initialized": true,
  "clients": [
    {"id":"c1795231430996","bank":"","name":"河南砚鑫供应链有限责任公司","note":"","phone":"16692256659","taxno":"","bankno":"","account":"","address":"","contact":"焦好运","category":"供应商"},
    {"name":"宁夏合盛丰源新材料科技有限公司","category":"供应商","contact":"何富东","phone":"","address":"宁夏中宁县新堡镇中宁县工业园南区94号","note":"","taxno":"91640521MACG6A4K2H","bank":"中国农业银行中卫分行","account":"29389001040033234","bankno":"103873338907","id":"c1795232639734"},
    {"name":"济宁市弘新铸造材料有限公司","category":"客户","contact":"孔勇","phone":"13455599605","address":"山东省济宁市兖州区大安镇二十里铺村104省道路东1000米","note":"","taxno":"91370882MADLPQ0R80","bank":"济宁银行股份有限公司兖州支行","account":"815011901421043112","bankno":"313461102175","id":"c1795232747662"},
    {"name":"安阳华鑫冶金耐材有限公司","category":"客户","contact":"夏","phone":"","address":"安阳市龙安区龙泉镇龙曲路孟家庄村","note":"","taxno":"91410506565136538L","bank":"中国工商银行一中支行","account":"1706020309200022270","bankno":"102496002036","id":"c1795232887971"}
  ],
  "invoices": [],
  "records": [
    {"type":"采购","date":"2026-11-19","no":"HNYX-NXWK202611-19-01","party":"河南砚鑫供应链有限责任公司","channel":"宁夏纬坤寰宸工贸有限公司","contract":"HNYX-NXWK202611-19-01","product":"硅粒","spec":"3-10","qty":35,"actualQty":"","price":5450,"invoiced":0,"paid":30000,"invstatus":"未开票","note":"","id":"r1795233009772"},
    {"type":"采购","date":"2026-11-19","no":"HNYX-NXWK202611-19-02","party":"河南砚鑫供应链有限责任公司","channel":"宁夏纬坤寰宸工贸有限公司","contract":"HNYX-NXWK202611-19-02","product":"硅粉","spec":"0-3","qty":100,"actualQty":"","price":4420,"invoiced":0,"paid":0,"invstatus":"未开票","note":"","id":"r1795233169828"},
    {"type":"销售","date":"2026-11-20","no":"WKHC-SF-20261119","party":"安阳华鑫冶金耐材有限公司","channel":"宁夏纬坤寰宸工贸有限公司","contract":"WKHC-SF-20261119","product":"硅粉","spec":"0-3","qty":70,"actualQty":"","price":4600,"invoiced":0,"paid":89837.6,"invstatus":"未开票","note":"","id":"r1795233292271"},
    {"type":"销售","date":"2026-11-19","no":"WLXSM-SF-20261119","party":"济宁市弘新铸造材料有限公司","channel":"宁夏蔚莱馨商贸有限公司","contract":"WLXSM-SF-20261119","product":"硅粒","spec":"3-10","qty":35,"actualQty":"","price":6200,"invoiced":0,"paid":217000,"invstatus":"未开票","note":"单价包含运输","id":"r1795233377553"}
  ]
};

/* 产品口径统一由 product-taxonomy.js 提供（唯一事实来源）：
 *   产品名称 = 硅铁 / 硅锰 / 煤质增碳剂 / 低氮增碳剂
 *   规格     = 原产品名称（硅粒、硅粉…）
 *   粒度     = 原规格（3-10、0-3…） */
window.PRODUCT_NAMES = (window.ProductTaxonomy || {}).PRODUCT_NAMES || ["硅铁","硅锰","煤质增碳剂","低氮增碳剂"];
window.SPEC_NAMES = (window.ProductTaxonomy || {}).LEGACY_PRODUCT_NAMES || ["硅粒","硅粉","硅渣"];
window.GRAN_NAMES = (window.ProductTaxonomy || {}).GRAN_NAMES || ["0-3","3-5","3-8","3-10"];
/* 途径企业已从业务中移除，企业信息固定为纬坤寰宸工贸；保留常量仅为兼容旧代码引用 */
window.CHANNEL_NAMES = ["宁夏纬坤寰宸工贸有限公司"];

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
