/* 合同管理 → 上传提取 → 回填 → 关联合同 全链路验证
   覆盖：上传入口 / 要素提取回填 / 附件正文持久化 / 单据关联 contractId /
        详情面板读关联合同原件正文 / 磅单「关联合同」/ 车型与合同附件已移除 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; } else { fail++; console.log('  FAIL', l); } };

/* 表单已迁移至 js/ui-kit.js 的字段配置，这里把配置里的 id 归一为 DOM 写法，
   使原有「页面含某字段」的断言继续有效 */
const uiKitSrc = fs.readFileSync('js/ui-kit.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8') + '\n' + uiKitSrc.replace(/\{ id: '([\w-]+)'/g, 'id="$1"');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const weighJs = fs.readFileSync('weigh.js', 'utf8');
const tplJs = fs.readFileSync('js/contract-kit/template.js', 'utf8');
const expJs = fs.readFileSync('js/contract-kit/export.js', 'utf8');
const serverJs = fs.readFileSync('server.js', 'utf8');

console.log('=== A. 结构：上传入口与关联合同 ===');
ok(/id="cm-upload-file"/.test(html) && /accept="\.pdf,\.doc,\.docx,\.wps,\.wpt,\.xls,\.xlsx,\.xlsm,\.et,\.ett,\.csv,\.png,\.jpg,\.jpeg,\.webp,\.bmp,\.gif"/.test(html), '合同制作页有上传合同入口（PDF/Word/Excel，WPS 兼容）');
ok(/onchange="uploadContractDoc\(this\)"/.test(html), '上传入口绑定解析处理');
ok(/id="nc-link-wrap"/.test(html) && /id="nc-link-contract"/.test(html), '新增单据弹窗含「关联合同」下拉');
ok(/id="nc-attach-wrap"/.test(html), '合同原件上传区保留（仅合同使用）');
ok(/id="f-selectContract"/.test(html) && /id="f-contract"/.test(html), '采购/销售表单含关联合同与合同编号输入');
ok(!/id="f-contract-file"|id="f-attach"/.test(html), '采购/销售表单无合同附件上传控件');
ok(serverJs.includes('/api/contract/extract'), '服务端提供要素提取接口');
ok(weighJs.indexOf('carType') < 0, '磅单生成不再写入车型');
ok(!/key: 'carType'/.test(tplJs), '模板字段已移除车型');
ok(!/<th>车型<\/th>/.test(expJs), '磅单预览表头已移除车型');

/* ---------- 沙箱 ---------- */
const els = {};
const store = {};
const overrides = {};
function attrValue(h, key) {
  const m = new RegExp('data-ck="' + key + '"[^>]*value="([^"]*)"').exec(h);
  if (m) return m[1];
  /* 产品/规格等已改为严格下拉：读被选中项的 value */
  const sel = new RegExp('data-ck="' + key + '"[\\s\\S]*?</select>').exec(h);
  if (sel) {
    const o = /<option value="([^"]*)" selected/.exec(sel[0]);
    return o ? o[1] : '';
  }
  return '';
}
function mkEl() {
  const e = {
    _html: '', value: '', style: {}, textContent: '', disabled: false, dataset: {}, files: [], className: '', href: '',
    clientWidth: 800, clientHeight: 300, width: 800, height: 300, parentElement: { clientWidth: 800 },
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() { }, contains(c) { return this._s.has(c); } },
    getAttribute: () => null, addEventListener() { },
    getContext: () => ({ clearRect() { }, beginPath() { }, moveTo() { }, lineTo() { }, stroke() { }, fill() { }, fillRect() { }, arc() { }, closePath() { }, fillText() { }, save() { }, restore() { }, setTransform() { }, scale() { }, translate() { }, rotate() { }, quadraticCurveTo() { }, bezierCurveTo() { }, createLinearGradient: () => ({ addColorStop() { } }), measureText: () => ({ width: 10 }) }),
    get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }
  };
  e.querySelector = function (sel) {
    const m = /data-ck="([^"]+)"/.exec(sel);
    if (!m) return null;
    const key = m[1];
    return {
      get value() { return key in overrides ? overrides[key] : attrValue(e._html, key); },
      set value(v) { overrides[key] = v; }
    };
  };
  return e;
}

