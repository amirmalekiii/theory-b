/* Offline service worker. Every file is cached on install; a new version only replaces the
   old one after ALL its files were downloaded, so a failed update never breaks the app. */
const VERSION = '1.0.0-ed87c0ec';
const FILES = [["index.html", 2137], ["app.4dfb0a80b5.js", 76254], ["style.d263184067.css", 17950], ["manifest.webmanifest", 617], ["meta.json", 121], ["icons/apple-touch-icon.png", 12889], ["icons/icon-192.png", 16731], ["icons/icon-512.png", 34777], ["icons/maskable-512.png", 21669], ["c/035d146c89ecfa3c057a.bin", 854374], ["c/26a908ef13b3160eb309.bin", 356138], ["c/274fe3207ceec4000e9a.bin", 1218844], ["c/3ce2310c814793fc5bed.bin", 938978], ["c/479a94fe4b4f47020ad9.bin", 823076], ["c/66756e2003c08ede7180.bin", 744186], ["c/76c430db0379f19bda74.bin", 1754030], ["c/8eab7292a51c7453d1fd.bin", 2123694], ["c/98ebb7e58d055b90eff7.bin", 220842], ["c/a718b0583e4091032c70.bin", 848882], ["c/afca04c1c215230695ce.bin", 222081], ["c/b5d3fe289fa094248ce0.bin", 1732088], ["c/bb372961bd03883e9a4f.bin", 152284], ["c/cb0c36aba1e96abf282d.bin", 208422], ["c/cd6265e0a38734979fd7.bin", 1069520]];               // [[path, bytes], ...]
const CACHE = 'theory-' + VERSION;
const TOTAL = FILES.reduce((s, f) => s + f[1], 0);

async function broadcast(msg) {
  const cs = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  cs.forEach(c => c.postMessage(msg));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const old = (await caches.keys()).filter(k => k.startsWith('theory-') && k !== CACHE);
    const queue = FILES.slice();
    let done = 0, bytes = 0, last = 0;
    async function one([path, size]) {
      let res = await cache.match(path);
      if (!res && path.startsWith('c/')) {                 // content-addressed: reuse from an older version
        for (const k of old) { res = await (await caches.open(k)).match(path); if (res) break; }
        if (res) await cache.put(path, res.clone());
      }
      if (!res) {
        let tries = 0;
        while (true) {
          try {
            const r = await fetch(new Request(path, { cache: 'reload' }));
            if (!r.ok) throw new Error(path + ' HTTP ' + r.status);
            await cache.put(path, r);
            break;
          } catch (e) { if (++tries >= 3) throw e; await new Promise(ok => setTimeout(ok, 1500 * tries)); }
        }
      }
      done++; bytes += size;
      const t = Date.now();
      if (t - last > 400 || done === FILES.length) { last = t; broadcast({ type: 'progress', version: VERSION, bytes, total: TOTAL, done, files: FILES.length }); }
    }
    async function worker() { while (queue.length) await one(queue.shift()); }
    await Promise.all([worker(), worker(), worker()]);
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('theory-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const m = event.data || {};
  if (m.type === 'skip-waiting') self.skipWaiting();
  if (m.type === 'status') {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      let bytes = 0, missing = 0;
      for (const [path, size] of FILES) { if (await cache.match(path)) bytes += size; else missing++; }
      const reply = { type: 'status', version: VERSION, bytes, total: TOTAL, missing, files: FILES.length };
      if (event.ports && event.ports[0]) event.ports[0].postMessage(reply); else if (event.source) event.source.postMessage(reply);
    })());
  }
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      return (await cache.match('index.html')) || fetch(req);
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(req); }
    catch (e) { return new Response('Offline and not cached', { status: 503, statusText: 'Offline' }); }
  })());
});
