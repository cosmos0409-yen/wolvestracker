// Firestore 讀取層（components/firestoreLite.js）：型別解碼、合併讀取、不觸發預檢、退回標準寫法、錯誤代碼、範圍查詢、首頁預先讀取
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const load = require('./load_bundle');
const plain = (x) => JSON.parse(JSON.stringify(x));

const NAME = 'projects/wolves-traker/databases/(default)/documents';
const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const found = (p, fields) => ({ found: { name: `${NAME}/${p}`, fields } });
// 依 documents 回應；store 沒有的＝不存在
const server = (store, log = []) => async (url, opt) => {
    const body = JSON.parse(opt.body);
    log.push({ url, headers: opt.headers, body });
    return res(body.documents.map(n => { const p = n.slice(NAME.length + 1); return store[p] ? found(p, store[p]) : { missing: n }; }));
};
const get = (w, coll, id) => w.firebaseModules.getDoc(w.firebaseModules.doc(w.db, coll, id));

test('開站就緒：bundle 載入後 db／firebaseModules／isCloudEnabled 都有了', () => {
    const w = load();
    assert.equal(w.isCloudEnabled, true);
    assert.ok(w.db);
    for (const k of ['collection', 'doc', 'getDoc', 'getDocs', 'query', 'where', 'documentId']) assert.equal(typeof w.firebaseModules[k], 'function', k);
});

test('型別解碼：整數、小數、特殊值、null、布林、空陣列、空物件、巢狀', async () => {
    const w = load({ fetch: server({ 'a/1': {
        i: { integerValue: '-12' }, d: { doubleValue: 0.5 }, nan: { doubleValue: 'NaN' }, n: { nullValue: null }, b: { booleanValue: false },
        s: { stringValue: '' }, t: { timestampValue: '2026-12-22T00:00:00Z' }, ea: { arrayValue: {} }, em: { mapValue: {} },
        deep: { arrayValue: { values: [{ mapValue: { fields: { '1630162': { arrayValue: { values: [{ integerValue: '3' }] } } } } }] } },
    } }) });
    const s = await get(w, 'a', '1');
    assert.equal(s.exists(), true);
    assert.equal(s.id, '1');
    const v = s.data();
    assert.ok(Number.isNaN(v.nan)); delete v.nan;
    assert.deepEqual(plain(v), { i: -12, d: 0.5, n: null, b: false, s: '', t: '2026-12-22T00:00:00Z', ea: [], em: {}, deep: [{ '1630162': [3] }] });
});

test('同時要的文件合併成一次請求、同一份只要一次；體積大的集合自成一批；不帶標頭（不觸發預檢）', async () => {
    const log = [];
    const w = load({ fetch: server({ 'x/1': { v: { integerValue: '1' } }, 'y/2': { v: { integerValue: '2' } }, 'wolves_shotcharts/T': {} }, log) });
    const [a, a2, b, miss, shot] = await Promise.all([get(w, 'x', '1'), get(w, 'x', '1'), get(w, 'y', '2'), get(w, 'y', 'none'), get(w, 'wolves_shotcharts', 'T')]);
    assert.deepEqual([a.data().v, a2.data().v, b.data().v], [1, 1, 2]);
    assert.deepEqual([miss.exists(), miss.data(), shot.exists()], [false, undefined, true]);
    assert.equal(log.length, 2);
    assert.deepEqual(log.map(x => x.body.documents.length).sort(), [1, 3]);
    assert.ok(log.every(x => x.headers === undefined && x.url.endsWith(':batchGet')));
    await get(w, 'x', '1');
    assert.equal(log.length, 3, '不同時間的讀取要重新讀，不可拿舊結果');
});

