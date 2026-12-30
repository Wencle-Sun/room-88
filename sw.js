// 收到游戏文件的请求时，取加密文件、解开再交给页面；没有口令就只显示输入框。
// 取过的加密文件存在手机里，名字带内容指纹，所以再打开不用重新下载；更新后只下载变了的。
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8' };
const te = new TextEncoder(), bytes = s => Uint8Array.from(s.match(/../g), x => parseInt(x, 16)), BOX = 'lock-files-1';
const make = async s => { const b = bytes(s); return { key: await crypto.subtle.importKey('raw', b.slice(0, 32), 'AES-GCM', false, ['decrypt']), mac: await crypto.subtle.importKey('raw', b.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) }; };
let keys = null, map = null, busy = {}, prog = null;
// 平时用页面直接交来的密钥；后台被系统关掉再启动时，从 IndexedDB 里取。取不到就当没有，由输入页重新交一次
const stored = () => new Promise((ok, no) => { const r = indexedDB.open('lock', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onerror = () => no(r.error); r.onsuccess = () => { const q = r.result.transaction('k').objectStore('k').get('hex'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }; });
const load = () => keys || (keys = stored().then(s => s ? make(s) : null).catch(() => null).then(k => { if (!k) keys = null; return k; }));
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
// 每次打开：收下密钥，查一次最新目录，把进基地要用的文件一起取下来
addEventListener('message', e => { const p = e.ports[0]; keys = make(e.data.key); e.waitUntil(keys.then(k => { p.postMessage('ok'); map = latest(k); return warm(k); }, x => { keys = null; p.postMessage(String(x)); }).catch(x => console.error(x))); });

const box = () => caches.open(BOX).catch(() => null); // 存不了（无痕模式、空间不够）就当没有，照样能玩
const wait = ms => new Promise(r => setTimeout(r, ms));
const undo = (k, b, path) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: te.encode(path) }, k.key, b.slice(12));
const gunzip = p => new Response(p).body.pipeThrough(new DecompressionStream('gzip'));
const mapName = async k => [...new Uint8Array(await crypto.subtle.sign('HMAC', k.mac, te.encode('map')))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
const read = async (k, b) => JSON.parse(await new Response(gunzip(await undo(k, b, 'map'))).text());
async function kept(k) { const c = await box(), r = c && await c.match('d/' + await mapName(k)); return r ? read(k, await r.arrayBuffer()) : null; }
async function net(k) {
  const u = 'd/' + await mapName(k), r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error('map ' + r.status); const b = await r.arrayBuffer(), m = await read(k, b), c = await box();
  if (c) try { await c.put(u, new Response(b)); const live = new Set([u, ...Object.values(m.files).map(f => 'd/' + f[0])].map(x => new URL(x, registration.scope).href)); for (const q of await c.keys()) if (!live.has(q.url)) await c.delete(q); } catch (x) { console.error(x); }
  return m;
}
// 网络慢过 3 秒或断网时，先用上次的目录
async function latest(k) { const old = await kept(k).catch(() => null), n = net(k); if (!old) return n; n.catch(() => { }); return Promise.race([n.catch(() => old), wait(3000).then(() => old)]); }
const table = k => map || (map = kept(k).catch(() => null).then(m => m || net(k)).catch(x => { map = null; throw x; }));

async function down(u, path) { // 边下边数字节；断了再试两次
  for (let i = 0; ; i++) {
    let got = 0;
    try {
      const r = await fetch(u); if (r.status === 404) return null; if (!r.ok) throw new Error(path + ' ' + r.status); if (!prog || !(path in prog.n)) return await r.arrayBuffer();
      const rd = r.body.getReader(), L = []; for (; ;) { const { done, value } = await rd.read(); if (done) break; L.push(value); got += value.length; tick(path, got); } return await new Blob(L).arrayBuffer();
    } catch (x) { if (i > 1) throw x; await wait(500 * (i + 1)); }
  }
}
// 取一个文件，返回解密后、还没解压的内容
async function get(k, path, again) {
  const f = (await table(k)).files[path]; if (!f) return null; const u = 'd/' + f[0], c = await box(), hit = c && await c.match(u).catch(() => null);
  if (hit) try { const p = await undo(k, await hit.arrayBuffer(), path); tick(path, f[1]); return p; } catch (x) { await c.delete(u); }
  const b = await down(u, path); if (!b) { if (again) return null; map = net(k).catch(x => { map = null; throw x; }); return get(k, path, 1); } // 玩到一半网页更新了，旧文件没了：换新目录再取
  const p = await undo(k, b, path); tick(path, f[1]); if (c) c.put(u, new Response(b)).catch(() => { }); return p;
}
const once = (k, path) => busy[path] || (busy[path] = get(k, path).finally(() => { if (!(prog && path in prog.n)) delete busy[path]; }));

let told = 0;
function tick(path, n) {
  if (!prog || !(path in prog.n)) return; prog.n[path] = Math.max(prog.n[path], n); const now = Date.now(), s = Object.values(prog.n).reduce((a, b) => a + b, 0) / prog.all; if (now - told < 90 && s < 1) return; told = now;
  clients.matchAll({ includeUncontrolled: true }).then(l => l.forEach(c => c.postMessage({ load: Math.min(1, s) })));
}
async function warm(k) {
  const m = await table(k), my = prog = { n: Object.fromEntries(m.first.map(p => [p, 0])), all: m.first.reduce((a, p) => a + m.files[p][1], 0) }; for (const p of m.first) delete busy[p];
  await Promise.all(m.first.map(p => once(k, p).catch(() => { }))); await wait(15000); if (prog === my) { prog = null; for (const p of m.first) delete busy[p]; } // 页面都取走了，内存还回去
}
// 网址上现在是哪一版：越过手机里存的目录直接问，不动正在用的目录
async function peek(k) { const r = await fetch('d/' + await mapName(k), { cache: 'no-store' }); if (!r.ok) throw new Error('map ' + r.status); const f = (await read(k, await r.arrayBuffer())).files['js/build.txt'], b = f && await down('d/' + f[0], 'js/build.txt'); if (!b) throw new Error('build'); return new Response(gunzip(await undo(k, b, 'js/build.txt')), { headers: { 'content-type': TYPES.txt, 'x-lock': '1' } }); }
async function open(path, req) {
  const k = await load(); if (!k) return fetch(req); let p = null;
  if (path === 'js/build.txt') return peek(k).catch(() => new Response('', { status: 503 }));
  if (req.mode === 'navigate') { busy = {}; map = latest(k).catch(x => { map = null; throw x; }); } // 每次打开都先问一次最新目录；原来只有输入口令那一次会问，之后就一直停在旧版
  try { p = await once(k, path); } catch (e) { delete busy[path]; return path === 'index.html' ? fetch(req) : Response.error(); }
  if (!p) return path === 'index.html' ? fetch(req) : new Response('', { status: 404 });
  return new Response(gunzip(p), { headers: { 'content-type': TYPES[path.split('.').pop()] || 'application/octet-stream', 'x-lock': '1' } });
}
addEventListener('fetch', e => {
  const u = new URL(e.request.url), s = new URL(registration.scope); if (e.request.method !== 'GET' || u.origin !== s.origin || !u.pathname.startsWith(s.pathname)) return;
  const path = decodeURIComponent(u.pathname.slice(s.pathname.length)) || 'index.html'; if (path === 'sw.js' || path.startsWith('d/')) return;
  e.respondWith(open(path, e.request));
});
