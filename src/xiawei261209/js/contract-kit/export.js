/* ============================================================
 * 纬坤寰宸进销平台 — 合同模块：文件导出
 * 职责：Excel 生成下载、A4 标准格式排版、PDF（浏览器打印引擎）导出。
 * 说明：PDF 通过浏览器原生打印引擎生成（打印对话框选择「另存为 PDF」），
 *       不依赖任何第三方库，跨设备可用，输出为真正的 PDF 文件。
 * ============================================================ */
(function () {
  'use strict';
  var K = window.ContractKit = window.ContractKit || {};

  /* ---------------- 基础工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function money(v) {
    return num(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function qtyStr(v) {
    return num(v).toLocaleString('zh-CN', { maximumFractionDigits: 3 });
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function cnDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
    if (!m) return String(s || '');
    return m[1] + '年' + (+m[2]) + '月' + (+m[3]) + '日';
  }

  /* ---------------- 条款可编辑占位符 ----------------
   * 条款正文以 {{key}} 标记可改位置，正文文字、标点、版式保持原样。
   * mark=true（屏幕预览）时包一层可点击标记；导出/打印则输出纯文本。
   * 未填写时回落到原模板中的占位写法，视觉上与原合同一致。
   */
  var TERM_FALLBACK = {
    prepayDate: '2026年00月00日', deliverDate: '2026年00月00日',
    transportParty: '供方'
  };
  /* 非日期占位符兜底：未填写时保持与原合同默认口径一致 */
  var SLOT_DEFAULT = { transportParty: '供方' };
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function slotText(key, v) {
    var raw = v && v[key] != null ? String(v[key]).trim() : '';
    if (!raw) return '';
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
    if (!m) return raw;
    return m[1] + '年' + pad2(+m[2]) + '月' + pad2(+m[3]) + '日';
  }
  function renderTerms(list, v, mark) {
    return (list || []).map(function (t) {
      var html = esc(t).replace(/\{\{\s*(\w+)\s*\}\}/g, function (m, key) {
        var own = slotText(key, v);
        // 非日期占位符（如运输提供方）用自身兜底；日期未填则随签订日期
        var val = own || SLOT_DEFAULT[key] || slotText('date', v);
        var shown = esc(val || TERM_FALLBACK[key] || '＿＿＿＿年＿＿月＿＿日');
        if (!mark) return shown;
        var slotLabel = key === 'prepayDate' ? '付款截止日期' : (key === 'deliverDate' ? '交付完成日期' : (key === 'transportParty' ? '运输提供方' : key));
        return '<span class="doc-slot' + (own ? '' : ' empty') + '" data-slot="' + esc(key) + '"' +
          ' title="可修改：' + esc(slotLabel) + '">' +
          shown + '</span>';
      });
      return '<div class="clause">' + html + '</div>';
    }).join('');
  }

  /* ---------------- 金额大写 ---------------- */
  var CN_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
  var CN_UNITS = ['', '拾', '佰', '仟'];
  function intToCn(n) {
    if (n === 0) return '零';
    var s = String(Math.floor(n)), out = '', zeroFlag = false;
    for (var i = 0; i < s.length; i++) {
      var d = +s.charAt(i), pos = s.length - i - 1;
      if (d === 0) { if (!zeroFlag && pos > 0) { out += '零'; zeroFlag = true; } }
      else { out += CN_DIGITS[d] + CN_UNITS[pos % 4]; zeroFlag = false; }
      if (pos % 4 === 0 && pos > 0) out += pos >= 8 ? '亿' : '万';
    }
    return out.replace(/零+/g, '零').replace(/零$/, '');
  }
  function amountToCn(amount) {
    var v = Math.round(num(amount) * 100) / 100;
    if (!isFinite(v) || v <= 0) return '零元整';
    var yuan = Math.floor(v);
    var jiao = Math.floor((v - yuan) * 10 + 0.0001);
    var fen = Math.round((v - yuan) * 100) - jiao * 10;
    var s = intToCn(yuan) + '元';
    if (jiao === 0 && fen === 0) return s + '整';
    if (jiao > 0) s += CN_DIGITS[jiao] + '角';
    else if (fen > 0) s += '零';
    if (fen > 0) s += CN_DIGITS[fen] + '分';
    else if (jiao === 0) s += '整';
    return s;
  }
  function weightToCn(v) {
    var n = Math.round(num(v) * 1000) / 1000;
    if (!n) return '零';
    var p = String(n).split('.');
    var intPart = intToCn(Number(p[0]));
    if (!p[1]) return intPart;
    return intPart + '点' + p[1].split('').map(function (d) { return CN_DIGITS[+d]; }).join('');
  }

  /* ---------------- 下载 ---------------- */
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
  }
  function downloadUrl(url, filename) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
      return r.blob().then(function (b) { downloadBlob(b, filename); return true; });
    });
  }

  var Export = {
    amountToCn: amountToCn,
    weightToCn: weightToCn,
    money: money,
    cnDate: cnDate,

    /* 生成并下载合同 / 磅单 Excel */
    xlsx: function (kind, values, tpl) {
      var name = '合同_' + (values.no || today());
      if (kind === 'weigh') {
        name = '出库磅单_' + (values.no || today());
        return postBinary('/api/weigh/generate', {
          no: values.no, date: values.date || today(), party: values.party,
          /* 供方按录入值生成抬头；留空时由服务端回落到内置主体 */
          supplier: values.supplier || '', warehouse: values.warehouse,
          /* date=签订日期（合同时间）；loadDate=装车时间（独立录入），两者不可混用 */
          phone: values.contact, loadDate: values.loadDate || '', cert: values.cert,
          carNo: values.carNo,
          /* name 为「品类/规格」组合值，服务端据此拆出名称与规格两列 */
          name: values.name, product: values.product, spec: values.spec, gran: values.gran,
          gross: values.gross, tare: values.tare, net: values.net,
          impurity: values.impurity, packing: values.packing,
          actual: values.actualWeight, note: values.note
        }, name + '.xlsx');
      }
      if (tpl && tpl.source === 'upload' && tpl.fileBase64) {
        return postBinary('/api/template/fill', {
          dataBase64: tpl.fileBase64,
          fileName: name,
          fields: tpl.fields,
          values: values
        }, name + '.xlsx');
      }
      return postBinary('/api/contract/generate', {
        record: { id: values.id || 'contract' },
        no: values.no, date: values.date || today(),
        supplier: values.supplier, buyer: values.party,
        /* 供方账户资料：客户档案存在时按档案写入，缺失时由服务端留空/回落 */
        supplierBank: values.supplierBank || null,
        product: values.product, spec: values.spec, gran: values.gran,
        qty: values.qty, price: values.price,
        bank: values.bank, bankno: values.bankno, taxno: values.taxno,
        address: values.address, contact: values.contact,
        place: values.place, goods: values.goods || values.note,
        prepayDate: values.prepayDate || '', deliverDate: values.deliverDate || '',
        transportParty: values.transportParty || '供方'
      }, name + '.xlsx');
    },

    /* 打印 / 另存为 PDF（iframe 方式，规避弹窗拦截） */
    printPdf: function (html, title) {
      var iframe = document.createElement('iframe');
      iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
      document.body.appendChild(iframe);
      var doc = iframe.contentWindow.document;
      doc.open();
      doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(title || '合同') + '</title>' +
        '<style>' + PRINT_CSS + '</style></head><body>' + html + '</body></html>');
      doc.close();
      var done = false;
      function fire() {
        if (done) return; done = true;
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch (e) {
          // 兜底：新窗口打印
          var w = window.open('', '_blank');
          if (w) { w.document.write(doc.documentElement.outerHTML); w.document.close(); w.focus(); w.print(); }
        }
        setTimeout(function () { if (iframe.parentNode) iframe.parentNode.removeChild(iframe); }, 60000);
      }
      if (doc.readyState === 'complete') setTimeout(fire, 60);
      else iframe.onload = function () { setTimeout(fire, 60); };
    },

    renderTerms: renderTerms,
    slotText: slotText,

    /* 合同 A4 标准格式 HTML */
    contractHtml: function (v, opts) {
      var tpl = window.CONTRACT_TEMPLATE || {};
      var terms = renderTerms((v && v.terms) || tpl.terms, v, !!(opts && opts.mark));
      var amount = Math.round(num(v.qty) * num(v.price) * 100) / 100;
      /* 税额 / 折税金额：优先用表单已联动计算的值，保证「界面所见 = 预览/导出所见」 */
      var noTax = (v.noTax !== '' && v.noTax !== undefined && v.noTax !== null)
        ? Math.round(num(v.noTax) * 100) / 100
        : Math.round(amount / 1.13 * 100) / 100;
      var tax = (v.tax !== '' && v.tax !== undefined && v.tax !== null)
        ? Math.round(num(v.tax) * 100) / 100
        : Math.round((amount - noTax) * 100) / 100;
      var bank = tpl.supplierBank || {};
      /* 供方按录入值展示（不再固定本公司）；供方账户优先取客户档案，
         与内置主体同名时用内置账户，其他主体无档案则留空，避免打印出错账户。 */
      var DEFAULT_SUPPLIER = '宁夏纬坤寰宸工贸有限公司';
      var supplierName = String(v.supplier == null ? '' : v.supplier).trim() || DEFAULT_SUPPLIER;
      var supBank = v.supplierBank || (supplierName === (bank.name || DEFAULT_SUPPLIER) ? bank : {});
      var partyName = v.party || '';
      var otherBank = v.bank || '', otherBankNo = v.bankno || '';
      var otherTaxno = v.taxno || '', otherAddress = v.address || '', otherContact = v.contact || '';
      var rows = '<tr>' +
        '<td>' + esc(v.product || '') + '</td>' +
        '<td>' + esc(v.spec || '') + '</td>' +
        '<td>' + esc(v.gran || '') + '</td>' +
        '<td class="r">' + qtyStr(v.qty) + '</td>' +
        '<td class="r">' + money(v.price) + '</td>' +
        '<td class="r">' + money(tax) + '</td>' +
        '<td class="r">' + money(noTax) + '</td>' +
        '<td class="r">' + money(amount) + '</td>' +
        '<td>' + esc(v.goods || v.note || '') + '</td>' +
        '</tr>';
      return '<div class="doc contract-doc">' +
        '<h1 class="doc-title">' + esc(tpl.title || '铁合金产品购销合同') + '</h1>' +
        '<table class="meta"><tr>' +
          '<td>供方（甲方）：' + esc(supplierName) + '</td>' +
          '<td>合同编号：' + esc(v.no || '') + '</td>' +
        '</tr><tr>' +
          '<td>需方（乙方）：' + esc(partyName) + '</td>' +
          '<td>签订地点：' + esc(v.place || '网签') + '</td>' +
        '</tr><tr>' +
          '<td></td><td>签订时间：' + esc(cnDate(v.date || today())) + '</td>' +
        '</tr></table>' +
        '<div class="sec-title">' + esc(tpl.section1 || '一、产品名称、规格、数量、金额、供货时间') + '</div>' +
        '<table class="grid"><thead><tr>' +
          '<th>产品名称</th><th>规格型号</th><th>粒度</th><th>数量（吨）</th><th>单价（元/吨）</th>' +
          '<th>税额</th><th>折税金额</th><th>结算总价</th><th>货物说明</th>' +
        '</tr></thead><tbody>' + rows + '</tbody>' +
        '<tfoot><tr><td colspan="3" class="r">合计</td><td class="r">' + qtyStr(v.qty) + '</td><td colspan="3"></td>' +
        '<td class="r">' + money(amount) + '</td><td></td></tr></tfoot></table>' +
        '<div class="amount-cn">合计金额（大写）：' + esc(amountToCn(amount)) + '</div>' +
        terms +
        '<table class="accounts"><tr>' +
          '<td><b>账户信息（供方）</b><br>账户名称：' + esc(supBank.name || supplierName) +
          '<br>开户行：' + esc(supBank.bank || '') +
          '<br>账号：' + esc(supBank.account || '') +
          '<br>税号：' + esc(supBank.taxno || '') + '</td>' +
          '<td><b>账户信息（需方）</b><br>账户名称：' + esc(partyName) +
          '<br>开户行：' + esc(otherBank) +
          '<br>账号：' + esc(otherBankNo) +
          '<br>税号：' + esc(otherTaxno) +
          '<br>地址：' + esc(otherAddress) + '</td>' +
        '</tr></table>' +
        '<table class="sign"><tr>' +
          '<td>供方（甲方）：' + esc(supplierName) + '<br>法人/代表：' + esc(supBank.legal || '') + '<br>日期：' + esc(cnDate(v.date || today())) + '</td>' +
          '<td>需方（乙方）：' + esc(partyName) + '<br>法人/代表：' + esc(otherContact) + '<br>日期：' + esc(cnDate(v.date || today())) + '</td>' +
        '</tr></table>' +
        '</div>';
    },

    /* 出库磅单 A4 HTML
     * 排版：标题分隔线 → 抬头标签/取值分列对齐 → 数据网格 → 大写与备注并排。
     * 字段顺序与 Excel 模板一致：签订日期 / 计量单位 / 合同编号 / 仓库 /
     * 客户 / 运输信息 / 装车时间 / 运输证件。签订日期=签订合同时间，装车时间独立。 */
    weighHtml: function (v) {
      var gross = num(v.gross), tare = num(v.tare);
      var net = v.net !== '' && v.net !== undefined && v.net !== null ? num(v.net) : gross - tare;
      var actual = v.actualWeight !== '' && v.actualWeight !== undefined && v.actualWeight !== null
        ? num(v.actualWeight) : net - num(v.impurity) - num(v.packing);
      /* 规格列与 Excel 磅单保持同一口径：有粒度时必须显示，位置固定在规格之后。 */
      var T = window.ProductTaxonomy || {};
      var specText = T.formatSpec ? T.formatSpec(v.spec, v.gran) : [v.spec, v.gran].filter(Boolean).join(' ');
      /* 抬头企业按录入的供方生成；留空时回落到内置主体（老单据口径不变） */
      var issuer = String(v.supplier == null ? '' : v.supplier).trim() || '宁夏纬坤寰宸工贸有限公司';
      var metaRow = function (k1, v1, k2, v2) {
        return '<tr><td class="wk-k">' + k1 + '</td><td class="wk-v">' + esc(v1) + '</td>' +
          '<td class="wk-k">' + k2 + '</td><td class="wk-v">' + esc(v2) + '</td></tr>';
      };
      return '<div class="doc weigh-doc">' +
        '<h1 class="doc-title">' + esc(issuer) + ' 出 库 磅 单</h1>' +
        '<table class="meta2 weigh-meta"><tbody>' +
          metaRow('签订日期', cnDate(v.date || today()), '计量单位', '吨') +
          metaRow('合同编号', v.no || '', '仓库', v.warehouse || '') +
          metaRow('客户', v.party || '', '运输信息', v.contact || '') +
          metaRow('装车时间', cnDate(v.loadDate || ''), '运输证件', v.cert || '') +
        '</tbody></table>' +
        '<table class="grid"><colgroup>' +
          '<col style="width:12%"><col style="width:11%"><col style="width:13%">' +
          '<col style="width:10%"><col style="width:10%"><col style="width:10%">' +
          '<col style="width:9%"><col style="width:9%"><col style="width:16%">' +
        '</colgroup><thead><tr>' +
          '<th>车号</th><th>名称</th><th>规格</th><th>毛重</th><th>皮重</th>' +
          '<th>净重</th><th>扣杂</th><th>包装</th><th>结算重量</th>' +
        '</tr></thead><tbody><tr>' +
          '<td>' + esc(v.carNo || '') + '</td>' +
          '<td>' + esc(v.product || '') + '</td><td>' + esc(specText) + '</td>' +
          '<td class="r">' + qtyStr(gross) + '</td><td class="r">' + qtyStr(tare) + '</td>' +
          '<td class="r">' + qtyStr(net) + '</td><td class="r">' + qtyStr(v.impurity) + '</td>' +
          '<td class="r">' + qtyStr(v.packing) + '</td><td class="r">' + qtyStr(actual) + '</td>' +
        '</tr></tbody></table>' +
        '<div class="weigh-summary">' +
          '<div class="amount-cn">净重大写：' + esc(weightToCn(net)) + '</div>' +
          '<div class="note-line">备注：' + esc(v.note || '') + '</div>' +
        '</div>' +
        '</div>';
    }
  };

  function postBinary(path, body, filename) {
    return fetch(window.CK_API(path), {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('HTTP ' + r.status)); });
      return r.blob().then(function (b) { downloadBlob(b, filename); return true; });
    });
  }

  /* 20261205e：正式商务文书的克制排版——宋体正文＋无衬线数字、细线层级、
     紧凑条款节奏；目标是把完整合同收进一张 A4，同时保持打印清晰。 */
  var PRINT_CSS = [
    '@page{size:A4;margin:10mm 12mm}',
    'body{font-family:"Songti SC","SimSun","STSong",serif;color:#16211b;font-size:9pt;line-height:1.55;margin:0;letter-spacing:.01em;-webkit-font-smoothing:antialiased}',
    '.doc{width:100%}',
    '.doc-title{text-align:center;font-size:16pt;letter-spacing:5px;margin:0 0 9px;padding-bottom:7px;border-bottom:1.2pt solid #2f6b4f;font-weight:700;line-height:1.3;color:#0d1a13}',
    'table{width:100%;border-collapse:collapse;margin-bottom:6px}',
    '.meta td,.meta2 td{padding:1px 0;font-size:9pt;line-height:1.55;vertical-align:top}',
    '.sec-title{font-weight:700;margin:7px 0 4px;padding-left:7px;border-left:2.5pt solid #2f6b4f;font-size:9pt;line-height:1.5;letter-spacing:.02em;color:#0f2f1f}',
    '.grid th,.grid td{border:.6pt solid #4a5a50;padding:2.5px 3px;font-size:8.5pt;text-align:center;line-height:1.35;color:#16211b;font-family:"Microsoft YaHei","PingFang SC",sans-serif;font-variant-numeric:tabular-nums}',
    '.grid th{background:#eef2ef;color:#15251c;font-weight:700;letter-spacing:.02em;font-family:"Microsoft YaHei","PingFang SC",sans-serif}',
    '.grid td.r,.grid th.r{text-align:right}',
    '.grid td{font-variant-numeric:tabular-nums}',
    '.grid tfoot td{font-weight:700;background:#f5f7f5;color:#0f2f1f}',
    '.amount-cn{font-weight:700;margin:5px 0 6px;font-size:9pt;line-height:1.5}',
    '.clause{font-size:8.5pt;line-height:1.5;margin-bottom:2.5px;text-align:justify;letter-spacing:.005em}',
    '.accounts{margin-top:5px}.accounts td{border:.6pt solid #a9b6ae;padding:4px 6px;font-size:8pt;line-height:1.5;vertical-align:top;width:50%}',
    '.accounts b{font-size:8.5pt;color:#0f2f1f}',
    '.sign{margin-top:7px}.sign td{padding:5px 6px;font-size:8.5pt;line-height:1.55;vertical-align:top;width:50%;border-top:.6pt solid #a9b6ae}',
    '.note-line{font-size:8.5pt;margin-top:4px}',
    /* 打印时去掉屏幕上的可点标记底色，保持纸面洁净 */
    '.doc-slot{border:0;background:none;color:inherit}',
    /* 出库磅单专用排版：与屏幕预览同款层级，打印/PDF 保持统一 */
    '.weigh-doc .doc-title{padding-bottom:11px;margin-bottom:14px;border-bottom:1.5pt solid #2f6b4f;font-size:16pt;letter-spacing:5px}',
    '.weigh-doc .meta2{margin:0 0 14px}',
    '.weigh-doc .meta2 td{padding:4px 6px;font-size:10pt;line-height:1.75;vertical-align:middle;border-bottom:.5pt dashed #d8e2da}',
    '.weigh-doc .meta2 .wk-k{width:12%;color:#4c6155;font-weight:600;white-space:nowrap}',
    '.weigh-doc .meta2 .wk-v{width:38%;color:#14231b;font-family:"Microsoft YaHei","PingFang SC",sans-serif;font-weight:600}',
    '.weigh-doc .grid{margin:0 0 12px;table-layout:fixed}',
    '.weigh-doc .grid th{padding:7px 3px;font-size:9pt;letter-spacing:.04em;white-space:nowrap}',
    '.weigh-doc .grid td{padding:8px 3px;font-size:9.5pt;vertical-align:middle;word-break:break-word}',
    '.weigh-doc .grid td.r{text-align:right;padding-right:6px}',
    '.weigh-summary{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;margin:6px 0}',
    '.weigh-doc .amount-cn{margin:0;font-size:10pt}',
    '.weigh-doc .note-line{margin:0;flex:1;min-width:0;font-size:9.5pt;border-bottom:.5pt solid #b9c9bd;padding-bottom:3px}'
  ].join('');

  K.Export = Export;
})();