test('不接受簡單請求時改用 application/json 再試；連不上回 unavailable', async () => {
    const ok = server({ 'x/1': { v: { integerValue: '1' } } });
    const w = load({ fetch: async (u, o) => (o.headers ? ok(u, o) : res([{ error: { status: 'INVALID_ARGUMENT', message: 'x' } }], 400)) });
    assert.equal((await get(w, 'x', '1')).data().v, 1);
    let n = 0;
    const off = load({ fetch: async () => { n++; throw new TypeError('Failed to fetch'); } });
    await assert.rejects(get(off, 'x', '1'), e => e.code === 'unavailable');
    assert.equal(n, 2);
});

test('一個集合被規則擋下：只有那一份報 permission-denied，同批其他文件照常', async () => {
    const ok = server({ 'x/1': { v: { integerValue: '1' } } });
    const w = load({ fetch: async (u, o) => (o.body.includes('/secret/') ? res([{ error: { status: 'PERMISSION_DENIED', message: 'Missing or insufficient permissions.' } }], 403) : ok(u, o)) });
    const [a, b] = await Promise.allSettled([get(w, 'x', '1'), get(w, 'secret', '9')]);
    assert.equal(a.value.data().v, 1);
    assert.equal(b.reason.code, 'permission-denied');
});

test('範圍查詢：條件組成 runQuery、回傳 docs／size；欄位查詢直接擋下', async () => {
    const log = [];
    const w = load({ fetch: async (url, opt) => { log.push({ url, body: JSON.parse(opt.body) });
        return res([{ document: { name: `${NAME}/s/2026-12-20`, fields: { v: { integerValue: '1' } } } }, { document: { name: `${NAME}/s/2026-12-21`, fields: {} } }, { readTime: 'x' }]); } });
    const M = w.firebaseModules;
    const q = M.query(M.collection(w.db, 's'), M.where(M.documentId(), '>=', '2026-12-19'), M.where(M.documentId(), '<=', '2027-06-30'));
    const snap = await M.getDocs(q);
    assert.deepEqual([snap.size, ...snap.docs.map(d => d.id)], [2, '2026-12-20', '2026-12-21']);
    assert.ok(log[0].url.endsWith(':runQuery'));
    const f = log[0].body.structuredQuery.where.compositeFilter.filters.map(x => [x.fieldFilter.op, x.fieldFilter.value.referenceValue]);
    assert.deepEqual(f, [['GREATER_THAN_OR_EQUAL', `${NAME}/s/2026-12-19`], ['LESS_THAN_OR_EQUAL', `${NAME}/s/2027-06-30`]]);
    await assert.rejects(M.getDocs(M.query(M.collection(w.db, 's'), M.where('date', '==', 'x'))), e => e.code === 'invalid-argument');
});

test('只取部分欄位：select 組進 runQuery，球員名用反引號包起來；沒給就讀整份', async () => {
    const log = [];
    const w = load({ fetch: async (url, opt) => { log.push(JSON.parse(opt.body).structuredQuery); return res([]); } });
    const M = w.firebaseModules;
    assert.deepEqual([M.fieldPath('tracking', 'P.J. Tucker'), M.fieldPath('stats', 'LaMelo Ball'), M.fieldPath('base', 'a`b'), M.fieldPath('tracking')],
        ['tracking.`P.J. Tucker`', 'stats.`LaMelo Ball`', 'base.`a\\`b`', 'tracking']);
    await M.getDocs(M.query(M.collection(w.db, 's'), M.where(M.documentId(), '>=', '2026-12-19'), M.select('seasonType', 'tracking')));
    await M.getDocs(M.query(M.collection(w.db, 's'), M.where(M.documentId(), '>=', '2026-12-19')));
    assert.deepEqual(plain(log[0].select), { fields: [{ fieldPath: 'seasonType' }, { fieldPath: 'tracking' }] });
    assert.equal(log[0].where.compositeFilter.filters.length, 1);
    assert.equal(log[1].select, undefined);
});

