// 對戰分析（window.Matchup，2026-12-24 改版）：固定近三季、各季平均當基準、本季雙方對照、交手紀錄、雙方主力
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const w = require('./load_bundle')();
const M = w.Matchup;
const plain = o => JSON.parse(JSON.stringify(o));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const g = (season, i, pts, opp = 'LAL', extra = {}) => ({ date: `${season.slice(0, 4)}-12-${String(i + 1).padStart(2, '0')}`, season, type: 'regular', wl: 'W', matchup: `MIN vs. ${opp}`, oppAbbr: opp, stats: { PTS: pts, PLUS_MINUS: 5 }, ...extra });

test('近三季固定是本季＋前兩季，不再看本季打了幾場', () => {
    const all = M.seasonList(), win = M.windowSeasons('recent');
    assert.deepEqual(plain(win.seasons), plain(all.slice(0, 3)));
    assert.equal(win.label, `近三季：${all[2]}～${all[0]}`);
    assert.deepEqual(plain(M.windowSeasons('cur').seasons), [all[0]]);
    assert.deepEqual(plain(M.windowSeasons('2022-23').seasons), ['2022-23']);
});

test('偏離程度和「各季自己的平均」比：兩季水準不同時，不會把球季差異算成對手造成的', () => {
    // 前一季場均 100、後一季場均 120，各 12 場上下擺動；對 DEN 只在後一季打 4 場，表現就是後一季平均
    const wob = i => (i % 2 ? 4 : -4);
    const a = Array.from({ length: 12 }, (_, i) => g('2024-25', i, 100 + wob(i)));
    const b = Array.from({ length: 12 }, (_, i) => g('2025-26', i, 120 + wob(i), i < 4 ? 'DEN' : 'LAL'));
    const base = M.baseline([...a, ...b], 'PTS'), dev = M.deviation(base, b.slice(0, 4), { key: 'PTS' });
    near(base.value, 110); near(dev.base, 120); near(dev.value, 120);
    assert.equal(dev.diff, 0); near(dev.z, 0);
    // 跨兩季的子集：基準依場數加權（1 場 100、3 場 120 → 115）
    near(M.deviation(base, [a[0], ...b.slice(0, 3)], { key: 'PTS' }).base, 115);
});

test('某季場次太少（不到 seasonBaseMin）時改用整個範圍的平均，不拿一兩場當基準', () => {
    const a = Array.from({ length: 12 }, (_, i) => g('2025-26', i, 100 + (i % 2)));
    const one = g('2026-27', 0, 140, 'DEN'), base = M.baseline([...a, one], 'PTS');
    near(base.means['2026-27'], base.value);
    assert.ok(M.deviation(base, [one], { key: 'PTS' }).diff > 30);
});

test('跳投出手數、傳球數在對戰頁不分好壞', () => {
    const ms = M.flatMetrics(M.groupDefs('TEAM'));
    for (const k of ['CATCH_SHOOT_FGA', 'PULL_UP_FGA', 'PASSES_MADE']) assert.equal(ms.find(m => m.key === k).neutral, true, k);
    assert.equal(ms.find(m => m.key === 'FG_PCT').neutral, false);
});

const team = (v, r, off, def) => ({ v, r, pt: { off, def } });
const DOC = { statsAsOf: '2026-12-23', teams: {
    MIN: team({ OFF_RATING: 115, DEF_RATING: 108, RA_FGA: 30, RA_FG_PCT: 64, RA_OPP_FG_PCT: 60, C3_FGA: 3, C3_FG_PCT: 40, C3_OPP_FG_PCT: 36 },
        { OFF_RATING: 11, DEF_RATING: 3, RA_FG_PCT: 23, RA_OPP_FG_PCT: 2, C3_FG_PCT: 1, C3_OPP_FG_PCT: 10 }, { Transition: [1.16, 5, 19.4], Postup: [0.65, 1, 1.4] }, { Transition: [1.0, 3], Postup: [1.1, 27] }),
    DEN: team({ OFF_RATING: 115.6, DEF_RATING: 114.5, RA_FGA: 23, RA_FG_PCT: 70, RA_OPP_FG_PCT: 68, C3_FGA: 9, C3_FG_PCT: 36, C3_OPP_FG_PCT: 39 },
        { OFF_RATING: 9, DEF_RATING: 15, RA_FG_PCT: 1, RA_OPP_FG_PCT: 26, C3_FG_PCT: 18, C3_OPP_FG_PCT: 30 }, { Transition: [1.05, 25, 15.4], Postup: [1.1, 7, 9] }, { Transition: [1.15, 26], Postup: [0.9, 29] }),
} };

test('本季對照：名次差 ≥ edgeRank 才算占優；出手或回合太少的不算', () => {
    const rows = M.compareRows(DOC, 'MIN', 'DEN'), of = k => rows.find(r => r.key === k);
    assert.equal(of('RATING').edge, 0);        // 15 − 11 = 4
    assert.equal(of('Transition').edge, 1);    // 26 − 5 = 21 → 進攻方占優
    assert.equal(of('C3').gap, 29); assert.equal(of('C3').edge, 0);         // 場均只出手 3 次
    assert.equal(of('Postup').gap, 28); assert.equal(of('Postup').edge, 0); // 只占 1.4% 回合
    assert.equal(of('Handoff').gap, null);     // 沒資料不會壞
    const keys = M.compareKeys(DOC, 'DEN');
    assert.deepEqual(plain(keys.map(r => [r.off, r.key, r.win])), [['DEN', 'Transition', 'MIN'], ['MIN', 'Transition', 'MIN'], ['DEN', 'Postup', 'DEN']]);
    assert.deepEqual(plain(M.compareRows(DOC, 'MIN', 'XXX')), []);
});

