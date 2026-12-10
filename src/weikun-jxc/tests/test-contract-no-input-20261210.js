/* 2026-12-10：销售/采购单「手输合同编号」自动带出字段（任务1 专项）
   覆盖：完整编号回填、字段与合同一致、名称下拉同步、粒度非预设选项兜底、
        输到一半不覆盖、编号不存在时解除关联、磅单编号不误取、大小写与首尾空白容错 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ok  ', l); } else { fail++; console.log('  FAIL', l); } };

const appJs = fs.readFileSync('js/app.js', 'utf8');
const uiKitSrc = fs.readFileSync('js/ui-kit.js', 'utf8');

function extract(name) {
  const re = new RegExp('function\\s+' + name + '\\s*\\([^)]*\\)\\s*\\{');
  const m = re.exec(appJs);
  if (!m) throw new Error('未找到 ' + name);
  let i = m.index + m[0].length - 1, depth = 0;
  for (; i < appJs.length; i++) {
    if (appJs[i] === '{') depth++;
    else if (appJs[i] === '}') { depth--; if (depth === 0) { i++; break; } }
  }
  return appJs.slice(m.index, i);
}

function mkEl() {
  const e = { _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {},
    classList: { add(){}, remove(){}, toggle(){} },
    get innerHTML(){ return this._html; }, set innerHTML(v){ this._html = v; } };
  return e;
}
const els = {};
['f-selectContract','f-contract','f-party','f-product','f-spec','f-gran','f-name','f-qty','f-actualQty',
 'f-price','f-amount','f-unpaid','f-uninvoiced','f-qty-tip','f-shippedQty','f-unshipped','f-shipped-tip',
 'f-paid','f-invoiced','f-type2'].forEach(i => { els[i] = mkEl(); });

/* f-gran / f-name 是 select：模拟 options 与 appendChild，才能验证「非预设粒度」兜底 */
function mkSelect(preset) {
  const s = mkEl();
  s.options = preset.map(v => ({ value: v, textContent: v }));
  s.appendChild = function (o) { s.options.push(o); };
  s._set = function (v) { this.value = v; };
  return s;
}
els['f-gran'] = mkSelect(['0-3', '1-3', '3-8', '3-10', '10-60', '3-5', '自然块', '10-70', '0.2-0.8']);
els['f-name'] = mkSelect(['硅铁/袋装', '硅铁/散装', '硅铁/标块', '硅铁/硅粒', '硅铁/硅粉', '硅铁/除尘粉',
  '硅锰/袋装', '硅锰/标块', '硅锰/硅粒', '硅锰/硅锰粉', '煤质增碳剂/90', '煤质增碳剂/92', '低氮增碳剂']);

const state = {
  data: {
    records: [], clients: [], invoices: [], products: [],
    contracts: [
      { id: 'ct1', docType: 'contract', no: 'WKHC-SF-20261210-01', date: '2026-12-10',
        supplier: '宁夏纬坤寰宸工贸有限公司', party: '龙口中冶经贸有限公司',
        product: '硅铁', spec: '硅粒', gran: '3-8', qty: 35, price: 5900, amount: 206500 },
      { id: 'ct2', docType: 'contract', no: 'WKHC-SF-20261209-02', date: '2026-12-09',
        supplier: '宁夏纬坤寰宸工贸有限公司', party: '安阳华鑫冶金耐材有限公司',
        product: '硅锰', spec: '硅粒', gran: '0-3', qty: 70, price: 4600, amount: 322000 },
      /* 粒度不在预设选项内：验证 select 兜底，避免合同有值而表单空白 */
      { id: 'ct3', docType: 'contract', no: 'WKHC-SF-20261208-03', date: '2026-12-08',
        supplier: '宁夏纬坤寰宸工贸有限公司', party: '济宁市弘新铸造材料有限公司',
        product: '硅铁', spec: '标块', gran: '25-50', qty: 100, price: 5500, amount: 550000 },
      /* 磅单复用合同编号：不得被当作合同数据来源 */
      { id: 'wt1', docType: 'weigh', no: 'WKHC-SF-20261210-01', date: '2026-12-10',
        supplier: '宁夏纬坤寰宸工贸有限公司', party: '磅单上的客户',
        product: '硅铁', spec: '硅粉', gran: '0-3', qty: 0, price: 0, amount: 0 }
    ]
  }
};

