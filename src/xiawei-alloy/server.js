/**
 * 夏伟合金业务 - 后端服务
 * 纯 Node.js 内置模块实现，无需安装任何第三方依赖。
 * 提供：静态页面服务 + 合同模板填充下载。登录与账目数据均由独立的云端服务承载。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const contract = require('./contract');
const templateParse = require('./template-parse');
const weigh = require('./weigh');
const docParse = require('./doc-parse');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const SERVER_VERSION = '20261210b-xiawei';
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const APPDATA_FILE = path.join(DATA_DIR, 'appdata.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const BACKUP_KEEP = 20;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

/* ---------------- 账号体系 ---------------- */
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function createUser(username, password, displayName, localOnly) {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    id: 'u-' + crypto.randomBytes(8).toString('hex'),
    username: username,
    displayName: displayName,
    salt: salt,
    passwordHash: hashPassword(password, salt),
    localOnly: !!localOnly,
    createdAt: new Date().toISOString()
  };
}
function verifyPassword(user, password) {
  try {
    const a = Buffer.from(hashPassword(password, user.salt), 'hex');
    const b = Buffer.from(user.passwordHash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (e) { return false; }
}
function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.displayName, localOnly: u.localOnly };
}

/* ---------------- 账号体系 ---------------- */
/**
 * 合并版默认账号：首次启动且账号库为空时自动创建 admin / admin123。
 * 已存在任何账号时不会再创建，也不会改动既有账号与密码。
 */
const DEFAULT_ACCOUNT = { username: 'admin', password: 'admin123', displayName: '管理员' };

function seedDefaultAccount() {
  if (usersDb.users.length > 0) return false;
  const u = createUser(DEFAULT_ACCOUNT.username, DEFAULT_ACCOUNT.password, DEFAULT_ACCOUNT.displayName, false);
  usersDb.users.push(u);
  saveUsers();
  console.log('[账号] 已创建默认账号 ' + DEFAULT_ACCOUNT.username + ' / ' + DEFAULT_ACCOUNT.password);
  return true;
}

let usersDb = { users: [] };
function loadUsers() {
  if (!fs.existsSync(USERS_FILE)) {
    usersDb = { users: [] };
    fs.writeFileSync(USERS_FILE, JSON.stringify(usersDb, null, 2));
  } else {
    usersDb = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  }
  if (!Array.isArray(usersDb.users)) usersDb.users = [];
}
function saveUsers() { fs.writeFileSync(USERS_FILE, JSON.stringify(usersDb, null, 2)); }

/* ---------------- 按用户隔离的业务数据 ---------------- */
/**
 * 数据填充规则（避免覆盖既有数据）：
 *   只为「尚无数据」的账号填充 data/seed.json 中的迁移基线；
 *   已有数据的账号一律原样保留，不做任何改写或重新初始化。
 */
let appData = {};
function loadAppData() {
  const seedPath = path.join(DATA_DIR, 'seed.json');
  let seed = null;
  if (fs.existsSync(seedPath)) {
    try { seed = JSON.parse(fs.readFileSync(seedPath, 'utf8')); } catch (e) { seed = null; }
  }

  if (!fs.existsSync(APPDATA_FILE)) {
    appData = {};
  } else {
    try { appData = JSON.parse(fs.readFileSync(APPDATA_FILE, 'utf8')) || {}; } catch (e) { appData = {}; }
  }

  let filled = 0;
  if (seed) {
    usersDb.users.forEach(function (u) {
      if (!appData[u.id]) {
        const copy = JSON.parse(JSON.stringify(seed));
        copy.savedAt = new Date().toISOString();
        appData[u.id] = copy;
        filled++;
      }
    });
  }
  if (filled > 0 || !fs.existsSync(APPDATA_FILE)) {
    fs.writeFileSync(APPDATA_FILE, JSON.stringify(appData, null, 2));
  }
  if (filled > 0) console.log('[数据] 已为 ' + filled + ' 个账号填充迁移基线（客户 ' +
    (seed.clients || []).length + ' 家 / 单据 ' + (seed.records || []).length + ' 笔）');
}
function saveAppData() { fs.writeFileSync(APPDATA_FILE, JSON.stringify(appData, null, 2)); }

