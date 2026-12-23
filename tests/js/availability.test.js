// 出賽與缺陣（Availability.js）：主力、連缺／歸隊、缺陣人數分段、有他／沒他，以及兩個畫面的文字
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const w = require('./load_bundle')({ React });
const A = w.Avail, plain = (x) => JSON.parse(JSON.stringify(x));

// 1 常規主力、2 缺 2 場後歸隊、3 本季未出賽（上季）、4 非主力、5 主力但第 2 場教練沒排
const doc = {
    players: { 1: { n: 'Ann One', gp: 4, m: 34, p: 25 }, 2: { n: 'Bob Two', gp: 2, m: 28, p: 14 }, 3: { n: 'Cal Three', gp: 0, m: 30, p: 12.2, ref: true },
        4: { n: 'Dan Four', gp: 1, m: 6, p: 2 }, 5: { n: 'Eve Five', gp: 3, m: 15, p: 5 }, 6: { n: 'Fay Six', gp: 0 } },
    games: [
        { date: '2026-11-01', on: [1, 2, 5], out: [3], dnp: [4] },
        { date: '2026-11-02', on: [1], out: [2, 3, 4, 6], dnp: [5] },
        { date: '2026-11-03', on: [1, 5], out: [2, 3], dnp: [] },
        { date: '2026-11-04', on: [1, 2, 4, 5], out: [3], dnp: [] },
    ],
};
const game = (date, wl, pts, opp) => ({ date, wl, matchup: 'MIN vs. DEN', stats: { PTS: pts }, opp: { PTS: opp } });
const team = [game('2026-11-01', 'W', 110, 100), game('2026-11-02', 'L', 90, 100), game('2026-11-03', 'W', 105, 101), game('2026-11-04', 'W', 120, 110)];

test('主力＝場均 12 分鐘以上，依分鐘排序；沒有場均的不算', () => {
    assert.deepEqual(plain(A.mains(doc).map(m => m.id)), [1, 3, 2, 5]);
});

test('單場：連缺以那場為準、本季未出賽、歸隊要缺 2 場以上、非主力只算人數', () => {
    const v2 = A.gameView(doc, '2026-11-03');
    assert.deepEqual(plain(v2.main.map(m => [m.id, m.streak, m.never])), [[3, 3, true], [2, 2, false]]);
    assert.equal(v2.more, 0);
    assert.equal(A.gameView(doc, '2026-11-02').more, 2);
    assert.deepEqual(plain(A.gameView(doc, '2026-11-04').back.map(m => [m.id, m.missed])), [[2, 2]]);
    assert.equal(A.gameView(doc, '2026-12-31'), null);
    assert.equal(A.gameView(null, '2026-11-01'), null);
});

test('缺陣人數分段：連續、不重疊、涵蓋全部；本季 30 場＝1–2／3／4 以上', () => {
    const season = [1, 1, 1, 1, 2, 2, 3, 3, 3, 3, 2, 2, 2, 3, 4, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 4, 5, 4, 4];
    assert.deepEqual(plain(A.buckets(season).map(b => [b.label, b.n])), [['缺 1–2 人', 9], ['缺 3 人', 9], ['缺 4 人以上', 12]]);
    assert.deepEqual(plain(A.buckets([0, 0, 2]).map(b => b.label)), ['主力到齊', '缺 2 人']);
    assert.deepEqual(plain(A.buckets([])), []);
    for (const c of [[0, 1, 2, 3], [0, 0, 0, 1, 2, 5, 7], [1, 2, 3]]) assert.equal(A.buckets(c).reduce((t, b) => t + b.n, 0), c.length);
});

test('有他／沒他：教練沒排上場兩邊都不算；沒有進階數據改用場均分差；沒有名單的場次不列', () => {
    const a = A.build(doc, [...team, game('2026-11-09', 'L', 80, 120)]);
    assert.equal(a.games.length, 4);
    assert.equal(a.useNet, false);
    const by = Object.fromEntries(a.players.map(m => [m.id, m]));
    assert.deepEqual(plain([by[2].with, by[2].without]), [{ n: 2, w: 2, l: 0, v: 10 }, { n: 2, w: 1, l: 1, v: -3 }]);
    assert.deepEqual(plain([by[5].with.n, by[5].without.n, by[5].out]), [3, 0, 0]);
    assert.deepEqual(plain(a.counts), [1, 2, 2, 1]);
    assert.equal(A.build(doc, []), null);
    assert.equal(A.build(null, team), null);
});

test('單場頁：名單文件還沒到也先列名字，不分主力；沒有 box 不顯示；不寫「傷停」', () => {
    const P = (id, name, tri, min, comment) => ({ personId: id, name, tricode: tri, comment, stats: min ? { MIN: min } : {} });
    const box = { players: [P(1, 'Ann One', 'MIN', '30:00'), P(2, 'Bob Two', 'MIN', null, 'DND - Injury/Illness'), P(5, 'Eve Five', 'MIN', null, "DNP - Coach's Decision")],
        inactives: [{ personId: 91, name: 'Zed Opp', tricode: 'PHX' }] };
    const html = renderToStaticMarkup(React.createElement(w.GameAbsence, { box, date: '2026-11-02', season: '2026-27', type: 'regular', oppAbbr: 'PHX' }));
    assert.match(html, /B\. Two/); assert.match(html, /Z\. Opp/);
    assert.doesNotMatch(html, /E\. Five|主力|傷停/);
    assert.equal(renderToStaticMarkup(React.createElement(w.GameAbsence, { box: null, date: '2026-11-02', season: '2022-23', type: 'regular', oppAbbr: 'PHX' })), '');
});
