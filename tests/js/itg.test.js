// Inside the Game 純計算 window.ITG：比率、組合清單與策略拆解、球員兩種角色合計、最佳搭檔（門檻、排序、補「最常」）
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load_bundle');
const w = load();
const I = w.ITG;
const J = (x) => JSON.parse(JSON.stringify(x));   // 沙盒的陣列是另一個 realm，deepStrictEqual 比原型會失敗

// 擋拆組合（只存次數、0 不存）：1 持球 × 2 掩護最多
const P = (a, b, cov, n, extra = {}) => ({ a, b, cov, GP: 10, POSS: n, PTS: Math.round(n * 1.1), BALL_SCREENS: n, ...extra });
const DOC = {
    players: { 1: 'L. Ball', 2: 'R. Gobert', 3: 'J. Kuminga' },
    pairs: {
        off: [
            P(1, 2, 'All', 300, { SC_ROLL: 240, SC_DEF_DROP: 180, SC_DEF_SWITCH: 70, SCREENS_REJECTED: 18 }),
            P(1, 2, 'Drop', 180, { PTS: 170 }), P(1, 2, 'Switch', 70, { PTS: 90 }), P(1, 2, 'Blitz', 10, { PTS: 16 }),
            P(1, 3, 'All', 50, { PTS: 70, SC_ROLL: 20, SC_DEF_SWITCH: 30 }), P(1, 3, 'Switch', 30),
            P(3, 1, 'All', 45, { PTS: 40 }),
            P(3, 2, 'All', 12, { GP: 14 }),
        ],
        def: [P(2, 3, 'All', 80, { SC_DEF_DROP: 60 })],
    },
    bsTeam: {
        off: { MIN: { GP: 10, POSS: 500, PTS: 560, BALL_SCREENS: 700, SC_ROLL: 350, PTS_PER_POSS: 1.12 },
               ATL: { GP: 10, POSS: 400, PTS: 400, BALL_SCREENS: 600, SC_ROLL: 150, PTS_PER_POSS: 1.0 } },
    },
};

test('比率：每回合得分與占比，缺值當 0、分母 0 回 null', () => {
    assert.equal(I.ppp({ POSS: 10, PTS: 12 }), 1.2);
    assert.equal(I.ppp({ PTS: 3 }), null);
    assert.equal(I.share({ BALL_SCREENS: 4, SC_ROLL: 1 }, 'SC_ROLL'), 0.25);
    assert.equal(I.share({ BALL_SCREENS: 4 }, 'SC_POP'), 0);
});

test('組合清單：只列 All、門檻、依次數排序；指定策略時附那一列與占比', () => {
    const all = I.pairRows(DOC, 'off', { min: 30 });
    assert.deepEqual(J(all.map(r => r.key)), ['1-2', '1-3', '3-1']);
    const sw = I.pairRows(DOC, 'off', { cov: 'Switch', min: 30 });
    assert.equal(sw[0].covRow.BALL_SCREENS, 70);
    assert.ok(Math.abs(sw[0].covShare - 70 / 300) < 1e-9);
    assert.equal(sw[2].covRow, null);           // 3-1 沒有換防那列
    assert.equal(sw[2].covShare, 0);
});

test('策略拆解：依次數排序、占比以 All 為分母、0 次不列', () => {
    const b = I.breakdown(DOC, 'off', 1, 2);
    assert.deepEqual(J(b.map(x => x.label)), ['沉退', '換防', '夾擊']);
    assert.ok(Math.abs(b[0].share - 0.6) < 1e-9);
    assert.ok(Math.abs(b[2].ppp - 1.6) < 1e-9);
});

test('最常用的防守策略不算「其他」', () => {
    assert.equal(I.topCoverage(DOC.pairs.off[0]).label, '沉退');
});

test('球員合計：持球者／掩護者兩種角色、場數取兩種角色出現過的最多場、最常搭配的隊友', () => {
    const h = I.playerAgg(DOC, 'off', 'A', 1);
    assert.equal(h.BALL_SCREENS, 350);
    assert.equal(h.gp, 10);
    assert.deepEqual(J(h.mates.map(m => m.id)), [2, 3]);
    const s = I.playerAgg(DOC, 'off', 'B', 2);
    assert.equal(s.BALL_SCREENS, 312);
    assert.equal(s.gp, 14);                       // 3-2 那列 14 場
});

test('最佳搭檔．擋拆：門檻、依每回合得分、兩種角色都算、補「最常」', () => {
    const b = I.bestScreens(DOC, 1);
    // 1 持球：1-2（300 次 1.1）、1-3（50 次 1.4）；1 掩護：3-1（45 次 0.89）→ 都 ≥ 40
    assert.deepEqual(J(b.map(o => [o.mate, o.role])), [[3, 'handler'], [2, 'handler'], [3, 'screener']]);
    assert.ok(!b.some(o => o.most), '最常的已在前 3，不重複補');
    const g = I.bestScreens(DOC, 2);   // 2 只當掩護者：1-2（300）、3-2（12 次，未達門檻）
    assert.deepEqual(J(g.map(o => o.mate)), [1]);
});

