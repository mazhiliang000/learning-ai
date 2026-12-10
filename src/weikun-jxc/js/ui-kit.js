/* ============================================================
 * 纬坤寰宸进销平台 — 统一模板层（ui-kit）
 * ------------------------------------------------------------
 * 合并说明：
 *   本文件把「客户 / 商品 / 单据 / 发票 / 流水 / 合同制作」六套
 *   重复手写的表单，收敛为一份字段配置 + 一个渲染器。
 *   字段增删、顺序调整、必填与计算规则，只改这里。
 *
 * 兼容约束（重要）：
 *   渲染出的 DOM id 与原 app.js 取值完全一致（f-* / cf-* / pf-* /
 *   ivf-* / bf-*），因此业务保存逻辑一行都不用改。
 *   同时保留原有 onchange / oninput 钩子，交互行为不变。
 * ============================================================ */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------
   * 一、字段配置（单一事实来源）
   *   id        : 生成的控件 id，必须与 app.js 一致
   *   label     : 显示名，required 为真时自动加 *
   *   type      : text | number | money | date | select | textarea |
   *               readonly | hidden
   *   span      : 'full' 占满两列
   *   list      : 关联 datalist id
   *   on        : 事件钩子，如 { oninput: 'calcForm()' }
   *   options   : select 选项（字符串数组或 {value,label}）
   *   hint      : 字段下方说明
   * ------------------------------------------------------------ */

  var FORMS = {

    /* ---------------- 单据（采购 / 销售共用） ---------------- */
    record: {
      root: 'recordForm',
      title: '新增记录',
      fields: [
        { id: 'f-id', type: 'hidden' },
        { id: 'f-type2', label: '业务类型', type: 'select', required: true,
          options: ['采购', '销售'], on: { onchange: 'onTypeChange()' } },
        { id: 'f-date', label: '业务日期', type: 'date', required: true },
        { id: 'f-uploadContract', label: '上传合同（采购单专用，自动带入字段）', type: 'file', span: 'full',
          wrapId: 'f-uploadContract-wrap', accept: '.pdf,.doc,.docx,.wps,.wpt,.xls,.xlsx,.xlsm,.et,.ett,.csv,.png,.jpg,.jpeg,.webp,.bmp,.gif',
          on: { onchange: 'uploadRecordContract(this)' }, tipId: 'f-upload-tip',
          hint: '支持 PDF / Word / Excel（WPS 兼容 .wps / .et）；解析后自动带入合同编号、往来单位、产品、规格、粒度、合同吨位、单价。实际吨位请手动输入' },
        /* 单据编号字段已下线：仅保留合同编号作为核心编号，历史数据的 no 字段继续保留在存档中。 */
        { id: 'f-selectContract', label: '关联合同（自动带入字段）', type: 'select',
          options: [{ value: '', label: '— 不关联合同 —' }], on: { onchange: 'applyContractToForm()' } },
        { id: 'f-contract', label: '合同编号（自动带入，可手改）', type: 'text',
          placeholder: '选择或输入合同编号', list: 'contractList',
          on: { oninput: 'onContractNoInput()', onchange: 'onContractNoInput()' } },
        { id: 'f-party', label: '往来单位', type: 'text', required: true,
          placeholder: '客户/供应商名称', list: 'partyList' },
        /* 名称按「品类/规格」配置：选项来自产品口径单一事实来源；
           f-product / f-spec 仍保留为隐藏字段，保存与历史数据的读写口径不变。 */
        { id: 'f-name', label: '名称（品类/规格）', type: 'select', required: true,
          options: (window.ProductTaxonomy || {}).NAME_OPTIONS || ['硅铁/袋装', '硅铁/散装', '硅铁/标块', '硅铁/硅粒', '硅铁/硅粉', '硅铁/除尘粉', '硅锰/袋装', '硅锰/标块', '硅锰/硅粒', '硅锰/硅锰粉', '煤质增碳剂/90', '煤质增碳剂/92', '低氮增碳剂'],
          on: { onchange: 'onRecordNameChange()' },
          hint: '按品类配置规格；选择后自动拆分保存为产品名称与规格' },
        { id: 'f-product', type: 'hidden' },
        { id: 'f-spec', type: 'hidden' },
        { id: 'f-gran', label: '粒度', type: 'select',
          options: (window.ProductTaxonomy || {}).GRAN_OPTIONS || ['0-3', '1-3', '3-8', '3-10', '10-60', '3-5', '自然块', '10-70', '0.2-0.8'] },
        { id: 'f-qty', label: '合同吨位（吨）', type: 'number', step: '0.001', value: '0', on: { oninput: 'calcForm()' } },
        { id: 'f-actualQty', label: '实际吨位（吨）', type: 'number', step: '0.001',
          placeholder: '留空则默认等于合同吨位', hint: '结算以实际吨位为准', tipId: 'f-qty-tip', on: { oninput: 'calcForm()' } },
        { id: 'f-price', label: '单价（元/吨）', type: 'number', step: '0.01', value: '0', on: { oninput: 'calcForm()' } },
        { id: 'f-amount', label: '结算金额（自动）', type: 'readonly' },
        { type: 'sep', text: '发货状态（已出 / 未出、已付 / 未付）' },
        { id: 'f-shippedQty', label: '已出数量（吨）', type: 'number', step: '0.001',
          placeholder: '留空＝按已保存磅单汇总', tipId: 'f-shipped-tip',
          hint: '留空时自动汇总该合同下的磅单结算重量', on: { oninput: 'calcForm()' } },
        { id: 'f-unshipped', label: '未出数量（自动）', type: 'readonly' },
        { id: 'f-paid', label: '已付（元）', type: 'number', step: '0.01', value: '0', on: { oninput: 'calcForm()' } },
        { id: 'f-unpaid', label: '未付（自动）', type: 'readonly' },
        { id: 'f-invoiced', label: '已开票金额（元）', type: 'number', step: '0.01', value: '0', on: { oninput: 'calcForm()' } },
        { id: 'f-invstatus', label: '开票状态', type: 'select', options: ['未开票', '部分开票', '已开票'] },
        { id: 'f-uninvoiced', label: '未开票金额（自动）', type: 'readonly' },
        { id: 'f-note', label: '备注', type: 'textarea', span: 'full', rows: 2 }
      ]
    },

    /* ---------------- 商品 ---------------- */
    product: {
      root: 'productForm',
      title: '新增商品',
      fields: [
        { id: 'pf-id2', type: 'hidden' },
        { id: 'pf-name', label: '产品名称', type: 'select', required: true,
          options: (window.ProductTaxonomy || {}).PRODUCT_NAMES || ['硅铁', '硅锰', '煤质增碳剂', '低氮增碳剂'],
          hint: '仅允许：硅铁 / 硅锰 / 煤质增碳剂 / 低氮增碳剂' },
        { id: 'pf-spec', label: '规格', type: 'text', placeholder: '如 硅粒 / 硅粉', list: 'specList' },
        { id: 'pf-gran', label: '粒度', type: 'text', placeholder: '如 3-10 / 0-3', list: 'granList' },
        { id: 'pf-unit', label: '单位', type: 'text', value: '吨' },
        { id: 'pf-category', label: '分类', type: 'text', placeholder: '如 硅系 / 增碳剂' },
        { id: 'pf-buyPrice', label: '参考采购价（元）', type: 'number', step: '0.01', value: '0' },
        { id: 'pf-sellPrice', label: '参考销售价（元）', type: 'number', step: '0.01', value: '0' },
        { id: 'pf-note', label: '备注', type: 'textarea', span: 'full', rows: 2 }
      ]
    },

    /* ---------------- 客户 / 往来单位 ---------------- */
    client: {
      root: 'clientForm',
      title: '新增客户',
      fields: [
        { id: 'cf-id2', type: 'hidden' },
        { id: 'cf-name', label: '客户/单位名称', type: 'text', required: true, span: 'full', placeholder: '单位名称' },
        { id: 'cf-category', label: '类别', type: 'select', options: ['客户', '供应商', '客户+供应商'],
          hint: '决定其出现在采购或销售的选择列表' },
        { id: 'cf-contact', label: '联系人', type: 'text' },
        { id: 'cf-phone', label: '联系电话', type: 'text' },
        { id: 'cf-taxno', label: '纳税识别号（税号）', type: 'text' },
        { id: 'cf-address', label: '地址', type: 'text', span: 'full' },
        { type: 'sep', text: '开票信息' },
        { id: 'cf-bank', label: '开户银行', type: 'text' },
        { id: 'cf-account', label: '银行账号', type: 'text' },
        { id: 'cf-bankno', label: '开户行号', type: 'text' },
        { id: 'cf-note', label: '备注', type: 'textarea', span: 'full', rows: 2 }
      ]
    },

    /* ---------------- 发票 ---------------- */
    invoice: {
      root: 'invoiceForm',
      title: '新增发票',
      fields: [
        { id: 'ivf-contract', label: '选择合同（自动带出产品信息）', type: 'select', span: 'full',
          options: [{ value: '', label: '— 不按合同带出 —' }], on: { onchange: 'onInvoiceContractChange()' },
          hint: '选定合同后自动匹配对应单据，并带出产品名称、规格、单价、合同吨位与实际吨位，结算金额按实际吨位 × 单价计算' },
        { id: 'ivf-record', label: '选择单据', type: 'select', required: true, span: 'full',
          options: [], on: { onchange: 'onInvoiceRecordChange()' },
          tipId: 'ivf-record-tip', hint: '选定合同后自动匹配对应单据；无匹配时可手动选择' },
        { type: 'sep', text: '产品与结算信息（自动带出，不可手改）' },
        { id: 'ivf-product', label: '产品名称', type: 'readonly' },
        { id: 'ivf-spec', label: '规格', type: 'readonly' },
        { id: 'ivf-gran', label: '粒度', type: 'readonly' },
        { id: 'ivf-price', label: '单价（元/吨）', type: 'readonly' },
        { id: 'ivf-qty', label: '合同吨位（吨）', type: 'readonly', hint: '取自所选单据的合同吨位' },
        { id: 'ivf-actual', label: '实际吨位（吨）', type: 'readonly', hint: '结算与开票以实际吨位为准' },
        { id: 'ivf-settle', label: '结算金额（元）', type: 'readonly', span: 'full',
          hint: '结算金额 = 实际吨位 × 单价（自动计算）' },
        { id: 'ivf-direction', label: '发票方向', type: 'select',
          options: [{ value: 'out', label: '销项（开给客户）' }, { value: 'in', label: '进项（供应商开给）' }] },
        { id: 'ivf-status', label: '发票状态', type: 'select', options: ['已开票', '待开票', '已收票'] },
        { id: 'ivf-no', label: '发票号码', type: 'text', required: true },
        { id: 'ivf-date', label: '开票日期', type: 'date', required: true },
        { id: 'ivf-amount', label: '开票金额（元）', type: 'number', step: '0.01', value: '0', required: true,
          on: { oninput: 'calcInvoiceForm()' } },
        { id: 'ivf-tax', label: '税率（%）', type: 'number', step: '0.01', value: '13' },
        { id: 'ivf-invoiced', label: '已开金额（自动）', type: 'readonly',
          hint: '该单据此前累计已开票金额（不含本次）' },
        { id: 'ivf-remain', label: '未开金额（自动）', type: 'readonly',
          hint: '未开金额 = 结算金额 − 已开金额' },
        { id: 'ivf-note', label: '备注', type: 'textarea', span: 'full', rows: 2 }
      ]
    }
  };

  /* ------------------------------------------------------------
   * 二、渲染器
   * ------------------------------------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function attr(obj) {
    return Object.keys(obj || {}).map(function (k) {
      return ' ' + k + '="' + esc(obj[k]) + '"';
    }).join('');
  }

  function optionsHtml(f) {
    var arr = f.options || [];
    return arr.map(function (o) {
      var v = typeof o === 'object' ? o.value : o;
      var l = typeof o === 'object' ? o.label : o;
      return '<option value="' + esc(v) + '">' + esc(l) + '</option>';
    }).join('');
  }

  function controlHtml(f) {
    var base = {
      id: f.id,
      placeholder: f.placeholder || '',
      autocomplete: f.autocomplete || 'off'
    };
    if (f.list) base.list = f.list;
    var ev = attr(f.on);

    switch (f.type) {
      case 'hidden':
        return '<input type="hidden" id="' + esc(f.id) + '">';
      case 'file':
        return '<input type="file" id="' + esc(f.id) + '" accept="' + esc(f.accept || '') + '"' + ev + '>';
      case 'select':
        return '<select' + attr({ id: f.id }) + ev + '>' + optionsHtml(f) + '</select>';
      case 'textarea':
        return '<textarea' + attr({ id: f.id, rows: f.rows || 2, placeholder: f.placeholder || '' }) + ev + '></textarea>';
      case 'readonly':
        return '<input id="' + esc(f.id) + '" class="calc-auto" readonly>';
      case 'number':
        return '<input' + attr(Object.assign({}, base, {
          type: 'number', step: f.step || '1', min: f.min != null ? f.min : '0',
          value: f.value != null ? f.value : ''
        })) + ev + '>';
      case 'date':
        return '<input type="date" id="' + esc(f.id) + '"' + (f.value ? ' value="' + esc(f.value) + '"' : '') + ev + '>';
      default:
        if (f.readonly) {
          return '<input' + attr(Object.assign({}, base, { type: 'text', value: f.value || '' })) +
            ' class="calc-auto" readonly>';
        }
        return '<input' + attr(Object.assign({}, base, { type: 'text', value: f.value || '' })) + ev + '>';
    }
  }

  /* datalist 需与字段同处一个容器内，才能被 input[list] 正确关联 */
  function datalistHtml(f) {
    if (!f.list) return '';
    return '<datalist id="' + esc(f.list) + '"></datalist>';
  }

  function fieldHtml(f) {
    if (f.type === 'hidden') return controlHtml(f);
    if (f.type === 'sep') {
      return '<div class="form-sep">▍' + esc(f.text) + '</div>';
    }
    var cls = 'field' + (f.span === 'full' ? ' full' : '');
    var label = esc(f.label) + (f.required ? ' *' : '');
    var out = '<div class="' + cls + (f.type === 'file' ? ' field-file' : '') + '"' +
      (f.wrapId ? ' id="' + esc(f.wrapId) + '"' : '') + '>' +
      '<label>' + label + '</label>' +
      controlHtml(f) +
      datalistHtml(f);
    if (f.tipId) {
      out += '<div class="calc-tip" id="' + esc(f.tipId) + '">' + esc(f.hint || '') + '</div>';
    } else if (f.hint) {
      out += '<div class="calc-tip">' + esc(f.hint) + '</div>';
    }
    out += '</div>';
    return out;
  }

  /**
   * 渲染指定表单到其容器。
   * 会被替换的容器 = document.getElementById(form.root)
   */
  function renderForm(key) {
    var form = FORMS[key];
    if (!form) return false;
    var el = document.getElementById(form.root);
    if (!el) return false;
    el.innerHTML = form.fields.map(fieldHtml).join('');
    el.setAttribute('data-form', key);
    return true;
  }

  function renderAll() {
    var done = [];
    Object.keys(FORMS).forEach(function (k) {
      try { if (renderForm(k)) done.push(k); } catch (e) { console.warn('[ui-kit] 渲染失败:', k, e); }
    });
    return done;
  }

  /* ------------------------------------------------------------
   * 三、列表 / 徽章 / 空状态（新代码优先复用，旧代码保持不动）
   * ------------------------------------------------------------ */
  /**
   * columns: [{ label, key, align, width, render(row) }]
   */
  function table(columns, rows, opts) {
    opts = opts || {};
    if (!rows || !rows.length) return empty(opts.emptyText || '暂无数据');
    var head = columns.map(function (c) {
      return '<th' + (c.width ? ' style="width:' + c.width + 'px"' : '') +
        (c.align ? ' class="ta-' + c.align + '"' : '') + '>' + esc(c.label) + '</th>';
    }).join('');
    var body = rows.map(function (r) {
      var tds = columns.map(function (c) {
        var v = c.render ? c.render(r) : esc(r[c.key]);
        return '<td' + (c.align ? ' class="ta-' + c.align + '"' : '') + '>' + (v == null ? '' : v) + '</td>';
      }).join('');
      return '<tr>' + tds + '</tr>';
    }).join('');
    return '<table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table>';
  }

  function empty(text) {
    return '<div class="empty">' + esc(text || '暂无数据') +
      '<div class="ui-empty-sub">点击右上角「新增」开始录入</div></div>';
  }

  /* 统一徽章：复用平台既有 .tag 配色，避免出现第二套状态样式 */
  var TONE_TAG = { ok: 'ok', warn: 'part', danger: 'unpaid', info: 'buy', mute: 'zero' };
  function badge(text, tone) {
    return '<span class="tag ' + (TONE_TAG[tone] || 'zero') + '">' + esc(text) + '</span>';
  }

  /* ------------------------------------------------------------
   * 四、页面骨架规范化
   *   为每个 .page 补齐统一的「说明条 → 工具栏 → 内容」间距与
   *   工具栏行为；不改变现有 DOM 顺序，避免破坏使用习惯。
   * ------------------------------------------------------------ */
  /**
   * 统一工具栏排列：筛选控件（输入框/下拉/说明）在左，
   * 主操作按钮在右，计数信息最右。
   * 只调整同一容器内节点的顺序，不改任何 id 与事件绑定。
   */
  function normalizeToolbar(tb) {
    var kids = Array.prototype.slice.call(tb.children);
    var filters = [], buttons = [], spacer = null, count = null, others = [];
    kids.forEach(function (el) {
      var tag = el.tagName;
      if (el.classList && el.classList.contains('spacer')) { spacer = el; return; }
      if (el.classList && el.classList.contains('count-info')) { count = el; return; }
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'LABEL') { filters.push(el); return; }
      if (tag === 'BUTTON') { buttons.push(el); return; }
      others.push(el);
    });
    if (!buttons.length) return;           // 无操作按钮的工具栏保持原样
    var seq = filters.concat(others);
    if (spacer) seq.push(spacer);
    if (count) seq.push(count);
    seq = seq.concat(buttons);
    // 顺序无变化时不重排，避免无谓的 DOM 变更
    var same = seq.length === kids.length && seq.every(function (el, i) { return el === kids[i]; });
    if (same) return;
    seq.forEach(function (el) { tb.appendChild(el); });
  }

  function normalizePages() {
    document.querySelectorAll('.page').forEach(function (page) {
      page.classList.add('ui-page');
      var tb = page.querySelector('.toolbar');
      if (tb) {
        tb.classList.add('ui-toolbar');
        var cnt = tb.querySelector('.count-info');
        if (cnt) cnt.classList.add('ui-count');
        normalizeToolbar(tb);
      }
    });
  }

  /* ------------------------------------------------------------
   * 五、启动
   * ------------------------------------------------------------ */
  function init() {
    renderAll();
    normalizePages();
  }

  // 脚本置于 </body> 前：此时上方 DOM 已解析完毕，可同步渲染，
  // 保证后续 app.js 初始化时所有字段都已存在。
  init();

  global.UIKit = {
    FORMS: FORMS,
    renderForm: renderForm,
    renderAll: renderAll,
    table: table,
    empty: empty,
    badge: badge,
    esc: esc,
    init: init
  };
})(window);
