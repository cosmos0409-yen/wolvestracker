// NBA Inside the Game 純計算（window.ITG；Node 測 tests/js/itg.test.js）。2026-12-19 起
// 資料：loadItg(season, type) 讀的 wolves_games_index/{season}_{type}_itg（後端 nba_common.write_itg_doc）
//   pairs.off/def：[{a, b, cov, GP, POSS, PTS, BALL_SCREENS, 各動作次數…}]，只存次數、0 不存（缺值當 0），比率在這裡算
//     進攻端 a＝持球者、b＝掩護者；防守端 a＝防守持球者、b＝防守掩護者；cov＝'All' 或防守掩護者的策略
//   bsTeam.off/def：{三碼: 列}（含後端推得的 PTS_PER_POSS、BS_PG、PCT_*）；players：{PlayerID: 縮寫名}
//   handle：{n, games, mine: 灰狼的持球片段, top}（NBA 只收 60 分以上）；zone.off/def：{三碼: 列}（2026-12-19 Phase 5 起前端讀）
// 用語（2026-12-19 使用者定）：roll 順下／pop 外拆／slip 假擋順下／ghost 假掩護；drop 沉退／switch 換防／blitz 夾擊／show 上提後回位／
//   up to touch 上提貼防／contain 延阻；over 擠過掩護／under 走掩護下方；reject 回絕掩護
// 門檻與排序規則都集中在下面的常數，改一處即可
(function () {
    // 防守掩護者的策略（pairs 的 cov 值、欄位尾碼 SC_DEF_*）
    const COV = [
        { key: 'Drop', f: 'DROP', label: '沉退', color: '#236192' },
        { key: 'Switch', f: 'SWITCH', label: '換防', color: '#FBBF24' },
        { key: 'Blitz', f: 'BLITZ', label: '夾擊', color: '#F97316' },
        { key: 'Show', f: 'SHOW', label: '上提後回位', color: '#A78BFA' },
        { key: 'Contain', f: 'CONTAIN', label: '延阻', color: '#60A5FA' },
        { key: 'Up to Touch', f: 'UP_TO_TOUCH', label: '上提貼防', color: '#12A150' },
        { key: 'Other', f: 'OTHER', label: '其他', color: '#475569' },
    ];
    // 掩護者動作（SC_*）、防守持球者（BH_DEF_*）
    const SCR = [
        { f: 'ROLL', label: '順下', color: '#12A150' }, { f: 'POP', label: '外拆', color: '#236192' },
        { f: 'SLIP', label: '假擋順下', color: '#60A5FA' }, { f: 'GHOST', label: '假掩護', color: '#C4CED2' },
        { f: 'OTHER', label: '其他', color: '#475569' },
    ];
    const BHD = [
        { f: 'OVER', label: '擠過掩護', color: '#236192' }, { f: 'UNDER', label: '走掩護下方', color: '#60A5FA' },
        { f: 'SWITCH', label: '換防', color: '#FBBF24' }, { f: 'BLITZ', label: '夾擊', color: '#F97316' },
        { f: 'OTHER', label: '其他', color: '#475569' },
    ];
    const RULES = {
        fewPoss: 20,        // 回合數少於這個灰字標「樣本少」
        pairMin: 30,        // 組合頁預設只列擋拆 ≥ 30 次的組合
        playerMin: 10,      // 球員區塊：該角色擋拆少於這個不列
        mates: 3,           // 球員區塊列最常搭配的幾位
        bestDuoMin: 150,    // 最佳搭檔．二人組合：同場至少幾分鐘
        bestScreenMin: 40,  // 最佳搭檔．擋拆：至少幾次
        bestTop: 3,
    };
    const num = (r, k) => (r && typeof r[k] === 'number' ? r[k] : 0);
    const ppp = (r) => (num(r, 'POSS') ? num(r, 'PTS') / num(r, 'POSS') : null);
    const share = (r, k) => (num(r, 'BALL_SCREENS') ? num(r, k) / num(r, 'BALL_SCREENS') : null);
    // 一組分類的占比（分母＝這組分類的次數加總，和 NBA 網頁一致地以擋拆次數為基準時用 share）
    const mix = (r, cats, prefix) => {
        const tot = cats.reduce((s, c) => s + num(r, prefix + c.f), 0);
        return cats.map(c => ({ ...c, n: num(r, prefix + c.f), share: tot ? num(r, prefix + c.f) / tot : 0 }));
    };
    const pairsOf = (doc, side) => (doc && doc.pairs && doc.pairs[side]) || [];
    const pairKey = (r) => `${r.a}-${r.b}`;
    const nameOf = (doc, id) => ((doc && doc.players) || {})[String(id)] || String(id);
    // 組合清單（cov='All' 的列）；cov 給策略時另附該策略那一列（covRow）與占比（covShare）
    const pairRows = (doc, side, { cov = 'All', min = 0 } = {}) => {
        const rows = pairsOf(doc, side);
        const byCov = {};
        if (cov !== 'All') rows.forEach(r => { if (r.cov === cov) byCov[pairKey(r)] = r; });
        return rows.filter(r => r.cov === 'All' && num(r, 'BALL_SCREENS') >= min).map(r => {
            const covRow = cov === 'All' ? null : (byCov[pairKey(r)] || null);
            return { ...r, key: pairKey(r), ppp: ppp(r), covRow, covShare: covRow ? num(covRow, 'BALL_SCREENS') / num(r, 'BALL_SCREENS') : (cov === 'All' ? null : 0) };
        }).sort((x, y) => num(y, 'BALL_SCREENS') - num(x, 'BALL_SCREENS'));
    };
    // 一對組合遇到（防守端：使用）各種策略時：[{...策略, n, poss, ppp, share}]，依次數由多到少，0 次不列
    const breakdown = (doc, side, a, b) => {
        const rows = pairsOf(doc, side).filter(r => r.a === a && r.b === b);
        const all = rows.find(r => r.cov === 'All');
        const tot = num(all, 'BALL_SCREENS');
        return COV.map(c => {
            const x = rows.find(r => r.cov === c.key);
            return { ...c, n: num(x, 'BALL_SCREENS'), poss: num(x, 'POSS'), ppp: ppp(x), share: tot ? num(x, 'BALL_SCREENS') / tot : 0 };
        }).filter(o => o.n > 0).sort((x, y) => y.n - x.n);
    };
    // 防守掩護者最常用的策略（「其他」不算）
    const topCoverage = (r) => COV.filter(c => c.key !== 'Other')
        .map(c => ({ ...c, share: share(r, `SC_DEF_${c.f}`) || 0 })).sort((x, y) => y.share - x.share)[0] || null;
    const teamRow = (doc, side, ab = 'MIN') => (doc && doc.bsTeam && doc.bsTeam[side] && doc.bsTeam[side][ab]) || null;
    // 全聯盟加總（聯盟平均占比用）
    const leagueSum = (doc, side) => {
        const out = {};
        Object.values((doc && doc.bsTeam && doc.bsTeam[side]) || {}).forEach(r => Object.keys(r).forEach(k => {
            if (typeof r[k] === 'number' && !k.startsWith('PCT_') && k !== 'PTS_PER_POSS' && k !== 'BS_PG') out[k] = (out[k] || 0) + r[k];
        }));
        return out;
    };
    const leagueAvg = (doc, side, fn) => {
        const rows = Object.values((doc && doc.bsTeam && doc.bsTeam[side]) || {});
        const vals = rows.map(fn).filter(x => typeof x === 'number' && isFinite(x));
        return vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null;
    };
    // 球員某一角色的合計：role 'A'＝持球者（防守端：防守持球者）、'B'＝掩護者（防守端：防守掩護者）。
    // 同一回合兩對組合各擋一次時兩對都會算到 → 回合數與每回合得分是近似值（畫面要註明）
    const playerAgg = (doc, side, role, pid) => {
        const me = role === 'A' ? 'a' : 'b', mate = role === 'A' ? 'b' : 'a';
        const all = pairsOf(doc, side).filter(r => r.cov === 'All');
        const rows = all.filter(r => r[me] === pid);
        const out = {};
        rows.forEach(r => Object.keys(r).forEach(k => {
            if (typeof r[k] === 'number' && !['a', 'b', 'GP', 'TEAM_POSS'].includes(k)) out[k] = (out[k] || 0) + r[k];
        }));
        // 場數：這名球員在任何組合（兩種角色）出現過的最多場次，近似他的出賽數
        const gps = all.filter(r => r.a === pid || r.b === pid).map(r => num(r, 'GP'));
        out.gp = gps.length ? Math.max(...gps) : 0;
        out.ppp = ppp(out);
        out.mates = rows.slice().sort((x, y) => num(y, 'BALL_SCREENS') - num(x, 'BALL_SCREENS')).slice(0, RULES.mates)
            .map(r => ({ id: r[mate], n: num(r, 'BALL_SCREENS'), poss: num(r, 'POSS'), ppp: ppp(r) }));
        return out;
    };
    // 最佳搭檔．二人組合（組合文件 groups['2']）：同場 ≥ bestDuoMin 分鐘依淨效率排前 bestTop；一起最多的那位不在前面時補上（most: true）
    const bestDuos = (lineups, pid) => {
        const duos = (((lineups || {}).groups || {})['2'] || []).filter(d => d.ids.includes(pid)).map(d => ({ ...d, mate: d.ids.find(x => x !== pid) }));
        const good = duos.filter(d => (d.min || 0) >= RULES.bestDuoMin).sort((x, y) => y.net - x.net).slice(0, RULES.bestTop);
        const most = duos.slice().sort((x, y) => y.min - x.min)[0];
        return most && !good.includes(most) ? [...good, { ...most, most: true }] : good;
    };
    // 最佳搭檔．擋拆（進攻端，不分他持球或他掩護）：≥ bestScreenMin 次依每回合得分排前 bestTop；補「最常」
    const bestScreens = (doc, pid) => {
        const all = pairsOf(doc, 'off').filter(r => r.cov === 'All');
        const rows = [...all.filter(r => r.a === pid).map(r => ({ r, mate: r.b, role: 'handler' })),
            ...all.filter(r => r.b === pid).map(r => ({ r, mate: r.a, role: 'screener' }))]
            .map(o => ({ ...o, n: num(o.r, 'BALL_SCREENS'), poss: num(o.r, 'POSS'), ppp: ppp(o.r), roll: share(o.r, 'SC_ROLL') }));
        const good = rows.filter(o => o.n >= RULES.bestScreenMin).sort((x, y) => y.ppp - x.ppp).slice(0, RULES.bestTop);
        const most = rows.slice().sort((x, y) => y.n - x.n)[0];
        return most && !good.includes(most) ? [...good, { ...most, most: true }] : good;
    };
    // ── 持球分數（handle：{n, games, mine: 灰狼片段, top}；NBA 只收 60 分以上）2026-12-19 起 ──
    const MOVES = [
        { f: 'THROUGH_LEGS_COUNT', label: '胯下' }, { f: 'BEHIND_BACK_COUNT', label: '背後' },
        { f: 'SPIN_COUNT', label: '轉身' }, { f: 'HAND_SWITCH_COUNT', label: '換手' },
    ];
    // "10:16"／"33.2" → 秒
    const clockSec = (s) => {
        const t = String(s == null ? '' : s);
        if (t.includes(':')) { const [m, x] = t.split(':'); return Number(m) * 60 + Number(x); }
        return Number(t) || 0;
    };
    const segSeconds = (x) => Math.max(0, Math.round(clockSec(x.START_GAME_CLOCK) - clockSec(x.END_GAME_CLOCK)));
    const handleOf = (doc) => (doc && doc.handle) || null;
    // 一場（美東日期）的灰狼片段，依節次與時間先後
    // 分數最高的 n 段，維持原本（比賽時間）順序
    const topHandles = (list, n) => {
        const top = new Set([...list].sort((a, b) => b.HANDLE_SCORE - a.HANDLE_SCORE).slice(0, n));
        return list.filter(x => top.has(x));
    };
    const gameHandles = (doc, date) => ((handleOf(doc) || {}).mine || [])
        .filter(x => x.date === date)
        .sort((a, b) => (a.PERIOD || 0) - (b.PERIOD || 0) || clockSec(b.START_GAME_CLOCK) - clockSec(a.START_GAME_CLOCK));
    // 一名球員整季：段數、灰狼內排第幾多（同段數同名次）、場數、最高、平均、招式合計、最高分前 top 段
    const playerHandles = (doc, pid, top = 5) => {
        const all = (handleOf(doc) || {}).mine || [];
        const mine = all.filter(x => x.PLAYER_ID === pid);
        if (!mine.length) return null;
        const cnt = {};
        all.forEach(x => { cnt[x.PLAYER_ID] = (cnt[x.PLAYER_ID] || 0) + 1; });
        const rank = 1 + Object.values(cnt).filter(c => c > mine.length).length;
        const sc = mine.map(x => x.HANDLE_SCORE || 0);
        return {
            n: mine.length, teamN: all.length, rank, games: new Set(mine.map(x => x.GAME_ID)).size,
            best: Math.max(...sc), avg: sc.reduce((s, v) => s + v, 0) / sc.length,
            moves: [...MOVES.map(m => ({ ...m, n: mine.reduce((s, x) => s + num(x, m.f), 0) })),
                { f: 'DEFENDER_ON_GROUND', label: '晃倒防守者', n: mine.filter(x => x.DEFENDER_ON_GROUND).length }],
            top: mine.slice().sort((a, b) => (b.HANDLE_SCORE || 0) - (a.HANDLE_SCORE || 0)).slice(0, top),
        };
    };

    // ── 區域聯防（zone.off／zone.def：{三碼: 列}）。進攻端＝該隊碰到 zone；防守端＝該隊自己用 zone ──
    // 每回合得分是 NBA 口徑（半場、推定不含罰球），只拿來比 zone 對人盯人，不跟站內效率並列
    const ZONE_SMALL = 100;   // zone 回合少於這個顯示「樣本小」
    // 比較列：lower＝進攻端時越低越好（防守端反過來）；null＝不分好壞；scale＝橫條滿格的值
    const ZONE_ROWS = [
        { z: 'PTS_PER_POSS_ZONE', m: 'PTS_PER_POSS_NO_ZONE', off: '每回合得分', def: '每回合失分', sub: '半場、不含罰球', kind: 'ppp', lower: false, scale: 1.3 },
        { z: 'FG_PCT_ZONE', m: 'FG_PCT_NO_ZONE', off: '命中率', def: '對手命中率', sub: 'FG%', kind: 'pct', lower: false, scale: 0.7 },
        { z: 'FG3_PCT_ZONE', m: 'FG3_PCT_NO_ZONE', off: '三分命中率', def: '對手三分命中率', sub: '3P%', kind: 'pct', lower: false, scale: 0.7 },
        { z: 'PCT_FGA_3PT_ZONE', m: 'PCT_FGA_3PT_NO_ZONE', off: '三分出手占比', def: '對手三分出手占比', sub: '不分好壞', kind: 'pct', lower: null, scale: 0.7 },
        { z: 'PCT_TOV_ZONE', m: 'PCT_TOV_NO_ZONE', off: '失誤率', def: '逼出失誤率', sub: null, kind: 'pct', lower: true, scale: 0.25 },
        { z: 'OREB_PCT_ZONE', m: 'OREB_PCT_NO_ZONE', off: '進攻籃板率', def: '對手進攻籃板率', sub: 'OREB%', kind: 'pct', lower: false, scale: 0.6 },
    ];
    const zoneTable = (doc, side) => (doc && doc.zone && doc.zone[side]) || null;
    const zoneRow = (doc, side, ab = 'MIN') => (zoneTable(doc, side) || {})[ab] || null;
    // 30 隊中第幾（desc＝由大到小；同值同名次）
    const tableRank = (table, ab, k, desc = true) => {
        const v = table && table[ab] && table[ab][k];
        if (typeof v !== 'number') return null;
        const vals = Object.values(table).map(r => r[k]).filter(x => typeof x === 'number');
        return { rank: 1 + vals.filter(x => (desc ? x > v : x < v)).length, n: vals.length };
    };
    // 一列在該端是不是「越低越好」：進攻端照 lower，防守端反過來（null 不分好壞）
    const zoneLowerBetter = (r, side) => (r.lower === null ? null : side === 'off' ? r.lower : !r.lower);
    // 對手防擋拆（防守掩護者的策略）：占比、聯盟平均、差值；「其他」不列，依占比由多到少
    const coverageVsLeague = (doc, ab) => {
        const row = teamRow(doc, 'def', ab);
        if (!row) return null;
        return COV.filter(c => c.key !== 'Other').map(c => {
            const k = `SC_DEF_${c.f}`;
            const v = share(row, k) || 0, avg = leagueAvg(doc, 'def', r => share(r, k));
            return { ...c, share: v, avg, diff: avg === null ? null : v - avg };
        });
    };

    // ── 賽後 Blueprint（wolves_blueprints/{日期}；後端 nba_common.blueprint_doc）2026-12-19 起 ──
    // shots：[{p 節, gc 比賽時間, sc 進攻時間, t3, m 進了沒, s 射手, tm 三碼, d 最近防守者, xfg, cd 干擾距離(吋), dist 出手距離(呎), x, y …}]
    const bpShots = (doc, tm) => ((doc && doc.shots) || []).filter(s => !tm || s.tm === tm);
    // 一組出手：n 球、m 進、e 預期進球（xfg 加總）、xfg 平均預期命中率、fg 實際命中率、diff＝fg − xfg
    const bpAgg = (list) => {
        const xs = (list || []).filter(s => typeof s.xfg === 'number');
        const n = xs.length, m = xs.filter(s => s.m).length, e = xs.reduce((a, s) => a + s.xfg, 0);
        return { n, m, e, xfg: n ? e / n : null, fg: n ? m / n : null, diff: n ? (m - e) / n : null };
    };
    const bpTeam = (doc, tm) => {
        const sh = bpShots(doc, tm);
        return { all: bpAgg(sh), two: bpAgg(sh.filter(s => !s.t3)), three: bpAgg(sh.filter(s => s.t3)) };
    };
    // 球員列：依出手由多到少；dist＝最近防守者平均距離（呎，只算有干擾距離的球）
    const bpPlayers = (doc, tm) => {
        const by = {};
        bpShots(doc, tm).forEach(s => { (by[s.s] = by[s.s] || []).push(s); });
        return Object.keys(by).map(id => {
            const cd = by[id].filter(s => typeof s.cd === 'number');
            return { id: Number(id), ...bpAgg(by[id]), dist: cd.length ? cd.reduce((a, s) => a + s.cd, 0) / cd.length / 12 : null };
        }).sort((a, b) => b.n - a.n || b.m - a.m);
    };
    const bpHardest = (doc, tm, k = 3) => bpShots(doc, tm).filter(s => s.m && typeof s.xfg === 'number').sort((a, b) => a.xfg - b.xfg).slice(0, k);
    const bpName = (doc, id) => (((doc && doc.players) || {})[String(id)] || {}).n || String(id);

    window.ITG = { COV, SCR, BHD, RULES, num, ppp, share, mix, pairsOf, pairKey, nameOf, pairRows, breakdown, topCoverage,
        teamRow, leagueSum, leagueAvg, playerAgg, bestDuos, bestScreens,
        MOVES, clockSec, segSeconds, gameHandles, topHandles, playerHandles,
        ZONE_SMALL, ZONE_ROWS, zoneTable, zoneRow, tableRank, zoneLowerBetter, coverageVsLeague,
        bpShots, bpAgg, bpTeam, bpPlayers, bpHardest, bpName };
})();
