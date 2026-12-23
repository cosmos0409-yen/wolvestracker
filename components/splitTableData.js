// Splits「分組對照表」的計算（window.SplitTableData）：主客、勝敗、月份（季後賽改為系列賽）並排，一列一個指標
// 畫面在 SplitsTable.js；版型見 _mockup/splits-table.html（使用者選方案 A，2026-12-23）
// 分組值＝把該組場次重新加權（GameAgg），不是逐場平均；效率走 teamAdvanced／在場 ON_*／playerAdvanced
// 標記：每組和「其餘場次」比，差距 ≥ MARK_SD 個逐場標準差才標；任一邊不到 MIN_N 場不標
window.SplitTableData = (function () {
    const GA = () => window.GameAgg;
    const MIN_N = 5, MARK_SD = 0.5;
    const isNum = (v) => typeof v === 'number' && isFinite(v);
    const sum = (games, k) => games.reduce((a, g) => a + (isNum((g.stats || {})[k]) ? g.stats[k] : 0), 0);

    // 「基本」欄組最上面的效率列。gkey：glossary 的 key（和指標 key 不同時才寫）；src：整季進階快照的欄位
    const TEAM_EFF = [
        { key: 'OFF_RATING', label: '進攻效率', englishLabel: 'OffRtg', src: 'OFF_RATING' },
        { key: 'DEF_RATING', label: '防守效率', englishLabel: 'DefRtg', betterIsLarger: false, src: 'DEF_RATING' },
        { key: 'NET_RATING', label: '淨效率', englishLabel: 'NetRtg', signed: true, src: 'NET_RATING' },
        { key: 'PACE', label: '節奏', englishLabel: 'Pace', neutral: true, src: 'PACE' },
        { key: 'OPP_PTS', label: '失分', englishLabel: 'Opp PTS', betterIsLarger: false },
    ];
    const PLAYER_EFF = [
        { key: 'ON_NET_RATING', label: '在場淨效率', englishLabel: 'NetRtg', signed: true, gkey: 'NET_RATING', src: 'NET_RATING' },
        { key: 'USG_PCT', label: '使用率', englishLabel: 'USG%', unit: '%', neutral: true, src: 'USG_PCT' },
        { key: 'MIN', label: '上場時間', englishLabel: 'MIN', neutral: true, gkey: 'PLAYER_MIN' },
    ];
    const effDef = (isTeam) => ({ id: 'Efficiency', title: '效率 (Efficiency)', metrics: isTeam ? TEAM_EFF : PLAYER_EFF });

    // 一組場次的值；沒有資料、或比率的分母是 0（整組沒出手）→ null，不當成 0
    function valueOf(games, key, isTeam) {
        const G = GA(), gs = games.filter(g => g && g.stats);
        if (!gs.length) return null;
        if (isTeam && key === 'OPP_PTS') {
            const ok = gs.filter(g => isNum(g.stats.PTS) && isNum(g.stats.PLUS_MINUS));
            return ok.length ? window.Num.round1((sum(ok, 'PTS') - sum(ok, 'PLUS_MINUS')) / ok.length) : null;
        }
        if (isTeam && TEAM_EFF.some(m => m.key === key)) return G.teamAdvanced(gs)[key];
        if (!isTeam && key === 'USG_PCT') return G.playerAdvanced(gs).USG_PCT;
        const den = G.RATIO_DEFS[key] ? [G.RATIO_DEFS[key][1]] : G.EFG_DEFS[key] ? [G.EFG_DEFS[key][2]] : G.TS_DEFS[key] ? G.TS_DEFS[key].slice(1) : null;
        if (den && !den.some(k => sum(gs, k) > 0)) return null;
        const v = G.metricOf(gs, null, 'TEAM', key);
        return isNum(v) ? v : null;
    }

    // 分組：[{ id, label, cols: [{ id, label, games, n, w, l, period }] }]；只剩一組的（例：已篩選成主場）整個不列
    // period：點表頭要切換成的全域期間（periodFilter.js 的狀態）
    function groupSets(games, isPlayoffs) {
        const G = GA();
        const col = (id, label, gs, period) => { const w = gs.filter(g => g.wl === 'W').length; return { id, label, games: gs, n: gs.length, w, l: gs.length - w, period: { conds: [], ...period } }; };
        const simple = (list, ids) => list.map(x => { const id = ids[x.label]; return col(id, x.label, x.games, { kind: id }); });
        return [
            { id: 'ha', label: '主客', cols: simple(G.splitByHomeAway(games), { 主場: 'home', 客場: 'away' }) },
            { id: 'wl', label: '勝敗', cols: simple(G.splitByWinLoss(games), { 勝場: 'W', 敗場: 'L' }) },
            isPlayoffs
                ? { id: 'sr', label: '系列賽', cols: G.splitBySeries(games).map((s, i) => col(`s${i}`, s.label, s.games, { kind: 'series', series: i })) }
                : { id: 'mo', label: '月份', cols: G.splitByMonth(games).map(m => col(`m${m.label}`, `${Number(m.label.slice(5))} 月`, m.games, { kind: 'month', month: m.label })) },
        ].filter(s => s.cols.length > 1);
    }

    // 「全季」欄換成 NBA 整季快照的數字（和身分列、總覽、卡片同一個數字）；只在場次相同時套用，同 GameAgg.withOfficial
    function officialTotals(totals, n, base, advanced, effs) {
        if (!base || base.GP !== n) return totals;
        const out = { ...totals };
        const fixed = GA().withOfficial({ ...totals, GP: n }, base);
        Object.keys(totals).forEach(k => { out[k] = fixed[k]; });
        effs.forEach(m => { if (m.src && advanced && isNum(advanced[m.src]) && isNum(out[m.key])) out[m.key] = window.Num.round1(advanced[m.src]); });
        if (isNum(out.MIN) && isNum(base.MIN)) out.MIN = base.MIN;
        if (isNum(out.OPP_PTS) && isNum(base.PTS) && isNum(base.PLUS_MINUS)) out.OPP_PTS = window.Num.round1(base.PTS - base.PLUS_MINUS);
        return out;
    }

    // mark：'good'／'bad'（依 betterIsLarger）、'diff'（次數或比例類，不分好壞）、null（差距不明顯或樣本不足）
    function markOf(m, v, rest, sd) {
        if (!isNum(v) || !isNum(rest) || !(sd > 0) || Math.abs(v - rest) / sd < MARK_SD) return null;
        if (m.neutral) return 'diff';
        return (v > rest) === (m.betterIsLarger !== false) ? 'good' : 'bad';
    }

    // games：要分組的場次（全季或篩選後）；defs：欄位組定義；official：{ base, advanced }，只有全季才傳
    // 回傳 { sets, total: { n, w, l }, sections: [{ id, title, rows: [{ m, total, cells: { 欄 id: { v, rest, restN, mark } } }] }] }
    function build({ games, defs, isTeam, isPlayoffs, official }) {
        const gs = (games || []).filter(g => g && g.stats);
        const sets = groupSets(gs, isPlayoffs), cols = sets.flatMap(s => s.cols);
        const rests = cols.map(c => { const own = new Set(c.games); return gs.filter(g => !own.has(g)); });
        let totals = {};
        defs.forEach(d => d.metrics.forEach(m => { totals[m.key] = valueOf(gs, m.key, isTeam); }));
        if (official) totals = officialTotals(totals, gs.length, official.base, official.advanced, isTeam ? TEAM_EFF : PLAYER_EFF);
        const sections = defs.map(d => ({ id: d.id, title: d.title, rows: d.metrics.filter(m => isNum(totals[m.key])).map(m => {
            const xs = gs.map(g => valueOf([g], m.key, isTeam)).filter(isNum);
            const sd = xs.length >= MIN_N ? window.Num.sd(xs) : 0;
            const cells = {};
            cols.forEach((c, i) => {
                const v = valueOf(c.games, m.key, isTeam), rest = valueOf(rests[i], m.key, isTeam);
                cells[c.id] = { v, rest, restN: rests[i].length, mark: c.n >= MIN_N && rests[i].length >= MIN_N ? markOf(m, v, rest, sd) : null };
            });
            return { m, total: totals[m.key], cells };
        }) })).filter(s => s.rows.length);
        const w = gs.filter(g => g.wl === 'W').length;
        return { sets, total: { n: gs.length, w, l: gs.length - w }, sections };
    }

    return { MIN_N, MARK_SD, effDef, valueOf, groupSets, build };
})();
