/* ============================================================
 * 夏伟合金业务 — 合同模块：编号生成
 * 职责：可配置编号规则、自动生成、唯一性校验、并发安全预留。
 * 规则：前缀 + 分隔符 + YYYYMMDD + 分隔符 + 序号（默认两位，按日重置）
 * ============================================================ */
(function () {
  'use strict';
  var K = window.ContractKit = window.ContractKit || {};

  var DEFAULT_CONFIG = {
    prefixes: ['XW'],
    defaultPrefix: 'XW',
    seqLength: 2,
    separator: '-',
    reset: 'daily'
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function digits(dateStr) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    if (!m) {
      var d = new Date();
      m = [null, d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')];
    }
    return String(m[1]) + String(m[2]) + String(m[3]);
  }
  function pad(n, len) {
    var s = String(n);
    while (s.length < len) s = '0' + s;
    return s;
  }
  function isContractDoc(c) { return c && c.docType !== 'weigh'; }

  var Numbering = {
    DEFAULT_CONFIG: DEFAULT_CONFIG,

    ensure: function (data) {
      if (!data) return data;
      if (!data.contractNoConfig || typeof data.contractNoConfig !== 'object') {
        data.contractNoConfig = clone(DEFAULT_CONFIG);
      } else {
        var c = data.contractNoConfig;
        if (!Array.isArray(c.prefixes) || !c.prefixes.length) c.prefixes = clone(DEFAULT_CONFIG.prefixes);
        if (!c.defaultPrefix || c.prefixes.indexOf(c.defaultPrefix) < 0) c.defaultPrefix = c.prefixes[0];
        if (!c.seqLength) c.seqLength = DEFAULT_CONFIG.seqLength;
        if (typeof c.separator !== 'string') c.separator = DEFAULT_CONFIG.separator;
      }
      return data;
    },

    config: function (data) { this.ensure(data); return data.contractNoConfig; },

    saveConfig: function (data, cfg) {
      data.contractNoConfig = {
        prefixes: (cfg.prefixes || DEFAULT_CONFIG.prefixes).slice(),
        defaultPrefix: cfg.defaultPrefix || (cfg.prefixes || DEFAULT_CONFIG.prefixes)[0],
        seqLength: Math.min(6, Math.max(1, Number(cfg.seqLength) || 2)),
        separator: typeof cfg.separator === 'string' ? cfg.separator : '-',
        reset: 'daily'
      };
      return data.contractNoConfig;
    },

    /* 已存在的同日同前缀最大序号（仅统计合同，不含磅单——磅单复用合同编号） */
    scanMax: function (data, prefix, dateStr) {
      var d = digits(dateStr);
      var head = prefix + '-' + d + '-';
      var max = 0;
      (data.contracts || []).forEach(function (c) {
        if (!isContractDoc(c) || !c.no) return;
        if (c.no.indexOf(head) !== 0) return;
        var n = parseInt(c.no.slice(head.length), 10);
        if (!isNaN(n) && n > max) max = n;
      });
      return max;
    },

    build: function (prefix, dateStr, seq, cfg) {
      cfg = cfg || DEFAULT_CONFIG;
      var sep = typeof cfg.separator === 'string' ? cfg.separator : '-';
      return [prefix, digits(dateStr), pad(seq, cfg.seqLength || 2)].join(sep);
    },

    /* 本地预生成（不发请求，用于表单初始值） */
    preview: function (data, opts) {
      opts = opts || {};
      var cfg = this.config(data);
      var prefix = opts.prefix || cfg.defaultPrefix;
      var date = opts.date || new Date().toISOString().slice(0, 10);
      return this.build(prefix, date, this.scanMax(data, prefix, date) + 1, cfg);
    },

    /* 服务端原子预留：并发场景下保证同前缀同日序号不重复 */
    reserve: function (opts) {
      var cfg = opts.cfg || DEFAULT_CONFIG;
      var body = {
        prefix: opts.prefix,
        date: opts.date,
        seqLength: cfg.seqLength || 2,
        separator: typeof cfg.separator === 'string' ? cfg.separator : '-',
        knownMax: opts.knownMax || 0
      };
      return fetch(window.CK_API('/api/contract/number'), {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || '编号分配失败');
        return { no: j.no, seq: j.seq };
      });
    },

    /* 生成唯一编号：优先服务端原子预留，冲突自动顺延；服务不可用时回退本地 */
    next: function (data, opts) {
      var self = this;
      opts = opts || {};
      var cfg = this.config(data);
      var prefix = opts.prefix || cfg.defaultPrefix;
      var date = opts.date || new Date().toISOString().slice(0, 10);
      var knownMax = this.scanMax(data, prefix, date);
      return this.reserve({ prefix: prefix, date: date, cfg: cfg, knownMax: knownMax })
        .then(function (r) {
          // 服务端序号与本地已有数据取较大值，防止多端同时录入时重复
          var localMax = self.scanMax(data, prefix, date);
          if (localMax >= r.seq) {
            return self.reserve({ prefix: prefix, date: date, cfg: cfg, knownMax: localMax });
          }
          return r;
        })
        .catch(function () {
          return { no: self.build(prefix, date, self.scanMax(data, prefix, date) + 1, cfg), seq: null, fallback: true };
        });
    },

    /* 唯一性校验：仅比较合同（磅单可复用合同编号） */
    exists: function (data, no, excludeId) {
      var target = String(no || '').trim();
      if (!target) return false;
      return (data.contracts || []).some(function (c) {
        return isContractDoc(c) && c.id !== excludeId && String(c.no || '').trim() === target;
      });
    },

    /* 校验编号格式是否符合当前规则 */
    validate: function (no, cfg) {
      cfg = cfg || DEFAULT_CONFIG;
      var sep = (typeof cfg.separator === 'string' ? cfg.separator : '-').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      var re = new RegExp('^[A-Za-z0-9_-]+' + sep + '\\d{8}' + sep + '\\d{' + (cfg.seqLength || 2) + ',}$');
      return re.test(String(no || '').trim());
    },

    /* 确保编号唯一：若重复则按服务端序号顺延，最多重试 20 次 */
    ensureUnique: function (data, no, excludeId, opts) {
      var self = this;
      var current = String(no || '').trim();
      if (!current || !this.exists(data, current, excludeId)) return Promise.resolve(current);
      opts = opts || {};
      var cfg = this.config(data);
      var prefix = opts.prefix || cfg.defaultPrefix;
      var date = opts.date || new Date().toISOString().slice(0, 10);
      var attempt = 0;
      function step(knownMax) {
        attempt++;
        if (attempt > 20) return Promise.reject(new Error('编号连续冲突，请手动指定'));
        return self.reserve({ prefix: prefix, date: date, cfg: cfg, knownMax: knownMax }).then(function (r) {
          if (!self.exists(data, r.no, excludeId)) return r.no;
          return step(Math.max(knownMax, r.seq));
        }).catch(function () {
          var next = self.build(prefix, date, self.scanMax(data, prefix, date) + attempt, cfg);
          if (!self.exists(data, next, excludeId)) return next;
          return step(self.scanMax(data, prefix, date) + attempt);
        });
      }
      return step(this.scanMax(data, prefix, date));
    }
  };

  K.Numbering = Numbering;
})();