test('最佳搭檔．二人組合：同場分鐘門檻、依淨效率、補上一起最多的那位', () => {
    const lu = { groups: { 2: [
        { ids: [1, 2], min: 500, net: 3 }, { ids: [1, 3], min: 200, net: 12 }, { ids: [1, 4], min: 160, net: 8 },
        { ids: [1, 5], min: 150, net: 5 }, { ids: [1, 6], min: 600, net: -2 }, { ids: [1, 7], min: 40, net: 30 },
    ] } };
    const d = I.bestDuos(lu, 1);
    assert.deepEqual(J(d.map(x => x.mate)), [3, 4, 5, 6]);
    assert.ok(d[3].most && !d[0].most);
    assert.ok(!d.some(x => x.mate === 7), '未達分鐘門檻的高淨效率不列');
});

test('聯盟平均與全隊列', () => {
    assert.equal(I.teamRow(DOC, 'off').PTS_PER_POSS, 1.12);
    assert.ok(Math.abs(I.leagueAvg(DOC, 'off', I.ppp) - (1.12 + 1.0) / 2) < 1e-9);
    assert.equal(I.leagueSum(DOC, 'off').BALL_SCREENS, 1300);
    assert.equal(I.leagueSum(DOC, 'off').PTS_PER_POSS, undefined);
    assert.equal(I.nameOf(DOC, 2), 'R. Gobert');
});

// ── 持球分數（2026-12-19 Phase 5）──
const H = (pid, date, score, extra = {}) => ({ PLAYER_ID: pid, GAME_ID: 'G' + date, date, HANDLE_SCORE: score, PERIOD: 1, START_GAME_CLOCK: '10:00', END_GAME_CLOCK: '9:52', ...extra });
const HDOC = { handle: { n: 9, games: 4, mine: [
    H(1, '2026-12-16', 65, { PERIOD: 3, START_GAME_CLOCK: '5:25', END_GAME_CLOCK: '5:20', THROUGH_LEGS_COUNT: 1 }),
    H(1, '2026-12-16', 70, { PERIOD: 1, START_GAME_CLOCK: '8:57', HAND_SWITCH_COUNT: 2, DEFENDER_ON_GROUND: true }),
    H(2, '2026-12-16', 61, { PERIOD: 1, START_GAME_CLOCK: '10:40' }),
    H(1, '2026-11-01', 75), H(3, '2026-11-01', 62), H(3, '2026-11-02', 63),
] } };

test('時鐘換秒、片段秒數不為負', () => {
    assert.equal(I.clockSec('10:16'), 616);
    assert.equal(I.clockSec('33.2'), 33.2);
    assert.equal(I.segSeconds({ START_GAME_CLOCK: '33.2', END_GAME_CLOCK: '21.8' }), 11);
    assert.equal(I.segSeconds({ START_GAME_CLOCK: '1:00', END_GAME_CLOCK: '1:05' }), 0);
});

test('單場片段：只取那天、依節次與比賽時間先後', () => {
    const g = I.gameHandles(HDOC, '2026-12-16');
    assert.deepEqual(J(g.map(x => x.HANDLE_SCORE)), [61, 70, 65]);
    assert.deepEqual(J(I.gameHandles(HDOC, '2026-12-01')), []);
    assert.deepEqual(J(I.gameHandles(null, '2026-12-16')), []);
});

test('球員整季持球：段數、隊內名次（同段數同名次）、最高平均、招式合計、前幾段', () => {
    const p = I.playerHandles(HDOC, 1, 2);
    assert.equal(p.n, 3); assert.equal(p.teamN, 6); assert.equal(p.rank, 1); assert.equal(p.games, 2);
    assert.equal(p.best, 75); assert.equal(p.avg, 70);
    assert.deepEqual(J(p.moves.map(m => m.n)), [1, 0, 0, 2, 1]);
    assert.deepEqual(J(p.top.map(x => x.HANDLE_SCORE)), [75, 70]);
    assert.equal(I.playerHandles(HDOC, 3).rank, 2);
    assert.equal(I.playerHandles(HDOC, 2).rank, 3);
    assert.equal(I.playerHandles(HDOC, 99), null);
});

// ── 區域聯防與對手防擋拆 ──
test('30 隊名次：由大到小或由小到大、同值同名次、缺值回 null', () => {
    const T = { MIN: { a: 0.05 }, LAL: { a: 0.09 }, MIA: { a: 0.09 }, DEN: { a: 0.01 } };
    assert.deepEqual(J(I.tableRank(T, 'MIN', 'a')), { rank: 3, n: 4 });
    assert.deepEqual(J(I.tableRank(T, 'LAL', 'a')), { rank: 1, n: 4 });
    assert.deepEqual(J(I.tableRank(T, 'MIN', 'a', false)), { rank: 2, n: 4 });
    assert.equal(I.tableRank(T, 'BOS', 'a'), null);
});