const sandbox = {
  console, state,
  $: id => els[id] || null,
  num: v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; },
  esc: s => String(s == null ? '' : s),
  toast: () => {},
  calcForm: () => { els['f-amount'].value = (parseFloat(els['f-qty'].value || 0) * parseFloat(els['f-price'].value || 0)).toFixed(2); },
  ISSUER: '宁夏纬坤寰宸工贸有限公司',
  PRODUCT_NAMES: ['硅铁', '硅锰', '煤质增碳剂', '低氮增碳剂'],
  ProductTaxonomy: {
    mapProduct: n => (/硅锰/.test(n) ? '硅锰' : '硅铁'),
    combineName: (p, s) => (p && s ? p + '/' + s : p),
    splitName: n => { const a = String(n || '').split('/'); return { product: a[0] || '', spec: a[1] || '' }; },
    specOptions: p => (p === '硅锰' ? ['袋装', '标块', '硅粒', '硅锰粉'] : ['袋装', '散装', '标块', '硅粒', '硅粉', '除尘粉']),
    GRAN_OPTIONS: ['0-3', '1-3', '3-8', '3-10', '10-60', '3-5', '自然块', '10-70', '0.2-0.8']
  }
};
sandbox.window = sandbox;
sandbox.document = { createElement: () => ({ value: '', textContent: '' }) };
/* 模块级重入保护变量：函数体引用它但声明在函数外，sandbox 需提供同名变量 */
vm.createContext(sandbox);
vm.runInContext('var _fillingContract = false;', sandbox);
for (const f of ['setSelectValue', 'fillRecordFromContract', 'applyContractToForm', 'onContractNoInput',
  'syncRecordName', 'onRecordNameChange']) {
  vm.runInContext(extract(f), sandbox);
}

console.log('=== A. 绑定与入口 ===');
ok(/oninput:\s*'onContractNoInput\(\)'/.test(uiKitSrc), '合同编号输入框绑定 oninput 联动');
ok(/onchange:\s*'onContractNoInput\(\)'/.test(uiKitSrc), '合同编号输入框绑定 onchange（覆盖 datalist 选中）');
ok(/window\.onContractNoInput\s*=/.test(appJs), 'onContractNoInput 已导出到全局');
ok(/f-contract[\s\S]{0,120}oninput:\s*'onContractNoInput\(\)'/.test(uiKitSrc), '绑定挂在 f-contract 字段上');

console.log('=== B. 输入完整编号自动带出（截图1 场景）===');
els['f-contract'].value = '';
els['f-selectContract'].value = '';
els['f-qty'].value = '0'; els['f-price'].value = '0';
els['f-gran'].value = ''; els['f-spec'].value = ''; els['f-product'].value = '';
sandbox.onContractNoInput();
ok(els['f-contract'].value === '', '空编号不触发任何回填');

els['f-contract'].value = 'WKHC-SF-20261210-01';
sandbox.onContractNoInput();
ok(els['f-qty'].value === 35, '带出合同吨位 35');
ok(Number(els['f-price'].value) === 5900, '带出单价 5900');
ok(els['f-gran'].value === '3-8', '带出粒度 3-8');
ok(els['f-spec'].value === '硅粒', '带出规格 硅粒');
ok(els['f-product'].value === '硅铁', '带出产品名称 硅铁');
ok(els['f-party'].value === '龙口中冶经贸有限公司', '带出往来单位（需方）');
ok(els['f-selectContract'].value === 'ct1', '同步选中关联合同下拉（保存时写入 contractId）');
ok(els['f-name'].value === '硅铁/硅粒', '可见「名称（品类/规格）」下拉与隐藏字段同步');
ok(els['f-actualQty'].value === '', '实际吨位不被覆盖（仍由用户手动输入）');
ok(els['f-amount'].value === '206500.00', '结算金额按合同吨位×单价重算');

console.log('=== C. 字段与合同数据一致性 ===');
const c1 = state.data.contracts[0];
const same = ['product', 'spec', 'gran'].every(k => String(els['f-' + k].value) === String(c1[k]))
  && Number(els['f-qty'].value) === c1.qty && Number(els['f-price'].value) === c1.price;
ok(same, '回填后产品/规格/粒度/吨位/单价与合同档案逐项一致');

