// App.js 拆出的純計算 window.AppLogic（appLogic.js）：歷史快照轉換、快照定位與取值、季別提示、名單排序、
// 防守缺資料說明、薪資膠囊、未開打場次、附加賽摘要、組合／比較頁狀態更新
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const w = require('./load_bundle')();
const L = w.AppLogic;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('normalizeHistoryPlayer：PlayerID-keyed → 名字 keyed，各類別帶 playerId／名冊旗標，meta 帶新援資訊', () => {
    const doc = { season: '2024-25', stats: {
        '1630162': { playerName: 'Anthony Edwards', isCurrentRoster: true, stats: [{ playType: 'Isolation', ppp: 1.1 }],
            base: { PTS: 27.6 }, tracking: { DRIVES: 12 } },
        '1629': { playerName: 'Old Guy', teamAbbr: 'DEN', isNewcomer: true, stats: [] },
        '9': { stats: [] },   // 沒有名字的列略過
    } };
    const out = L.normalizeHistoryPlayer(doc);
    assert.equal(out.season, '2024-25');
    assert.deepEqual(plain(out.stats['Anthony Edwards']), [{ playType: 'Isolation', ppp: 1.1, playerId: 1630162 }]);
    assert.deepEqual(plain(out.base['Anthony Edwards']), { PTS: 27.6, playerId: 1630162, isCurrentRoster: true, teamAbbr: null });
    assert.deepEqual(plain(out.meta['Old Guy']), { playerId: 1629, teamAbbr: 'DEN', isCurrentRoster: false, isNewcomer: true });
    assert.equal(Object.keys(out.stats).length, 2);
    for (const c of L.HISTORY_CATS) assert.ok(out[c]['Old Guy'], `類別 ${c} 也要展開`);
    assert.equal(L.normalizeHistoryPlayer(null), null);
});

test('seqIndex：序列新到舊，取第一個 <= 日期；找不到退回 0；歷史模式固定 0', () => {
    const seq = [{ date: '2026-11-18' }, { date: '2026-11-15' }, { date: '2026-11-10' }];
    assert.equal(L.seqIndex(seq, '2026-11-18', false), 0);
    assert.equal(L.seqIndex(seq, '2026-11-16', false), 1);
    assert.equal(L.seqIndex(seq, '2026-11-01', false), 0);
    assert.equal(L.seqIndex(seq, '2026-11-16', true), 0);
});

test('pickView：全隊取整份、球員取該員；PlayerID 依 Synergy → tracking → base → meta', () => {
    const cur = { date: '2026-11-18', season: '2026-27', seasonType: '例行賽', stats: [{ x: 1 }], defense: { D_FG_PCT: 44 },
        lineups: [{ a: 1 }], base: { PTS: 110 } };
    const t = L.pickView('TEAM', cur, { stats: [{ x: 0 }], defense: { D_FG_PCT: 45 } }, '');
    assert.deepEqual([t.displayDate, t.currentSeasonType, t.currentDefense.D_FG_PCT, t.prevDefense.D_FG_PCT, t.currentLineups.length, t.currentPlayerId],
        ['2026-11-18', '例行賽', 44, 45, 1, null]);

    const P = 'A. Player';
    const doc = (o) => ({ date: '2026-11-18', seasonType: '例行賽', ...o });
    assert.equal(L.pickView('PLAYER', doc({ stats: { [P]: [{ playerId: 11 }] }, base: { [P]: { playerId: 99 } } }), null, P).currentPlayerId, 11);
    assert.equal(L.pickView('PLAYER', doc({ stats: { [P]: [] }, tracking: { [P]: { playerId: 22 } } }), null, P).currentPlayerId, 22);
    // 開季初 Synergy 未釋出：只有 base 也算有這個人
    assert.equal(L.pickView('PLAYER', doc({ base: { [P]: { playerId: 33, MIN: 30 } } }), null, P).currentPlayerId, 33);
    assert.equal(L.pickView('PLAYER', doc({ stats: { [P]: [] }, meta: { [P]: { playerId: 44, isNewcomer: true } } }), null, P).currentPlayerId, 44);
    // 這份快照沒有這個人：顯示「尚無數據」，但 meta 照樣帶（新援判斷用）
    const miss = L.pickView('PLAYER', doc({ stats: { other: [] }, meta: { [P]: { isNewcomer: true } } }), null, P);
    assert.deepEqual([miss.displayDate, miss.currentPlayerId, miss.selectedMeta.isNewcomer], ['尚無數據', null, true]);
});