const EXTRACT_TEXT = '铁合金产品购销合同\n合同编号：WKHC-SF-20261130-77\n供方（甲方）：宁夏纬坤寰宸工贸有限公司\n需方（乙方）：河南视鑫供应链有限责任公司\n产品名称：硅粒\n规格型号：3-10mm\n数量：35吨\n单价：5450元/吨';
const EXTRACT_FIELDS = {
  no: 'WKHC-SF-20261130-77', date: '2026-11-30', supplier: '宁夏纬坤寰宸工贸有限公司',
  party: '河南视鑫供应链有限责任公司', place: '网签', product: '硅粒', spec: '3-10mm', gran: '3-10',
  qty: 35, price: 5450, prepayDate: '2026-12-10', deliverDate: '2026-12-20',
  bank: '中国邮政储蓄银行中卫市滨河支行', bankno: '964057013001141939',
  taxno: '91640500MAKFGEX45Y', address: '宁夏中卫市沙坡头区应理南街', contact: '马志亮'
};

const sandbox = {
  console,
  window: { location: { search: '?trial=1', pathname: '/', href: 'https://example.test/?trial=1' }, addEventListener() { }, scrollTo() { }, open: () => ({ document: { write() { }, close() { } }, focus() { }, print() { } }) },
  localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
  URL: { createObjectURL: () => '', revokeObjectURL() { } },
  FileReader: function () {
    this.readAsDataURL = function () {
      this.result = 'data:application/pdf;base64,QUJD';
      if (this.onload) this.onload();
    };
  },
  location: { href: 'https://example.test/?trial=1', search: '?trial=1', pathname: '/', assign() { }, reload() { } },
  history: { replaceState() { } },
  document: {
    readyState: 'complete',
    getElementById: id => { if (!els[id]) els[id] = mkEl(); return els[id]; },
    querySelectorAll: () => [], createElement: () => mkEl(),
    body: { style: {}, appendChild() { }, removeChild() { } }, addEventListener() { }
  },
  fetch: (url) => Promise.resolve({
    ok: true,
    json: () => Promise.resolve(
      String(url).indexOf('/api/contract/extract') >= 0
        ? { ok: true, text: EXTRACT_TEXT, chars: 86, note: '已从 PDF 提取文本', fields: EXTRACT_FIELDS, hits: Object.keys(EXTRACT_FIELDS), warn: '' }
        : { ok: true }
    ),
    blob: () => Promise.resolve({})
  }),
  confirm: () => true, prompt: () => '', alert: () => { },
  setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Number, String, Array, Object, parseInt, parseFloat, isNaN, isFinite, RegExp,
  encodeURIComponent, decodeURIComponent, Promise, Uint8Array
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.addEventListener = function () { };
sandbox.scrollTo = function () { };
sandbox.open = function () { return { document: { write() { }, close() { } }, focus() { }, print() { } }; };
vm.createContext(sandbox);
['js/product-taxonomy.js', 'js/data.js', 'js/contract-kit/template.js', 'js/contract-kit/numbering.js', 'js/contract-kit/forms.js',
  'js/contract-kit/export.js', 'js/contract-kit/link.js', 'js/app.js'
].forEach(f => vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox));

const W = sandbox.window;
const data = () => JSON.parse(store['wk_trial_data_v1'] || '{}');

