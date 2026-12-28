// 防守熱圖（DefenseHeatmap.js）：基準用快照的聯盟平均，沒有才退回參考值；期間篩選時不列整季名次
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const w = require('./load_bundle')({ React });
const Z = ['RA', 'PAINT', 'MID', 'C3', 'AB3'];
const of = (v) => Object.fromEntries(Z.map((z, i) => [`${z}_OPP_FG_PCT`, v[i]]));
const mine = of([60, 41, 38.5, 35.7, 34.6]), avg = { ...of([65.5, 44.4, 40.3, 36.9, 35]), _n: 30 };
const levels = (r) => Z.map(z => r.rows[z].level);

test('用真實聯盟平均比較；差取一位小數，±1、±3 分界', () => {
    const r = w.DefZones.compare(mine, avg);
    assert.equal(r.real, true);
    assert.deepEqual(Z.map(z => r.rows[z].diff), [-5.5, -3.4, -1.8, -1.2, -0.4]);
    assert.deepEqual(levels(r), [-2, -2, -1, -1, 0]);
    assert.deepEqual(levels(w.DefZones.compare(of([66.5, 47.4, 41.2, 33.9, null]), avg)), [1, 2, 0, -2, null]);
});

test('沒有聯盟平均或缺一區 → 整份退回參考值，不混用', () => {
    for (const a of [null, {}, { ...avg, C3_OPP_FG_PCT: undefined }]) {
        const r = w.DefZones.compare(mine, a);
        assert.equal(r.real, false);
        assert.deepEqual(Z.map(z => r.rows[z].avg), [63, 42, 41, 39, 36]);
    }
});

test('畫面：有平均寫「聯盟平均」與名次；期間篩選不列名次；沒有平均寫明是參考值', () => {
    w.RankCtx = { kind: 'team', ranks: { defense: { _n: 30, RA_OPP_FG_PCT: 2 } } };
    const html = (p) => renderToStaticMarkup(React.createElement(w.DefenseHeatmap, { defense: mine, ...p }));
    const full = html({ leagueAvg: avg }), period = html({ leagueAvg: avg, periodNote: '近 5 場（5 場）' });
    assert.match(full, /聯盟平均/); assert.match(full, /第2/); assert.match(full, /65\.5%/);
    assert.doesNotMatch(period, /名次|第2/); assert.match(period, /vs 聯盟平均/);
    w.RankCtx = null;
    const old = html({});
    assert.match(old, /改和固定的參考值比較/); assert.doesNotMatch(old, /vs 聯盟平均|名次/);
});
