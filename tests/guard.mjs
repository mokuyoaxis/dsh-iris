/**
 * dsh-iris 请求守卫测试（O2，发布安全版）。
 * 运行：node tests/guard.mjs
 * 核心断言：默认仅回环；远程 Host 需显式信任；浏览器读写均拒绝明确跨站来源。
 */
import { checkRequest, guarded } from '../lib/guard.js';
import { doesNotThrow } from 'node:assert/strict';

const assert = (cond, msg, extra) => {
  if (!cond) { console.log('FAIL:', msg, extra === undefined ? '' : (' | ' + JSON.stringify(extra))); process.exit(1); }
};

/* ---------- ① 默认仅回环 Host ---------- */
assert(checkRequest({ method: 'GET', headers: { host: '127.0.0.1:3080' } }).ok, '①a 回环 GET 放行');
assert(checkRequest({ method: 'GET', headers: { host: '[::1]:3080' } }).ok, '①b IPv6 回环 GET 放行');
assert(!checkRequest({ method: 'GET', headers: { host: 'evil.example.com' } }).ok, '①c 任意远程 Host 默认拒绝');
assert(!checkRequest({ method: 'GET', headers: {} }).ok, '①d 无 Host 拒绝');

/* ---------- ② 远程 Host 必须显式配置 ---------- */
assert(checkRequest({ method: 'POST', headers: { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' } }).ok, '②a 回环同源 POST 放行');
assert(checkRequest({ method: 'POST', headers: { host: '192.168.1.5:3080', origin: 'http://192.168.1.5:3080' } }, { trustedHosts: '192.168.1.5:3080' }).ok, '②b 精确 LAN host:port 放行');
assert(checkRequest({ method: 'POST', headers: { host: 'dsh.example.com', origin: 'https://dsh.example.com' } }, { trustedHosts: 'dsh.example.com' }).ok, '②c 反代域名显式信任后放行');
assert(checkRequest({ method: 'GET', headers: { host: 'dsh.example.com', origin: 'https://dsh.example.com', 'sec-fetch-site': 'same-origin' } }, { trustedHosts: 'dsh.example.com' }).ok, '②d 受信 Host 的同源 GET 放行');
assert(!checkRequest({ method: 'GET', headers: { host: 'dsh.example.com' } }, { trustedHosts: 'other.example.com' }).ok, '②d 未列出的域名拒绝');
assert(checkRequest({ method: 'POST', headers: { host: 'localhost:3080' } }).ok, '②d 无 Origin 的本机 CLI/curl POST 放行');

/* ---------- ③ 浏览器跨站/跨源读写均被挡 ---------- */
const csrf = checkRequest({ method: 'POST', headers: { host: '127.0.0.1:3080', origin: 'http://evil.example.com' } });
assert(!csrf.ok && csrf.status === 403, '③a 跨源 Origin POST 拒绝（drive-by CSRF）', csrf);
const sfs = checkRequest({ method: 'POST', headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' } });
assert(!sfs.ok && /cross-site/.test(sfs.error), '③b Sec-Fetch-Site cross-site 拒绝');
const badOrigin = checkRequest({ method: 'POST', headers: { host: '127.0.0.1:3080', origin: 'not-a-url' } });
assert(!badOrigin.ok && /bad origin/.test(badOrigin.error), '③c 非法 Origin 拒绝');
// same-site（子域/跨端口发起）不算同源：Origin.host 不等 → 拒
const sameSite = checkRequest({ method: 'POST', headers: { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:9999' } });
assert(!sameSite.ok, '③d 回环跨端口（Origin≠Host）拒绝');
const crossSiteRead = checkRequest({ method: 'GET', headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' } });
assert(!crossSiteRead.ok && /cross-site/.test(crossSiteRead.error), '③e Core 媒体等 GET 不接受明确跨站浏览器请求');
const crossOriginHead = checkRequest({ method: 'HEAD', headers: { host: '127.0.0.1:3080', origin: 'http://evil.example.com' } });
assert(!crossOriginHead.ok && /cross-origin/.test(crossOriginHead.error), '③f HEAD 同样执行 Origin 守卫');

/* ---------- ④ Origin/Host 大小写与端口敏感 ---------- */
assert(checkRequest({ method: 'POST', headers: { host: 'LOCALHOST:3080', origin: 'http://localhost:3080' } }).ok, '④a Host 大小写归一后同源放行');
assert(!checkRequest({ method: 'POST', headers: { host: 'localhost:3080', origin: 'http://localhost' } }).ok, '④b 端口不同（默认80 vs 3080）视为跨源拒绝');

/* ---------- ⑤ guarded 包装器 ---------- */
function fakeRes() {
  return { headersSent: false, writableEnded: false, status: 0, body: null, writeHead(s, h) { this.status = s; this.headersSent = true; }, end(d) { this.writableEnded = true; this.body = d; } };
}
let called = 0;
const wrapped = guarded(() => { called++; });
const r403 = fakeRes();
wrapped({ method: 'POST', headers: { host: '127.0.0.1:3080', origin: 'http://evil.example.com' } }, r403);
assert(r403.status === 403 && called === 0 && JSON.parse(r403.body).error, '⑤a 跨源 POST 403 且不进 handler');
const rGet403 = fakeRes();
wrapped({ method: 'GET', headers: { host: '127.0.0.1:3080', 'sec-fetch-site': 'cross-site' } }, rGet403);
assert(rGet403.status === 403 && called === 0, '⑤b 跨站 GET 403 且不进 handler');
const r200 = fakeRes();
wrapped({ method: 'GET', headers: { host: 'localhost:3080' } }, r200);
assert(called === 1 && r200.status === 0, '⑤c 无浏览器来源头的受信 Host 读请求透传 handler');
const dead = { headersSent: true, writeHead() { throw new Error('boom'); }, end() {} };
doesNotThrow(() => wrapped({ method: 'POST', headers: { host: '127.0.0.1:3080', origin: 'http://evil' } }, dead),
  '⑤d 已发送头的连接不得再次写响应头');

/* ---------- ⑥ DSH 0.3.0+ Peer 身份守卫（requireOwnerPeer） ---------- */
let ownerCalls = 0;
const ownerWrapped = guarded(() => { ownerCalls++; }, { requireOwnerPeer: true });
const rLegacy = fakeRes();
ownerWrapped({ method: 'GET', headers: { host: '127.0.0.1:3080' } }, rLegacy);
assert(ownerCalls === 1 && rLegacy.status === 0, '⑥a 旧版 DSH 不传 peer 时保持向后兼容放行');
const rOwner = fakeRes();
ownerWrapped({ method: 'GET', headers: { host: '127.0.0.1:3080' } }, rOwner, { principal: { kind: 'owner' } });
assert(ownerCalls === 2 && rOwner.status === 0, '⑥b owner Peer 放行');
const rViewer = fakeRes();
ownerWrapped({ method: 'GET', headers: { host: '127.0.0.1:3080' } }, rViewer, { principal: { kind: 'viewer' } });
assert(ownerCalls === 2 && rViewer.status === 403 && JSON.parse(rViewer.body).error === 'owner access required',
  '⑥c 非 owner Peer（如 LiveShare viewer）必须 403 拒绝');
const rNullPeer = fakeRes();
ownerWrapped({ method: 'GET', headers: { host: '127.0.0.1:3080' } }, rNullPeer, null);
assert(ownerCalls === 2 && rNullPeer.status === 403, '⑥d 传入 null/缺少 principal 的非 owner peer 必须 403 拒绝');

console.log('ALL OK —— 请求守卫 6 组断言全部通过：默认回环 / 显式 trusted hosts / 浏览器跨站读写 / 端口敏感 / 包装器 / owner Peer');
