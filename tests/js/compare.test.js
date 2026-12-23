// 球員比較頁：用真的 React 把頁面畫成 HTML，確認每個分頁、每個細項類別都有列出數據
// 由來：2026-12-19～23「基本數據」「細項對照」整片空白（.map(row) 把索引當成球員數據），純計算測試都過、測不到畫面
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const load = require('./load_bundle');

const noop = () => {};
// ComparePage 最前面四個 useState 依序是 lu、snaps、games、teamGames：載入結果直接當初值（SSR 不跑 effect）
let initial = [];
const w = load({ React: { ...React, useState: (v) => (initial.length ? [initial.shift(), noop] : React.useState(v)) } });

const S = w.CURRENT_SEASON, KEY = `${S}_regular`;
const allKeys = w.Compare.groups().flatMap(g => g.metrics.map(m => m.key));
// 每個欄位都給值（含各比率的分子分母），兩人、每場略有不同
const gamesOf = (seed) => [1, 2, 3, 4].map(i => {
    const stats = { MIN: 30 + i, FTM: 3, FTA: 4 };
    allKeys.forEach((k, j) => { stats[k] = 5 + ((j + i * seed) % 7); });
    Object.values(w.GameAgg.RATIO_DEFS).forEach(([n, d]) => { stats[n] = 3 + (i % 2) + (seed % 3); stats[d] = 10; });
    return { date: `2026-11-0${i}`, wl: i % 2 ? 'W' : 'L', matchup: 'MIN vs. DEN', stats };
});
const A = 1630183, B = 1630245;
const render = (props) => {
    initial = [
        { [KEY]: { players: { [A]: 'J. McDaniels', [B]: 'A. Dosunmu' }, groups: { 5: [{ ids: [A, B], min: 100 }], 2: [] } } },
        { [KEY]: { player: { base: { 'Jaden McDaniels': { playerId: A }, 'Ayo Dosunmu': { playerId: B } } } } },
        { [`${KEY}_${A}`]: gamesOf(1), [`${KEY}_${B}`]: gamesOf(2) },
        {},
    ];
    return renderToStaticMarkup(React.createElement(w.ComparePage, { a: String(A), b: String(B), type: 'regular', onChange: noop, ...props }));
};
// 沒列出來的指標名稱（全部都在＝空字串）
const missing = (html, ms) => ms.map(m => m.longLabel || m.label).filter(l => !html.includes(`>${l}</span>`)).join('、');

test('重點分頁：「基本數據」列出每一項', () => {
    const html = render({});
    const base = w.Compare.groups().find(g => g.id === 'base').metrics;
    assert.ok(base.length > 5);
    assert.equal(missing(html, base), '');
});

for (const id of ['zones', 'tracking', 'defense']) {
    test(`細項對照「${id}」：每一項都有列`, () => {
        const html = render({ tab: 'detail', g: id });
        const ms = w.Compare.groups().find(g => g.id === id).metrics;
        assert.ok(ms.length > 0);
        assert.equal(missing(html, ms), '');
    });
}
