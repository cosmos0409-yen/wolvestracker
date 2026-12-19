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