test('seasonStatus：休賽期提示、超過 2 天未更新提示、歷史模式不提示', () => {
    const now = new Date('2026-11-19T12:00:00').getTime();
    assert.equal(L.seasonStatus({ isHistory: false, phase: { inSeason: false }, season: '2025-26', now }).kind, 'offseason');
    assert.equal(L.seasonStatus({ isHistory: false, phase: { inSeason: true }, latest: '2026-11-18', now }), null);
    const s = L.seasonStatus({ isHistory: false, phase: { inSeason: true }, latest: '2026-11-15', now });
    assert.deepEqual([s.kind, /4 天前/.test(s.message)], ['stale', true]);
    assert.equal(L.seasonStatus({ isHistory: true, phase: { inSeason: false } }), null);
    assert.equal(L.seasonStatus({ isHistory: false, phase: { inSeason: true }, latest: 'not-a-date', now }), null);
});

test('rosterOrder：有 base 依場均分鐘、沒有 base 依進攻總球權；名單取 stats ∪ base', () => {
    const withBase = { stats: { A: [], B: [] }, base: { A: { MIN: 20 }, B: { MIN: 35 }, C: { MIN: 28 } } };
    assert.deepEqual(plain(L.rosterOrder(withBase)), ['B', 'C', 'A']);
    const noBase = { stats: {
        A: [{ side: 'offensive', poss: 3 }, { side: 'offensive', poss: 4 }],
        B: [{ side: 'offensive', poss: 10 }, { side: 'defensive', poss: 50 }],   // 防守球權不算
    } };
    assert.deepEqual(plain(L.rosterOrder(noBase)), ['B', 'A']);
    assert.deepEqual(plain(L.rosterOrder({ base: { Z: {}, Y: {} } })), ['Y', 'Z']);   // 同分依名字
    assert.deepEqual(plain(L.rosterOrder(null)), []);
});

test('loadedSeasonKey：日期字串＝當季、賽季標籤對回 key', () => {
    const opts = [{ key: '2024-25_regular', label: '2024-25 例行賽' }];
    assert.equal(L.loadedSeasonKey([{ date: '2026-11-18' }], opts), 'current');
    assert.equal(L.loadedSeasonKey([{ date: '2024-25 例行賽' }], opts), '2024-25_regular');
    assert.equal(L.loadedSeasonKey([], opts), undefined);
});

test('defenseMissing：有資料回 null；歷史、單一球員缺、整季都沒有、跳到最近有資料的日期', () => {
    const base = { hasData: false, isHistory: false, viewMode: 'TEAM', idx: 0, player: '', typeLabel: '例行賽', season: '2026-27' };
    assert.equal(L.defenseMissing({ ...base, hasData: true }), null);
    assert.match(L.defenseMissing({ ...base, isHistory: true }).msg, /這個賽季沒有防守數據/);
    assert.match(L.defenseMissing({ ...base, seq: [{ date: '2026-11-18' }], date: '2026-11-18' }).msg, /當季.*沒有防守數據/);
    const seq = [{ date: '2026-11-18' }, { date: '2026-11-12', defense: { D_FG_PCT: 44 } }, { date: '2026-11-01', defense: { D_FG_PCT: 40 } }];
    const r = L.defenseMissing({ ...base, seq, date: '2026-11-18' });
    assert.equal(r.jumpDate, '2026-11-12');
    const pseq = [{ date: '2026-11-18', defense: { Other: { D_FG_PCT: 40 } } }];
    assert.match(L.defenseMissing({ ...base, viewMode: 'PLAYER', player: 'A', seq: pseq, date: '2026-11-18' }).msg, /^A 在 2026-11-18/);
});