test('zone 比較列的好壞方向：防守端反過來、不分好壞維持 null', () => {
    const ppp = I.ZONE_ROWS.find(r => r.z === 'PTS_PER_POSS_ZONE'), tov = I.ZONE_ROWS.find(r => r.z === 'PCT_TOV_ZONE');
    const f3 = I.ZONE_ROWS.find(r => r.z === 'PCT_FGA_3PT_ZONE');
    assert.equal(I.zoneLowerBetter(ppp, 'off'), false); assert.equal(I.zoneLowerBetter(ppp, 'def'), true);
    assert.equal(I.zoneLowerBetter(tov, 'off'), true); assert.equal(I.zoneLowerBetter(tov, 'def'), false);
    assert.equal(I.zoneLowerBetter(f3, 'def'), null);
});

test('對手防擋拆：占比以擋拆次數為分母、和 30 隊平均比、不列「其他」', () => {
    const doc = { bsTeam: { def: {
        LAL: { BALL_SCREENS: 100, SC_DEF_DROP: 40, SC_DEF_SWITCH: 50, SC_DEF_OTHER: 10 },
        MIN: { BALL_SCREENS: 100, SC_DEF_DROP: 60, SC_DEF_SWITCH: 10 },
    } } };
    const c = I.coverageVsLeague(doc, 'LAL');
    assert.ok(!c.some(x => x.key === 'Other'));
    const drop = c.find(x => x.key === 'Drop'), sw = c.find(x => x.key === 'Switch');
    assert.equal(drop.share, 0.4); assert.equal(drop.avg, 0.5); assert.ok(Math.abs(drop.diff + 0.1) < 1e-9);
    assert.ok(Math.abs(sw.diff - 0.2) < 1e-9);
    assert.equal(I.coverageVsLeague(doc, 'BOS'), null);
});

// ── 賽後 Blueprint（2026-12-19 Phase 6）──
const S = (s, tm, m, xfg, extra = {}) => ({ s, tm, m, xfg, t3: false, p: 1, gc: '10:00', ...extra });
const BPDOC = { players: { 1: { n: 'L. Ball', tm: 'MIN' }, 2: { n: 'L. Doncic', tm: 'LAL' } }, shots: [
    S(1, 'MIN', true, 0.6, { cd: 36 }), S(1, 'MIN', false, 0.4, { cd: 24, t3: true }), S(1, 'MIN', true, 0.2, { t3: true }),
    S(3, 'MIN', false, 0.5), S(2, 'LAL', true, 0.3), S(2, 'LAL', true, 0.5, { xfg: null }),
] };

test('Blueprint 彙總：預期進球、超出預期、缺 xfg 的球不算', () => {
    const a = I.bpAgg(I.bpShots(BPDOC, 'MIN'));
    assert.equal(a.n, 4); assert.equal(a.m, 2); assert.ok(Math.abs(a.e - 1.7) < 1e-9);
    assert.ok(Math.abs(a.diff - (2 - 1.7) / 4) < 1e-9);
    assert.equal(I.bpAgg(I.bpShots(BPDOC, 'LAL')).n, 1);
    assert.equal(I.bpAgg([]).xfg, null);
    const t = I.bpTeam(BPDOC, 'MIN');
    assert.equal(t.three.n, 2); assert.equal(t.two.n, 2);
});

test('Blueprint 球員列與最難進球：依出手排序、防守距離換呎、只挑進球', () => {
    const rows = I.bpPlayers(BPDOC, 'MIN');
    assert.deepEqual(J(rows.map(r => [r.id, r.n])), [[1, 3], [3, 1]]);
    assert.equal(rows[0].dist, 2.5);            // (36 + 24) / 2 吋 ÷ 12
    assert.equal(rows[1].dist, null);
    assert.deepEqual(J(I.bpHardest(BPDOC, 'MIN').map(s => s.xfg)), [0.2, 0.6]);
    assert.equal(I.bpName(BPDOC, 2), 'L. Doncic'); assert.equal(I.bpName(BPDOC, 9), '9');
});

test('topHandles：取分數最高的幾段，維持比賽時間順序', () => {
    const list = [60.3, 74.8, 64.6, 60.7, 63.1].map(v => ({ HANDLE_SCORE: v }));
    assert.deepEqual(J(I.topHandles(list, 2)).map(x => x.HANDLE_SCORE), [74.8, 64.6]);
    assert.equal(I.topHandles(list.slice(0, 1), 2).length, 1);
    assert.equal(list[0].HANDLE_SCORE, 60.3);
});