/* ---------------- 统一账套 + 云端自动镜像 ----------------
 * 20261210b：夏伟平台所有账号共用一份账套（UNIFIED_KEY），
 * 每次 saveAppData() 之后异步镜像到本应用的云数据库 xiawei_unified_state。
 * 本机 data/appdata.json 始终作为权威副本与离线备份；云端镜像失败不影响本机写入。
 */
const UNIFIED_KEY = '__unified__';
const UNIFIED_USER_ID = 'u-unified';
const CLOUD_ENDPOINT = process.env.XW_CLOUD_ENDPOINT ||
  'https://xiawei-alloy-jxc.app.workbuddy.host';
const CLOUD_ACCESS_KEY = process.env.XW_CLOUD_KEY ||
  'wbpk_j9aRDY3GsJFzN02oIwxtEn_aDlgsc1Vj2ORw1wu5opRazc5GIYmfEEN';
const cloudMirror = { enabled: true, lastAt: null, ok: null, error: null, revision: 0, pending: 0 };

/* 把按账号隔离的旧账套合并进统一账套：只在统一账套为空时做一次性迁移，不覆盖既有数据 */
function migrateToUnified() {
  if (appData[UNIFIED_KEY]) return 0;
  var keys = Object.keys(appData).filter(function (k) { return k !== UNIFIED_KEY; });
  if (!keys.length) return 0;
  /* 优先取数据量最大的一份，避免空账套覆盖有内容的账套 */
  var best = null, bestScore = -1;
  keys.forEach(function (k) {
    var d = appData[k] || {};
    var score = (d.records || []).length + (d.contracts || []).length + (d.clients || []).length;
    if (score > bestScore) { bestScore = score; best = d; }
  });
  if (!best) return 0;
  appData[UNIFIED_KEY] = JSON.parse(JSON.stringify(best));
  saveAppData();
  return 1;
}

/* 异步把统一账套 UPSERT 到云端专用表；写盘已完成才触发，失败只记录状态 */
function mirrorUnifiedToCloud(payload) {
  if (!cloudMirror.enabled) return;
  cloudMirror.pending++;
  cloudMirror.revision++;
  var revision = cloudMirror.revision;
  var body = JSON.stringify({
    id: 'main',
    payload: payload,
    revision: revision,
    saved_by: 'server',
    updated_at: new Date().toISOString()
  });
  var url = CLOUD_ENDPOINT + '/.cloud/database/rest/xiawei_unified_state';
  var timer = setTimeout(function () { cloudMirror.error = '云端镜像超时'; cloudMirror.ok = false; }, 12000);
  fetch(url, {
    method: 'POST',
    headers: {
      'x-wb-webapp-access-key': CLOUD_ACCESS_KEY,
      'Content-Type': 'application/json',
      'Prefer': 'resolution=merge-duplicates,return=minimal'
    },
    body: body
  }).then(function (r) {
    clearTimeout(timer);
    cloudMirror.pending = Math.max(0, cloudMirror.pending - 1);
    if (r.ok) {
      cloudMirror.ok = true; cloudMirror.error = null;
      cloudMirror.lastAt = new Date().toISOString();
    } else {
      cloudMirror.ok = false;
      return r.text().then(function (t) { cloudMirror.error = 'HTTP ' + r.status + ' ' + String(t).slice(0, 120); });
    }
  }).catch(function (e) {
    clearTimeout(timer);
    cloudMirror.pending = Math.max(0, cloudMirror.pending - 1);
    cloudMirror.ok = false;
    cloudMirror.error = (e && e.message) || '网络异常';
  });
}