test('salaryBadge：用 playerId 對合約；雙向合約、選項與非全額保障標記', () => {
    const doc = { contracts: [
        { season: '2026-27', playerId: 1, salary: 50000000, guarantee: 'full' },
        { season: '2026-27', playerId: 2, salary: 50000000, guarantee: 'full', option: 'PO' },
        { season: '2026-27', playerId: 3, salary: 0, type: 'TWO-WAY' },
        { season: '2026-27', playerId: 4, salary: 2000000, guarantee: 'partial' },
    ], dead: [] };
    const b = L.salaryBadge(doc, '2026-27', '1');
    assert.equal(b.text, w.CapCalc.fmtM(50000000));
    assert.match(b.title, /占全隊奢侈稅薪資 49\.0%/);   // 50M ÷ 102M
    assert.equal(L.salaryBadge(doc, '2026-27', 2).badge, '球員選項');
    assert.deepEqual([L.salaryBadge(doc, '2026-27', 3).text, L.salaryBadge(doc, '2026-27', 3).badge], ['雙向合約', '']);
    assert.equal(L.salaryBadge(doc, '2026-27', 4).badge, '非全額保障');
    assert.equal(L.salaryBadge(doc, '2026-27', 5), null);
    assert.equal(L.salaryBadge(null, '2026-27', 1), null);
});

test('futureGames：只列已開打索引最後一場之後的比賽，且預覽文件要是同一季', () => {
    const pv = { season: w.CURRENT_SEASON, games: [
        { id: '0022600010', date: '2026-11-17', home: true, opp: 'DEN', utc: '2026-11-18T01:00:00Z' },
        { id: '0022600020', date: '2026-11-20', home: false, opp: 'LAL', utc: '2026-11-21T03:30:00Z' },
    ] };
    const f = L.futureGames(pv, w.CURRENT_SEASON, [{ date: '2026-11-17' }]);
    assert.deepEqual(plain(f.map(g => [g.date, g.matchup, g.type, g.future])), [['2026-11-20', 'MIN @ LAL', 'regular', true]]);
    assert.deepEqual(plain(L.futureGames(pv, '2025-26', [])), []);
});

test('playinSummary：附加賽戰績，時光機日期之後的不算', () => {
    const gs = [{ date: '2027-04-10', type: 'regular', wl: 'W' }, { date: '2027-04-15', type: 'playin', wl: 'L' }, { date: '2027-04-17', type: 'playin', wl: 'W' }];
    assert.deepEqual(plain(L.playinSummary(gs, null)), { w: 1, l: 1, lastDate: '2027-04-17' });
    assert.deepEqual(plain(L.playinSummary(gs, '2027-04-16')), { w: 0, l: 1, lastDate: '2027-04-15' });
    assert.equal(L.playinSummary(gs, '2027-04-12'), null);
});

test('patchLu：換人數時最少分鐘與檢視回預設、球員截斷；預設賽季／賽別存空字串', () => {
    const cur = w.CURRENT_SEASON;
    const l = { n: 3, picks: ['1-a', '2-b', '3-c'], min: 80, view: 'mx', season: '', type: '' };
    assert.deepEqual(plain(L.patchLu(l, { n: 2 }, 'regular')), { n: 2, picks: ['1-a', '2-b'], min: null, view: '', season: '', type: '' });
    assert.equal(L.patchLu(l, { season: cur }, 'regular').season, '');
    assert.equal(L.patchLu(l, { type: 'playoffs' }, 'regular').type, 'playoffs');
    assert.equal(L.patchLu(l, { type: 'playoffs' }, 'playoffs').type, '');   // 季後賽期間當季預設就是季後賽
    assert.equal(L.patchLu(l, { season: '2024-25', type: 'regular' }, 'playoffs').type, '');   // 舊賽季預設例行賽
});

test('patchCmp：當季寫成空字串，其他原樣', () => {
    const c = { a: '1-a', b: '2-b', sa: '2024-25', sb: '' };
    assert.deepEqual(plain(L.patchCmp(c, { sa: w.CURRENT_SEASON })), { ...c, sa: '' });
    assert.equal(L.patchCmp(c, { sb: '2023-24' }).sb, '2023-24');
});

test('latestOfType：某賽別最新的一份', () => {
    const arr = [{ date: '2026-11-10', seasonType: '例行賽' }, { date: '2026-11-18', seasonType: '例行賽' }, { date: '2026-11-19', seasonType: '季後賽' }];
    assert.equal(L.latestOfType(arr, '例行賽').date, '2026-11-18');
    assert.equal(L.latestOfType([], '例行賽'), null);
});

