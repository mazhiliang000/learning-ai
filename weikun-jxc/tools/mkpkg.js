#!/usr/bin/env node
/* 发布打包：生成版本号命名的 tar.gz，并计算稳定构建指纹
 * 指纹算法：按相对路径排序，逐个 sha256(relpath + "\0" + content)，再整体 sha256 取前 12 位
 * 排除：data/ tests/ backup/ node_modules/ cloud-sdk.js *.log .git/
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXCL_DIR = new Set(['data', 'tests', 'node_modules', '.git', 'tools', 'data_merge_backup_20261129']);
const EXCL_FILE = new Set(['cloud-sdk.js']);

function walk(dir, base, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const rel = base ? base + '/' + name : name;
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      if (EXCL_DIR.has(name)) continue;
      if (/^.*_备份_/.test(name)) continue;
      walk(abs, rel, out);
    } else {
      if (EXCL_FILE.has(name)) continue;
      if (/\.log$/.test(name)) continue;
      if (/\.bak[_.]/.test(name)) continue;
      if (/^~$/.test(name)) continue;
      out.push({ abs: abs, rel: rel });
    }
  }
  return out;
}

const files = walk(ROOT, '', []);
files.sort((a, b) => a.rel.localeCompare(b.rel));

let outer = crypto.createHash('sha256');
for (const f of files) {
  const h = crypto.createHash('sha256');
  h.update(f.rel, 'utf8');
  h.update(Buffer.from([0]));
  h.update(fs.readFileSync(f.abs));
  outer.update(h.digest());
}
const fp = outer.digest('hex').slice(0, 12);

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ver = (html.match(/app\.js\?v=(\w+)/) || [])[1] || 'unknown';

const outDir = '/tmp/pkg';
fs.mkdirSync(outDir, { recursive: true });
const tarName = '纬坤寰宸进销平台_v' + ver + '_' + fp + '.tar.gz';
const tarPath = path.join(outDir, tarName);

const list = files.map(f => f.rel);
execFileSync('tar', ['-czf', tarPath, '-C', ROOT, ...list], { stdio: 'inherit' });

const size = fs.statSync(tarPath).size;
console.log(JSON.stringify({ version: ver, fingerprint: fp, files: files.length, tar: tarPath, bytes: size }, null, 2));
