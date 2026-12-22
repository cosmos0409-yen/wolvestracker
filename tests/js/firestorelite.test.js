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

test('首頁預先讀取：接手一次、之後重新讀；失敗就照常讀', async () => {
    const log = [], store = { 'x/1': { v: { integerValue: '2' } } };
    const w = load({ fetch: server(store, log), earlyDocs: { paths: ['x/1'], p: Promise.resolve([found('x/1', { v: { integerValue: '1' } })]) } });
    assert.equal((await get(w, 'x', '1')).data().v, 1);
    assert.equal(log.length, 0);
    assert.equal((await get(w, 'x', '1')).data().v, 2);
    const bad = load({ fetch: server(store), earlyDocs: { paths: ['x/1'], p: Promise.reject(new Error('x')) } });
    assert.equal((await get(bad, 'x', '1')).data().v, 2);
});

// index.html 的預先讀取腳本自己算賽季（bundle 還沒載入），界線必須與 seasonForDate 相同
test('index.html 預先讀取：賽季與 seasonForDate 一致、只在首頁送出、不帶標頭', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    const src = html.match(/<script id="early-docs">([\s\S]*?)<\/script>/)[1];
    const w = load();
    const run = (iso, hash = '') => {
        const calls = [], now = new Date(iso).getTime();
        class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
        const box = { window: {}, location: { hash }, Date: FakeDate, fetch: async (u, o) => { calls.push(o); return res([]); } };
        vm.runInNewContext(src, box);
        return { early: box.window.__earlyDocs, calls };
    };
    for (const iso of ['2026-10-19T17:00:00Z', '2026-10-20T17:00:00Z', '2026-12-31T17:00:00Z', '2027-01-01T17:00:00Z', '2027-07-15T17:00:00Z', '2099-11-01T17:00:00Z']) {
        const { early, calls } = run(iso), s = w.seasonForDate(new Date(iso));
        assert.deepEqual(plain(early.paths), [`wolves_games_index/${s}_regular`, `wolves_games_index/${s}_preview`], iso);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].headers, undefined);
    }
    assert.equal(run('2026-12-22T17:00:00Z', '#game=2026-12-18').calls.length, 0);
});
