/**
 * 一次性数据迁移（2026-12-04）
 * ------------------------------------------------------------
 * 口径变更：产品名称 → 规格，规格 → 粒度；产品名称限定为四类。
 * 同时删除已下线的 bankflows 字段。
 *
 * 安全约束：
 *   1) 写盘前生成 .pre-20261204.json 备份；
 *   2) 只搬字段，不删除任何业务记录；
 *   3) 幂等：重复执行不会二次搬移。
 *
 * 用法：node tools/migrate-data-20261204.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const T = require('../js/product-taxonomy.js');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILES = ['appdata.json', 'seed.json'];

function migrateOne(obj) {
  const r = T.migrate(obj);
  if (obj.bankflows !== undefined) { delete obj.bankflows; r.changed++; }
  return r;
}

let total = 0;
FILES.forEach(function (name) {
  const file = path.join(DATA_DIR, name);
  if (!fs.existsSync(file)) { console.log('跳过（不存在）:', name); return; }
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  const backup = file.replace(/\.json$/, '.pre-20261204.json');
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, raw);

  let changed = 0;
  if (Array.isArray(data.records)) {
    // seed.json：扁平账套
    changed += migrateOne(data).changed;
  } else {
    // appdata.json：{ 用户ID: { records: [...] } }
    Object.keys(data).forEach(function (k) {
      if (data[k] && Array.isArray(data[k].records)) changed += migrateOne(data[k]).changed;
    });
  }
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  total += changed;
  console.log(name + '：迁移 ' + changed + ' 处，备份 ' + path.basename(backup));
});

console.log('完成，共迁移 ' + total + ' 处。');
