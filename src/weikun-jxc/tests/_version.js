/* 版本一致性辅助：不再把版本号写死在测试里。
   规则：server.js 的 SERVER_VERSION 必须存在，且 index.html 中所有 ?v= 资源串
   必须唯一并与之完全一致。这样每次升版（如 20261209f）都能自动通过，
   同时仍能拦住"前端资源未更新/版本不一致"这类真实问题。 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function serverVersion() {
  const m = read('server.js').match(/SERVER_VERSION\s*=\s*'([^']+)'/);
  return m ? m[1] : null;
}
function htmlVersions() {
  const html = read('index.html');
  const set = new Set();
  (html.match(/\?v=[A-Za-z0-9._-]+/g) || []).forEach(x => set.add(x.slice(3)));
  return Array.from(set);
}
function check() {
  const v = serverVersion();
  const vers = htmlVersions();
  return { version: v, htmlVersions: vers, ok: !!v && vers.length === 1 && vers[0] === v };
}
module.exports = { read, serverVersion, htmlVersions, check };
