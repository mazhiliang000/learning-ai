#!/usr/bin/env node
/*
 * 把唯一事实来源（D 盘源码目录）镜像到实际发布目录（应用绑定的目录）。
 * 只覆盖内容有差异的文件，不删除任何目标端多余文件，跳过备份/依赖/临时目录。
 * 用法：node tools/sync-runtime.js [--dry]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const binding = JSON.parse(fs.readFileSync(path.join(ROOT, 'app-binding.json'), 'utf8'));
const DEST = binding.deployDir;
const DRY = process.argv.includes('--dry');

const SKIP_DIRS = new Set(['node_modules', '.git', 'backups', '归档打包_20261205', '归档打包_20261205f']);
const SKIP_PREFIX = ['_pre_', '.pre-'];
const SKIP_EXT = ['.pid', '.zip'];

function skip(name, isDir) {
  if (isDir && SKIP_DIRS.has(name)) return true;
  if (name.startsWith('_pre_')) return true;
  if (SKIP_EXT.some(e => name.endsWith(e))) return true;
  return false;
}

function hashFile(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

const copied = [];
const same = [];
const failed = [];

function walk(srcDir, relDir) {
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const rel = path.join(relDir, ent.name);
    if (skip(ent.name, ent.isDirectory())) continue;
    const src = path.join(srcDir, ent.name);
    const dst = path.join(DEST, rel);
    if (ent.isDirectory()) {
      if (!fs.existsSync(dst)) { if (!DRY) fs.mkdirSync(dst, { recursive: true }); }
      walk(src, rel);
    } else if (ent.isFile()) {
      try {
        if (fs.existsSync(dst) && fs.statSync(dst).size === fs.statSync(src).size && hashFile(dst) === hashFile(src)) {
          same.push(rel);
          continue;
        }
        if (!DRY) fs.copyFileSync(src, dst);
        copied.push(rel);
      } catch (e) {
        failed.push(rel + ' :: ' + e.message);
      }
    }
  }
}

if (!fs.existsSync(DEST)) { console.error('发布目录不存在: ' + DEST); process.exit(1); }
console.log('SOURCE = ' + ROOT);
console.log('DEST   = ' + DEST + (DRY ? '  [DRY RUN]' : ''));
walk(ROOT, '');

console.log('copied=' + copied.length + '  identical=' + same.length + '  failed=' + failed.length);
copied.slice(0, 40).forEach(f => console.log('  → ' + f));
if (copied.length > 40) console.log('  … 其余 ' + (copied.length - 40) + ' 个已覆盖');
if (failed.length) { failed.forEach(f => console.log('  ✗ ' + f)); process.exit(1); }