test('走勢視窗 loadTrendDocs：只取這個人的走勢類別、同一人只讀一次、失敗不留快取', async () => {
    const log = []; let fail = true;
    const w = load({ fetch: async (url, opt) => {
        if (fail) return res([{ error: { status: 'PERMISSION_DENIED', message: 'x' } }], 403);
        log.push(JSON.parse(opt.body).structuredQuery);
        return res(['2026-12-20', '2026-12-21'].map(d => ({ document: { name: `${NAME}/wolves_player_stats/${d}`, fields: { seasonType: { stringValue: '例行賽' } } } })));
    } });
    await assert.rejects(w.loadTrendDocs('PLAYER', 'Rudy Gobert'), e => e.code === 'permission-denied');
    fail = false;
    const [a, b] = await Promise.all([w.loadTrendDocs('PLAYER', 'Rudy Gobert'), w.loadTrendDocs('PLAYER', 'Rudy Gobert')]);
    assert.equal(a, b);
    assert.deepEqual(plain(a.map(x => x.date)), ['2026-12-21', '2026-12-20']);
    await w.loadTrendDocs('TEAM', 'Rudy Gobert');
    assert.equal(log.length, 2);
    assert.deepEqual(log[0].select.fields.map(f => f.fieldPath), ['seasonType', ...['stats', 'tracking', 'shooting', 'clutch', 'defense'].map(c => c + '.`Rudy Gobert`')]);
    assert.deepEqual([log[1].from[0].collectionId, ...log[1].select.fields.map(f => f.fieldPath)], ['wolves_team_stats', 'seasonType', 'stats', 'tracking', 'shooting', 'clutch', 'defense']);
});

test('走勢視窗的類別：開走勢用到的 source 都在 TREND_CATS（漏了就會顯示沒有快照）', () => {
    const dir = path.join(__dirname, '..', '..', 'components'), w = load();
    const app = fs.readFileSync(path.join(dir, 'App.js'), 'utf8');
    const used = [...app.matchAll(/source="([a-z]+)"/g)].map(m => m[1]);
    assert.ok(used.length);
    for (const s of [...used, 'stats', 'tracking']) assert.ok(w.TREND_CATS.includes(s), s);
});

test('首頁預先讀取：接手一次、之後重新讀；失敗或過久就照常讀；載入後才加的一批也接得到', async () => {
    const log = [], store = { 'x/1': { v: { integerValue: '2' } }, 'x/9': { v: { integerValue: '2' } } };
    const batch = (id, t = Date.now()) => ({ paths: [`x/${id}`], p: Promise.resolve([found(`x/${id}`, { v: { integerValue: '1' } })]), t });
    const early = [batch(1)];
    const w = load({ fetch: server(store, log), earlyDocs: early });
    assert.equal((await get(w, 'x', '1')).data().v, 1);
    assert.equal(log.length, 0);
    assert.equal((await get(w, 'x', '1')).data().v, 2);
    early.push(batch(9));
    assert.equal((await get(w, 'x', '9')).data().v, 1);
    early.push(batch(9, Date.now() - 61000));
    assert.equal((await get(w, 'x', '9')).data().v, 2, '超過 60 秒不可用舊結果');
    const bad = load({ fetch: server(store), earlyDocs: [{ paths: ['x/1'], p: Promise.reject(new Error('x')), t: Date.now() }] });
    assert.equal((await get(bad, 'x', '1')).data().v, 2);
});

