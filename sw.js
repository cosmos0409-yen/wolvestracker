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
    if (/\/dist\/(components-bundle\.js|app\.css)$/.test(url.pathname) && url.searchParams.has('v')) return true;
    if (/\/icons\/[^/]+\.(svg|png)$/.test(url.pathname)) return true;
    return false;
};

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (!isCacheableStatic(url)) return;

    event.respondWith(
        caches.open(CACHE_NAME).then((cache) =>
            cache.match(req).then((hit) => {
                if (hit) return hit;
                return fetch(req).then((res) => {
                    if (res && res.ok) {
                        cache.put(req, res.clone());
                        // 同路徑換新 ?v= 時順手清掉舊雜湊版本
                        if (url.searchParams.has('v')) {
                            cache.keys().then((keys) => {
                                keys.forEach((k) => {
                                    const ku = new URL(k.url);
                                    if (ku.pathname === url.pathname && ku.href !== url.href) cache.delete(k);
                                });
                            });
                        }
                    }
                    return res;
                });
            })
        )
    );
});