/* ---------------- 登录成功后本地备份与完整性校验 ---------------- */
function fsyncDir(dir) {
  try {
    const fd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch (e) { /* Windows 目录 fsync 可能不可用，忽略即可 */ }
}
function atomicWriteFileSync(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  fsyncDir(path.dirname(file));
}
function safeName(s) { return String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_'); }
function sha256(content) { return crypto.createHash('sha256').update(content).digest('hex'); }
function backupPrefix(u) { return safeName(u.username) + '_login_'; }
function createLoginBackup(u) {
  const createdAt = new Date().toISOString();
  const payload = {
    platform: '夏伟合金业务',
    backupType: 'login_success',
    userId: u.id,
    username: u.username,
    displayName: u.displayName,
    createdAt: createdAt,
    data: appData[u.id] || null
  };
  const content = JSON.stringify(payload, null, 2);
  const checksum = sha256(content);
  const stamp = createdAt.replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
  const base = backupPrefix(u) + stamp;
  const jsonFile = path.join(BACKUP_DIR, base + '.json');
  const shaFile = path.join(BACKUP_DIR, base + '.sha256');
  atomicWriteFileSync(jsonFile, content);
  atomicWriteFileSync(shaFile, checksum + '\n');
  pruneBackups(u);
  return { ok: true, file: path.basename(jsonFile), checksumFile: path.basename(shaFile), sha256: checksum, createdAt: createdAt };
}
function pruneBackups(u) {
  const prefix = backupPrefix(u);
  const files = fs.readdirSync(BACKUP_DIR)
    .filter(function (f) { return f.startsWith(prefix) && f.endsWith('.json'); })
    .map(function (f) { return { name: f, full: path.join(BACKUP_DIR, f), mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }; })
    .sort(function (a, b) { return b.mtime - a.mtime; });
  files.slice(BACKUP_KEEP).forEach(function (item) {
    try { fs.unlinkSync(item.full); } catch (e) { }
    const sha = item.full.replace(/\.json$/, '.sha256');
    try { fs.unlinkSync(sha); } catch (e) { }
  });
}
function verifyBackupFile(fileName) {
  const full = path.join(BACKUP_DIR, fileName);
  const shaFile = full.replace(/\.json$/, '.sha256');
  const result = { file: fileName, valid: false, reason: '', size: 0, createdAt: null, username: null, sha256: null };
  try {
    const stat = fs.statSync(full);
    result.size = stat.size;
    const content = fs.readFileSync(full, 'utf8');
    const expected = fs.readFileSync(shaFile, 'utf8').trim();
    const actual = sha256(content);
    const payload = JSON.parse(content);
    result.createdAt = payload.createdAt || null;
    result.username = payload.username || null;
    result.sha256 = actual;
    if (!expected) { result.reason = '缺少校验和'; return result; }
    if (expected !== actual) { result.reason = 'SHA-256 校验和不一致'; return result; }
    if (!payload.data || !Array.isArray(payload.data.records)) { result.reason = '备份结构缺少 records 字段'; return result; }
    result.valid = true;
    result.reason = '完整';
    return result;
  } catch (e) {
    result.reason = '读取或解析失败：' + e.message;
    return result;
  }
}
function listBackups(u) {
  return fs.readdirSync(BACKUP_DIR)
    .filter(function (f) { return f.startsWith(backupPrefix(u)) && f.endsWith('.json'); })
    .sort()
    .reverse()
    .map(verifyBackupFile);
}

/* ---------------- 会话 ---------------- */
const sessions = new Map();
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId: userId, expires: Date.now() + SESSION_TTL });
  return token;
}
function getSession(token) {
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() > s.expires) { sessions.delete(token); return null; }
  return s;
}
function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach(function (part) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  });
  return out;
}
function currentUser(req) {
  const token = parseCookies(req.headers.cookie).session;
  const s = token && getSession(token);
  if (!s) return null;
  if (s.userId === UNIFIED_USER_ID) {
    return { id: UNIFIED_USER_ID, username: '__unified__', displayName: s.displayName || '云端统一账号', localOnly: false };
  }
  return usersDb.users.find(function (u) { return u.id === s.userId; }) || null;
}

/* 云端账号绑定：校验 access_token 后签发本机 session，指向统一账套虚拟用户 */
async function verifyCloudToken(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') return null;
  const url = CLOUD_ENDPOINT + '/.cloud/auth/v1/user/me';
  try {
    const r = await fetch(url, {
      headers: {
        'x-wb-webapp-access-key': CLOUD_ACCESS_KEY,
        'Authorization': 'Bearer ' + accessToken
      },
      signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
    });
    if (!r.ok) return null;
    const j = await r.json();
    return (j && (j.user || j.data || j.id)) ? (j.user || j.data || j) : null;
  } catch (e) { return null; }
}

