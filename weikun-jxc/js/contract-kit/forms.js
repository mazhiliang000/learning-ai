/* ============================================================
 * 纬坤寰宸进销平台 — 合同模块：表单生成
 * 职责：按模板字段定义渲染录入表单、读取取值、必填校验、派生计算。
 * ============================================================ */
(function () {
  'use strict';
  var K = window.ContractKit = window.ContractKit || {};

  var GROUP_LABEL = {
    basic: '基本信息',
    party: '购销双方',
    goods: '货物与金额',
    clause: '条款要素（可修改）',
    account: '需方账户',
    weigh: '过磅信息'
  };
  /* 分组顺序不再写死：按字段数组中首次出现的顺序渲染，
     这样合同（购销双方 → 基本信息 → 货物与金额）与磅单（基本信息 → 过磅信息）
     都能严格跟随各自模板的字段顺序。 */
  var GROUP_ORDER = ['basic', 'party', 'goods', 'clause', 'account', 'weigh'];

  /* 候选值：显式 options 优先；否则按 listFrom 取「历史产品名 / 历史粒度」 */
  function optionValues(f) {
    if (Array.isArray(f.options)) return f.options.slice();
    var T = (typeof window !== 'undefined' && window.ProductTaxonomy) || {};
    if (f.type === 'name') return (T.NAME_OPTIONS || []).slice();
    if (f.listFrom === 'legacy') return (T.SPEC_NAMES || T.LEGACY_PRODUCT_NAMES || window.SPEC_NAMES || []).slice();
    if (f.listFrom === 'gran') return (T.GRAN_OPTIONS || T.GRAN_NAMES || window.GRAN_NAMES || []).slice();
    return [];
  }
  var GROUP_HINT = {
    clause: '仅以下日期可改，条款正文、标点与版式保持原样；右侧预览中点蓝框可直接定位'
  };

  // 客户档案 → 合同字段的自动带入映射（party 由选择动作直接写入）
  var CLIENT_FILL = {
    taxno: 'taxno',
    bank: 'bank',        // 开户行
    bankno: 'account',   // 需方账号 ← 客户档案「账号」
    address: 'address',
    phone: 'phone'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function isNumField(f) { return f.type === 'number'; }

  /* 定点四舍五入，避免 35.24-0.04 这类浮点误差在表单里显示成 35.199999 */
  function roundTo(n, digits) {
    var p = Math.pow(10, digits == null ? 3 : digits);
    return Math.round(num(n) * p) / p;
  }
  function fmtNum(n, digits) {
    var r = roundTo(n, digits);
    return String(r);
  }

  /* 运输信息归一：统一为「姓名 电话」，容忍逗号、顿号、/、无分隔符等写法 */
  function normalizeTransport(v) {
    var s = String(v == null ? '' : v).replace(/\u00a0/g, ' ').trim();
    if (!s) return '';
    s = s.replace(/[，,、/|;；]+/g, ' ').replace(/\s+/g, ' ').trim();
    var m = /^([^\d\s]{1,10})(1\d{10}|\d{7,12})$/.exec(s);
    if (m) s = m[1] + ' ' + m[2];
    return s;
  }


  /* 客户搜索匹配：名称 / 联系人 / 电话 / 税号 / 地址 */
  function matchClient(c, kw) {
    if (!c) return false;
    kw = String(kw || '').trim().toLowerCase();
    if (!kw) return true;
    var hay = [c.name, c.contact, c.phone, c.taxno, c.address, c.category].join(' ').toLowerCase();
    return hay.indexOf(kw) >= 0;
  }

  var Forms = {
    GROUP_ORDER: GROUP_ORDER,
    CLIENT_FILL: CLIENT_FILL,
    matchClient: matchClient,

    /* 渲染表单 HTML 到容器
     * opts.clients   传入客户档案数组时，「需方」渲染为可搜索下拉
     * opts.readonly  整表只读（查看模式）
     * opts.skip      跳过的字段 key
     */
    render: function (container, fields, values, opts) {
      values = values || {};
      opts = opts || {};
      var skip = opts.skip || [];
      var clients = Array.isArray(opts.clients) ? opts.clients : null;
      var groups = {};
      (fields || []).forEach(function (f) {
        if (skip.indexOf(f.key) >= 0) return;
        var g = f.group || 'basic';
        if (!groups[g]) groups[g] = [];
        groups[g].push(f);
      });
      var order = [];
      (fields || []).forEach(function (f) {
        if (skip.indexOf(f.key) >= 0) return;
        var g = f.group || 'basic';
        if (order.indexOf(g) < 0) order.push(g);
      });
      var html = '';
      order.forEach(function (g) {
        var list = groups[g];
        if (!list || !list.length) return;
        html += '<div class="nc-group"><div class="nc-group-title">' + GROUP_LABEL[g] +
          (GROUP_HINT[g] ? '<span class="nc-group-hint">' + GROUP_HINT[g] + '</span>' : '') +
          '</div><div class="form nc-grid">';
        list.forEach(function (f) {
          var v = values[f.key];
          if (v === undefined || v === null) v = '';
          var readonly = f.readonly || opts.readonly;
          var step = isNumField(f) ? ' step="' + (f.key === 'price' ? '0.01' : '0.001') + '" min="0"' : '';
          var isClientPick = f.key === 'party' && clients && !readonly;
          /* 候选值：select 用下拉严格限定；text 用 datalist 点选或手输 */
          var optList = readonly ? [] : optionValues(f).filter(function (o) { return o !== '' && o != null; });
          /* 自动计算字段用 calc-auto 样式突出；整表只读（查看模式）仍用灰底，避免与查看态混淆 */
          var roAttr = readonly
            ? (f.readonly && !opts.readonly ? ' readonly class="calc-auto"' : ' readonly style="background:#f4f6f4"')
            : '';
          var listAttr = '', dataList = '';
          if (optList.length) {
            var lid = 'ck-list-' + f.key;
            listAttr = ' list="' + lid + '" autocomplete="off"';
            dataList = '<datalist id="' + lid + '">' + optList.map(function (o) {
              return '<option value="' + esc(o) + '"></option>';
            }).join('') + '</datalist>';
          }
          var input;
          if (f.type === 'hidden') {
            input = '<input type="hidden" data-ck="' + esc(f.key) + '" value="' + esc(v) + '">';
          } else if (isClientPick) {
            input = '<div class="ck-combo" data-combo="party">' +
              '<input data-ck="' + esc(f.key) + '" class="ck-combo-input" type="text" autocomplete="off"' +
              ' value="' + esc(v) + '" placeholder="点击或输入名称搜索客户…">' +
              '<span class="ck-combo-caret" aria-hidden="true">▾</span>' +
              '<div class="ck-combo-pop" hidden></div>' +
              '</div>';
          } else if ((f.type === 'select' || f.type === 'name') && optList.length) {
            /* 严格下拉：只允许选择，避免自由输入超出白名单 */
            var chosen = String(v == null ? '' : v);
            var selOpts = optList.slice();
            if (chosen && selOpts.indexOf(chosen) < 0) selOpts.push(chosen);
            input = '<select data-ck="' + esc(f.key) + '"' + (readonly ? ' disabled' : '') + '>' +
              '<option value="">请选择</option>' +
              selOpts.map(function (o) {
                return '<option value="' + esc(o) + '"' + (o === chosen ? ' selected' : '') + '>' + esc(o) + '</option>';
              }).join('') + '</select>';
          } else {
            input = '<input data-ck="' + esc(f.key) + '" type="' + (f.type === 'date' ? 'date' : (isNumField(f) ? 'number' : 'text')) + '"' + step +
              ' value="' + esc(v) + '"' + listAttr + roAttr +
              ' placeholder="' + esc(f.placeholder || '') + '">' + dataList;
          }
          if (f.type === 'hidden') { html += input; return; }
          html += '<div class="field' + (f.key === 'address' ? ' full' : '') + (isClientPick ? ' ck-field-combo' : '') +
            (optList.length ? ' ck-field-list' : '') +
            (f.editable ? ' field-editable' : '') + '"' + (f.slot ? ' data-slot-field="' + esc(f.slot) + '"' : '') + '>' +
            '<label>' + esc(f.label) + (f.required ? ' *' : '') +
            (f.editable ? '<span class="ck-edit-badge">可改</span>' : '') + '</label>' + input +
            (f.hint ? '<div class="calc-tip">' + esc(f.hint) + '</div>' : '') +
            (isClientPick ? '<div class="calc-tip ck-combo-tip">共 ' + clients.length + ' 个客户档案，选择后自动带入开户行、账号、税号、地址、联系人</div>' : '') +
            '</div>';
        });
        html += '</div></div>';
      });
      container.innerHTML = html;
      Forms._lastFields = fields || [];
      if (clients && typeof opts.onPickClient === 'function') Forms.bindClientPicker(container, clients, opts.onPickClient);
      else if (clients) Forms.bindClientPicker(container, clients, null);
      return html;
    },

    /* 绑定客户搜索下拉（事件委托，兼容无 closest 的宿主环境） */
    bindClientPicker: function (container, clients, onPick) {
      if (!container || typeof container.addEventListener !== 'function' || typeof container.querySelectorAll !== 'function') return;
      var doc = (typeof document !== 'undefined' && document) ? document : null;

      function closeAll(except) {
        var pops = container.querySelectorAll('.ck-combo-pop');
        for (var i = 0; i < pops.length; i++) if (pops[i] !== except) pops[i].hidden = true;
      }
      function renderList(wrap, input) {
        var pop = wrap.querySelector('.ck-combo-pop');
        if (!pop) return;
        var kw = input.value || '';
        var hit = clients.filter(function (c) { return matchClient(c, kw); }).slice(0, 50);
        if (!hit.length) {
          pop.innerHTML = '<div class="ck-combo-empty">没有匹配的客户，请先到「客户管理」新增</div>';
        } else {
          pop.innerHTML = hit.map(function (c) {
            return '<div class="ck-combo-item" data-cid="' + esc(c.id || '') + '" data-name="' + esc(c.name) + '">' +
              '<div class="ck-ci-name">' + esc(c.name) + '</div>' +
              '<div class="ck-ci-sub">' + [c.category, c.contact, c.phone, c.taxno].filter(Boolean).map(esc).join(' · ') + '</div>' +
              '</div>';
          }).join('');
        }
        pop.hidden = false;
      }
      function hostWrap(el) {
        while (el && el !== container) {
          if (el.classList && el.classList.contains('ck-combo')) return el;
          el = el.parentNode;
        }
        return null;
      }

      container.addEventListener('focusin', function (e) {
        var t = e.target;
        if (!t || !t.classList || !t.classList.contains('ck-combo-input')) return;
        var wrap = hostWrap(t);
        if (wrap) { closeAll(null); renderList(wrap, t); }
      });
      container.addEventListener('input', function (e) {
        var t = e.target;
        if (!t || !t.classList || !t.classList.contains('ck-combo-input')) return;
        var wrap = hostWrap(t);
        if (wrap) renderList(wrap, t);
      });
      container.addEventListener('mousedown', function (e) {
        var t = e.target;
        if (t && t.classList && t.classList.contains('ck-combo-item')) e.preventDefault();
      });
      container.addEventListener('click', function (e) {
        var t = e.target;
        var item = null;
        while (t && t !== container) {
          if (t.classList && t.classList.contains('ck-combo-item')) { item = t; break; }
          t = t.parentNode;
        }
        if (!item) return;
        var name = item.getAttribute('data-name') || '';
        var cid = item.getAttribute('data-cid') || '';
        var client = null;
        for (var i = 0; i < clients.length; i++) if (clients[i].id === cid) { client = clients[i]; break; }
        if (!client) {
          for (var j = 0; j < clients.length; j++) if (clients[j].name === name) { client = clients[j]; break; }
        }
        Forms.setValue(container, 'party', name);
        if (client) {
          Forms.autofill(container, client);
          if (typeof onPick === 'function') onPick(client);
        }
        closeAll(null);
      });
      if (doc && typeof doc.addEventListener === 'function') {
        doc.addEventListener('click', function (e) {
          var t = e.target, inside = false;
          while (t) { if (t === container) { inside = true; break; } t = t.parentNode; }
          if (!inside) closeAll(null);
        });
      }
    },

    /* 选定客户后按字段映射带入（只覆盖模板中存在的字段，保留手改过的空值逻辑） */
    autofill: function (container, client, fields) {
      if (!client) return [];
      var list = fields || Forms._lastFields || [];
      var filled = [];
      list.forEach(function (f) {
        var src = null;
        if (f.key === 'contact' && /联系人/.test(f.label || '')) src = client.contact;
        else if (CLIENT_FILL[f.key]) src = client[CLIENT_FILL[f.key]];
        if (src === undefined || src === null || src === '') return;
        Forms.setValue(container, f.key, src);
        filled.push(f.key);
      });
      return filled;
    },

    /* 读取表单值 */
    read: function (container, fields) {
      var out = {};
      (fields || []).forEach(function (f) {
        var el = container.querySelector('[data-ck="' + f.key + '"]');
        if (!el) return;
        var v = el.value;
        out[f.key] = isNumField(f) ? num(v) : String(v == null ? '' : v).trim();
      });
      return out;
    },

    /* 写入单个字段（用于联动回填） */
    setValue: function (container, key, value) {
      var el = container.querySelector('[data-ck="' + key + '"]');
      if (el) el.value = value == null ? '' : value;
    },

    /* 必填与数值校验 */
    validate: function (fields, values) {
      var errors = [];
      (fields || []).forEach(function (f) {
        if (!f.required) return;
        var v = values[f.key];
        if (v === undefined || v === null || String(v).trim() === '') {
          errors.push('请填写' + f.label);
          return;
        }
        if (isNumField(f) && !(num(v) > 0)) errors.push(f.label + '需大于 0');
        if ((f.type === 'select' || f.type === 'name') && optionValues(f).length && optionValues(f).indexOf(String(v)) < 0) {
          errors.push(f.label + '只能选择：' + optionValues(f).join(' / '));
        }
      });
      return errors;
    },

    /* 派生计算：金额、净重、结算重量（= 净重 − 扣杂 − 包装） */
    compute: function (fields, values) {
      var keys = {};
      (fields || []).forEach(function (f) { keys[f.key] = f; });
      var v = values;
      if (keys.amount && keys.qty && keys.price) {
        v.amount = roundTo(num(v.qty) * num(v.price), 2);
        /* 合同模板列：税额 / 折税金额 / 结算总价（税率 13%） */
        if (keys.tax || keys.noTax) {
          var noTax = roundTo(num(v.amount) / 1.13, 2);
          v.noTax = noTax;
          v.tax = roundTo(num(v.amount) - noTax, 2);
        }
      }
      // 净重：手填优先；未填（或为 0）时按 毛重−皮重 推导
      if (keys.net && keys.gross && keys.tare && !(num(v.net) > 0)) {
        var net = roundTo(num(v.gross) - num(v.tare), 3);
        if (net > 0) v.net = net;
      }
      // 结算重量：净重、扣杂、包装任一变化都重算；净重未录入时保持空值，避免出现 0 造成误读
      if (keys.actualWeight) {
        var hasNet = v.net !== '' && v.net !== undefined && v.net !== null;
        v.actualWeight = hasNet
          ? roundTo(num(v.net) - num(v.impurity) - num(v.packing), 3)
          : '';
      }
      return v;
    },

    /* 把派生值回填到表单控件：金额 / 净重（仅自动推导时）/ 结算重量
     * 返回计算结果，供调用方继续刷新预览。 */
    syncComputed: function (container, fields) {
      var v = Forms.read(container, fields);
      var netEl = container.querySelector('[data-ck="net"]');
      var netAuto = !!(netEl && typeof netEl.getAttribute === 'function' && netEl.getAttribute('data-auto') === '1');
      /* 净重若是上一轮自动推导值，先置空再算，确保毛重/皮重改动后能重算 */
      if (netAuto) v.net = '';
      var computed = Forms.compute(fields, v);
      var keys = {};
      (fields || []).forEach(function (f) { keys[f.key] = f; });
      [['amount', 2], ['tax', 2], ['noTax', 2], ['net', 3], ['actualWeight', 3]].forEach(function (pair) {
        var key = pair[0];
        if (!keys[key]) return;
        var el = container.querySelector('[data-ck="' + key + '"]');
        if (!el) return;
        var next = computed[key];
        if (next === '' || next === undefined || next === null) {
          /* 毛重/皮重被清空时，自动推导的净重一并清空，避免留下过期数值 */
          if (key === 'net' && netAuto && typeof el.value !== 'undefined') el.value = '';
          return;
        }
        var cur = el.value;
        // 净重可手填：带 data-auto 标记的才是自动推导值，用户一旦手改即去掉标记，此后不再覆盖
        var isNet = key === 'net';
        var canMark = typeof el.getAttribute === 'function';
        var autoFilled = isNet && canMark && el.getAttribute('data-auto') === '1';
        if (isNet && num(cur) > 0 && !autoFilled) return;
        if (Math.abs(num(cur) - num(next)) >= 0.0005) el.value = fmtNum(next, pair[1]);
        if (isNet && canMark && typeof el.setAttribute === 'function') el.setAttribute('data-auto', '1');
      });
      return computed;
    },

    normalizeTransport: normalizeTransport,
    roundTo: roundTo
  };

  K.Forms = Forms;
})();
