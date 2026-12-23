// 總覽縮短（2026-12-23）：跳到區塊的判斷、長表格先列前 3、總覽每一塊都有不重複的短名稱
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const w = require('./load_bundle')({ React });
const h = React.createElement;

test('跳到區塊：標最後一個已經捲到章節列底下的；還沒捲到＝不標；頁尾＝最後一塊', () => {
    const f = w.JumpBar.activeIndex;
    assert.equal(f([300, 900, 1500], 120, false), -1);
    assert.equal(f([-500, 100, 700], 120, false), 1);
    assert.equal(f([-900, -300, 500], 120, true), 2);
    assert.equal(f([], 120, true), -1);
});

test('五人陣容先列前 3：先排序全部再取前 3，按鈕寫總數', () => {
    const rows = [1, 5, 3, 4, 2].map(v => ({ n: `L${v}`, MIN: v }));
    const html = renderToStaticMarkup(h(w.UI.DataTable, { rows, limit: 3, unit: '組', initialSort: { key: 'MIN', dir: 'desc' },
        columns: [{ key: 'n', label: '陣容', align: 'left' }, { key: 'MIN', label: '總分鐘' }] }));
    assert.deepEqual([...html.matchAll(/L\d/g)].map(m => m[0]), ['L5', 'L4', 'L3']);
    assert.match(html, /顯示全部 5 組/);
});

test('進階追蹤排行先列前 3 名；3 人以下不出現按鈕', () => {
    const doc = (n) => ({ gravity: Object.fromEntries(Array.from({ length: n }, (_, i) => [`A Player${i}`, { playerId: i + 1, AVGGRAVITYSCORE: n - i }])) });
    const many = renderToStaticMarkup(h(w.ItgTeamRanking, { playerDoc: doc(9) }));
    assert.match(many, /顯示全部 9 人/);
    assert.ok(many.includes('Player2') && !many.includes('Player3'));
    assert.doesNotMatch(renderToStaticMarkup(h(w.ItgTeamRanking, { playerDoc: doc(3) })), /顯示全部/);
});

test('總覽的區塊都有短名稱（漏了就不會出現在「跳到區塊」）', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../components/OverviewTab.js'), 'utf8');
    const miss = [...src.matchAll(/<UI\.Section (?!jump=")[^\n]{0,40}/g)].map(m => m[0]);
    assert.deepEqual(miss, []);
});
