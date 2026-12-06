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

  /* 2026-12-06：名称显示口径 = 品类/规格（斜杠）。
   * 规格按品类配置；未配置品类的规格保持自由录入，不擅自推断。
   * 煤质增碳剂仅识别 90、92 两个品种；硅锰清单末项由「硅锰粉粉」更正为「硅锰粉」。 */
  var SPEC_BY_PRODUCT = {
    '硅铁': ['袋装', '散装', '标块', '硅粒', '硅粉', '除尘粉'],
    '煤质增碳剂': ['90', '92'],
    '硅锰': ['袋装', '标块', '硅粒', '硅锰粉']
  };
  var GRAN_OPTIONS = ['0-3', '1-3', '3-8', '3-10', '10-60', '3-5', '自然块', '10-70', '0.2-0.8'];

  function specOptions(product) {
    return (SPEC_BY_PRODUCT[String(product == null ? '' : product)] || []).slice();
  }
  function allSpecs() {
    var out = [];
    Object.keys(SPEC_BY_PRODUCT).forEach(function (p) {
      SPEC_BY_PRODUCT[p].forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); });
    });
    return out;
  }
  /* 名称 → 品类/规格。未配置规格的历史值照样拼接，避免老数据丢失规格信息。 */
  function combineName(product, spec) {
    var p = String(product == null ? '' : product).trim();
    var s = String(spec == null ? '' : spec).trim();
    if (!p) return '';
    return s ? p + '/' + s : p;
  }
  /* 规格列展示口径：规格在前、粒度在后，中间空格分隔。
     过磅列表、磅单预览与 Excel 模板共用同一函数，避免某一处遗漏粒度。 */
  function formatSpec(spec, gran) {
    var s = String(spec == null ? '' : spec).trim();
    var g = String(gran == null ? '' : gran).trim();
    if (s && g) return s + ' ' + g;
    return s || g;
  }
  /* 品类/规格 → { product, spec }。兼容历史连字符写法，读取后不再回写。
     未知前缀走 mapProduct 兜底，不产生空品类。 */
  function splitName(value) {
    var v = String(value == null ? '' : value).trim();
    if (!v) return { product: '', spec: '' };
    var hit = PRODUCT_NAMES.filter(function (p) { return v.indexOf(p) === 0; })
      .sort(function (a, b) { return b.length - a.length; })[0];
    if (!hit) return { product: mapProduct(v), spec: '' };
    var rest = v.slice(hit.length).replace(/^[\/／\-—–\s]+/, '').trim();
    return { product: hit, spec: rest };
  }
  /* 把历史连字符名称转成现行斜杠写法；用于展示、导入与导出前的统一归一。 */
  function normalizeName(value) {
    var v = String(value == null ? '' : value).trim();
    if (!v) return '';
    var parts = splitName(v);
    return combineName(parts.product, parts.spec);
  }
  function nameOptions() {
    var out = [];
    PRODUCT_NAMES.forEach(function (p) {
      var specs = specOptions(p);
      if (!specs.length) { out.push(p); return; }
      specs.forEach(function (s) {
        var n = combineName(p, s);
        if (out.indexOf(n) < 0) out.push(n);
      });
    });
    return out;
  }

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
    /* 配置规格 + 历史规格：前者用于下拉选择，后者仅作旧账编辑时的候选 */
    SPEC_NAMES: allSpecs().concat(['硅渣', '袋装自然块', '标准块', '70袋装', '68袋装', '72袋装', '75袋装', '碳化硅']),
    GRAN_NAMES: GRAN_OPTIONS.slice(),
    SPEC_BY_PRODUCT: SPEC_BY_PRODUCT,
    GRAN_OPTIONS: GRAN_OPTIONS.slice(),
    NAME_OPTIONS: nameOptions(),
    specOptions: specOptions,
    combineName: combineName,
    formatSpec: formatSpec,
    splitName: splitName,
    normalizeName: normalizeName,
    mapProduct: mapProduct,
    migrate: migrate,
    migrateItem: migrateItem,
    migrateProductRecord: migrateProductRecord,
    dedupeProducts: dedupeProducts
  };
});
