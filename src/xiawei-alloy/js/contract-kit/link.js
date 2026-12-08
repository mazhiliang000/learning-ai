/* ============================================================
 * 纬坤寰宸进销平台 — 合同模块：购销联动与一致性校验
 * 职责：合同→采购/销售单据字段带出、冲突检测、显式同步。
 * ============================================================ */
(function () {
  'use strict';
  var K = window.ContractKit = window.ContractKit || {};

  var COMPARE_FIELDS = [
    { key: 'party', label: '往来单位' },
    { key: 'product', label: '产品名称' },
    { key: 'spec', label: '规格' },
    { key: 'gran', label: '粒度' },
    { key: 'price', label: '单价', numeric: true }
  ];

  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function norm(v) { return String(v == null ? '' : v).trim(); }

  var Link = {
    COMPARE_FIELDS: COMPARE_FIELDS,

    /* 合同 → 单据表单字段映射（销售/采购共用同一套 f-* 表单） */
    FORM_MAP: {
      no: 'f-contract',
      party: 'f-party',
      product: 'f-product',
      spec: 'f-spec',
      gran: 'f-gran',
      qty: 'f-qty',
      price: 'f-price',
      amount: 'f-amount'
    },

    applyToForm: function (contract, doc) {
      if (!contract) return [];
      var applied = [];
      Object.keys(this.FORM_MAP).forEach(function (k) {
        var el = doc.getElementById(Link.FORM_MAP[k]);
        if (!el) return;
        var v = contract[k];
        if (v === undefined || v === null) return;
        el.value = v;
        applied.push(k);
      });
      return applied;
    },

    /* 冲突检测：仅比较业务关键字段；数量允许分批交货，不参与比较 */
    validateRecord: function (record, contract) {
      if (!contract) return [];
      var conflicts = [];
      COMPARE_FIELDS.forEach(function (f) {
        var a = f.numeric ? num(contract[f.key]) : norm(contract[f.key]);
        var b = f.numeric ? num(record[f.key]) : norm(record[f.key]);
        if (f.numeric) {
          if (a > 0 && b > 0 && Math.abs(a - b) > 0.005) {
            conflicts.push({ key: f.key, label: f.label, contract: contract[f.key], record: record[f.key] });
          }
        } else if (a && b && a !== b) {
          conflicts.push({ key: f.key, label: f.label, contract: contract[f.key], record: record[f.key] });
        }
      });
      return conflicts;
    },

    describe: function (conflicts) {
      return conflicts.map(function (c) {
        return c.label + '：合同「' + c.contract + '」 / 单据「' + c.record + '」';
      }).join('\n');
    },

    /* 统计某合同的关联单据与不一致数量 */
    statsFor: function (data, contract) {
      if (!contract) return { linked: 0, mismatch: 0 };
      var linked = 0, mismatch = 0;
      (data.records || []).forEach(function (r) {
        if (norm(r.contract) !== norm(contract.no)) return;
        linked++;
        if (Link.validateRecord(r, contract).length) mismatch++;
      });
      return { linked: linked, mismatch: mismatch };
    },

    /* 显式同步：把合同关键字段写回关联单据（需调用方二次确认） */
    syncRecords: function (data, contract) {
      if (!contract) return 0;
      var changed = 0;
      (data.records || []).forEach(function (r) {
        if (norm(r.contract) !== norm(contract.no)) return;
        var dirty = false;
        ['party', 'product', 'spec', 'gran', 'price'].forEach(function (k) {
          var v = contract[k];
          if (v === undefined || v === null || v === '') return;
          if (norm(r[k]) !== norm(v)) { r[k] = v; dirty = true; }
        });
        if (dirty) changed++;
      });
      return changed;
    }
  };

  K.Link = Link;
})();
