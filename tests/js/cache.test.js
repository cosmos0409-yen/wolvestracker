// window.Cache（components/cache.js）：讀寫、到期、換版、開站清理、存滿時刪最舊、偏好與引用籃不受影響
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load_bundle');

const now = Date.now();
const entry = (v, e = 0, t = now) => JSON.stringify({ e, t, v });

test('讀寫與到期', async () => {
    const w = load();
    assert.equal(w.Cache.set('gc', '2026-11-17', { a: 1 }, w.Cache.DAY), true);
    assert.deepEqual({ ...w.Cache.get('gc', '2026-11-17') }, { a: 1 });
    assert.equal(w.Cache.get('gc', 'none'), undefined);
    w.Cache.set('pv', 'x', 1, 1);   // 1 毫秒後到期
    await new Promise(r => setTimeout(r, 5));
    assert.equal(w.Cache.get('pv', 'x'), undefined);
    assert.equal(w.localStorage.getItem(`wt_c_pv_${w.CACHE_NS.pv.ver}_x`), null, '讀到過期的要順手刪掉');
});

test('開站清理：舊格式、版本不對、過期、未知命名空間都刪；有效快取、偏好、引用籃保留', () => {
    const w = load({
        storage: {
            'wt_gc_v7_2026-11-17': '{}', 'wt_game_v4_x': '{}', 'wt_history_v6_x': '{}', 'wt_games_index_v3_x': '{}',
            'wt_pv_v1_x': '{}', 'wt_lu_v1_x': '{}', 'wt_pref_selectedSeasonKey': '"current"',
            'wt_c_gc_0_old': entry(1), 'wt_c_pv_1_expired': entry(1, now - 1000), 'wt_c_zz_1_unknown': entry(1),
            'wt_c_lu_1_keep': entry({ ok: 1 }, now + 86400000),
            'wt_pref_viewMode': '"TEAM"', 'wt_quote_v1': '[]', 'wt_radar_axes_TEAM': '["PTS"]', 'other_site_key': 'x',
        },
    });
    assert.deepEqual(Object.keys(w.localStorage._dump()).sort(),
        ['other_site_key', 'wt_c_lu_1_keep', 'wt_pref_viewMode', 'wt_quote_v1', 'wt_radar_axes_TEAM']);
});

test('存滿：刪最舊的快取再寫入成功，不動偏好與引用籃', () => {
    const big = 'x'.repeat(2000);
    const storage = { 'wt_quote_v1': '[]', 'wt_pref_viewMode': '"TEAM"' };
    const V = load().CACHE_NS.gc.ver;   // 版號會隨後端補欄位換版，鍵名不寫死
    for (let i = 0; i < 8; i++) storage[`wt_c_gc_${V}_old${i}`] = entry(big, 0, 1000 + i);   // 越小越舊
    const w = load({ storage, quotaChars: 8 * 2100 + 200 });
    assert.equal(w.Cache.set('gc', 'new', big, w.Cache.DAY), true);
    const keys = Object.keys(w.localStorage._dump());
    assert.ok(!keys.includes(`wt_c_gc_${V}_old0`) && !keys.includes(`wt_c_gc_${V}_old1`), '最舊的先刪');
    assert.ok(keys.includes(`wt_c_gc_${V}_old7`), '較新的保留');
    assert.ok(keys.includes('wt_quote_v1') && keys.includes('wt_pref_viewMode'));
    assert.equal(w.Cache.get('gc', 'new'), big);
});

test('localStorage 不能用時不丟例外（私密模式）', () => {
    const w = load();
    Object.defineProperty(w, 'localStorage', { get() { throw new Error('denied'); } });
    assert.equal(w.Cache.get('gc', 'x'), undefined);
    assert.equal(w.Cache.set('gc', 'x', 1, 1000), false);
    assert.equal(w.Cache.purge(), 0);
});

test('loadSeasonGames：並發去重＋歷史賽季寫入 Cache gb，重載後不重打 Firestore', async () => {
    const w = load();
    let calls = 0;
    w.db = {};
    w.firebaseModules = {
        doc: (_db, coll, id) => `${coll}/${id}`,
        getDoc: async () => {
            calls++;
            await new Promise(r => setTimeout(r, 10));
            return { exists: () => true, data: () => ({ games: [{ date: '2024-11-01', wl: 'W', stats: { PTS: 110 } }] }) };
        },
    };
    const [a, b] = await Promise.all([
        w.loadSeasonGames('2024-25', 'regular', 'TEAM'),
        w.loadSeasonGames('2024-25', 'regular', 'TEAM'),
    ]);
    assert.equal(calls, 1, '並發請求應共用同一個 in-flight Promise');
    assert.equal(a.games.length, 1);
    assert.equal(b.games[0].stats.PTS, 110);
    // 清掉記憶體快取模擬重新整理頁面 → 應直接命中 localStorage Cache gb，不再呼叫 getDoc
    w.__gamesBundle = {};
    const c = await w.loadSeasonGames('2024-25', 'regular', 'TEAM');
    assert.equal(calls, 1, '歷史 bundle 應命中 localStorage 快取');
    assert.equal(c.games[0].stats.PTS, 110);
});

test('loadSeasonGames：讀取失敗往上拋（不可當成沒有資料）、不留快取，重試會重讀；文件不存在才是空陣列', async () => {
    const w = load();
    let calls = 0, mode = 'down';
    w.db = {};
    w.firebaseModules = {
        doc: (_db, coll, id) => `${coll}/${id}`,
        getDoc: async () => {
            calls++;
            if (mode === 'down') throw Object.assign(new Error('offline'), { code: 'unavailable' });
            return mode === 'none' ? { exists: () => false } : { exists: () => true, data: () => ({ games: [{ date: '2024-11-01', wl: 'W', stats: { PTS: 110 } }] }) };
        },
    };
    await assert.rejects(w.loadSeasonGames('2024-25', 'regular', 'TEAM'), e => e.code === 'unavailable');
    await assert.rejects(w.loadSeasonGames('2024-25', 'regular', 'TEAM'));
    assert.equal(calls, 2, '失敗不留快取');
    mode = 'ok';
    assert.equal((await w.loadSeasonGames('2024-25', 'regular', 'TEAM')).games.length, 1);
    mode = 'none';
    assert.equal((await w.loadSeasonGames('2023-24', 'playoffs', 'TEAM')).games.length, 0);
});