const player = (tricode, personId, name, MIN, pts) => ({ tricode, personId, name, stats: { MIN, PTS: pts, REB: 4, AST: 2 }, comment: '' });
const teamsOf = (a, b) => [{ tricode: 'MIN', periods: a.map(pts => ({ pts })) }, { tricode: 'DEN', periods: b.map(pts => ({ pts })) }];
const AVG = {
    '2024-25': { players: { 1: { n: 'Nikola Star', t: 'DEN', m: 36, p: 28, r: 12, a: 10 }, 9: { n: 'Old Wolf', t: 'MIN', m: 25, p: 10, r: 4, a: 2 } } },
    '2025-26': { players: { 1: { n: 'Nikola Star', t: 'DEN', m: 35, p: 24, r: 12, a: 10 }, 2: { n: 'Bench Guy', t: 'DEN', m: 15, p: 5, r: 2, a: 1 }, 5: { n: 'Main Wolf', t: 'MIN', m: 30, p: 20, r: 5, a: 3 }, 9: { n: 'Old Wolf', t: 'MIN', m: 25, p: 14, r: 4, a: 2 } } },
    '2026-27': { players: { 1: { n: 'Nikola Star', t: 'DEN', m: 35, p: 23, r: 10, a: 9 }, 3: { n: 'New Guy', t: 'DEN', m: 37, p: 12, r: 3, a: 3 }, 4: { n: 'Deep Bench', t: 'DEN', m: 4, p: 1, r: 1, a: 0 }, 5: { n: 'Main Wolf', t: 'MIN', m: 31, p: 21, r: 5, a: 3 }, 9: { n: 'Old Wolf', t: 'LAL', m: 20, p: 8, r: 3, a: 2 } } },
};
const OPP = [g('2024-25', 0, 110, 'DEN'), ...[1, 2, 3].map(i => g('2025-26', i, 110, 'DEN'))].map(x => ({ ...x, stats: { ...x.stats, OPP_PTS: 105 } }));
const wolf = (id, MIN, PTS) => ({ playerId: id, MIN, PTS, REB: 4, AST: 2 });
const DOCS = Object.fromEntries(OPP.map((x, i) => [x.date, {
    team: { box: i === 0 ? null : { teams: teamsOf([30, 20, 30, 30], [25, 25, 25, 30]), players: [player('DEN', 1, 'Nikola Star', '38:30', 30), player('DEN', 2, 'Bench Guy', '0:00', 0)],
        inactives: [{ tricode: 'MIN', personId: 5, name: 'Main Wolf' }, { tricode: 'DEN', personId: 2, name: 'Bench Guy' }] } },
    player: { players: { 'Old Wolf': wolf(9, 30, 12) } },
}]));

test('交手紀錄：新到舊；缺陣只算主力；沒有 box 的場次回 null 而不是 0 人', () => {
    const rows = M.gameRows(OPP, DOCS, AVG);
    assert.equal(rows[0].date, '2025-12-04'); assert.equal(rows[3].date, '2024-12-01');
    assert.deepEqual(plain(rows[0].outMe.map(p => p.n)), ['Main Wolf']);
    assert.deepEqual(plain(rows[0].outOp), []);          // 場均 15 分鐘，不到對手主力門檻 20
    assert.equal(rows[3].q, null); assert.equal(rows[3].outMe, null);
    const q = M.quarterDiffs(rows);
    assert.deepEqual(plain(q), { n: 3, avg: [5, -5, 5, 0] });
    assert.equal(M.quarterDiffs([rows[3]]), null);
});

test('雙方主力：依本季上場時間列現役；沒交手過列本季平均；+/− 的基準依各季場數加權', () => {
    const v = M.peopleView(OPP, DOCS, AVG, 'DEN', AVG['2026-27']);
    assert.deepEqual(plain(v.op.map(p => [p.name, p.vs && p.vs.n])), [['N. Guy', null], ['N. Star', 3]]);   // 4 分鐘的不列、沒上場的不算交手
    assert.equal(v.op[0].season.pts, 12);
    near(v.op[1].vs.pts, 30); near(v.op[1].vs.min, 38.5); near(v.op[1].vs.base.pts, 24);
    // 灰狼：現役在前（沒交手過），已離隊但交手 ≥ 4 場的排後面；(10＋14×3)÷4＝13
    assert.deepEqual(plain(v.me.map(p => [p.name, p.gone])), [['M. Wolf', false], ['O. Wolf', true]]);
    near(v.me[1].vs.base.pts, 13);
});

test('雙方主力：看過去某一季（沒給本季名單）時列實際交手的人；缺那一季場均時基準為 null', () => {
    const v = M.peopleView(OPP, DOCS, AVG, 'DEN', null);
    assert.deepEqual(plain(v.op.map(p => p.name)), ['N. Star']);
    assert.equal(v.me[0].gone, false);
    assert.equal(M.peopleView(OPP, DOCS, { ...AVG, '2024-25': null }, 'DEN', null).me[0].vs.base, null);
});

test('接下來的比賽：只取還沒打、今天以後的，可只看某隊', () => {
    const pv = { games: [{ date: '2026-12-31', opp: 'DEN', status: 1 }, { date: '2026-12-23', opp: 'MIL', status: 3 }, { date: '2026-12-25', opp: 'OKC', status: 1 }] };
    assert.deepEqual(plain(M.upcoming(pv, '2026-12-24').map(x => x.opp)), ['OKC', 'DEN']);
    assert.deepEqual(plain(M.upcoming(pv, '2026-12-24', 'DEN').map(x => x.date)), ['2026-12-31']);
    assert.deepEqual(plain(M.upcoming(null, '2026-12-24')), []);
});
