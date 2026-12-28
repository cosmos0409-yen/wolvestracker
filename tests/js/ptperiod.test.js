// 全隊 Playtype 跟著期間（PlaytypePeriod.js）：場次組加總、缺場次說明、和全季比較、畫面
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const w = require('./load_bundle')({ React });
const P = w.PtPeriod, plain = (x) => JSON.parse(JSON.stringify(x));

const blocks = [
    { d: ['2026-10-21', '2026-10-23'], off: { Spotup: [50, 55, 20, 48], Isolation: [10, 9, 4, 9] }, def: { Spotup: [40, 30, 12, 38] } },
    { d: ['2026-10-25'], off: { Spotup: [20, 30, 11, 19], Isolation: [2, 4, 2, 2], Cut: [-1, -2, -1, -1] }, def: { Spotup: [20, 24, 9, 19] } },
    { d: ['2026-10-28'], off: { Spotup: [30, 30, 12, 28] }, def: { Spotup: [30, 36, 14, 29] } },
];
const S = (...d) => new Set(d);
const stats = [
    { side: 'offensive', playType: 'Spotup', poss: 25, possTotal: 100, ppp: 1.15, percentile: 75, freq: 80 },
    { side: 'offensive', playType: 'Isolation', poss: 3, possTotal: 12, ppp: 1.08, percentile: 50, freq: 9.6 },
    { side: 'defensive', playType: 'Spotup', poss: 22.5, possTotal: 90, ppp: 1, percentile: 40, freq: 60 },
];

test('整組都在期間內才加總；只有一半在期間內的算拆不開；沒有場次組的算還沒更新', () => {
    const all = P.sum(blocks, S('2026-10-21', '2026-10-23', '2026-10-25', '2026-10-28', '2026-10-30'));
    assert.deepEqual([all.n, all.got, all.split, all.pending], [5, 4, 0, 1]);
    assert.deepEqual(plain(all.off.Spotup), [100, 115, 43, 95]);
    const half = P.sum(blocks, S('2026-10-23', '2026-10-25'));
    assert.deepEqual([half.got, half.split, half.pending], [1, 1, 0]);
    assert.deepEqual(plain(half.off.Spotup), [20, 30, 11, 19]);
});

test('列：每場以有加總的場數計、差＝顯示值相減、防守反向、不到 10 回合不判', () => {
    const s = P.sum(blocks, S('2026-10-25', '2026-10-28'));
    const [sp, iso, ...rest] = P.rowsOf(s, stats, 'offensive');
    assert.equal(rest.length, 0, '回合數 ≤ 0 的（事後修正）不列');
    assert.deepEqual([sp.t, sp.pg, sp.ppp, sp.diff, sp.good], ['Spotup', 25, 1.2, 0.05, true]);
    assert.ok(iso.few && !iso.good && !iso.bad);
    const [d] = P.rowsOf(s, stats, 'defensive');
    assert.deepEqual([d.ppp, d.diff, d.good, d.bad], [1.2, 0.2, false, true]);
    assert.equal(d.freq, 100);
    assert.equal(d.sFreq, 100, '全季使用率用同一種分母（9 類合計），不用官方 60%');
});

test('缺場次的說明', () => {
    assert.equal(P.missNote(P.sum(blocks, S('2026-10-25'))), null);
    assert.match(P.missNote(P.sum(blocks, S('2026-10-23', '2026-10-25'))), /^2 場中有 1 場沒有單場數字.*以下是其餘 1 場。$/);
    assert.match(P.missNote(P.sum(blocks, S('2026-10-30'))), /還沒更新，沒有可以加總的場次。$/);
});

test('引用：成對指標「全季 → 期間」；畫面含名次與說明', () => {
    w.CiteCtx = { subject: 'x', season: '2026-27', asOfSnap: '2026-12-22' };
    const s = P.sum(blocks, S('2026-10-25', '2026-10-28')), r = P.rowsOf(s, stats, 'offensive')[0];
    const q = P.rowQuote(r, 'offensive', '近 2 場（2 場）');
    assert.equal(q.subject, '灰狼全隊');
    assert.deepEqual(plain(q.parts.map(p => p.values.map(v => v.value))), [['25.0', '25.0'], ['1.15', '1.20']]);
    const html = renderToStaticMarkup(React.createElement(w.PlaytypePeriodSection, { blocks, dates: S('2026-10-23', '2026-10-25'), stats,
        side: 'defensive', label: '近 2 場', rec: { w: 1, l: 1 }, onOpen() {} }));
    assert.match(html, /近 2 場（2 場 · 1 勝 1 敗）/); assert.match(html, /每回合失分/); assert.match(html, /1 場沒有單場數字/); assert.match(html, /第18/);
});