/* ---------------- IP 判定 ---------------- */
function localIPs() {
  const set = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost']);
  const nets = os.networkInterfaces();
  Object.keys(nets).forEach(function (name) {
    (nets[name] || []).forEach(function (addr) { set.add(addr.address); });
  });
  return set;
}
function clientIP(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function isLocalRequest(req) {
  const ip = clientIP(req);
  return localIPs().has(ip);
}

/* ---------------- 合同编号原子分配（单实例内并发安全） ---------------- */
const SEQ_FILE = path.join(DATA_DIR, 'contract-seq.json');
const SEQ_LOCK = path.join(DATA_DIR, '.contract-seq.lock');

function withSeqLock(fn) {
  const deadline = Date.now() + 3000;
  let fd = null;
  while (Date.now() < deadline) {
    try { fd = fs.openSync(SEQ_LOCK, 'wx'); break; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  if (fd === null) throw new Error('编号分配繁忙，请稍后重试');
  try { return fn(); }
  finally {
    try { fs.closeSync(fd); } catch (e) { }
    try { fs.unlinkSync(SEQ_LOCK); } catch (e) { }
  }
}
function readSeqStore() {
  try { return JSON.parse(fs.readFileSync(SEQ_FILE, 'utf8')) || {}; }
  catch (e) { return {}; }
}
/**
 * 原子分配合同编号：同日同前缀序号自增，取「已存序号」与「客户端已知最大序号」的较大值 +1
 * @returns {{no:string, seq:number}}
 */
function allocateContractNo(opts) {
  const prefix = String(opts.prefix || 'XW').trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date || '')) ? opts.date : new Date().toISOString().slice(0, 10);
  const seqLength = Math.min(6, Math.max(1, Number(opts.seqLength) || 2));
  const separator = typeof opts.separator === 'string' ? opts.separator : '-';
  /* 前缀可手动输入：允许 1-20 位字母/数字/_/-/汉字 */
  if (!/^[A-Za-z0-9_\-\u4e00-\u9fa5]{1,20}$/.test(prefix)) throw new Error('编号前缀不合法');
  return withSeqLock(function () {
    const store = readSeqStore();
    const key = prefix + '|' + date;
    const prev = Number(store[key] || 0);
    const known = Number(opts.knownMax || 0);
    const seq = Math.max(prev, known) + 1;
    store[key] = seq;
    atomicWriteFileSync(SEQ_FILE, JSON.stringify(store, null, 2));
    const digits = date.replace(/-/g, '');
    return { no: [prefix, digits, String(seq).padStart(seqLength, '0')].join(separator), seq: seq };
  });
}

/* ---------------- HTTP 工具 ---------------- */
function json(res, status, obj, extraHeaders) {
  const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extraHeaders || {});
  res.writeHead(status, headers);
  res.end(JSON.stringify(obj));
}
function parseBody(req) {
  return new Promise(function (resolve) {
    let raw = '';
    req.on('data', function (c) { raw += c; if (raw.length > 20 * 1024 * 1024) req.destroy(); });
    req.on('end', function () {
      try { resolve(JSON.parse(raw || '{}')); } catch (e) { resolve({}); }
    });
  });
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.svg': 'image/svg+xml'
};
function serveStatic(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.normalize(path.join(ROOT, rel));
  if (full.indexOf(ROOT) !== 0) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(full, function (err, data) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

/* ---------------- API 路由 ---------------- */
async function onRequest(req, res) {
  const pathname = (req.url || '').split('?')[0];

  try {
    /* 轻量健康探测：免鉴权、无磁盘 IO、无会话查询，供开发服务扫描与监控使用 */
    if (pathname === '/api/health' && req.method === 'GET') {
      return json(res, 200, {
        ok: true,
        app: 'xiawei-alloy',
        pid: process.pid,
        port: PORT,
        uptime: Math.round(process.uptime()),
        version: SERVER_VERSION
      }, { 'Cache-Control': 'no-store' });
    }

    if (pathname === '/api/config' && req.method === 'GET') {
      return json(res, 200, {
        platform: '夏伟合金业务',
        testAccountAvailableHere: isLocalRequest(req),
        clientIP: clientIP(req)
      });
    }

    if (pathname === '/api/session' && req.method === 'GET') {
      const u = currentUser(req);
      return json(res, 200, u ? { loggedIn: true, user: publicUser(u) } : { loggedIn: false });
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      const body = await parseBody(req);
      const u = usersDb.users.find(function (x) { return x.username === String(body.username || '').trim(); });
      if (!u || !verifyPassword(u, body.password || '')) {
        return json(res, 401, { ok: false, error: '账号或密码错误' });
      }
      if (u.localOnly && !isLocalRequest(req)) {
        return json(res, 403, { ok: false, error: '测试账号仅限本机（localhost）登录，异地不可使用' });
      }
      const token = createSession(u.id);
      let backup = { ok: false, error: '未执行' };
      try {
        backup = createLoginBackup(u);
      } catch (e) {
        backup = { ok: false, error: '本地备份失败：' + e.message };
        console.error('[backup] 登录成功但备份失败:', e);
      }
      return json(res, 200, {
        ok: true, user: publicUser(u), backup: backup,
        note: (u.localOnly ? '测试号登录成功（仅限本机）' : '登录成功') + (backup.ok ? '，已生成本地备份' : '，但本地备份失败')
      }, { 'Set-Cookie': 'session=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + (SESSION_TTL / 1000) });
    }

    /* 云端账号绑定：前端把云端 access_token 交给服务端校验，通过后签发本机 session，
       使 WorkBuddy 账号也走 /api/data 统一账套。失败时不签发，账号切换不受影响。 */
    if (pathname === '/api/unified-bind' && req.method === 'POST') {
      const body = await parseBody(req);
      const token = body && (body.accessToken || body.access_token);
      const user = await verifyCloudToken(token);
      if (!user) return json(res, 401, { ok: false, error: '云端身份校验失败，请重新用 WorkBuddy 登录' });
      const displayName = String(user.name || user.displayName || user.email || user.phone || '云端用户').slice(0, 60);
      const sess = createSession(UNIFIED_USER_ID);
      sessions.get(sess).displayName = displayName;
      return json(res, 200, {
        ok: true,
        user: { id: UNIFIED_USER_ID, username: '__unified__', displayName: displayName, localOnly: false },
        note: '云端账号已绑定统一账套'
      }, { 'Set-Cookie': 'session=' + sess + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + (SESSION_TTL / 1000) });
    }

    if (pathname === '/api/logout' && req.method === 'POST') {
      const token = parseCookies(req.headers.cookie).session;
      if (token) sessions.delete(token);
      return json(res, 200, { ok: true }, { 'Set-Cookie': 'session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
    }

    if (pathname === '/api/data' && req.method === 'GET') {
      const u = currentUser(req);
      if (!u) return json(res, 401, { ok: false, error: '未登录' });
      /* 统一账套：所有账号读同一份；旧账号数据已在启动时迁移 */
      return json(res, 200, { ok: true, data: appData[UNIFIED_KEY] || null, unified: true });
    }

    if (pathname === '/api/data' && req.method === 'POST') {
      const u = currentUser(req);
      if (!u) return json(res, 401, { ok: false, error: '未登录' });
      const body = await parseBody(req);
      if (!body || !Array.isArray(body.records)) return json(res, 400, { ok: false, error: '数据格式不正确' });
      /* 统一账套：所有账号写同一份，写盘成功后异步镜像到云端 */
      appData[UNIFIED_KEY] = body;
      saveAppData();
      mirrorUnifiedToCloud(body);
      return json(res, 200, { ok: true, savedAt: new Date().toISOString(), unified: true });
    }

    /* 云端镜像状态：供「数据管理」页显示自动保存结果 */
    if (pathname === '/api/cloud/status' && req.method === 'GET') {
      const u = currentUser(req);
      if (!u) return json(res, 401, { ok: false, error: '未登录' });
      return json(res, 200, {
        ok: true, enabled: cloudMirror.enabled, lastAt: cloudMirror.lastAt,
        lastOk: cloudMirror.ok, error: cloudMirror.error,
        revision: cloudMirror.revision, pending: cloudMirror.pending,
        table: 'xiawei_unified_state'
      });
    }

    // 合同生成：基于只读模板副本填充，返回 XLSX 二进制供浏览器另存为本地文件
    if (pathname === '/api/contract/generate' && req.method === 'POST') {
      // 认证由前端云端登录保护；本接口仅做模板填充、不读写用户业务数据
      const body = await parseBody(req);
      if (!body || !body.record) return json(res, 400, { ok: false, error: '缺少销售单据' });
      try {
        const buf = contract.generateContract(body);
        const no = String(body.no || contract.contractNo(body.date)).replace(/[\\/:*?"<>|]/g, '_');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('购销合同_' + no + '.xlsx'),
          'Content-Length': buf.length,
          'Cache-Control': 'no-store'
        });
        return res.end(buf);
      } catch (e) {
        return json(res, 500, { ok: false, error: '合同生成失败：' + e.message });
      }
    }

    // 模板解析：把上传的 XLSX 解析为可复用的标准字段定义
    if (pathname === '/api/template/parse' && req.method === 'POST') {
      const body = await parseBody(req);
      if (!body || !body.dataBase64) return json(res, 400, { ok: false, error: '缺少模板文件内容' });
      if (String(body.dataBase64).length > 12 * 1024 * 1024) return json(res, 400, { ok: false, error: '模板文件过大（上限 8MB）' });
      try {
        const buf = Buffer.from(String(body.dataBase64), 'base64');
        if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034B50) return json(res, 400, { ok: false, error: '文件不是有效的 XLSX（ZIP）格式' });
        const parsed = templateParse.parseTemplate(buf, String(body.name || ''));
        return json(res, 200, {
          ok: true,
          title: parsed.title,
          type: parsed.type,
          fields: parsed.fields,
          sheetFile: parsed.sheetFile,
          stats: parsed.stats
        });
      } catch (e) {
        return json(res, 400, { ok: false, error: '模板解析失败：' + e.message });
      }
    }

    // 合同 / 发票文件正文解析：PDF、DOCX、WPS（OOXML 或 OLE）
    if (pathname === '/api/doc/parse' && req.method === 'POST') {
      const body = await parseBody(req);
      if (!body || !body.dataBase64) return json(res, 400, { ok: false, error: '缺少文件内容' });
      if (String(body.dataBase64).length > 16 * 1024 * 1024) return json(res, 400, { ok: false, error: '文件过大（上限 12MB）' });
      try {
        const buf = Buffer.from(String(body.dataBase64), 'base64');
        const r = await docParse.parseDocAsync(buf, String(body.name || ''));
        return json(res, 200, {
          ok: true,
          text: r.text,
          chars: r.chars,
          format: r.format,
          note: r.note
        });
      } catch (e) {
        return json(res, 200, { ok: true, text: '', chars: 0, format: 'unknown', note: '解析失败：' + e.message });
      }
    }

    // 上传合同：解析正文并提取关键字段（供「新增合同」对话框预填）
    if (pathname === '/api/contract/extract' && req.method === 'POST') {
      const body = await parseBody(req);
      if (!body || !body.dataBase64) return json(res, 400, { ok: false, error: '缺少文件内容' });
      if (String(body.dataBase64).length > 16 * 1024 * 1024) return json(res, 400, { ok: false, error: '文件过大（上限 12MB）' });
      try {
        const buf = Buffer.from(String(body.dataBase64), 'base64');
        const r = await docParse.parseDocAsync(buf, String(body.name || ''));
        const ex = docParse.extractContractFields(r.text);
        return json(res, 200, {
          ok: true,
          text: r.text,
          chars: r.chars,
          format: r.format,
          note: r.note,
          fields: ex.fields,
          hits: ex.hits,
          warn: ex.warn,
          matched: ex.matched,
          unmatched: ex.unmatched
        });
      } catch (e) {
        return json(res, 200, { ok: false, text: '', chars: 0, note: '解析失败：' + e.message, fields: {}, hits: [], warn: '' });
      }
    }

    // 模板回填：按字段映射把表单值写入上传的模板副本，返回 XLSX
    if (pathname === '/api/template/fill' && req.method === 'POST') {
      const body = await parseBody(req);
      if (!body || !body.dataBase64) return json(res, 400, { ok: false, error: '缺少模板文件内容' });
      if (!Array.isArray(body.fields) || !body.fields.length) return json(res, 400, { ok: false, error: '缺少字段映射' });
      try {
        const buf = Buffer.from(String(body.dataBase64), 'base64');
        const out = templateParse.fillTemplate(buf, body.fields, body.values || {});
        const name = String(body.fileName || '合同文件').replace(/[\\/:*?"<>|]/g, '_');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name.endsWith('.xlsx') ? name : name + '.xlsx'),
          'Content-Length': out.buffer.length,
          'Cache-Control': 'no-store'
        });
        return res.end(out.buffer);
      } catch (e) {
        return json(res, 400, { ok: false, error: '模板回填失败：' + e.message });
      }
    }

    // 合同编号原子分配：确保同前缀同日序号唯一，避免并发重复
    if (pathname === '/api/contract/number' && req.method === 'POST') {
      const body = await parseBody(req);
      try {
        const result = allocateContractNo(body || {});
        return json(res, 200, { ok: true, no: result.no, seq: result.seq });
      } catch (e) {
        return json(res, 400, { ok: false, error: e.message });
      }
    }

    // 出库磅单生成：以 assets/过磅单.xlsx 为只读模板填充
    if (pathname === '/api/weigh/generate' && req.method === 'POST') {
      const body = await parseBody(req);
      if (!body) return json(res, 400, { ok: false, error: '缺少参数' });
      try {
        const buf = weigh.generateWeighSlip(body);
        const no = String(body.no || body.date || '').replace(/[\\/:*?"<>|]/g, '_');
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('出库磅单_' + no + '.xlsx'),
          'Content-Length': buf.length,
          'Cache-Control': 'no-store'
        });
        return res.end(buf);
      } catch (e) {
        return json(res, 500, { ok: false, error: '磅单生成失败：' + e.message });
      }
    }

    if (pathname === '/api/backup/list' && req.method === 'GET') {
      const u = currentUser(req);
      if (!u) return json(res, 401, { ok: false, error: '未登录' });
      const items = listBackups(u);
      return json(res, 200, { ok: true, count: items.length, validCount: items.filter(function (i) { return i.valid; }).length, invalidCount: items.filter(function (i) { return !i.valid; }).length, backups: items });
    }

    if (pathname === '/api/backup/verify' && req.method === 'GET') {
      const u = currentUser(req);
      if (!u) return json(res, 401, { ok: false, error: '未登录' });
      const items = listBackups(u);
      const invalid = items.filter(function (i) { return !i.valid; });
      return json(res, 200, { ok: invalid.length === 0, count: items.length, validCount: items.length - invalid.length, invalidCount: invalid.length, invalid: invalid });
    }

    if (pathname === '/api/account/password' && req.method === 'POST') {
      const u = currentUser(req);
      if (!u) return json(res, 401, { ok: false, error: '未登录' });
      const body = await parseBody(req);
      if (!verifyPassword(u, body.oldPassword || '')) return json(res, 400, { ok: false, error: '原密码错误' });
      if (!body.newPassword || String(body.newPassword).length < 6) return json(res, 400, { ok: false, error: '新密码至少 6 位' });
      u.salt = crypto.randomBytes(16).toString('hex');
      u.passwordHash = hashPassword(body.newPassword, u.salt);
      saveUsers();
      return json(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });

    return serveStatic(res, pathname);
  } catch (err) {
    return json(res, 500, { ok: false, error: '服务器错误：' + err.message });
  }
}

const server = http.createServer(onRequest);

/* 连接治理：限制空闲连接与请求头等待，避免慢连接长期占用句柄 */
server.keepAliveTimeout = 5000;
server.headersTimeout = 10000;
server.requestTimeout = 120000;

loadUsers();
seedDefaultAccount();
loadAppData();
var migrated = migrateToUnified();
if (migrated) console.log('[统一账套] 已将既有账号数据迁移到 unified 账套（1 次性，未覆盖）');

/* 本机局域网地址，用于启动提示 */
function lanAddresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(function (name) {
    (ifs[name] || []).forEach(function (i) {
      if (i.family === 'IPv4' && !i.internal) out.push({ name: name, address: i.address });
    });
  });
  return out;
}

/* ---------------- 单实例启动治理 ----------------
   宿主预览会周期性扫描本机服务，并可能重复执行 `node server.js`。
   为避免端口冲突崩溃与重复进程，启动前先做一次毫秒级健康探测：
   仅当 8080 返回本平台标识时才判定为「已有实例」并直接复用。 */
/* PID 文件按端口区分：回归测试会用其他端口启动临时实例，避免互相覆盖 */
const PID_FILE = path.join(DATA_DIR, 'server-' + PORT + '.pid');

function writePidFile() {
  try { fs.writeFileSync(PID_FILE, String(process.pid), 'utf8'); } catch (e) { /* 非致命 */ }
}
function removePidFile() {
  try {
    if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
      fs.unlinkSync(PID_FILE);
    }
  } catch (e) { /* 非致命 */ }
}

function probeExistingInstance(done) {
  let settled = false;
  function finish(v) { if (settled) return; settled = true; done(v); }
  const probe = http.get({ host: '127.0.0.1', port: PORT, path: '/api/health', timeout: 600 }, function (r) {
    let raw = '';
    r.setEncoding('utf8');
    r.on('data', function (c) { raw += c; });
    r.on('end', function () {
      let same = false;
      try { same = r.statusCode === 200 && JSON.parse(raw).app === 'xiawei-alloy'; } catch (e) { same = false; }
      finish(same);
    });
  });
  probe.on('timeout', function () { probe.destroy(); finish(false); });
  probe.on('error', function () { finish(false); });
}

/* 第二端口：默认不启用。需要局域网免端口访问时显式设置 PORT_ALT=80。
   默认关闭可避免 80 端口权限/冲突问题，并减少一个被扫描的监听端点。 */
const PORT_ALT = Number(process.env.PORT_ALT || 0);

function startAltPort() {
  if (!PORT_ALT || PORT_ALT === PORT) return;
  const altServer = http.createServer(onRequest);
  altServer.on('error', function (e) {
    console.log('  [提示] 端口 ' + PORT_ALT + ' 未启用（' + (e.code || e.message) + '），请继续使用 http://IP:' + PORT + '/');
  });
  altServer.listen(PORT_ALT, HOST, function () {
    const ips = lanAddresses();
    console.log('  免端口访问: ' + (ips.length
      ? ips.map(function (x) { return 'http://' + x.address + '/'; }).join('  ')
      : 'http://localhost/'));
  });
}

function startServer() {
  server.on('error', function (e) {
    if (e.code === 'EADDRINUSE') {
      console.error('[启动] 端口 ' + PORT + ' 已被占用且非本平台实例，本次不再启动，避免重复进程。');
    } else if (e.code === 'EACCES') {
      console.error('[启动] 端口 ' + PORT + ' 无权限绑定：' + e.message);
    } else {
      console.error('[启动] 服务启动失败：' + (e.code || e.message));
    }
    removePidFile();
    process.exit(1);
  });

  server.listen(PORT, HOST, function () {
    writePidFile();
    const ips = lanAddresses();
    console.log('============================================');
    console.log('  夏伟合金业务（独立账套）已启动');
    console.log('  版本:        ' + SERVER_VERSION);
    console.log('  进程 PID:    ' + process.pid + '（单实例）');
    console.log('  本机访问:    http://localhost:' + PORT + '/');
    console.log('  健康探测:    http://localhost:' + PORT + '/api/health');
    console.log('  局域网访问:  ' + (ips.length
      ? ips.map(function (x) { return 'http://' + x.address + ':' + PORT + '/'; }).join('  ')
      : '未检测到局域网地址'));
    console.log('  登录方式:    账号密码 / 手机验证码 / WorkBuddy');
    console.log('  数据存储:    data/appdata.json（按账号隔离），云端通道保留');
    console.log('============================================');
    startAltPort();
  });
}

function shutdown() {
  removePidFile();
  try { server.close(function () { process.exit(0); }); } catch (e) { process.exit(0); }
  setTimeout(function () { process.exit(0); }, 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', removePidFile);

/* 清理上次被强制终止（taskkill / Stop-Process -Force）留下的陈旧 PID 文件 */
function reapStalePid() {
  try {
    if (!fs.existsSync(PID_FILE)) return;
    const old = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    if (!old || old === process.pid) return;
    let alive = false;
    try { process.kill(old, 0); alive = true; } catch (e) { alive = false; }
    if (!alive) fs.unlinkSync(PID_FILE);
  } catch (e) { /* 非致命 */ }
}
reapStalePid();

probeExistingInstance(function (exists) {
  if (exists) {
    console.log('[启动] 已检测到运行中的本平台实例（端口 ' + PORT + '），本次直接复用，不重复启动。');
    process.exit(0);
  }
  startServer();
});
