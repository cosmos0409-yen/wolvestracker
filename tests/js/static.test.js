// 自存的靜態檔：字型用字涵蓋、React、Service Worker 快取範圍（讀 dist/、index.html、sw.js，0 request）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const HTML = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
const CSS = read('dist/app.css');

// 直接讀字型檔裡的字元對照表（cmap），不只相信清單
const cmapOf = async (file) => {
    const b = Buffer.from(await require('fontverter').convert(fs.readFileSync(path.join(ROOT, 'dist/fonts', file)), 'truetype'));
    const n = b.readUInt16BE(4);
    let at = 0;
    for (let i = 0; i < n; i++) if (b.toString('latin1', 12 + i * 16, 16 + i * 16) === 'cmap') at = b.readUInt32BE(12 + i * 16 + 8);
    const has = new Set();
    for (let i = 0; i < b.readUInt16BE(at + 2); i++) {
        const t = at + b.readUInt32BE(at + 4 + i * 8 + 4), fmt = b.readUInt16BE(t);
        if (fmt === 12) {
            for (let g = 0; g < b.readUInt32BE(t + 12); g++) {
                const o = t + 16 + g * 12;
                for (let c = b.readUInt32BE(o); c <= b.readUInt32BE(o + 4); c++) has.add(c);
            }
        } else if (fmt === 4) {
            const seg = b.readUInt16BE(t + 6) / 2;
            for (let s = 0; s < seg; s++) {
                const end = b.readUInt16BE(t + 14 + s * 2), start = b.readUInt16BE(t + 16 + seg * 2 + s * 2);
                for (let c = start; c <= end && c !== 0xffff; c++) has.add(c);
            }
        }
    }
    return has;
};

test('Noto Sans TC 涵蓋介面與資料會出現的每個中文字', async () => {
    const has = await cmapOf('noto-sans-tc.woff2');
    const text = read('dist/components-bundle.js') + HTML + JSON.parse(read('dist/fonts/manifest.json')).dataChars;
    const miss = [...new Set(text)].filter(c => /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(c) && !has.has(c.codePointAt(0)));
    assert.deepStrictEqual(miss, [], '有新字沒打包到字型，請跑 python scripts/bundle.py');
});

// Noto Sans TC 原始檔本來就沒有 ć、š、ž 等字母（一直是系統字顯示），所以只查它有的
test('三種字型都有英數與球員名會用到的重音字母', async () => {
    for (const f of ['noto-sans-tc', 'barlow-condensed-500', 'barlow-condensed-600', 'barlow-condensed-700', 'jetbrains-mono']) {
        const has = await cmapOf(`${f}.woff2`);
        const miss = ['ABCXYZabcxyz0123456789.,%+-−–·:öüéëū', f === 'noto-sans-tc' ? '' : 'ćčšžŠņģ'].join('').split('').filter(c => !has.has(c.codePointAt(0)));
        assert.deepStrictEqual(miss, [], f);
    }
});

test('英數字型不含箭頭與比較符號：維持由備援字型顯示', async () => {
    for (const f of ['barlow-condensed-700', 'jetbrains-mono']) {
        const has = await cmapOf(`${f}.woff2`);
        assert.deepStrictEqual([...'→←≥≤●▾'].filter(c => has.has(c.codePointAt(0))), [], f);
    }
});

test('app.css 宣告的字型檔都存在，網址版本等於檔案內容', () => {
    const urls = [...CSS.matchAll(/url\((fonts\/[^)?]+)\?v=([0-9a-f]{8})\)/g)];
    assert.strictEqual(urls.length, 9);
    for (const [, file, v] of urls) {
        const sha = require('node:crypto').createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'dist', file))).digest('hex');
        assert.strictEqual(sha.slice(0, 8), v, file);
    }
});

test('首頁不再載入第三方的程式與字型，React 是鎖定版本且排在元件之前', () => {
    assert.doesNotMatch(HTML, /unpkg|googleapis\.com\/css|gstatic|jsdelivr/);
    assert.ok(HTML.indexOf('dist/react.js?v=') > 0 && HTML.indexOf('dist/react.js?v=') < HTML.indexOf('dist/components-bundle.js?v='));
    const ctx = vm.createContext({ console });
    ctx.window = ctx.self = ctx;
    vm.runInContext(read('dist/react.js'), ctx);
    assert.strictEqual(ctx.React.version, JSON.parse(read('package.json')).devDependencies.react);
    assert.strictEqual(typeof ctx.ReactDOM.createRoot, 'function');
});

