/* ============================================================
 * 纬坤寰宸进销平台 — 产品口径（单一事实来源）
 * ------------------------------------------------------------
 * 口径（2026-12-04 起）：
 *   产品名称：只允许「硅铁 / 硅锰 / 煤质增碳剂 / 低氮增碳剂」四类
 *   规格    ：原来的产品名称（如 硅粒 / 硅粉 / 硅渣）
 *   粒度    ：原来的规格（如 3-10 / 0-3）
 *
 * 历史数据按「产品名称 → 规格，规格 → 粒度」迁移一次；
 * 迁移函数幂等：product 已在白名单内即视为已迁移，不会二次搬移。
 *
 * 同时供浏览器（window.ProductTaxonomy）与 Node（module.exports）使用，
 * 保证前端展示、服务端落库、离线迁移脚本三处口径完全一致。
 * ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProductTaxonomy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PRODUCT_NAMES = ['硅铁', '硅锰', '煤质增碳剂', '低氮增碳剂'];

  /* 旧产品名 → 新产品名。硅系（硅粒/硅粉/硅渣/袋装/标准块…）统一归入「硅铁」；
     含「低氮」的增碳剂优先于普通增碳剂判断，避免误归。 */
  function mapProduct(name) {
    var s = String(name == null ? '' : name).trim();
    if (!s) return '';
    if (PRODUCT_NAMES.indexOf(s) >= 0) return s;
    if (/低氮/.test(s)) return '低氮增碳剂';
    if (/增碳剂/.test(s)) return '煤质增碳剂';
    if (/硅锰/.test(s)) return '硅锰';
    if (/硅铁|硅粒|硅粉|硅渣|硅系|袋装|标准块|自然块|碳化硅|硅/.test(s)) return '硅铁';
    return '硅铁';
  }

  /* 迁移单条业务对象（单据 / 合同 / 磅单 / 发票）：统一使用 product/spec/gran 三个键 */
  function migrateItem(o) {
    if (!o || typeof o !== 'object') return false;
    var p = String(o.product || '').trim();
    if (!p) return false;
    if (PRODUCT_NAMES.indexOf(p) >= 0) return false;
    // 旧结构：product=产品名, spec=规格；新结构：product=类别, spec=产品名, gran=规格
    if (!o.gran) o.gran = o.spec || '';
    o.spec = p;
    o.product = mapProduct(p);
    return true;
  }

  /* 迁移商品档案（字段名是 name 而不是 product） */
  function migrateProductRecord(p) {
    if (!p || typeof p !== 'object') return false;
    var n = String(p.name || '').trim();
    if (!n) return false;
    if (PRODUCT_NAMES.indexOf(n) >= 0) return false;
    if (!p.gran) p.gran = p.spec || '';
    p.spec = n;
    p.name = mapProduct(n);
    return true;
  }

  /* 同「产品 + 规格 + 粒度」合并为一条商品，保留较高参考价与累计次数 */
  function dedupeProducts(list) {
    if (!Array.isArray(list)) return list;
    var map = {}, out = [];
    list.forEach(function (p) {
      if (!p) return;
      var key = [p.name || '', p.spec || '', p.gran || ''].join('|');
      var hit = map[key];
      if (!hit) { map[key] = p; out.push(p); return; }
      hit.buyPrice = Math.max(Number(hit.buyPrice) || 0, Number(p.buyPrice) || 0);
      hit.sellPrice = Math.max(Number(hit.sellPrice) || 0, Number(p.sellPrice) || 0);
      hit.buyCount = (Number(hit.buyCount) || 0) + (Number(p.buyCount) || 0);
      hit.sellCount = (Number(hit.sellCount) || 0) + (Number(p.sellCount) || 0);
      if (!hit.note && p.note) hit.note = p.note;
      if (!hit.category && p.category) hit.category = p.category;
    });
    return out;
  }

  /**
   * 迁移整份账套。返回 { changed, items }，便于迁移脚本打印受影响条数。
   * 只搬字段，不删除任何业务值；旧 channel 保留在数据里但不再参与展示与导出。
   */
  function migrate(data) {
    if (!data || typeof data !== 'object') return { changed: 0, items: [] };
    var changed = 0;
    function run(list, fn) {
      if (!Array.isArray(list)) return;
      list.forEach(function (o) { if (fn(o)) changed++; });
    }
    run(data.records, migrateItem);
    run(data.contracts, migrateItem);
    run(data.invoices, migrateItem);
    if (Array.isArray(data.products)) {
      data.products.forEach(function (p) { if (migrateProductRecord(p)) changed++; });
      data.products = dedupeProducts(data.products);
    }
    return { changed: changed };
  }

  return {
    PRODUCT_NAMES: PRODUCT_NAMES,
    /* 历史用过的产品名，作为「规格」候选值 */
    LEGACY_PRODUCT_NAMES: ['硅粒', '硅粉', '硅渣', '袋装自然块', '标准块', '70袋装', '68袋装', '72袋装', '75袋装', '碳化硅', '除尘粉'],
    /* 历史用过的规格，作为「粒度」候选值 */
    GRAN_NAMES: ['0-1', '0.2-0.8', '1-3', '3-10', '10-60', '0-3', '3-5', '3-8', '5-8', '袋装自然块', '散装', '瑕疵袋装'],
    mapProduct: mapProduct,
    migrate: migrate,
    migrateItem: migrateItem,
    migrateProductRecord: migrateProductRecord,
    dedupeProducts: dedupeProducts
  };
});
