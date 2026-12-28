// 收到游戏文件的请求时，取加密文件、解开再交给页面；没有口令就只显示输入框
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8' };
const bytes = s => Uint8Array.from(s.match(/../g), x => parseInt(x, 16));
const make = async s => { const b = bytes(s); return { key: await crypto.subtle.importKey('raw', b.slice(0, 32), 'AES-GCM', false, ['decrypt']), mac: await crypto.subtle.importKey('raw', b.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) }; };
let keys = null;
// 平时用页面直接交来的密钥；后台被系统关掉再启动时，从 IndexedDB 里取。取不到就当没有，由输入页重新交一次
const stored = () => new Promise((ok, no) => { const r = indexedDB.open('lock', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onerror = () => no(r.error); r.onsuccess = () => { const q = r.result.transaction('k').objectStore('k').get('hex'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }; });
const load = () => keys || (keys = stored().then(s => s ? make(s) : null).catch(() => null).then(k => { if (!k) keys = null; return k; }));
addEventListener('message', e => { const p = e.ports[0]; keys = make(e.data.key); keys.then(() => p.postMessage('ok'), x => { keys = null; p.postMessage(String(x)); }); });
addEventListener('install', () => skipWaiting());
addEventListener('activate', e => e.waitUntil(clients.claim()));
async function open(path, req) {
  const k = await load(); if (!k) return fetch(req);
  const te = new TextEncoder(), n = [...new Uint8Array(await crypto.subtle.sign('HMAC', k.mac, te.encode(path)))].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const r = await fetch('d/' + n, { cache: 'no-cache' }); if (!r.ok) return path === 'index.html' ? fetch(req) : r;
  const b = await r.arrayBuffer(); let p;
  try { p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: te.encode(path) }, k.key, b.slice(12)); } catch (e) { return path === 'index.html' ? fetch(req) : Response.error(); }
  return new Response(new Response(p).body.pipeThrough(new DecompressionStream('gzip')), { headers: { 'content-type': TYPES[path.split('.').pop()] || 'application/octet-stream', 'x-lock': '1' } });
}
addEventListener('fetch', e => {
  const u = new URL(e.request.url), s = new URL(registration.scope); if (e.request.method !== 'GET' || u.origin !== s.origin || !u.pathname.startsWith(s.pathname)) return;
  const path = decodeURIComponent(u.pathname.slice(s.pathname.length)) || 'index.html'; if (path === 'sw.js' || path.startsWith('d/')) return;
  e.respondWith(open(path, e.request));
});