const loadSW = (stored = {}) => {
    const on = {}, net = [], store = new Map(Object.entries(stored));
    const url = (r) => new URL(typeof r === 'string' ? r : r.url, 'https://x.test/w/').href;
    const cache = {
        match: async (r) => store.get(url(r)), put: async (r, v) => { store.set(url(r), v); },
        keys: async () => [...store.keys()].map(u => ({ url: u })), delete: async (r) => store.delete(url(r)),
    };
    const ctx = vm.createContext({ URL, Promise, Array, caches: { open: async () => cache, keys: async () => [] },
        fetch: async (r) => { net.push(url(r)); return { ok: true, clone() { return this; } }; } });
    ctx.self = { addEventListener: (k, f) => { on[k] = f; }, location: new URL('https://x.test/w/sw.js'), skipWaiting() {}, clients: { claim() {} } };
    vm.runInContext(read('sw.js'), ctx);
    const fire = async (k, ev) => { const w = []; let res; on[k]({ ...ev, waitUntil: (p) => w.push(p), respondWith: (p) => { res = p; } }); const r = await res; await Promise.all(w); return r; };
    return { fire, net, store };
};
const B = 'https://x.test/w/';

// firestore.rules：只有 LISTABLE 可以範圍查詢。前端 getDocs 用到別的集合時會在線上被拒（本機看不出來），所以在這裡先擋
test('Firestore 規則：只開放兩個每日快照範圍查詢，其餘只能指名讀；全部不可寫', () => {
    const LISTABLE = ['wolves_player_stats', 'wolves_team_stats'];
    const rules = [...read('firestore.rules').matchAll(/match \/(wolves_\w+)\/\{\w+\}\s*\{ allow (read|get): if true;\s+allow write: if false; \}/g)].map(m => [m[1], m[2]]);
    assert.equal(rules.length, (read('firestore.rules').match(/match \/wolves_/g) || []).length, '每個集合都要是「read 或 get 公開、write 關閉」');
    assert.deepEqual(rules.filter(([, k]) => k === 'read').map(([c]) => c).sort(), LISTABLE);
    // 前端：範圍查詢只在 appData.js，集合名稱只有這兩個；指名讀的集合都要在規則裡
    const dir = path.join(ROOT, 'components'), src = fs.readdirSync(dir).filter(f => f.endsWith('.js')).map(f => [f, fs.readFileSync(path.join(dir, f), 'utf8')]);
    assert.deepEqual(src.filter(([f, s]) => f !== 'firestoreLite.js' && /\bgetDocs\(/.test(s)).map(([f]) => f), ['appData.js']);
    const app = src.find(([f]) => f === 'appData.js')[1];
    const asked = [...app.matchAll(/(?:readSnaps|\bload)\(([^,]+),/g)].flatMap(m => [...m[1].matchAll(/'(wolves_\w+)'/g)].map(x => x[1]));
    assert.deepEqual([...new Set(asked)].sort(), LISTABLE);
    const known = new Set(rules.map(([c]) => c));
    const used = new Set(src.flatMap(([, s]) => [...s.matchAll(/'(wolves_[a-z_]+)'/g)].map(m => m[1])));
    assert.deepEqual([...used].filter(c => !known.has(c)), [], '用到的集合沒寫進 firestore.rules');
    // 腳本不可用「列出整個集合」的網址讀（規則會擋，字型用字會默默少掉）
    assert.ok(!/pageSize|listDocuments/.test(read('scripts/build_fonts.mjs')));
});

test('Service Worker：dist 的四類檔案會存，首頁與資料請求不攔', async () => {
    const sw = loadSW();
    const refs = [...HTML.matchAll(/(?:src|href)="(dist\/[^"]+)"/g)].map(m => m[1]).concat([...CSS.matchAll(/url\((fonts\/[^)]+)\)/g)].map(m => 'dist/' + m[1]));
    for (const u of new Set(refs)) { await sw.fire('fetch', { request: { method: 'GET', url: B + u } }); assert.ok(sw.store.has(B + u), u); }
    for (const u of [B, B + 'index.html', B + 'dist/fonts/manifest.json', 'https://firestore.googleapis.com/v1/x', 'https://cdn.nba.com/a.png'])
        assert.strictEqual(await sw.fire('fetch', { request: { method: 'GET', url: u } }), undefined, u);
});

test('Service Worker：換版時清掉同檔舊版、不動其他檔；已存的不重抓', async () => {
    const sw = loadSW({ [B + 'dist/react.js?v=1']: 'old', [B + 'dist/fonts/a.woff2?v=1']: 'font' });
    await sw.fire('fetch', { request: { method: 'GET', url: B + 'dist/react.js?v=2' } });
    assert.deepStrictEqual([...sw.store.keys()], [B + 'dist/fonts/a.woff2?v=1', B + 'dist/react.js?v=2']);
    await sw.fire('message', { data: { keep: [B + 'dist/react.js?v=2', B + 'dist/app.css?v=9', 'https://evil.test/dist/react.js?v=3', B + 'index.html'] } });
    assert.deepStrictEqual(sw.net, [B + 'dist/react.js?v=2', B + 'dist/app.css?v=9']);
    await sw.fire('message', { data: null });
});