test('homeSwap：還停在上次那場、沒動過畫面才換成最新一場', () => {
    const base = { shown: '2026-12-18', latest: '2026-12-21', gameDate: '2026-12-18', gameTab: '', gamePlayer: '', scrollY: 0 };
    assert.equal(L.homeSwap(base), true);
    assert.equal(L.homeSwap({ ...base, latest: '2026-12-18' }), false, '同一場不換');
    assert.equal(L.homeSwap({ ...base, latest: null }), false);
    assert.equal(L.homeSwap({ ...base, gameDate: '2026-12-15' }), false, '已切到別場');
    assert.equal(L.homeSwap({ ...base, gameTab: 'box' }), false, '已切分頁');
    assert.equal(L.homeSwap({ ...base, gamePlayer: '1630162-Anthony Edwards' }), false, '已展開球員');
    assert.equal(L.homeSwap({ ...base, scrollY: 600 }), false, '已往下看');
});

test('快照分段：3 天、10 天依序往前，且都不早於賽季起點', () => {
    assert.deepEqual(plain(w.SNAPSHOT_STAGES), [3, 10]);
    const [a, b] = w.SNAPSHOT_STAGES.map(n => w.snapshotWindowStart(n));
    assert.ok(a >= b && b >= w.SNAPSHOT_SINCE);
    assert.equal(w.snapshotWindowStart(), b, '不帶參數＝10 天');
});

test('withShotProfile：單場投籃拆分由出手與命中換算；分母為 0 不給值、已有的值不覆蓋', () => {
    const s = L.withShotProfile({ FGM: 41, FGA: 85, FG3M: 10, FG3A: 23, FG3_PCT: 43.5 });
    assert.deepEqual([s.EFG_PCT, s.FG2A_FREQ, s.FG2_PCT, s.FG3A_FREQ, s.FG3_PCT], [54.1, 72.9, 50, 27.1, 43.5]);
    const only3 = L.withShotProfile({ FGM: 1, FGA: 2, FG3M: 1, FG3A: 2 });
    assert.ok(!('FG2_PCT' in only3));
    assert.equal(only3.EFG_PCT, 75);
    assert.equal(L.withShotProfile({ FGM: 1, FGA: 2, FG3M: 0, FG3A: 1, EFG_PCT: 12 }).EFG_PCT, 12);
    assert.equal(L.withShotProfile(null), null);
    assert.deepEqual(plain(L.withShotProfile({ DRIVES: 3 })), { DRIVES: 3 });
});

test('teamStatus：只在本季最新一場給值；戰績、主客、連勝敗、下一場', () => {
    const mk = (date, m, wl) => ({ date, matchup: `MIN ${m}`, wl });
    const index = [mk('2026-12-10', '@ SAC', 'L'), mk('2026-12-12', '@ PHX', 'W'), mk('2026-12-14', '@ UTA', 'W'), mk('2026-12-16', 'vs. LAL', 'L'), mk('2026-12-18', 'vs. LAL', 'L'), mk('2026-12-21', 'vs. PHX', 'L')];
    const preview = { league: { MIN: { W: 2, L: 4, NET_RATING: 6.8 }, MIL: { W: 5, L: 26 } }, ranks: { MIN: { NET_RATING: 4 } },
        games: [{ date: '2026-12-21', opp: 'PHX', score: [113, 119] }, { date: '2026-12-23', opp: 'MIL', home: false, utc: '2026-12-24T01:00:00Z' }, { date: '2026-12-25', opp: 'OKC', home: true }] };
    const base = { index, preview, date: '2026-12-21', typeKey: 'regular', isCurrent: true };
    const s = plain(L.teamStatus(base));
    assert.deepEqual([s.w, s.l, s.home, s.away, s.formW, s.form.length], [2, 4, '0-3', '2-1', 2, 5]);
    assert.deepEqual(s.streak, { wl: 'L', n: 3 });
    assert.deepEqual([s.net.value, s.net.ranks.NET_RATING], [6.8, 4]);
    assert.deepEqual([s.next.date, s.next.opp, s.next.home, s.next.rec], ['2026-12-23', 'MIL', false, '5-26']);
    assert.equal(w.kickoffTPEDate(s.next), '台北 12/24 09:00');
    assert.equal(L.teamStatus({ ...base, date: '2026-12-18' }), null, '看舊比賽不顯示');
    assert.equal(L.teamStatus({ ...base, isCurrent: false }), null, '舊賽季不顯示');
    assert.equal(L.teamStatus({ ...base, typeKey: 'playin' }), null, '附加賽不顯示');
    assert.equal(L.teamStatus({ ...base, index: [] }), null, '索引還沒到');
    const wait = L.teamStatus({ ...base, preview: undefined });
    assert.deepEqual([wait.w, wait.net, wait.next], [2, null, null], '預覽還在載入：先給戰績');
    const other = L.teamStatus({ ...base, preview: { ...preview, league: { MIN: { W: 50, L: 32, NET_RATING: 5 } } } });
    assert.equal(other.net, null, '聯盟表是別的賽別（場數對不上）不顯示');
    assert.equal(L.teamStatus({ ...base, preview: { ...preview, games: preview.games.slice(0, 1) } }).next, null, '沒有下一場');
});

