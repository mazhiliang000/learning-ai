/* 开发服务启动稳定性专项测试（20261206f）
   验证：轻量健康探测、单实例幂等启动、端口冲突明确处理、连接与端口治理，
   以及原有 API 与前端资源未被破坏。运行态探测在本地服务未启动时自动跳过。 */
const fs = require('fs');
const vm = require('vm');
const http = require('http');
const srv = fs.readFileSync('server.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  PASS', l); } else { fail++; console.log('  FAIL', l); } };

console.log('=== A. 轻量健康端点 ===');
ok(srv.includes("pathname === '/api/health' && req.method === 'GET'"), '提供 GET /api/health');
const healthIdx = srv.indexOf("pathname === '/api/health'");
const configIdx = srv.indexOf("pathname === '/api/config'");
ok(healthIdx > 0 && healthIdx < configIdx, '健康端点位于业务路由之前');
const healthBlock = srv.slice(healthIdx, healthIdx + 620);
ok(!healthBlock.includes('currentUser') && !healthBlock.includes('parseBody'), '健康端点免鉴权、不解析请求体');
ok(!healthBlock.includes('readFileSync') && !healthBlock.includes('writeFileSync'), '健康端点无磁盘 IO');
ok(/app:\s*'xiawei-alloy'/.test(healthBlock), '返回本平台标识供探测方确认');
for (const k of ['pid', 'port', 'uptime', 'version']) {
  ok(new RegExp('\\b' + k + ':').test(healthBlock), '健康端点返回字段 ' + k);
}
ok(healthBlock.includes("'Cache-Control': 'no-store'"), '健康响应禁用缓存');

console.log('=== B. 单实例幂等启动 ===');
ok(/function probeExistingInstance\s*\(/.test(srv), '启动前执行既有实例探测');
ok(srv.includes("path: '/api/health', timeout: 600"), '探测走健康端点且超时 600ms');
ok(srv.includes("JSON.parse(raw).app === 'xiawei-alloy'"), '仅本平台实例才判定为可复用，避免误判');
ok(srv.includes('let settled = false') && srv.includes('if (settled) return'), '探测回调有一次性保护，避免重复 listen');
ok(srv.includes("'[启动] 已检测到运行中的本平台实例"), '已有实例时输出明确提示');
const reuseSlice = srv.slice(srv.indexOf('probeExistingInstance(function (exists)'), srv.indexOf('  startServer();'));
ok(reuseSlice.includes('process.exit(0)') && !reuseSlice.includes('server.listen'), '复用分支仅退出、不执行监听');
ok(srv.includes("server.on('error'"), '主服务注册 error 监听，不再因端口冲突未捕获崩溃');
ok(srv.includes("e.code === 'EADDRINUSE'") && srv.includes("e.code === 'EACCES'"), '区分端口占用与无权限两种失败');
ok(srv.includes('const PID_FILE') && srv.includes('writePidFile()') && srv.includes('removePidFile()'), '写入并清理 PID 文件');
ok(srv.includes("=== String(process.pid)"), 'PID 清理仅针对自身进程，不误删已有实例');
for (const sig of ['SIGINT', 'SIGTERM', "'exit'"]) {
  ok(srv.includes('process.on(' + sig) || srv.includes("process.on('" + sig.replace(/'/g, '') + "'"), '注册退出清理 ' + sig);
}

console.log('=== C. 连接与端口治理 ===');
ok(srv.includes('server.keepAliveTimeout = 5000'), '空闲连接 5 秒回收');
ok(srv.includes('server.headersTimeout = 10000'), '请求头等待 10 秒上限');
ok(srv.includes('server.requestTimeout = 120000'), '请求接收 120 秒上限');
ok(srv.includes("process.env.PORT_ALT || 0"), '第二端口默认关闭（PORT_ALT 默认 0）');
ok(!srv.includes("process.env.PORT_ALT || 80"), '不再默认监听 80 端口');
ok(srv.includes('function startAltPort()') && srv.includes('function startServer()'), '第二端口仅在主启动成功后按需创建');
ok(srv.includes('startAltPort();') && srv.includes('probeExistingInstance(function (exists)'), '启动入口为探测后再启动');
ok(srv.includes('const SERVER_VERSION'), '服务端版本常量存在');
ok(/function reapStalePid\s*\(/.test(srv) && srv.includes('reapStalePid();'), '启动时清理强制终止残留的陈旧 PID 文件');
ok(srv.includes("'server-' + PORT + '.pid'"), 'PID 文件按端口区分，避免测试临时实例覆盖运行实例');

console.log('=== D. 兼容性与语法 ===');
for (const r of ['/api/config', '/api/data', '/api/doc/parse', '/api/contract/extract', '/api/weigh/generate', '/api/backup/list']) {
  ok(srv.includes("pathname === '" + r + "'"), '保留接口 ' + r);
}
ok(srv.includes('server.listen(PORT, HOST'), '主端口监听参数保持不变');
ok(/async function onRequest\s*\(/.test(srv), '请求入口仍为 async');
ok(html.includes('v=20261206e'), '前端静态资源版本未受后端改动影响');
try { new vm.Script(srv, { filename: 'server.js' }); ok(true, 'server.js 语法可编译'); }
catch (e) { ok(false, 'server.js 语法可编译：' + e.message); }

console.log('=== E. 运行态健康探测（服务未启动则跳过） ===');
function probe() {
  return new Promise(function (resolve) {
    let settled = false;
    function done(v) { if (!settled) { settled = true; resolve(v); } }
    const req = http.get({ host: '127.0.0.1', port: 8080, path: '/api/health', timeout: 800 }, function (r) {
      let raw = '';
      r.on('data', function (c) { raw += c; });
      r.on('end', function () { done({ status: r.statusCode, body: raw }); });
    });
    req.on('timeout', function () { req.destroy(); done(null); });
    req.on('error', function () { done(null); });
  });
}
probe().then(function (res) {
  if (res && res.status === 200) {
    ok(true, '运行态：/api/health 返回 200');
    let j = null;
    try { j = JSON.parse(res.body); } catch (e) { /* handled below */ }
    ok(!!j && j.app === 'xiawei-alloy', '运行态：返回本平台标识');
    ok(!!j && j.pid > 0 && j.port === 8080, '运行态：返回有效 PID 与端口');
    ok(!!j && typeof j.uptime === 'number' && !!j.version, '运行态：返回运行时长与版本');
  } else {
    console.log('  SKIP 运行态探测：本地服务未启动或未升级（静态断言仍全部有效）');
  }
  console.log('\n结果: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
});
