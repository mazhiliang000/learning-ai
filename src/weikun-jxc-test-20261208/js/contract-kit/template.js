/* ============================================================
 * 纬坤寰宸进销平台 — 合同模块：模板管理
 * 职责：内置模板注册、上传解析、模板存取与下载。
 * 依赖：window.apiPost（由 app.js 注入）、/api/template/parse
 * ============================================================ */
(function () {
  'use strict';
  var K = window.ContractKit = window.ContractKit || {};

  /* 供方固定为纬坤寰宸工贸：途径企业字段已移除，不再录入/展示/导出 */
  var ISSUER = '宁夏纬坤寰宸工贸有限公司';

  /* 字段顺序 = 模板「一、产品名称、规格、数量、金额、供货时间」表格的列顺序：
     产品名称 / 规格型号 / 粒度 / 数量 / 单价 / 税额 / 折税金额 / 结算总价 / 货物说明 */
  var CONTRACT_FIELDS = [
    /* 购销双方：本公司固定为供方（抬头企业固定），「我方身份」多余选择已移除。
       需方可搜索客户档案，选择或输入完整名称后自动带入开户行、账号、税号、地址、联系人。 */
    { key: 'supplier', label: '供方', type: 'text', group: 'party', cell: 'B3',
      hint: '固定为宁夏纬坤寰宸工贸有限公司' },
    { key: 'party', label: '需方', type: 'text', group: 'party', required: true, cell: 'B4',
      hint: '输入或选择客户名称，自动带入该客户的账户资料' },
    /* 基本信息 */
    { key: 'place', label: '签订地点', type: 'text', group: 'basic', cell: 'I4' },
    { key: 'date', label: '签订日期', type: 'date', group: 'basic', required: true, cell: 'I5' },
    { key: 'no', label: '合同编号', type: 'text', group: 'basic', required: true, cell: 'I3' },
    /* 货物与金额（严格按模板列顺序） */
    { key: 'product', label: '产品名称', type: 'select', group: 'goods', required: true, cell: 'A7',
      options: (typeof window !== 'undefined' && window.ProductTaxonomy ? window.ProductTaxonomy.PRODUCT_NAMES : ['硅铁', '硅锰', '煤质增碳剂', '低氮增碳剂']) },
    { key: 'spec', label: '规格型号', type: 'text', group: 'goods', cell: 'B7',
      placeholder: '如 硅粒 / 硅粉', listFrom: 'legacy' },
    { key: 'gran', label: '粒度', type: 'text', group: 'goods', placeholder: '如 3-10 / 0-3', listFrom: 'gran' },
    { key: 'qty', label: '数量（吨）', type: 'number', group: 'goods', required: true, cell: 'C7' },
    { key: 'price', label: '单价（元/吨）', type: 'number', group: 'goods', required: true, cell: 'E7' },
    { key: 'tax', label: '税额（13%，自动）', type: 'number', group: 'goods', readonly: true, cell: 'G7' },
    { key: 'noTax', label: '折税金额（元，自动）', type: 'number', group: 'goods', readonly: true, cell: 'H7' },
    { key: 'amount', label: '结算总价（元，自动）', type: 'number', group: 'goods', readonly: true, cell: 'I7' },
    { key: 'goods', label: '货物说明', type: 'text', group: 'goods', span: 'full', cell: 'J7' },
    /* 条款要素：正文条款保持不变，仅这三个关键日期/期限可改 */
    { key: 'prepayDate', label: '付款截止日期', type: 'date', group: 'clause', editable: true, slot: 'prepayDate',
      hint: '填入条款三「乙方应于…前电汇全部货款」；留空则与签订日期一致' },
    { key: 'deliverDate', label: '交付完成日期', type: 'date', group: 'clause', editable: true, slot: 'deliverDate',
      hint: '填入条款三「于…前交付完成」；留空则与签订日期一致' },
    { key: 'transportParty', label: '运输提供方', type: 'select', group: 'clause', editable: true, slot: 'transportParty',
      options: ['供方', '需方'],
      hint: '填入条款四「运输由…提供」；只保留供方 / 需方二选一，默认供方' },
    { key: 'bank', label: '需方开户行', type: 'text', group: 'account', cell: 'B18' },
    { key: 'bankno', label: '需方账号', type: 'text', group: 'account', cell: 'B19' },
    { key: 'taxno', label: '需方税号', type: 'text', group: 'account', cell: 'B20' },
    { key: 'address', label: '需方地址', type: 'text', group: 'account', cell: 'B27' },
    { key: 'contact', label: '需方联系人', type: 'text', group: 'account', cell: 'H28' }
  ];

  /* 过磅单字段顺序 = 模板表头列顺序：
     车号 / 名称 / 规格 / 毛重 / 皮重 / 净重 / 扣杂 / 包装 / 结算重量；
     抬头区顺序：签订日期 → 计量单位 → 合同编号 → 仓库 → 客户 → 运输信息。 */
  var WEIGH_FIELDS = [
    { key: 'warehouse', label: '仓库', type: 'text', group: 'basic', cell: 'F3' },
    { key: 'party', label: '客户', type: 'text', group: 'basic', required: true, cell: 'B4' },
    /* 运输信息：统一「姓名+电话」一项填写，便于联系承运人 */
    { key: 'contact', label: '运输信息', type: 'text', group: 'basic', cell: 'F4',
      placeholder: '姓名+电话，如 张三 13800138000', hint: '统一格式：姓名+电话（如 张三 13800138000）' },
    /* 装车时间：独立于「签订日期」，可点选日期也可直接输入，写入模板 B5 */
    { key: 'loadDate', label: '装车时间', type: 'date', group: 'basic', cell: 'B5',
      hint: '可点选日期，也可直接输入（YYYY-MM-DD）；与签订日期各自独立' },
    /* 以下按磅单表头顺序排列，界面与预览/导出逐列对应 */
    { key: 'carNo', label: '车号', type: 'text', group: 'weigh', cell: 'A7' },
    /* 名称按「品类/规格」配置：可见字段只有 name，product / spec 隐藏保存，预览与导出列不变 */
    { key: 'name', label: '名称（品类/规格）', type: 'name', group: 'weigh', required: true,
      hint: '按品类选择品种；名称与规格自动套用所选品种，保存时拆分保存' },
    { key: 'product', type: 'hidden', group: 'weigh', cell: 'B7' },
    { key: 'spec', type: 'hidden', group: 'weigh', cell: 'C7' },
    /* 粒度按统一九档配置选择；模板未设单元格，仅入库与列表展示 */
    { key: 'gran', label: '粒度', type: 'select', group: 'weigh',
      options: (typeof window !== 'undefined' && window.ProductTaxonomy ? window.ProductTaxonomy.GRAN_OPTIONS : ['0-3', '1-3', '3-8', '3-10', '10-60', '3-5', '自然块', '10-70', '0.2-0.8']) },
    { key: 'gross', label: '毛重（吨）', type: 'number', group: 'weigh', cell: 'D7' },
    { key: 'tare', label: '皮重（吨）', type: 'number', group: 'weigh', cell: 'E7' },
    { key: 'net', label: '净重（吨）', type: 'number', group: 'weigh', cell: 'F7' },
    { key: 'impurity', label: '扣杂（吨）', type: 'number', group: 'weigh', cell: 'G7' },
    { key: 'packing', label: '包装（吨）', type: 'number', group: 'weigh', cell: 'H7' },
    /* 结算重量：净重 − 扣杂 − 包装，三项任一变化即时回填，不可手改以保证口径统一 */
    { key: 'actualWeight', label: '结算重量（吨）', type: 'number', group: 'weigh', readonly: true, cell: 'I7',
      hint: '自动计算：结算重量 = 净重 − 扣杂 − 包装' },
    { key: 'note', label: '备注', type: 'text', group: 'weigh', cell: 'B9' }
  ];

  var BUILTIN = [
    {
      id: 'builtin-contract', name: '铁合金产品购销合同（源模板）', type: 'contract', source: 'builtin',
      fileName: '铁合金SF合同模板.xlsx', url: './assets/铁合金SF合同模板.xlsx',
      title: '铁合金产品购销合同', fields: CONTRACT_FIELDS
    },
    {
      id: 'builtin-weigh', name: '出库磅单（源模板）', type: 'weigh', source: 'builtin',
      fileName: '过磅单.xlsx', url: './assets/过磅单.xlsx',
      title: '出库磅单', fields: WEIGH_FIELDS
    }
  ];

  var Template = {
    BUILTIN: BUILTIN,
    CONTRACT_FIELDS: CONTRACT_FIELDS,
    WEIGH_FIELDS: WEIGH_FIELDS,
    ISSUER: ISSUER,

    /* 数据结构兜底：不改变历史数据，仅补充缺失字段 */
    ensure: function (data) {
      if (!data) return data;
      if (!Array.isArray(data.contractTemplates)) data.contractTemplates = [];
      return data;
    },

    list: function (data) {
      this.ensure(data);
      return BUILTIN.concat(data.contractTemplates || []);
    },

    get: function (data, id) {
      var all = this.list(data);
      for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
      return all[0];
    },

    defaultFor: function (data, type) {
      var all = this.list(data);
      for (var i = 0; i < all.length; i++) if (all[i].type === type) return all[i];
      return all[0];
    },

    /* 上传 XLSX → 服务端解析为字段定义 */
    parseUpload: function (file) {
      return new Promise(function (resolve, reject) {
        if (!file) return reject(new Error('未选择文件'));
        if (!/\.xlsx$/i.test(file.name)) return reject(new Error('仅支持 .xlsx 模板'));
        if (file.size > 8 * 1024 * 1024) return reject(new Error('模板文件需小于 8MB'));
        var reader = new FileReader();
        reader.onload = function () {
          var dataUrl = String(reader.result || '');
          var base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          var body = { name: file.name, dataBase64: base64 };
          fetch(window.CK_API('/api/template/parse'), {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          }).then(function (r) { return r.json(); }).then(function (j) {
            if (!j || !j.ok) throw new Error((j && j.error) || '解析失败');
            resolve({
              id: 'tpl-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
              name: file.name.replace(/\.xlsx$/i, ''),
              type: j.type || 'contract',
              source: 'upload',
              fileName: file.name,
              fileBase64: base64,
              title: j.title,
              fields: j.fields || [],
              sheetFile: j.sheetFile,
              stats: j.stats,
              createdAt: new Date().toISOString()
            });
          }).catch(function (e) { reject(new Error('解析失败：' + e.message)); });
        };
        reader.onerror = function () { reject(new Error('文件读取失败')); };
        reader.readAsDataURL(file);
      });
    },

    save: function (data, tpl) {
      this.ensure(data);
      data.contractTemplates.push(tpl);
      return tpl;
    },

    remove: function (data, id) {
      this.ensure(data);
      data.contractTemplates = data.contractTemplates.filter(function (t) { return t.id !== id; });
    },

    /* 下载模板原件：内置走静态地址，上传走本地 base64 */
    download: function (tpl) {
      if (!tpl) return;
      if (tpl.url) { window.open(tpl.url, '_blank'); return; }
      if (tpl.fileBase64) {
        var bin = atob(tpl.fileBase64);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        var blob = new Blob([arr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = tpl.fileName || '模板.xlsx';
        document.body.appendChild(a); a.click();
        setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(a.href); }, 800);
      }
    }
  };

  K.Template = Template;
})();
