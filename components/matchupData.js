// 對戰分析資料層（window.Matchup）：灰狼對各隊的逐場彙整、偏離程度、標籤、勝負關鍵因子
// 資料：逐場 bundle（gamesData.loadSeasonGames）；單隊頁另用單場 box、30 隊本季檔案、球員整季平均（build_matchup.py）
// 數值一律走 GameAgg.metricOf（百分比以 Σ分子/Σ分母 重算），與 Splits／單場頁同一套規則
// 比較基準是「各季自己的平均」（2026-12-24 起；以前用整個範圍的平均，球季之間的打法變化會被算成對手造成的）：
// 偏離程度 z ＝（子集值 − 各季平均依子集場數加權）÷ 標準誤，標準誤＝逐場殘差（該場 − 當季平均）的標準差 ÷ √子集場數：
//   只交手 2 場的極端值會被壓下去，10 場的穩定差異會浮上來（排序、上色都看 z，不看原始差距）
// 門檻集中在 constants.js 的 MATCHUP_RULES
window.Matchup = (function () {
    const GA = window.GameAgg;
    const rules = () => window.MATCHUP_RULES;
    const isNum = window.Num.isNum;
    const round1 = window.Num.round1;
    const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

    // 失分（逐場推得：得分 − 正負值）。舊場次沒有對手數據，這是唯一跨所有賽季都有的防守結果
    const OPP_PTS_DEF = { key: 'OPP_PTS', label: '失分', englishLabel: 'Opp PTS', betterIsLarger: false };
    const MARGIN_DEF = { key: 'PLUS_MINUS', label: '場均分差', englishLabel: '+/-' };
    // 勝負關鍵因子排除：分差、得分、失分本身就是比賽結果，比勝敗必然差最多，沒有資訊量
    const FACTOR_EXCLUDE = ['PLUS_MINUS', 'PTS', 'OPP_PTS'];

    // 對手三碼（與 GameAgg.splitBySeries 同規則）：'MIN @ DEN' / 'MIN vs. DEN' → 'DEN'
    const oppOf = m => String(m || '').replace(/^.*?(vs\.|@)\s*/, '').trim();

    // ── 範圍 ──
    // 可用賽季（新→舊）：當季＋歷史賽季（休賽期當季就是最新的歷史賽季，去重）
    function seasonList() {
        const cur = window.CURRENT_SEASON;
        return [cur, ...(window.HISTORY_SEASONS || []).filter(s => s !== cur)].sort().reverse();
    }

    // mode：'recent'（近三季，預設）／'cur'（只看本季）／'YYYY-YY'（指定賽季）
    // 近三季固定是本季＋前兩季（2026-12-24 起；以前本季未滿 41 場時多含一季）
    // label：完整名稱；span：只有起訖賽季（旁邊已有範圍選單時用）
    function windowSeasons(mode) {
        const all = seasonList();
        const cur = all[0];
        if (mode === 'cur') return { mode, seasons: [cur], label: `只看本季（${cur}）`, span: cur };
        if (mode && mode !== 'recent' && all.includes(mode)) return { mode, seasons: [mode], label: `${mode} 賽季`, span: mode };
        const seasons = all.slice(0, 3), span = `${seasons[seasons.length - 1]}～${seasons[0]}`;
        return { mode: 'recent', seasons, label: `近三季：${span}`, span };
    }

    // 逐場加上 season/type/oppAbbr 與推導欄位；不改動快取裡的 bundle 物件
    // 注意 bundle 新場次的 g.opp 是「對手球隊數據」物件，所以對手三碼另放 oppAbbr
    // 失分只對球隊有意義（球員的正負值是在場時段），球員 bundle 不推導
    function decorate(g, season, type, isPlayer) {
        const s = g.stats || {};
        const stats = !isPlayer && isNum(s.PTS) && isNum(s.PLUS_MINUS) ? { ...s, OPP_PTS: s.PTS - s.PLUS_MINUS } : s;
        return { ...g, stats, season, type, oppAbbr: g.oppAbbr || oppOf(g.matchup) };
    }

    // typeFilter：'all'（例行＋季後，預設）／'regular'／'playoffs'。季後賽 bundle 不存在時該季該賽別為空
    // playerId：給了就讀該球員的逐場 bundle（各季最多 2 份；該季不在隊上的 doc 不存在，回空）
    async function loadWindowGames(seasons, typeFilter, playerId) {
        const types = typeFilter === 'regular' ? ['regular'] : typeFilter === 'playoffs' ? ['playoffs'] : ['regular', 'playoffs'];
        const parts = await Promise.all(seasons.flatMap(season => types.map(type =>
            window.loadSeasonGames(season, type, playerId ? 'PLAYER' : 'TEAM', playerId)
                .then(r => (r.games || []).map(g => decorate(g, season, type, !!playerId))))));
        return parts.flat().sort(byDate);
    }

    // ── 指標 ──
    // 指標組：與 Splits 同源（直接吃 window.*Defs，新增指標自動納入）；基本組多一個推導的「失分」。
    // 球隊畫面拿掉 playerOnly 指標（球隊 endpoint 沒有這欄）。實際有沒有資料由呼叫端以 hasData 再濾
    function groupDefs(viewMode) {
        const team = viewMode !== 'PLAYER';
        const base = window.SPLITS_BASE_DEF;
        const baseDef = team ? { ...base, metrics: [base.metrics[0], OPP_PTS_DEF, ...base.metrics.slice(1)] } : base;
        const zones = (window.shootingDefs || []).find(d => d.id === 'ShotZones');
        const defense = (window.defenseDefs || [])
            .filter(d => (window.GAME_DEFENSE_IDS || []).includes(d.id))
            // 2026-11 加的兩分／護框等（DEF_NEW_KEYS）只有本季有逐場，近三季範圍幾乎全空 → 對戰頁不列
            .map(d => ({ ...d, metrics: d.metrics.filter(m => !(team && m.playerOnly) && !(window.DEF_NEW_KEYS || []).includes(m.key)) }))
            .filter(d => d.metrics.length);
        return [
            { key: 'base', label: '基本', defs: [baseDef] },
            { key: 'zones', label: '投籃分區', defs: zones ? [zones] : [] },
            { key: 'tracking', label: 'Tracking', defs: window.trackingDefs || [] },
            { key: 'defense', label: '防守', defs: defense },
        ];
    }

    // 對戰頁另外當成「次數類、不分好壞」的指標：出手多、傳球多不等於打得好
    const VOLUME_KEYS = ['CATCH_SHOOT_FGA', 'PULL_UP_FGA', 'PASSES_MADE'];

    // 指標組平鋪成不重複的指標清單（STL/REB 等在多組出現，先出現者為準），每項帶所屬組
    function flatMetrics(groups) {
        const seen = new Set(), out = [];
        (groups || []).forEach(gr => gr.defs.forEach(d => d.metrics.forEach(m => {
            if (seen.has(m.key)) return;
            seen.add(m.key);
            out.push({ ...m, group: gr.key, defId: d.id, neutral: !!m.neutral || VOLUME_KEYS.includes(m.key) });
        })));
        return out;
    }

    // 單場值。球隊與球員 bundle 都把當場數據放在 game.stats（GameAgg 'TEAM' 語意，同 Splits）。
    // 比率的分母為 0（例：沒罰球的 FT%）視為無值，不當 0——否則會灌進標準差
    function gameValue(g, key) {
        const e = g.stats;
        if (!e) return null;
        const den = GA.RATIO_DEFS[key] ? GA.RATIO_DEFS[key][1] : GA.EFG_DEFS[key] ? GA.EFG_DEFS[key][2] : null;
        if (den && !(e[den] > 0)) return null;
        const v = GA.metricOf([g], null, 'TEAM', key);
        return isNum(v) ? v : null;
    }
    // 只保留這個指標有值的場次（舊賽季缺欄位的場次不可被當 0 拉低平均）
    const withValue = (games, key) => games.filter(g => gameValue(g, key) !== null);

    // 範圍基準：範圍值（加權）、各季平均 means、逐場殘差的標準差 sd。之後對任意子集算偏離都用這份（逐場值只算一次）
    // 某季有值的場次不到 seasonBaseMin（開季、只看季後賽）→ 那一季改用範圍值當基準，免得拿一兩場當「平均」
    function baseline(games, key) {
        const vals = new Map();
        games.forEach(g => { const v = gameValue(g, key); if (v !== null) vals.set(g, v); });
        const xs = [...vals.values()];
        if (xs.length < 2) return null;
        const has = [...vals.keys()], value = GA.metricOf(has, null, 'TEAM', key), means = {};
        [...new Set(has.map(g => g.season))].forEach(s => {
            const gs = has.filter(g => g.season === s);
            means[s] = gs.length >= rules().seasonBaseMin ? GA.metricOf(gs, null, 'TEAM', key) : value;
        });
        const sd = window.Num.sd(has.map(g => vals.get(g) - means[g.season]));
        return { key, vals, sd, means, n: has.length, value };
    }

    // 子集相對各季平均的偏離。回傳 {value, base（各季平均依子集場數加權）, diff, n, se, z, tone}；子集沒有值 → null
    //   n = 1 時給值與差距、z 為 null（單場不談偏離程度）
    //   tone：'good' / 'bad'（依 betterIsLarger 換算方向）、'neutral'（次數類指標不分好壞）、差距為 0 時 null
    function deviation(base, subset, def) {
        if (!base) return null;
        const has = subset.filter(g => base.vals.has(g));
        if (!has.length) return null;
        const value = GA.metricOf(has, null, 'TEAM', base.key);
        if (!isNum(value)) return null;
        const n = has.length;
        const ref = has.reduce((a, g) => a + base.means[g.season], 0) / n;
        const diff = round1(round1(value) - round1(ref));   // 用畫面上的數字相減，避免差 0.1
        const se = base.sd / Math.sqrt(n);
        const z = n >= 2 && se > 0 ? (value - ref) / se : null;
        const dir = def && def.betterIsLarger === false ? -1 : 1;
        const tone = def && def.neutral ? 'neutral' : diff === 0 ? null : diff * dir > 0 ? 'good' : 'bad';
        return { value, base: ref, diff, n, se, z, goodZ: z === null ? null : (def && def.neutral ? 0 : z * dir), tone };
    }

    // ── 對手彙整 ──
    const avg = (gs, f) => {
        const xs = gs.map(f).filter(isNum);
        return xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
    };
    function record(gs) {
        const W = gs.filter(g => g.wl === 'W').length, L = gs.filter(g => g.wl === 'L').length;
        return { n: gs.length, W, L, margin: avg(gs, g => g.stats && g.stats.PLUS_MINUS) };
    }
    function summarize(abbr, games) {
        const gs = games.slice().sort(byDate);
        const seasons = [...new Set(gs.map(g => g.season))].sort().reverse();
        return {
            abbr, name: window.teamName ? window.teamName(abbr) : abbr, games: gs,
            ...record(gs),
            pts: avg(gs, g => g.stats && g.stats.PTS),
            oppPts: avg(gs, g => g.stats && g.stats.OPP_PTS),
            home: record(gs.filter(g => (g.matchup || '').includes('vs.'))),
            away: record(gs.filter(g => (g.matchup || '').includes('@'))),
            last5: gs.slice(-5).map(g => ({ date: g.date, wl: g.wl, type: g.type })),
            playoffGames: gs.filter(g => g.type === 'playoffs').length,
            bySeason: seasons.map(s => ({ season: s, ...record(gs.filter(g => g.season === s)) })),
        };
    }
    // 每個對手一列（依場均分差由高到低）
    function byOpponent(games) {
        const map = {};
        games.forEach(g => { if (g.oppAbbr) (map[g.oppAbbr] = map[g.oppAbbr] || []).push(g); });
        return Object.keys(map).map(a => summarize(a, map[a])).sort((a, b) => (b.margin || 0) - (a.margin || 0));
    }

    // 標籤（中性字眼，見 MATCHUP_TAGS）：每列加 marginDev（場均分差的偏離）、rivalScore 與 tag（'rival'|'favorable'|'tough'|null）
    // 勁敵：場數 ≥ minGames 的對手中，rivalScore（交手總場數＋季後賽場數）前 rivalTopN 名；同分依季後賽場數、再依隊名排，結果固定
    //（不設場數門檻的話，開季只看本季時打過 1 場的對手也會被標成勁敵）
    function tagOpponents(rows, games) {
        const R = rules();
        const base = baseline(games, 'PLUS_MINUS');
        const out = rows.map(r => ({ ...r, marginDev: deviation(base, r.games, MARGIN_DEF), rivalScore: r.n + r.playoffGames, tag: null }));
        out.filter(r => r.n >= R.minGames)
            .sort((a, b) => b.rivalScore - a.rivalScore || b.playoffGames - a.playoffGames || (a.abbr < b.abbr ? -1 : 1))
            .slice(0, R.rivalTopN).forEach(r => { r.tag = 'rival'; });
        const pool = out.filter(r => !r.tag && r.n >= R.minGames && r.marginDev && r.marginDev.z !== null)
            .sort((a, b) => b.marginDev.z - a.marginDev.z);
        pool.filter(r => r.marginDev.z >= R.tagMinZ).slice(0, R.topN).forEach(r => { r.tag = 'favorable'; });
        pool.slice().reverse().filter(r => r.marginDev.z <= -R.tagMinZ).slice(0, R.topN).forEach(r => { r.tag = 'tough'; });
        return out;
    }

    // 勝負關鍵因子：範圍內勝場 vs 敗場，逐指標算標準化差 d ＝（勝場平均 − 敗場平均）÷ 合併標準差（逐場值）。
    // 不分對手，所以不受單一對手場數少的影響。回傳依 |d| 排序的前 factorTopN 名
    function keyFactors(games, groups) {
        const W = games.filter(g => g.wl === 'W'), L = games.filter(g => g.wl === 'L');
        const out = [];
        flatMetrics(groups || groupDefs('TEAM')).forEach(m => {
            if (FACTOR_EXCLUDE.includes(m.key)) return;
            const xw = W.map(g => gameValue(g, m.key)).filter(v => v !== null);
            const xl = L.map(g => gameValue(g, m.key)).filter(v => v !== null);
            if (xw.length < 3 || xl.length < 3) return;
            const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
            const ss = (xs, mu) => xs.reduce((a, b) => a + (b - mu) * (b - mu), 0);
            const mw = mean(xw), ml = mean(xl);
            const sp = Math.sqrt((ss(xw, mw) + ss(xl, ml)) / (xw.length + xl.length - 2));
            if (!(sp > 0)) return;
            const d = (mw - ml) / sp;
            const wv = GA.metricOf(withValue(W, m.key), null, 'TEAM', m.key);
            const lv = GA.metricOf(withValue(L, m.key), null, 'TEAM', m.key);
            out.push({ key: m.key, metric: m, d, w: wv, l: lv, nW: xw.length, nL: xl.length });
        });
        return out.sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, rules().factorTopN);
    }

    // ── 本季雙方對照（30 隊本季檔案 {season}_teams，build_matchup.py）──
    const PT_LABEL = { Transition: '轉換進攻', Isolation: '單打', PRBallHandler: '擋拆持球者', PRRollMan: '擋拆掩護者', Postup: '背框單打',
        Spotup: '定點投射', Handoff: '手遞手', OffScreen: '繞掩護', OffRebound: '進攻籃板後' };
    const ZONE_LABEL = [['RA', '合理衝撞區'], ['PAINT', '禁區其他'], ['MID', '中距離'], ['C3', '底角三分'], ['AB3', '非底角三分']];
    // off 隊進攻 × def 隊防守，每列 {key, group, label, note, dp, a（進攻方值與名次）, b（防守方）, gap, edge, use}
    //   gap＝防守名次 − 進攻名次：正＝進攻方占優；|gap| ≥ edgeRank 才算占優（edge ±1）
    //   use：出手或回合太少的項目（分區場均出手 < edgeMinFga、Playtype 占比 < edgeMinFreq）不判斷占優
    function compareRows(doc, off, def) {
        const R = rules(), A = doc.teams[off], B = doc.teams[def];
        if (!A || !B) return [];
        const v = (t, f) => ({ v: t.v[f], r: t.r[f] }), fx = window.fix1;
        const pt = (t, side, k) => { const x = (t.pt[side] || {})[k]; return x ? { v: x[0], r: x[1], f: x[2] } : {}; };
        const rows = [
            { key: 'RATING', group: '整體', label: '進攻效率', note: '每 100 回合', dp: 1, a: v(A, 'OFF_RATING'), b: v(B, 'DEF_RATING'), use: true },
            { key: 'OREB', group: '整體', label: '進攻籃板率', note: '對手防守籃板率', dp: 1, a: v(A, 'OREB_PCT'), b: v(B, 'DREB_PCT'), use: true },
            { key: 'TOV', group: '整體', label: '失誤率', note: '對手場均抄截', dp: 1, a: v(A, 'TM_TOV_PCT'), b: v(B, 'STL'), use: true },
            ...ZONE_LABEL.map(([z, label]) => ({ key: z, group: '投籃分區命中率', label, note: `場均出手 ${isNum(A.v[`${z}_FGA`]) ? fx(A.v[`${z}_FGA`]) : '—'}`, dp: 1,
                a: v(A, `${z}_FG_PCT`), b: v(B, `${z}_OPP_FG_PCT`), use: A.v[`${z}_FGA`] >= R.edgeMinFga })),
            ...Object.keys(PT_LABEL).map(k => {
                const a = pt(A, 'off', k);
                return { key: k, group: 'Playtype', label: PT_LABEL[k], note: isNum(a.f) ? `占 ${fx(a.f)}% 回合` : '沒有資料', dp: 2, a, b: pt(B, 'def', k), use: a.f >= R.edgeMinFreq };
            }).sort((x, y) => (y.a.f || 0) - (x.a.f || 0)),
        ];
        return rows.map(r => {
            const gap = isNum(r.a.r) && isNum(r.b.r) ? r.b.r - r.a.r : null;
            return { ...r, off, def, gap, edge: r.use && gap !== null && Math.abs(gap) >= R.edgeRank ? Math.sign(gap) : 0 };
        });
    }
    // 兩個方向合起來，名次差最多的前 n 項；win＝占優的那隊
    function compareKeys(doc, team, n = 5) {
        return [...compareRows(doc, 'MIN', team), ...compareRows(doc, team, 'MIN')].filter(r => r.edge)
            .map(r => ({ ...r, win: r.edge > 0 ? r.off : r.def })).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, n);
    }

    // ── 交手場次的單場文件 → 交手紀錄、雙方主力 ──
    const boxOf = d => { const b = d && d.team && d.team.box; return b && (b.teams || []).length === 2 ? b : null; };
    // 上場分鐘："26:17" 字串或數字；"0:00"、空字串＝沒上場
    const minutesOf = v => (isNum(v) ? v : typeof v === 'string' && v.includes(':') ? Number(v.split(':')[0]) + Number(v.split(':')[1]) / 60 : 0);
    // 交手紀錄（新→舊）：q＝四節與延長的 [灰狼, 對手]；outMe／outOp＝缺陣主力（該季例行賽場均 ≥ absMe／absOp 分鐘），沒有 box 或場均文件回 null
    function gameRows(opp, docs, avg) {
        const R = rules();
        return opp.slice().sort((a, b) => byDate(b, a)).map(g => {
            const box = boxOf(docs[g.date]), ps = avg[g.season] && avg[g.season].players;
            const periods = mine => (box && (box.teams.find(x => (x.tricode === 'MIN') === mine) || {}).periods) || [];
            const pa = periods(true), pb = periods(false);
            // NBA 偶爾回空殼 summary（2025-11-19）：沒有每節比分也沒有未出賽名單 → 不能當成「無人缺陣」
            const known = box && ps && (pa.length > 0 || (box.inactives || []).length > 0);
            const out = (mine, min) => (known ? window.Avail.outOf(box, mine).filter(p => ((ps[p.id] || {}).m || 0) >= min) : null);
            return { date: g.date, season: g.season, type: g.type, home: !(g.matchup || '').includes('@'), pts: g.stats.PTS, opp: g.stats.OPP_PTS,
                q: pa.length >= 4 && pb.length === pa.length ? pa.map((x, i) => [x.pts, pb[i].pts]) : null, outMe: out(true, R.absMe), outOp: out(false, R.absOp) };
        });
    }
    // 第 1～4 節各場平均分差；沒有任何一場有每節比分 → null
    function quarterDiffs(rows) {
        const has = rows.filter(r => r.q);
        return has.length ? { n: has.length, avg: [0, 1, 2, 3].map(i => has.reduce((a, r) => a + r.q[i][0] - r.q[i][1], 0) / has.length) } : null;
    }
    // 雙方主力。now＝本季球員場均文件：依本季場均上場時間列現役（≥ rosterMin 分鐘），灰狼另列交手 ≥ minGames 場的已離隊球員；
    //   now 為 null（看過去某一季，或開季還沒有名單）→ 列範圍內實際交手的人，依上場時間
    // 每人 {pid, name, vs: {n, min, pts, reb, ast, base}|null, season: 本季場均|null, gone}
    //   vs.base＝他自己各季例行賽場均，依「在哪一季打過幾場」加權；任一季沒有他的場均 → null（畫面寫 —）
    function peopleView(opp, docs, avg, team, now) {
        const R = rules(), abbr = window.SplitCond.abbr, acc = { me: {}, op: {} };
        const add = (side, pid, name, season, st) => {
            const min = minutesOf(st && st.MIN);
            if (!pid || !(min > 0)) return;
            (acc[side][pid] = acc[side][pid] || { pid: String(pid), name: abbr(name), gs: [] }).gs.push({ season, min, pts: st.PTS || 0, reb: st.REB || 0, ast: st.AST || 0 });
        };
        opp.forEach(g => {
            const d = docs[g.date], box = boxOf(d);
            if (box) box.players.forEach(p => { if (p.tricode !== 'MIN') add('op', p.personId, p.name, g.season, p.stats); });
            Object.entries((d && d.player && d.player.players) || {}).forEach(([name, st]) => add('me', st && st.playerId, name, g.season, st));
        });
        const KEYS = { pts: 'p', reb: 'r', ast: 'a' };
        const finish = ({ pid, name, gs }) => {
            const mean = f => gs.reduce((a, x) => a + f(x), 0) / gs.length;
            const ref = s => ((avg[s] && avg[s].players) || {})[pid], ok = gs.every(x => ref(x.season));
            const vs = { n: gs.length, min: mean(x => x.min), base: ok ? {} : null };
            Object.entries(KEYS).forEach(([k, f]) => { vs[k] = mean(x => x[k]); if (ok) vs.base[k] = mean(x => ref(x.season)[f]); });
            return { pid, name, vs, season: null, gone: false };
        };
        const played = { me: Object.values(acc.me).map(finish), op: Object.values(acc.op).map(finish) };
        const byMin = xs => xs.sort((a, b) => b.vs.min - a.vs.min);
        if (!now || !now.players) return { me: byMin(played.me), op: byMin(played.op) };
        const roster = (tri, xs) => Object.entries(now.players).filter(([, p]) => p.t === tri && p.m >= R.rosterMin).sort((a, b) => b[1].m - a[1].m)
            .map(([pid, p]) => ({ pid, name: abbr(p.n), vs: (xs.find(x => x.pid === pid) || {}).vs || null, season: { pts: p.p, reb: p.r, ast: p.a }, gone: false }));
        const gone = byMin(played.me.filter(x => x.vs.n >= R.minGames && (now.players[x.pid] || {}).t !== 'MIN')).map(x => ({ ...x, gone: true }));
        return { me: [...roster('MIN', played.me), ...gone], op: roster(team, played.op) };
    }

    // 賽前預覽文件 → 還沒打的比賽（today 起，由近到遠）；team 給了只留對這隊的
    function upcoming(preview, today, team) {
        return ((preview && preview.games) || []).filter(g => g.status === 1 && g.date >= today && (!team || g.opp === team)).sort(byDate);
    }

    return {
        OPP_PTS_DEF, MARGIN_DEF, oppOf, seasonList, windowSeasons, decorate, loadWindowGames,
        groupDefs, flatMetrics, gameValue, withValue, baseline, deviation, byOpponent, tagOpponents, keyFactors,
        compareRows, compareKeys, boxOf, gameRows, quarterDiffs, peopleView, upcoming,
    };
})();