// 執行 index.html 的預先讀取腳本；games＝例行賽索引的日期，storage＝localStorage 初值
const runEarly = async (iso, { hash = '', games = null, storage = {}, fail = false } = {}) => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    const src = html.match(/<script id="early-docs">([\s\S]*?)<\/script>/)[1];
    const calls = [], now = new Date(iso).getTime(), keys = Object.keys(storage);
    class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
    const box = { window: {}, location: { hash }, Date: FakeDate,
        localStorage: { length: keys.length, key: (i) => keys[i], getItem: (k) => storage[k] },
        fetch: async (u, o) => {
            const paths = JSON.parse(o.body).documents.map(n => n.slice(NAME.length + 1));
            calls.push({ paths, headers: o.headers });
            if (fail) throw new TypeError('Failed to fetch');
            return res(paths.map(p => (games && p.endsWith('_regular')
                ? found(p, { games: { arrayValue: { values: games.map(d => ({ mapValue: { fields: { date: { stringValue: d } } } })) } } })
                : { missing: `${NAME}/${p}` })));
        } };
    vm.runInNewContext(src, box);
    await new Promise(r => setTimeout(r, 5));
    return { early: box.window.__earlyDocs, calls };
};
const gameDocs = (d) => [`wolves_team_games/${d}`, `wolves_player_games/${d}`];
const NOW = '2026-12-22T17:00:00Z', FRESH = new Date(NOW).getTime() + 1000, OLD = new Date(NOW).getTime() - 1000;

// 腳本自己算賽季（bundle 還沒載入），界線必須與 seasonForDate 相同
test('index.html 預先讀取：賽季與 seasonForDate 一致、只在首頁送出、不帶標頭', async () => {
    const w = load();
    for (const iso of ['2026-10-19T17:00:00Z', '2026-10-20T17:00:00Z', '2026-12-31T17:00:00Z', '2027-01-01T17:00:00Z', '2027-07-15T17:00:00Z', '2099-11-01T17:00:00Z']) {
        const { early, calls } = await runEarly(iso), s = w.seasonForDate(new Date(iso));
        assert.deepEqual(plain(early[0].paths), [`wolves_games_index/${s}_regular`, `wolves_games_index/${s}_preview`, `wolves_games_index/${s}_regular_avail`], iso);
        assert.equal(calls.length, 1, '沒有比賽就不接著讀');
        assert.equal(calls[0].headers, undefined);
    }
    assert.equal((await runEarly(NOW, { hash: '#game=2026-12-18', games: ['2026-12-21'] })).calls.length, 0);
});

test('index.html 預先讀取：索引回來就接著讀最新一場；連不上不出錯、不重送', async () => {
    const { early, calls } = await runEarly(NOW, { games: ['2026-12-18', '2026-12-21', '2026-12-16'] });
    assert.deepEqual(calls.slice(1).map(c => c.paths), [gameDocs('2026-12-21')]);
    assert.equal(calls[1].headers, undefined);
    assert.equal(early.length, 2);
    assert.equal((await runEarly(NOW, { fail: true })).calls.length, 1);
});

// 快取用真的 window.Cache 寫，鍵或格式改了這裡會失敗
test('index.html 預先讀取：已在快取的比賽不讀；上次那場快取過期就和索引同時讀，同一場只讀一次', async () => {
    const at = (e, rows) => {
        const w = load();
        rows.forEach(([ns, k, v]) => w.Cache.set(ns, k, v, 1000));
        return Object.fromEntries(Object.entries(w.localStorage._dump()).map(([k, v]) => [k, v.replace(/^{"e":\d+/, `{"e":${ns(k) === 'home' ? FRESH : e}`)]));
    };
    const ns = (k) => k.split('_')[2];
    const rows = [['home', 'last', '2026-12-18'], ['gc', '2026-12-18', { team: { a: 1 } }]];
    const reads = async (e, games) => (await runEarly(NOW, { games, storage: at(e, rows) })).calls.map(c => c.paths).filter(p => p[0].startsWith('wolves_team'));
    assert.deepEqual(await reads(FRESH, ['2026-12-18']), [], '快取還在：完全不讀');
    assert.deepEqual(await reads(FRESH, ['2026-12-18', '2026-12-21']), [gameDocs('2026-12-21')], '有更新的一場：只讀新的');
    assert.deepEqual(await reads(OLD, ['2026-12-18']), [gameDocs('2026-12-18')], '快取過期、還是同一場：一次');
    assert.deepEqual(await reads(OLD, ['2026-12-18', '2026-12-21']), [gameDocs('2026-12-18'), gameDocs('2026-12-21')]);
});