console.log('=== D. 输到一半不覆盖（避免边打字边改数据）===');
els['f-qty'].value = '88'; els['f-price'].value = '1234'; els['f-party'].value = '手工填写的单位';
els['f-contract'].value = 'WKHC-SF-2026';
sandbox.onContractNoInput();
ok(els['f-qty'].value === '88' && Number(els['f-price'].value) === 1234, '编号未完整匹配时保留已填内容');
ok(els['f-party'].value === '手工填写的单位', '往来单位不被清空');
ok(els['f-selectContract'].value === '', '编号不匹配时解除旧合同关联（避免保存时误校验）');

console.log('=== E. 编号不存在（沿用手输编号开单）===');
els['f-contract'].value = 'HS-CG-20261130-77';
sandbox.onContractNoInput();
ok(els['f-contract'].value === 'HS-CG-20261130-77', '不存在的编号原样保留，可手输开单');
ok(els['f-qty'].value === '88', '不存在的编号不清空已填吨位');

console.log('=== F. 大小写与首尾空白容错 ===');
els['f-contract'].value = '  wkhc-sf-20261209-02  ';
sandbox.onContractNoInput();
ok(els['f-selectContract'].value === 'ct2', '忽略大小写与首尾空白后匹配到 ct2');
ok(els['f-product'].value === '硅锰' && Number(els['f-price'].value) === 4600, '带出 ct2 的产品与单价');
/* 合同履约按 r.contract 字符串聚合、Link.statsFor 的 norm() 只去空白不忽略大小写，
   因此匹配成功后必须回写归档编号，否则该单据无法归入合同履约看板。 */
ok(els['f-contract'].value === 'WKHC-SF-20261209-02', '匹配后回写归档合同编号（保证履约聚合与关联统计能命中）');

console.log('=== G. 非预设粒度兜底 ===');
els['f-contract'].value = 'WKHC-SF-20261208-03';
sandbox.onContractNoInput();
ok(els['f-gran'].value === '25-50', '合同粒度不在预设选项时仍能带出（补临时选项，不静默丢弃）');
ok(els['f-gran'].options.some(o => o.value === '25-50'), '临时选项已加入 select');

console.log('=== H. 磅单编号不误取 ===');
els['f-qty'].value = '0'; els['f-party'].value = '';
els['f-contract'].value = 'WKHC-SF-20261210-01';
sandbox.onContractNoInput();
ok(els['f-party'].value === '龙口中冶经贸有限公司', '同编号存在磅单时取合同档案而非磅单');
ok(Number(els['f-qty'].value) === 35, '吨位取合同值 35 而非磅单的 0');

console.log('=== I. 下拉与手输口径一致 ===');
els['f-contract'].value = ''; els['f-selectContract'].value = '';
for (const k of ['f-party', 'f-product', 'f-spec', 'f-gran', 'f-qty', 'f-price']) els[k].value = '';
els['f-selectContract'].value = 'ct1';
sandbox.applyContractToForm();
const viaSelect = { party: els['f-party'].value, product: els['f-product'].value, spec: els['f-spec'].value,
  gran: els['f-gran'].value, qty: Number(els['f-qty'].value), price: Number(els['f-price'].value) };
for (const k of ['f-party', 'f-product', 'f-spec', 'f-gran', 'f-qty', 'f-price']) els[k].value = '';
els['f-selectContract'].value = '';
els['f-contract'].value = 'WKHC-SF-20261210-01';
sandbox.onContractNoInput();
const viaInput = { party: els['f-party'].value, product: els['f-product'].value, spec: els['f-spec'].value,
  gran: els['f-gran'].value, qty: Number(els['f-qty'].value), price: Number(els['f-price'].value) };
ok(JSON.stringify(viaSelect) === JSON.stringify(viaInput), '下拉选择与手输编号回填结果完全一致');

console.log('=== J. 已有业务字段不被联动覆盖 ===');
els['f-paid'].value = '120000'; els['f-invoiced'].value = '50000';
els['f-shippedQty'].value = '12.5'; els['f-actualQty'].value = '33.88';
els['f-contract'].value = 'WKHC-SF-20261209-02';
sandbox.onContractNoInput();
ok(els['f-paid'].value === '120000' && els['f-invoiced'].value === '50000', '已付/已开票金额保持不变');
ok(els['f-shippedQty'].value === '12.5', '已出数量保持不变');
ok(els['f-actualQty'].value === '33.88', '实际吨位保持不变（结算口径仍以实际吨位为准）');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