test('seqPending：球隊、球員快照先後到達，還沒到的那一份是載入中，不是沒有資料', () => {
    const P = (count, stageReady, stage = 0, isHistory = false) => L.seqPending({ isHistory, count, stage, stageReady });
    assert.equal(P(0, -1), true);        // 這一段還沒兩份都到
    assert.equal(P(3, -1), false);       // 自己已經到了
    assert.equal(P(0, 0), false);        // 兩份都到了還是空的 → 真的沒有
    assert.equal(P(0, 0, 2), true);      // 正在改讀整季
    assert.equal(P(0, -1, 0, true), false);   // 歷史賽季一次讀一對，由 historyLoading 判斷
});

test('currentSeq：切回當季時，還留在手上的歷史賽季快照不可算成當季', () => {
    const seq = [{ date: '2026-12-22', seasonType: '例行賽' }, { date: '2023-24', seasonType: '例行賽' }, { date: '2026-04-20', seasonType: '季後賽' }];
    assert.deepEqual(plain(L.currentSeq(seq, '例行賽')), [seq[0]]);
    assert.deepEqual(plain(L.currentSeq(null, '例行賽')), []);
});

test('選截至日期：dateCovered 要同賽別的當期＋前一期；季後賽第一天沒有前一期也算到齊', () => {
    const d = (date, seasonType = '例行賽') => ({ date, seasonType });
    const recent = [d('2026-12-27'), d('2026-12-26'), d('2026-12-25')];
    assert.equal(L.dateCovered(recent, '2026-12-26', '例行賽'), true);
    assert.equal(L.dateCovered(recent, '2026-12-25', '例行賽'), false, '少了前一期，要再讀');
    assert.equal(L.dateCovered(recent, '2026-12-01', '例行賽'), false);
    assert.equal(L.dateCovered(recent, '2026-12-26', '季後賽'), false);
    assert.equal(L.dateCovered([], '2026-12-26', '例行賽'), false);
    const po = [d('2027-04-18', '季後賽'), d('2027-04-12')];
    assert.equal(L.dateCovered(po, '2027-04-18', '季後賽'), true);
});

test('選截至日期：dateWindowStarts 逐段放寬、不早於季初；日期不合理時不讀', () => {
    assert.deepEqual(plain(L.dateWindowStarts('2026-12-20', '2026-07-01')), ['2026-12-18', '2026-12-06', '2026-07-01']);
    assert.deepEqual(plain(L.dateWindowStarts('2026-07-02', '2026-07-01')), ['2026-07-01']);
    assert.deepEqual(plain(L.dateWindowStarts('2027-03-01', '2026-07-01'))[0], '2027-02-27', '跨月');
    for (const bad of ['', null, '0002-12-20', '2026-06-30']) assert.deepEqual(plain(L.dateWindowStarts(bad, '2026-07-01')), []);
});

test('選截至日期：mergeSnaps 併入後新到舊、同一天只留一份，定位到所選日期與它的前一期', () => {
    const d = (date) => ({ date, seasonType: '例行賽' });
    const recent = [d('2026-12-27'), d('2026-12-26')];
    const seq = L.mergeSnaps(recent, [d('2026-12-26'), d('2026-11-20'), d('2026-11-19')]);
    assert.deepEqual(plain(seq.map(x => x.date)), ['2026-12-27', '2026-12-26', '2026-11-20', '2026-11-19']);
    const i = L.seqIndex(seq, '2026-11-20', false);
    assert.deepEqual([seq[i].date, seq[i + 1].date], ['2026-11-20', '2026-11-19']);
    assert.equal(L.mergeSnaps(recent, []), recent);
});
