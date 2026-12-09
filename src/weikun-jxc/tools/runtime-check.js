#!/usr/bin/env node
/*
 * 运行配置自检：发布前必须先跑通。
 * 校验目标：版本一致性、云配置与应用绑定一致、SDK 引用路径、拦截名单、业务数据指纹。
 * 用法：node tools/runtime-check.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const fails = [];
const warns = [];
const oks = [];

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function exists(p) { return fs.existsSync(path.join(ROOT, p)); }
function ok(m) { oks.push(m); }
function fail(m) { fails.push(m); }
function warn(m) { warns.push(m); }

const binding = JSON.parse(read('app-binding.json'));

// 1. 版本一致性
const serverVer = (read('server.js').match(/SERVER_VERSION\s*=\s*'([^']+)'/) || [])[1];
const html = read('index.html');
const vers = [...html.matchAll(/\?v=([0-9a-zA-Z]+)/g)].map(m => m[1]);
const uniqVers = [...new Set(vers)];
if (!serverVer) fail('server.js 中找不到 SERVER_VERSION');
else ok('server.js 版本 = ' + serverVer);
if (uniqVers.length !== 1) fail('index.html 存在多版本串: ' + uniqVers.join(', '));
else if (uniqVers[0] !== serverVer) fail('index.html 版本(' + uniqVers[0] + ') 与 server.js(' + serverVer + ') 不一致');
else ok('index.html 全部 ' + vers.length + ' 处引用版本一致 = ' + uniqVers[0]);

// 2. 云 SDK / 配置引用
if (html.includes('js/wb-cloud-sdk.js') && html.includes('js/wb-cloud-config.js')) ok('index.html 引用 js/wb-cloud-sdk.js + js/wb-cloud-config.js');
else fail('index.html 未使用 js/ 下的云 SDK 与配置（会命中 server.js 旧拦截规则）');
for (const f of ['js/wb-cloud-sdk.js', 'js/wb-cloud-config.js']) {
  if (exists(f)) ok('存在 ' + f);
  else fail('缺少 ' + f);
}

// 3. 云配置与应用绑定一致
const cfgSrc = read('js/wb-cloud-config.js');
const cfg = {
  endpoint: (cfgSrc.match(/endpoint:\s*'([^']*)'/) || [])[1] || '',
  key: (cfgSrc.match(/publishableKey:\s*'([^']*)'/) || [])[1] || '',
  share: (cfgSrc.match(/shareUrl:\s*'([^']*)'/) || [])[1] || '',
};
if (cfg.endpoint !== binding.domain) fail('endpoint(' + cfg.endpoint + ') 与绑定域名(' + binding.domain + ') 不一致');
else ok('endpoint 与绑定域名一致');
if (!cfg.share.startsWith(binding.domain)) fail('shareUrl 未指向绑定域名');
else ok('shareUrl 指向绑定域名');
const keyAppId = (cfg.key.match(/^wbpk_([^_]+)_/) || [])[1];
if (keyAppId !== binding.appId.replace(/^wbapp_/, '')) fail('publishableKey 属于 ' + (keyAppId || '未知') + '，与绑定应用 ' + binding.appId + ' 不符');
else ok('publishableKey 属于绑定应用');
// 两份配置必须同步
const cfgRoot = read('cloud-config.js');
if (cfgRoot !== cfgSrc) warn('根目录 cloud-config.js 与 js/wb-cloud-config.js 内容不一致');
else ok('两份云配置内容一致');

// 4. server.js 拦截名单不得包含云资源
const blocked = (read('server.js').match(/blockedFiles\s*=\s*(\[[^\]]*\])/) || [])[1] || '';
if (/cloud-config|cloud-sdk/.test(blocked)) fail('server.js 拦截名单包含云资源: ' + blocked);
else ok('server.js 未拦截云资源');

// 5. 业务数据指纹（只读，不修改）
const dataFile = path.join(ROOT, 'data', 'appdata.json');
if (fs.existsSync(dataFile)) {
  const raw = fs.readFileSync(dataFile);
  const h = crypto.createHash('sha256').update(raw).digest('hex');
  let savedAt = '';
  try { savedAt = JSON.parse(raw.toString('utf8')).savedAt || ''; } catch (e) { /* ignore */ }
  ok('appdata.json sha256=' + h.slice(0, 16) + '… savedAt=' + (savedAt || 'n/a'));
} else warn('data/appdata.json 不存在');

// 6. 发布目标提示
ok('发布目标应用: ' + binding.appId + '（' + binding.appName + '）');
ok('发布目录: ' + binding.deployDir);

console.log('--- PASS (' + oks.length + ') ---');
oks.forEach(m => console.log('  ✓ ' + m));
if (warns.length) { console.log('--- WARN (' + warns.length + ') ---'); warns.forEach(m => console.log('  ! ' + m)); }
if (fails.length) {
  console.log('--- FAIL (' + fails.length + ') ---');
  fails.forEach(m => console.log('  ✗ ' + m));
  process.exit(1);
}
console.log('RESULT: PASS');