(async function () {
  console.log('=== B. 上传合同 → 提取要素 → 回填表单 ===');
  const fake = { files: [{ name: '购销合同-河南视鑫.pdf', size: 2048 }], value: '' };
  W.uploadContractDoc(fake);
  await new Promise(r => setTimeout(r, 30));
  ok(els['nc-no'].value === 'WKHC-SF-20261130-77', '合同编号已回填：' + els['nc-no'].value);
  ok(els['nc-date'].value === '2026-11-30', '签订日期已回填');
  const fh = () => els['nc-fields']._html;
  ok(attrValue(fh(), 'party') === '河南视鑫供应链有限责任公司', '需方已回填：' + attrValue(fh(), 'party'));
  ok(attrValue(fh(), 'supplier') === '宁夏纬坤寰宸工贸有限公司', '供方已回填');
  ok(attrValue(fh(), 'qty') === '35' && attrValue(fh(), 'price') === '5450', '数量/单价已回填');
  ok(attrValue(fh(), 'gran') === '3-10' && attrValue(fh(), 'spec') === '硅粒', '粒度/规格已按新口径归类');
  ok(attrValue(fh(), 'bankno') === '964057013001141939' && attrValue(fh(), 'taxno') === '91640500MAKFGEX45Y', '账号/税号已回填');
  ok(attrValue(fh(), 'prepayDate') === '2026-12-10' && attrValue(fh(), 'deliverDate') === '2026-12-20', '付款/交付日期已回填');
  ok(/已关联合同原件/.test(els['nc-attach-tip'].textContent), '提示已关联原件：' + els['nc-attach-tip'].textContent);
  ok(/提取 \d+ 项/.test(els['nc-status'].textContent), '状态栏提示提取字段数：' + els['nc-status'].textContent);

  console.log('=== C. 保存合同：原件与正文一并落库 ===');
  W.saveNewContract();
  let d = data();
  const ct = (d.contracts || []).find(c => c.no === 'WKHC-SF-20261130-77');
  if (!ct) console.log('  保存提示:', els['toast'] && els['toast'].textContent);
  ok(!!ct, '合同已保存');
  ok(ct && ct.docType === 'contract', '单据类型为合同');
  ok(ct && ct.attachment && ct.attachment.text && ct.attachment.chars > 0, '上传原件正文随合同持久化');
  ok(ct && ct.attachment.name === '购销合同-河南视鑫.pdf', '保留原件文件名');
  ok(ct && ct.qty === 35 && ct.price === 5450 && ct.amount === 190750, '合同吨位/单价/金额正确');

  console.log('=== D. 采购/销售单关联合同 ===');
  W.openRecordForm('add', '采购');
  ok(els['f-selectContract'].value === '', '新增单据默认不沿用上一单的合同选择');
  els['f-selectContract'].value = ct.id;
  W.applyContractToForm();
  ok(els['f-contract'].value === ct.no, '选择合同后带入合同编号');
  ok(els['f-party'].value === ct.party, '带入往来单位');
  ok(String(els['f-qty'].value) === '35' && String(els['f-price'].value) === '5450', '带入吨位与单价');
  els['f-contract'].value = 'HS-CG-20261130-77';
  els['f-paid'].value = '190750';
  els['f-invoiced'].value = '0';
  W.saveRecordForm();
  d = data();
  const rec = (d.records || []).find(r => r.contract === 'HS-CG-20261130-77');
  ok(!!rec, '采购单已保存');
  ok(rec && rec.contractId === ct.id, '单据落库 contractId，建立合同关联');
  ok(rec && rec.contract === 'HS-CG-20261130-77', '单据以合同编号为核心编号');

  console.log('=== E. 单据详情读取关联合同原件正文 ===');
  W.openDetailPanel(rec.id);
  const body = els['detailBody']._html;
  ok(/合同原件正文/.test(body), '详情面板提供「合同原件正文」页签');
  ok(/doc-text/.test(body), '原件正文以正文区渲染');
  ok(/河南视鑫供应链有限责任公司/.test(body), '正文内容来自关联合同原件');
  ok(/自动解析/.test(body), '标注文本来源为原件解析');
  ok(!/上传合同正文/.test(body) && !/上传合同文件/.test(body), '单据内不再有合同上传入口');
  W.setDocTab('system');
  ok(/nc-paper/.test(els['detailBody']._html), '可切换回系统合同正文');
  W.closeDetailPanel();

  console.log('=== F. 过磅单：关联合同代替合同附件 ===');
  W.openNewWeigh();
  ok(els['nc-link-wrap'].style.display === '', '过磅单显示「关联合同」下拉');
  ok(els['nc-attach-wrap'].style.display === 'none', '过磅单隐藏合同附件上传');
  ok(els['nc-regen-btn'].style.display === 'none', '过磅单隐藏「重新生成」编号');
  ok(!/data-ck="carType"/.test(els['nc-fields']._html), '过磅单无车型字段');
  ok(els['nc-link-contract']._html.indexOf(ct.no) >= 0, '下拉列出可关联合同');
  els['nc-link-contract'].value = ct.id;
  W.onLinkContractChange();
  ok(els['nc-no'].value === ct.no, '关联后自动带入合同编号');
  ok(attrValue(els['nc-fields']._html, 'party') === ct.party && attrValue(els['nc-fields']._html, 'product') === ct.product, '关联后带入客户与品名');
  overrides.carNo = '宁A12345';
  overrides.gross = '50.96';
  overrides.tare = '15.72';
  W.saveNewContract();
  d = data();
  const slip = (d.contracts || []).find(c => c.docType === 'weigh');
  ok(!!slip, '磅单已保存');
  ok(slip && slip.contractId === ct.id, '磅单保留合同关联');
  ok(!!slip && !slip.carType, '磅单不再存储车型');
  ok(slip && Number(slip.net) === 35.24, '净重自动计算：' + (slip && slip.net));

  console.log('=== G. 手输编号也可开单 ===');
  W.openNewWeigh();
  els['nc-link-contract'].value = '';
  W.onLinkContractChange();
  ok(/未关联合同/.test(els['nc-link-tip'].textContent), '未关联时提示可手动输入编号');
  els['nc-no'].value = 'WKHC-SF-20261130-88';
  overrides.party = '河南视鑫供应链有限责任公司';
  overrides.product = '硅铁';
  overrides.name = '硅铁/袋装';
  W.saveNewContract();
  d = data();
  ok((d.contracts || []).some(c => c.docType === 'weigh' && c.no === 'WKHC-SF-20261130-88'), '手输合同编号可保存磅单');

  console.log('=== H. 途径企业已删除，抬头固定公司名 ===');
  W.openNewWeigh();
  const ih = () => els['nc-fields']._html;
  ok(!/data-ck="issuer"/.test(ih()), '磅单新增页不再含「途径企业」字段');
  ok(!/途径企业/.test(ih()), '磅单表单无「途径企业」字样');

  overrides.party = '漯河泰士商贸有限公司';
  overrides.product = '硅铁';
  els['nc-no'].value = 'WKHC-SF-20261130-99';
  W.saveNewContract();
  d = data();
  const slip2 = (d.contracts || []).find(c => c.docType === 'weigh' && c.no === 'WKHC-SF-20261130-99');
  ok(!!slip2, '无途径企业仍可正常保存磅单');
  ok(slip2 && slip2.supplier === '宁夏纬坤寰宸工贸有限公司', '供方固定为公司：' + (slip2 && slip2.supplier));
  ok(slip2 && slip2.issuer === undefined, '磅单不再存储途径企业');

  const wHtml = W.ContractKit.Export.weighHtml(slip2 || { no: 'X', party: 'Y' });
  ok(wHtml.indexOf('宁夏纬坤寰宸工贸有限公司 出 库 磅 单') >= 0, '磅单抬头固定公司名');

  W.renderWeigh();
  ok(!/<th>途径企业<\/th>/.test(els['tbl-weigh']._html), '过磅列表不再有「途径企业」列');

  console.log('');
  console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
  process.exit(fail ? 1 : 0);
})();
