// 輕量 Service Worker：只快取帶版本雜湊的靜態產物（dist/*?v=... 與 icons/*），
// 不攔截 index.html 與 Firestore 請求，確保版本切換即時且沒有陳舊畫面風險。
const CACHE_NAME = 'wl-static-v1';

self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
        ).then(() => self.clients.claim())
    );
});

const isCacheableStatic = (url) => {
    if (url.origin !== self.location.origin) return false;
    if (/\/dist\/(react\.js|components-bundle\.js|app\.css|fonts\/[^/]+\.woff2)$/.test(url.pathname) && url.searchParams.has('v')) return true;
    if (/\/icons\/[^/]+\.(svg|png)$/.test(url.pathname)) return true;
    return false;
};

// 存進快取；同路徑換新 ?v= 時順手清掉舊雜湊版本
const store = async (cache, req, res) => {
    const url = new URL(req.url || req, self.location.href);
    await cache.put(req, res);
    if (!url.searchParams.has('v')) return;
    const keys = await cache.keys();
    await Promise.all(keys.filter((k) => {
        const ku = new URL(k.url);
        return ku.pathname === url.pathname && ku.href !== url.href;
    }).map((k) => cache.delete(k)));
};

// 頁面交來的清單（index.html）：第一次造訪時已經下載、但沒經過這裡的 dist/ 檔案
self.addEventListener('message', (event) => {
    const list = event.data && Array.isArray(event.data.keep) ? event.data.keep : [];
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => Promise.all(list
        .filter((u) => isCacheableStatic(new URL(u)))
        .map(async (u) => {
            if (await cache.match(u)) return;
            const res = await fetch(u);
            if (res.ok) await store(cache, u, res);
        }))).catch(() => {}));
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    if (!isCacheableStatic(new URL(req.url))) return;

    event.respondWith(
        caches.open(CACHE_NAME).then((cache) =>
            cache.match(req).then((hit) => {
                if (hit) return hit;
                return fetch(req).then((res) => {
                    if (res && res.ok) event.waitUntil(store(cache, req, res.clone()).catch(() => {}));
                    return res;
                });
            })
        )
    );
});
