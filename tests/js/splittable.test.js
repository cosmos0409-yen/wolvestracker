// Splits 分組對照表：分組加權、標記門檻、「全季」換成 NBA 整季快照，以及畫面真的畫得出每一列
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const w = require('./load_bundle')({ React });
const D = w.SplitTableData;

// 12 場：主場 6（5 勝 1 敗）、客場 6（1 勝 5 敗），11 月 8 場、12 月 4 場；主場三分 10 投 5 中、客場 40 投 8 中
const games = Array.from({ length: 12 }, (_, i) => {
    const home = i % 2 === 0, win = home ? i !== 0 : i === 1, k = Math.floor(i / 2) % 3;
    return { date: i < 8 ? `2026-11-${10 + i}` : `2026-12-0${i - 7}`, wl: win ? 'W' : 'L', matchup: home ? 'MIN vs. DEN' : 'MIN @ LAL',
        stats: { PTS: (home ? 120 : 100) + k, PLUS_MINUS: win ? 10 : -10, FG3M: home ? 5 : 8, FG3A: home ? 10 : 40, FGA: 80, TOV: (home ? 10 : 18) + k, C3M: 0, C3A: 0, C3_FGM: 0, C3_FGA: 0, MIN: 30,
            ON_PTS: home ? 60 : 50, ON_OPP_PTS: 50, ON_POSS: 50 },
        opp: { PTS: 110 }, adv: { POSS: 100, OPP_POSS: 100, PACE: 100, GMIN: 48, USG_PCT: home ? 30 : 20 } };
});
const def = (...metrics) => [{ id: 'T', title: '測試 (Test)', metrics }];
const PTS = { key: 'PTS', label: '得分' }, FG3 = { key: 'FG3_PCT', label: '三分%', unit: '%' }, TOV = { key: 'TOV', label: '失誤', betterIsLarger: false };
const build = (o) => D.build({ games, defs: def(PTS, FG3, TOV), isTeam: true, ...o });
const row = (t, k) => t.sections.flatMap(s => s.rows).find(r => r.m.key === k);

test('分組：主客、勝敗、月份，戰績由場次算；點表頭的期間寫得回網址', () => {
    const t = build();
    assert.equal(t.sets.map(s => `${s.label}:${s.cols.map(c => `${c.label} ${c.w}-${c.l}`).join('/')}`).join(' '),
        '主客:主場 5-1/客場 1-5 勝敗:勝場 6-0/敗場 0-6 月份:11 月 4-4/12 月 2-2');
    assert.equal(t.sets.flatMap(s => s.cols).map(c => w.Period.serialize(c.period)).join(), 'home,away,W,L,month:2026-11,month:2026-12');
    // 表頭給的期間套回同一批場次，要得到同一組
    t.sets.flatMap(s => s.cols).forEach(c => assert.equal(w.Period.apply(games, c.period, { isTeam: true }).games.length, c.n));
});

test('命中率用 Σ命中 ÷ Σ出手，全季不是兩組平均', () => {
    const r = row(build(), 'FG3_PCT');
    assert.equal(r.cells.home.v, 50);
    assert.equal(r.cells.away.v, 20);
    assert.equal(r.total, 26);            // 78/300；兩組平均會是 35
});

test('標記：和其餘場次比；失誤少＝好；不到 5 場不標；比例類不分好壞', () => {
    const t = build({ defs: def(PTS, TOV, { key: 'FG3A_FREQ', label: '三分占比', unit: '%', neutral: true }) });
    const mk = (k, c) => row(t, k).cells[c].mark;
    assert.equal(mk('PTS', 'home'), 'good');
    assert.equal(mk('PTS', 'away'), 'bad');
    assert.equal(mk('TOV', 'home'), 'good');
    assert.equal(mk('FG3A_FREQ', 'home'), 'diff');
    assert.equal(mk('PTS', 'm2026-12'), null);          // 4 場
    assert.equal(mk('PTS', 'm2026-11'), null);          // 其餘只有 4 場
    assert.equal(row(t, 'PTS').cells.home.rest, 101);
});

test('只剩一組的不列；整組沒出手的命中率不當 0；季後賽改用系列賽', () => {
    const home = games.filter(g => g.matchup.includes('vs.'));
    assert.equal(build({ games: home }).sets.map(s => s.id).join(), 'wl,mo');
    assert.equal(D.valueOf(games, 'C3_FG_PCT', true), null);
    assert.equal(D.groupSets(games, true).map(s => s.id).join(), 'ha,wl,sr');
});

test('「全季」場次相同才換成 NBA 整季快照（含效率與失分），分組值不動', () => {
    const defs = [D.effDef(true), ...def(PTS)];
    const off = { base: { GP: 12, PTS: 110.9, PLUS_MINUS: 0.4 }, advanced: { OFF_RATING: 111.5, DEF_RATING: 109.7, NET_RATING: 1.8, PACE: 99.5 } };
    const t = build({ defs, official: off });
    assert.equal([row(t, 'PTS').total, row(t, 'OPP_PTS').total, row(t, 'OFF_RATING').total, row(t, 'DEF_RATING').total, row(t, 'PACE').total].join(), '110.9,110.5,111.5,109.7,99.5');
    assert.equal(row(t, 'OFF_RATING').cells.home.v, 121);
    const t2 = build({ defs, official: { ...off, base: { ...off.base, GP: 30 } } });   // 季中轉隊、快照還沒更新
    assert.equal(row(t2, 'PTS').total, 111);
    assert.equal(row(t2, 'DEF_RATING').total, 110);
});

test('球員的效率列：在場淨效率加權、使用率、上場時間', () => {
    const t = build({ isTeam: false, defs: [D.effDef(false)] });
    assert.equal(row(t, 'ON_NET_RATING').cells.home.v, 20);
    assert.equal(row(t, 'ON_NET_RATING').total, 10);
    assert.equal(row(t, 'USG_PCT').cells.away.v, 20);
    assert.equal(row(t, 'MIN').total, 30);
});

test('畫面：每個指標一列、每組一欄；篩選期間時表頭不是按鈕', () => {
    const props = { games, defs: def(PTS, FG3, TOV), isTeam: true, isPlayoffs: false, official: null, totalLabel: '全季' };
    const html = renderToStaticMarkup(React.createElement(w.SplitsTable, { ...props, onPick: () => {} }));
    ['得分', '三分%', '失誤', '主場', '客場', '勝場', '敗場', '11 月', '12 月', '50.0%', '26.0%'].forEach(s => assert.ok(html.includes(s), s));
    assert.equal((html.match(/篩選成/g) || []).length, 6);
    const csvRef = {};
    const h2 = renderToStaticMarkup(React.createElement(w.SplitsTable, { ...props, totalLabel: '合計', onPick: null, csvRef }));
    assert.ok(!h2.includes('篩選成') && h2.includes('合計'));
    assert.equal(csvRef.current().header.length, 3 + 1 + 6);
    assert.equal(csvRef.current().rows.length, 3);
});

test('引用籃：一列存成多值比較，每組一行', () => {
    const it = w.Quote.make({ kind: 'compare', sep: 'vs.', context: '2026-27 例行賽', label: '三分%', gkey: 'FG3_PCT', asOf: 'none',
        values: [{ tag: '全季', value: '26.0', unit: '%' }, { tag: '主場', value: '50.0', unit: '%' }, { tag: '客場', value: '20.0', unit: '%' }] });
    const out = w.Quote.render([it], w.Quote.DEFAULT_OPTS);
    assert.ok(/全季：26\.0%\n主場：50\.0%\n客場：20\.0%/.test(out), out);
});
