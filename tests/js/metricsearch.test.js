// 搜尋面板的指標（MetricSearch.js）：清單由指標定義產生、排序、別名、全隊與球員的差別、面板畫面
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const w = require('./load_bundle')({ React });
const M = w.MetricSearch, team = M.build(true), player = M.build(false);
const first = (idx, q) => { const x = M.look(idx, q)[0]; return x && [x.label, x.loc]; };
const same = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);

test('名稱、原文縮寫、別名都找得到，完全相同的排最前', () => {
    same(first(player, '使用率'), ['使用率', '總覽 › 個人效率']);
    same(first(player, 'usg'), ['使用率', '總覽 › 個人效率']);
    same(first(player, '球權'), ['使用率', '總覽 › 個人效率']);
    same(first(team, 'eFG%'), ['有效命中率', '總覽 › 全隊效率']);
    same(first(player, 'eFG%'), ['有效命中率', '總覽 › 季平均']);
    same(first(team, '快攻'), ['快攻得分', '投籃 › 得分組成']);
    assert.equal(M.look(team, '護框')[0].key, 'D_RIM_PCT');
    assert.equal(M.look(team, '不存在的東西').length, 0);
    assert.equal(M.look(team, '  ').length, 0);
});

test('全隊與球員：只列那一種看得到的；身分列已有的四項帶去 Splits', () => {
    assert.ok(!team.some(x => x.key === 'USG_PCT') && !player.some(x => x.sec === 'OppZones'));
    assert.ok(!team.some(x => x.key === 'PFD') && player.some(x => x.key === 'PFD'));
    same(first(team, '得分'), ['得分', 'Splits › 基本數據']);
    same(first(team, '抄截'), ['抄截', '總覽 › 季平均']);
    for (const idx of [team, player]) assert.equal(new Set(idx.map(x => x.id)).size, idx.length, 'id 不重複');
    for (const x of [...team, ...player]) assert.ok(x.label && x.en && x.key, `${x.id} 缺名稱或原文`);
});

test('別名都對得到現有指標（改了指標鍵要一起改）', () => {
    const keys = new Set([...team, ...player].map(x => x.key));
    assert.deepEqual(Object.keys(M.ALIAS).filter(k => !keys.has(k)), []);
});

test('面板：沒打字不列指標', () => {
    const html = renderToStaticMarkup(React.createElement(w.CommandPalette, { open: true, onClose() {}, items: [{ id: 'a', group: '章節', label: '總覽', run() {} }], metrics: team, onMetric() {} }));
    assert.match(html, /搜尋球員、章節、指標/); assert.match(html, /總覽/); assert.doesNotMatch(html, /›/);
});
