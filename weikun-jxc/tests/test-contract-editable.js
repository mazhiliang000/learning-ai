/* 合同可修改模式专项测试：条款要素可编辑、可定位、导出保持原样 */
const fs = require('fs');
const vm = require('vm');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) pass++; else { fail++; console.log('  FAIL', l); } };

const html = fs.readFileSync('index.html', 'utf8');
const appJs = fs.readFileSync('js/app.js', 'utf8');
const css = fs.readFileSync('css/style.css', 'utf8');
const tplSrc = fs.readFileSync('js/contract-template.js', 'utf8');

/* ---------- 沙箱 ---------- */
const sandbox = {
  console, setTimeout, clearTimeout, Promise, Math, Date, JSON, Number, String,
  Array, Object, parseInt, parseFloat, isNaN, isFinite, RegExp, encodeURIComponent, decodeURIComponent,
  Uint8Array, atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64'),
  document: { createElement: () => ({ style: {}, click() {}, appendChild() {} }), body: { appendChild() {}, removeChild() {} } },
  fetch: null
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.CK_API = p => p;
vm.createContext(sandbox);
['template', 'numbering', 'forms', 'export', 'link'].forEach(f =>
  vm.runInContext(fs.readFileSync('js/contract-kit/' + f + '.js', 'utf8'), sandbox));
vm.runInContext(tplSrc, sandbox);
const K = sandbox.ContractKit;
const TPL = sandbox.CONTRACT_TEMPLATE;

console.log('=== A. 条款占位符 ===');
const clause3 = (TPL.terms || []).find(t => t.indexOf('三、结算方式') === 0) || '';
ok(!!clause3, '条款三存在');
ok(clause3.includes('{{prepayDate}}'), '付款日期已改为可编辑占位符');
ok(clause3.includes('{{deliverDate}}'), '交付日期已改为可编辑占位符');
ok(!/2026年00月00日/.test(clause3), '条款三不再写死占位日期');
ok(clause3.startsWith('三、结算方式：先款后货；银行现汇结算。'), '条款开头文字未改');
ok(clause3.includes('在乙方未完成全额付款前，甲方有权拒绝发货。'), '条款正文段落未改');
ok(/{{prepayDate}}\(含\)前将合同全部货款电汇至甲方指定账户；并且于{{deliverDate}}（含）前交付完成。/.test(clause3), '占位符前后标点与原条款一致');
ok((TPL.terms || []).length === 9, '条款条数仍为 9 条（二～十，未增删）');
ok((TPL.terms || [])[0].indexOf('{{') < 0, '质量要求条款未引入占位符');
ok((TPL.terms || []).filter(t => t.indexOf('{{') >= 0).length === 2, '结算方式与交货条款含可改占位符');
ok(/交货地点为供方指定厂库，运输由{{transportParty}}提供/.test(TPL.terms[2]), '交货条款已润色为正式表述且运输方为可编辑占位符');

console.log('=== B. 表单字段定义 ===');
const data = { records: [], clients: [], invoices: [], bankflows: [], products: [], contracts: [] };
K.Template.ensure(data); K.Numbering.ensure(data);
const cFields = K.Template.CONTRACT_FIELDS;
const prepay = cFields.find(f => f.key === 'prepayDate');
const deliver = cFields.find(f => f.key === 'deliverDate');
ok(!!prepay && !!deliver, '新增两个条款要素字段');
ok(prepay.type === 'date' && deliver.type === 'date', '均为日期控件');
ok(prepay.group === 'clause' && deliver.group === 'clause', '归入「条款要素」组');
ok(prepay.editable === true && deliver.editable === true, '标记为可修改字段');
ok(prepay.slot === 'prepayDate' && deliver.slot === 'deliverDate', '字段与条款占位符一一对应');
ok(!!prepay.hint && !!deliver.hint, '字段带用途说明');
ok(cFields.filter(f => f.editable).length === 3, '开放付款/交付日期与运输提供方 3 个可改字段');
const tp = cFields.find(f => f.key === 'transportParty');
ok(tp && tp.editable === true && tp.slot === 'transportParty', '运输提供方字段与条款占位符一一对应');
ok(tp && tp.options.join('/') === '供方/需方', '运输提供方只保留供方 / 需方二选一');
ok(!cFields.find(f => f.key === 'ourRole'), '「我方身份」多余选项已移除');
ok(!!cFields.find(f => f.key === 'supplier' && /固定/.test(f.hint || '')), '供方固定为本公司并给出说明');
ok(cFields.find(f => f.key === 'qty').editable === undefined, '数量等业务字段未被额外放开');

console.log('=== C. 表单渲染 ===');
ok(K.Forms.GROUP_ORDER.indexOf('clause') >= 0, '分组顺序包含条款要素组');
ok(K.Forms.GROUP_ORDER.indexOf('clause') > K.Forms.GROUP_ORDER.indexOf('goods'), '条款要素排在货物金额之后');
const container = { innerHTML: '', addEventListener() {}, querySelectorAll: () => [] };
K.Forms.render(container, cFields, { qty: 10, price: 100 }, {});
const h = container.innerHTML;
ok(/条款要素（可修改）/.test(h), '渲染出「条款要素（可修改）」分组');
ok(/data-ck="prepayDate"[^>]*type="date"/.test(h), '付款截止日期渲染为日期输入');
ok(/data-ck="deliverDate"[^>]*type="date"/.test(h), '交付完成日期渲染为日期输入');
ok(/ck-edit-badge[^>]*>可改</.test(h), '可改字段带「可改」角标');
ok(/field-editable/.test(h), '可改字段带专属样式类');
ok(/data-slot-field="prepayDate"/.test(h), '字段容器标注对应占位符');
ok((h.match(/ck-edit-badge/g) || []).length === 3, '三处「可改」角标');
const tpSel = h.slice(h.indexOf('data-ck="transportParty"'), h.indexOf('data-ck="transportParty"') + 300);
ok(/<option value="供方"/.test(tpSel) && /<option value="需方"/.test(tpSel) && !/需方或供方/.test(tpSel), '运输提供方仅渲染供方 / 需方两个选项');

console.log('=== D. 条款渲染 ===');
const v = { prepayDate: '2026-12-05', deliverDate: '2026-12-20' };
const plain = K.Export.renderTerms(TPL.terms, v, false);
ok(plain.includes('乙方应于2026年12月05日(含)前'), '付款日期按原格式填入条款');
ok(plain.includes('并且于2026年12月20日（含）前交付完成'), '交付日期按原格式填入条款');
ok(!/\{\{/.test(plain), '渲染后无残留占位符');
ok(!/doc-slot/.test(plain), '导出/打印不携带可点击标记');
ok((plain.match(/class="clause"/g) || []).length === 9, '条款仍为 9 段，版式未变');
ok(K.Export.slotText('prepayDate', { prepayDate: '2026-1-9' }) === '2026年01月09日', '单数字月日补零对齐');
ok(K.Export.slotText('x', {}) === '', '空值返回空串');

const empty = K.Export.renderTerms(TPL.terms, {}, false);
ok(empty.includes('2026年00月00日'), '未填时回落原占位写法，不出现空白');
ok(!/undefined/.test(empty), '未填无 undefined 泄漏');

const marked = K.Export.renderTerms(TPL.terms, v, true);
ok(/<span class="doc-slot" data-slot="prepayDate"/.test(marked), '预览标记付款日期为可改位置');
ok(/<span class="doc-slot" data-slot="deliverDate"/.test(marked), '预览标记交付日期为可改位置');
ok(/title="可修改：付款截止日期"/.test(marked), '标记带悬停说明');
ok((marked.match(/doc-slot/g) || []).length === 3, '标记三处可改位置');
ok(/doc-slot[^>]*data-slot="transportParty"/.test(marked), '预览标记运输提供方为可改位置');
const markedEmpty = K.Export.renderTerms(TPL.terms, {}, true);
ok(/doc-slot empty/.test(markedEmpty), '未填写的可改位置有醒目底色');

const esc = K.Export.renderTerms(['日期{{prepayDate}}'], { prepayDate: '<img src=x>' }, false);
ok(!/<img/.test(esc), '非日期输入被 HTML 转义（不注入标签）');

console.log('=== E. 合同正文 ===');
const doc = K.Export.contractHtml(Object.assign({ no: 'WKHC-SF-20261201-01', party: '某某公司', qty: 10, price: 100 }, v), { mark: true });
ok(/doc-slot[^>]*data-slot="prepayDate"/.test(doc), '合同预览含可改标记');
ok(doc.includes('2026年12月05日'), '合同预览显示用户填写的付款日');
const docPlain = K.Export.contractHtml(Object.assign({ qty: 10, price: 100 }, v));
ok(!/doc-slot/.test(docPlain), '合同打印/PDF 版本无标记');
ok(docPlain.includes('2026年12月20日'), '打印版本同样带日期');

console.log('=== F. 界面接线 ===');
ok(/contractHtml\(v, \{ mark: true \}\)/.test(appJs), '预览调用开启可改标记');
ok(/function ncBindPaperSlots/.test(appJs), '纸张可改字段点击绑定');
ok(/function ncFocusSlot/.test(appJs), '点击定位到表单字段');
ok(/querySelector\('\[data-ck="' \+ key \+ '"\]'\)/.test(appJs), '按字段 key 精确查找输入框');
ok(/slot-flash/.test(appJs) && /slot-flash/.test(css), '定位时高亮闪烁提示');
ok(/nc-paper-legend/.test(html), '预览区含可改字段图例');
ok(/蓝框＝可修改字段/.test(html), '图例文案清晰');
ok(/\.nc-paper \.doc-slot\{[^}]*dashed/.test(css), '可改字段用虚线框标识');
ok(/\.ck-edit-badge\{/.test(css), '表单角标样式存在');
ok(/\.field-editable input\{/.test(css), '可改输入框有独立描边');
ok(/只读查看模式：点「编辑」后即可修改该日期/.test(appJs), '只读时给出修改指引');

console.log('=== G. 缺省与 Excel 一致 ===');
const fallback = K.Export.renderTerms(TPL.terms, { date: '2026-12-01' }, false);
ok((fallback.match(/2026年12月01日/g) || []).length === 2, '未单独填写时两处默认随签订日期');
ok(K.Export.renderTerms(TPL.terms, { date: '2026-12-01' }, true).includes('doc-slot empty'), '默认值仍标注为待确认（黄色底）');

const contract = require('../contract.js');
function clauseOf(p) {
  const buf = contract.generateContract(Object.assign({ no: 'TEST-1', date: '2026-12-01', qty: 1, price: 1 }, p));
  const ss = contract.unzip(buf)['xl/sharedStrings.xml'].data.toString('utf8');
  const txt = ss.replace(/<rPr>[\s\S]*?<\/rPr>/g, '').replace(/<[^>]+>/g, '');
  const i = txt.indexOf('乙方应于');
  return txt.slice(i, i + 80);
}
const xl = clauseOf({ prepayDate: '2026-12-05', deliverDate: '2027-01-09' });
ok(xl.includes('乙方应于2026年12月05日'), 'Excel 条款写入付款截止日');
ok(xl.includes('并且于2027年01月09日'), 'Excel 条款写入交付完成日');
ok(xl.includes('（含）前交付完成'), 'Excel 条款标点与格式未变');
const xlDefault = clauseOf({});
ok(xlDefault.includes('乙方应于2026年12月01日') && xlDefault.includes('并且于2026年12月01日'), 'Excel 未填时默认随签订日期（与原行为一致）');

console.log('\n结果：' + pass + ' 项通过，' + fail + ' 项失败');
process.exit(fail ? 1 : 0);
