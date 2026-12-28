// 球員比較頁（#cmp=ID-名字~ID-名字[&sa=賽季][&sb=賽季][&t=賽別][&per=36][&pd=期間][&m=走勢指標][&tab=分頁][&g=細項類別]，獨立整頁）
// 只比兩位灰狼球員；計算全在 compareData.js 的 window.Compare
// 資料：逐場 bundle（數值只算灰狼場次）＋該季快照（Playtype、全季的在場／不在場；整季合併，季中轉隊者含他隊）＋組合文件（兩人同場、球員名單）
//   篩選期間時另讀全隊逐場 bundle：在場／不在場依全隊場次重算（GameAgg.onOff，同總覽）
// 兩人可各選賽季（sa／sb），賽別共用（t）；不同賽季時「兩人同場」不適用，走勢以「出賽第 N 場」對齊
// props：a、b（「ID-名字」，同網址）、sa、sb（''＝當季）、type（''＝依時節）、per（''／'36'）、pd（期間 kind）、metric、tab、g、onChange(patch)、loadSnap(season, type)
// 版面（2026-12-03 起，_mockup/compare-v2.html）：球員卡＋數值／期間常駐，下方四個分頁
//   重點（差距最大、基本數據、在場／不在場、兩人同場）／細項對照（投籃分區、持球與傳導、防守與拼勁，一次一類，子題卡片）／逐場走勢／Playtype
const CMP_COLORS = { a: '#12A150', b: '#60a5fa' };

const ComparePage = ({ a = '', b = '', sa = '', sb = '', type = '', per = '', pd = '', metric = '', tab = '', g = '', onChange, loadSnap }) => {
    const { useState, useEffect, useMemo } = React;
    const UI = window.UI, C = window.Compare;
    const tokId = (t) => window.UrlState.tokenPlayerId(t);
    const seasonA = sa || window.CURRENT_SEASON, seasonB = sb || window.CURRENT_SEASON;
    const typ = type || (seasonA === window.CURRENT_SEASON && (window.getSeasonPhase() || {}).type === 'playoffs' ? 'playoffs' : 'regular');
    const per36 = per === '36';
    const kind = C.PERIODS.some(p => p[0] === pd) ? pd : 'all';

    // ── 載入：兩季的組合文件（球員名單＋兩人同場）、兩人逐場、兩季快照 ──
    const [lu, setLu] = useState({});      // { 'season_type': doc|null }
    const [snaps, setSnaps] = useState({}); // { 'season_type': { player }|null }
    const [games, setGames] = useState({}); // { 'season_type_pid': games[] }
    // 任一份讀取失敗：不寫進上面的狀態（寫成 null 會被當成「沒有資料」），改在上方提示；重試只補讀還缺的
    const [loadErr, setLoadErr] = useState(null), [attempt, setAttempt] = useState(0);
    const failed = (what, off) => (e) => { console.error('compare load fail', what, e); if (!off()) setLoadErr(e); };
    const retry = () => { setLoadErr(null); setAttempt(n => n + 1); };
    const keyA = `${seasonA}_${typ}`, keyB = `${seasonB}_${typ}`;
    useEffect(() => {
        let off = false;
        [...new Set([keyA, keyB])].forEach(k => {
            const [s, t] = k.split('_');
            if (!(k in lu)) window.loadLineups(s, t).then(v => { if (!off) setLu(m => ({ ...m, [k]: v || null })); })
                .catch(failed(k, () => off));
            if (loadSnap && !(k in snaps)) loadSnap(s, t).then(v => { if (!off) setSnaps(m => ({ ...m, [k]: v || null })); })
                .catch(failed(k, () => off));
        });
        return () => { off = true; };
    }, [keyA, keyB, attempt]);

    // 球員名單（該季組合文件的球員，依總上場分鐘排序）
    const poolOf = (k) => {
        const d = lu[k];
        if (!d) return [];
        const mins = {};
        ((d.groups || {})['5'] || []).forEach(r => r.ids.forEach(id => { mins[id] = (mins[id] || 0) + (r.min || 0); }));
        const snapP = (snaps[k] || {}).player;
        return Object.keys(d.players || {}).map(Number).filter(id => mins[id] > 0).sort((x, y) => mins[y] - mins[x])
            .map(id => ({ id, short: d.players[id], name: C.snapName(snapP, id) || d.players[id], min: mins[id] }));
    };
    const poolA = poolOf(keyA), poolB = poolOf(keyB);
    // 預設：A＝名單第一位（上場最多）；B＝上場時間最接近 A 的另一位
    let idA = tokId(a), idB = tokId(b);
    if (!poolA.some(p => p.id === idA)) idA = poolA[0] ? poolA[0].id : null;
    if (!poolB.some(p => p.id === idB) || (idB === idA && keyA === keyB)) {
        const ref = (poolA.find(p => p.id === idA) || {}).min || 0;
        const cand = poolB.filter(p => !(p.id === idA && keyA === keyB)).sort((x, y) => Math.abs(x.min - ref) - Math.abs(y.min - ref));
        idB = cand[0] ? cand[0].id : null;
    }
    const pA = poolA.find(p => p.id === idA), pB = poolB.find(p => p.id === idB);
    const gKeyA = idA ? `${keyA}_${idA}` : '', gKeyB = idB ? `${keyB}_${idB}` : '';
    useEffect(() => {
        let off = false;
        [[gKeyA, seasonA, idA], [gKeyB, seasonB, idB]].forEach(([k, s, id]) => {
            if (!k || k in games) return;
            window.loadSeasonGames(s, typ, 'PLAYER', id).then(r => { if (!off) setGames(m => ({ ...m, [k]: (r.games || []).slice().sort((x, y) => (x.date < y.date ? -1 : 1)) })); })
                .catch(failed(k, () => off));
        });
        return () => { off = true; };
    }, [gKeyA, gKeyB, attempt]);
    useEffect(() => { if (loadErr) retry(); }, [gKeyA, gKeyB]);   // 換了球員：舊的失敗訊息不留，順便補讀還缺的
    // 全隊逐場（只在篩選期間時讀）：在場／不在場的場次範圍依全隊（含該員沒上場的場次），同總覽 GameAgg.onOff
    const [teamGames, setTeamGames] = useState({}); // { 'season_type': games[] }
    const needTeam = kind !== 'all';
    useEffect(() => {
        if (!needTeam) return;
        let off = false;
        [...new Set([keyA, keyB])].forEach(k => {
            if (k in teamGames) return;
            const [s, t] = k.split('_');
            window.loadSeasonGames(s, t, 'TEAM').then(r => { if (!off) setTeamGames(m => ({ ...m, [k]: r.games || [] })); })
                .catch(failed(k, () => off));
        });
        return () => { off = true; };
    }, [keyA, keyB, needTeam, attempt]);

    const seasons = [...new Set([window.CURRENT_SEASON, ...(window.HISTORY_SEASONS || [])])];
    const tokenOf = (p) => p ? window.UrlState.playerToken(p.id, p.name) : '';
    const header = (
        <header className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <h1 className="flex items-baseline gap-2 whitespace-nowrap text-[24px] font-bold leading-tight text-slate-50">
                球員比較<span className="font-mono text-[12px] font-normal text-slate-500">Compare</span>
            </h1>
            <UI.Seg size="sm" ariaLabel="賽別" value={typ} onChange={(t) => onChange({ type: t })}
                options={[{ value: 'regular', label: '例行賽' }, { value: 'playoffs', label: '季後賽' }]} />
        </header>
    );
    const loadingLists = !(keyA in lu) || !(keyB in lu);
    const failNote = loadErr ? <UI.LoadFail what="比較資料" err={loadErr} onRetry={retry} /> : null;
    if (loadingLists && loadErr) return <div className="pb-10">{header}{failNote}</div>;
    if (loadingLists) return <div className="pb-10">{header}<div className="py-16 text-center text-sm text-slate-500 animate-pulse">載入球員名單…</div></div>;
    if (!pA || !pB) return (
        <div className="pb-10">{header}
            <UI.Note>{!poolA.length || !poolB.length ? `${!poolA.length ? seasonA : seasonB} ${typ === 'playoffs' ? '季後賽' : '例行賽'}沒有可比較的球員資料（2022-23 以前沒有逐場資料，或沒打進季後賽）。` : '找不到球員'}</UI.Note>
        </div>
    );

    const rawA = games[gKeyA], rawB = games[gKeyB];
    const gA = rawA ? C.applyPeriod(rawA, kind) : null, gB = rawB ? C.applyPeriod(rawB, kind) : null;
    const ready = !!(gA && gB);
    const aggA = ready ? C.summarize(gA, per36) : {}, aggB = ready ? C.summarize(gB, per36) : {};
    const sameSeason = seasonA === seasonB;
    const periodLabel = (C.PERIODS.find(p => p[0] === kind) || [])[1] || '全季';
    window.CiteCtx = { subject: `${pA.name} vs ${pB.name}`, season: sameSeason ? `${seasonA} ${typ === 'playoffs' ? '季後賽' : '例行賽'}` : `${seasonA} vs ${seasonB}`,
        period: kind !== 'all' ? periodLabel : null, asOfSnap: null, asOfAgg: null, isHistory: false };

    // ── 球員卡 ──
    const card = (side) => {
        const p = side === 'a' ? pA : pB, pool = side === 'a' ? poolA : poolB, season = side === 'a' ? seasonA : seasonB;
        const other = side === 'a' ? pB : pA, otherSame = sameSeason;
        const agg = side === 'a' ? aggA : aggB, raw = side === 'a' ? gA : gB;
        const pick = (e) => { const q = pool.find(x => x.id === Number(e.target.value)); onChange({ [side]: tokenOf(q) }); };
        const opts = (short) => pool.map(x => <option key={x.id} value={x.id} disabled={otherSame && x.id === other.id}>{short ? x.short : x.name}</option>);
        const right = side === 'b';
        return (
            <div className={`flex min-w-0 items-center gap-3 border border-white/[0.08] p-2.5 sm:p-3 ${right ? 'flex-row-reverse text-right' : ''} max-sm:flex-col ${right ? 'max-sm:items-end' : 'max-sm:items-start'}`}>
                {/* 大球員卡保留長方形（看得到肩膀）；其他地方 44px 以下一律圓形 */}
                <window.UI.Face id={p.id} name={p.name} shape="rect" eager className="h-[38px] w-[52px] text-[12px] sm:h-[47px] sm:w-16" />
                <div className="min-w-0 w-full">
                    <div className={`flex min-w-0 items-center gap-1.5 ${right ? 'flex-row-reverse' : ''}`}>
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: CMP_COLORS[side] }} aria-hidden="true"></span>
                        <label className="sr-only" htmlFor={`cmp-${side}`}>{side === 'a' ? '左側球員' : '右側球員'}</label>
                        <select id={`cmp-${side}`} value={p.id} onChange={pick}
                            className="hidden min-w-0 max-w-full truncate border-0 border-b border-dashed border-white/20 bg-[#0A1626] text-[18px] font-bold text-slate-50 focus:outline-none sm:block">{opts(false)}</select>
                        <select aria-label={side === 'a' ? '左側球員' : '右側球員'} value={p.id} onChange={pick}
                            className="min-w-0 max-w-full truncate border-0 border-b border-dashed border-white/20 bg-[#0A1626] text-[15px] font-bold text-slate-50 focus:outline-none sm:hidden">{opts(true)}</select>
                    </div>
                    <div className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-slate-400 ${right ? 'justify-end' : ''}`}>
                        <span className="whitespace-nowrap">{raw ? `${raw.length} 場` : '…'}{agg.MIN ? ` · ${window.fix1(agg.MIN)} 分鐘` : ''}</span>
                        <label className="sr-only" htmlFor={`cmp-s${side}`}>賽季</label>
                        <select id={`cmp-s${side}`} value={season} onChange={(e) => onChange({ [`s${side}`]: e.target.value })}
                            className="rounded-full border border-white/15 bg-[#0A1626] px-2 py-0.5 text-[11px] text-slate-300 focus:outline-none focus:border-[#12A150]">
                            {seasons.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                    </div>
                </div>
            </div>
        );
    };

    const fmt = (m, v) => !Number.isFinite(v) ? '—' : (m.dp ? ((m.signed && v > 0 ? '+' : '') + v.toFixed(m.dp)) : (m.signed || /PLUS_?MINUS$/.test(m.key)) ? window.fixSigned(v) : window.fix1(v)) + (m.unit || '');
    // 命中率類：小字附成對的出手數（A／B）；最近防守者的 vs 平常用 defs 的 att
    const attOf = (m) => { const r = (window.GameAgg.RATIO_DEFS[m.key] || window.GameAgg.EFG_DEFS[m.key]); return r ? r[r.length - 1] : (m.att || null); };
    // 不可寫成 .map(row)：map 會把索引、陣列當成 A、B 傳進來，整列變成沒有資料（2026-12-19～23 頁面因此空白）
    const row = (m, A = aggA, B = aggB) => {
        const va = A[m.key], vb = B[m.key];
        if (!Number.isFinite(va) && !Number.isFinite(vb)) return null;
        const w = C.winner(m, va, vb), mx = Math.max(Math.abs(va || 0), Math.abs(vb || 0)) || 1;
        const att = attOf(m), aa = att ? A[att] : null, ab = att ? B[att] : null;
        const bar = (v, side) => (
            <span className="relative h-2 overflow-hidden bg-white/[0.05]">
                <span className={`absolute inset-y-0 ${side === 'a' ? 'right-0' : 'left-0'} ${v < 0 ? 'opacity-40' : ''}`}
                    style={{ width: `${Number.isFinite(v) ? Math.abs(v) / mx * 100 : 0}%`, background: CMP_COLORS[side] }}></span>
            </span>
        );
        return (
            <div key={m.key} className="grid grid-cols-[54px_minmax(0,1fr)_54px] items-center gap-x-2 gap-y-0.5 border-b border-white/[0.05] py-1.5 sm:grid-cols-[minmax(0,190px)_58px_minmax(0,1fr)_58px]">
                <div className="col-span-3 flex min-w-0 items-baseline justify-between gap-2 text-[12.5px] text-slate-200 sm:col-span-1 sm:block">
                    <span className="truncate">{m.longLabel || m.label}</span>
                    <span className="truncate font-mono text-[10px] text-slate-500 sm:block">{m.englishLabel}{Number.isFinite(aa) && Number.isFinite(ab) ? ` · ${window.fix1(aa)}／${window.fix1(ab)} 次` : ''}</span>
                </div>
                <div className={`whitespace-nowrap font-mono text-[13.5px] tabular-nums sm:text-right ${w === 'a' ? 'font-medium text-[#34D399]' : 'text-slate-200'}`}>{fmt(m, va)}</div>
                <div className="grid grid-cols-2 gap-0.5">{bar(va, 'a')}{bar(vb, 'b')}</div>
                <div className={`whitespace-nowrap text-right font-mono text-[13.5px] tabular-nums sm:text-left ${w === 'b' ? 'font-medium text-[#60a5fa]' : 'text-slate-200'}`}>{fmt(m, vb)}</div>
            </div>
        );
    };

    const gaps = ready ? C.biggestGaps(gA, gB, aggA, aggB, per36) : [];
    const small = ready && Math.min(gA.length, gB.length) < window.SMALL_SAMPLE_GAMES;
    const flat = C.groups().flatMap(g => g.metrics);
    const trendKey = flat.some(m => m.key === metric) ? metric : 'PTS';
    const trendDef = flat.find(m => m.key === trendKey) || { label: '得分' };
    const tr = ready ? C.trend(gA, gB, trendKey, per36, sameSeason) : null;

    // ── 兩人同場（同季才有）──
    const luDoc = lu[keyA];
    const pair = sameSeason && luDoc ? ((luDoc.groups || {})['2'] || []).find(r => r.ids.includes(pA.id) && r.ids.includes(pB.id)) : null;
    const sg = (v) => (Number.isFinite(v) ? window.fixSigned(v) : '—');

    // ── 在場／不在場：全季＝快照（同總覽；含季中轉隊前）；篩選期間＝全隊場次逐場重算（GameAgg.onOff，離場效率 ≈）──
    // 不受「每 36 分鐘」影響；兩人各用自己的賽季
    const onoffOf = (k, p, raw) => {
        if (kind === 'all') { const sp = (snaps[k] || {}).player; const n = sp ? C.snapName(sp, p.id) : null; return n && sp.onoff ? sp.onoff[n] || null : null; }
        const tg = teamGames[k];
        return tg && raw ? window.GameAgg.onOff(raw, C.applyPeriod(tg, kind)) : undefined;   // undefined＝載入中
    };
    // 舊賽季沒有單場 On/Off（2024-25 起才有）：篩選期間時整段都缺 → 當作無資料，不顯示只有離場的半套數字
    const noGameOO = (oo) => kind !== 'all' && !!oo && oo.teamGP > 0 && oo.missing >= oo.teamGP;
    const ooRawA = onoffOf(keyA, pA, rawA), ooRawB = onoffOf(keyB, pB, rawB);
    const ooA = noGameOO(ooRawA) ? null : ooRawA, ooB = noGameOO(ooRawB) ? null : ooRawB;
    const ooRows = [
        { label: '進攻效率', en: 'OffRtg', on: 'ON_OFF_RATING', off: 'OFF_OFF_RATING', better: 'high' },
        { label: '防守效率', en: 'DefRtg', on: 'ON_DEF_RATING', off: 'OFF_DEF_RATING', better: 'low' },
        { label: '淨效率', en: 'NetRtg', on: 'ON_NET_RATING', off: 'OFF_NET_RATING', better: 'high' },
        // 節奏：快慢不分好壞（不上綠紅）；期間值與快照一致，不標 ≈
        { label: '節奏', en: 'Pace', on: 'ON_PACE', off: 'OFF_PACE', better: null, exact: true },
    ];
    const ooCell = (oo, m, right) => {
        const on = oo ? oo[m.on] : null, off = oo ? oo[m.off] : null;
        const d = Number.isFinite(on) && Number.isFinite(off) ? on - off : null;
        const cls = d == null ? 'text-slate-600' : !m.better ? 'text-slate-50' : (m.better === 'high' ? d > 0 : d < 0) ? 'text-[#12A150]' : 'text-[#EF4444]';
        return (
            <div className={`flex min-w-0 items-baseline gap-x-2.5 gap-y-0.5 whitespace-nowrap max-sm:flex-col ${right ? 'max-sm:items-end' : ''}`}>
                <span className={`min-w-[52px] font-display text-[22px] font-semibold leading-none tabular-nums ${cls}`}>{d == null ? '—' : window.fixSigned(d)}</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-400">在場 {Number.isFinite(on) ? on.toFixed(1) : '—'}<span className="mx-1 text-slate-600">/</span>離場 {Number.isFinite(off) ? off.toFixed(1) : '—'}</span>
            </div>
        );
    };
    const ooGp = (oo) => (oo && kind !== 'all' && Number.isFinite(oo.teamGP) ? `出賽 ${oo.GP}／全隊 ${oo.teamGP} 場` : '');
    const tone = (v) => (v > 0 ? 'text-[#34D399]' : v < 0 ? 'text-[#F87171]' : 'text-slate-50');
    const cellBox = (label, value, sub, cls = 'text-slate-50') => (
        <div className="min-w-0 border-r border-b border-white/[0.08] px-3 pt-2.5 pb-3">
            <div className="truncate text-[11px] leading-tight text-slate-300">{label}</div>
            <div className={`mt-2 whitespace-nowrap font-display text-[26px] font-semibold leading-none tabular-nums ${cls}`}>{value}</div>
            {sub && <div className="mt-1.5 truncate font-mono text-[11px] text-slate-500">{sub}</div>}
        </div>
    );

    // ── Playtype（快照）──
    const ptOf = (k, p) => { const sp = (snaps[k] || {}).player; const n = sp ? C.snapName(sp, p.id) : null;
        return Object.fromEntries(((sp && n && sp.stats && sp.stats[n]) || []).filter(x => (x.side || 'offensive') === 'offensive').map(x => [x.playType, x])); };
    const ptA = ptOf(keyA, pA), ptB = ptOf(keyB, pB);
    const ptTypes = (window.PlayTypesList || []).filter(t => t !== 'Misc' && (((ptA[t] || {}).poss || 0) >= 0.5 || ((ptB[t] || {}).poss || 0) >= 0.5))
        .sort((x, y) => (((ptB[y] || {}).poss || 0) + ((ptA[y] || {}).poss || 0)) - (((ptB[x] || {}).poss || 0) + ((ptA[x] || {}).poss || 0)));
    const ptCell = (x, side) => !x ? <div className="font-mono text-[12px] text-slate-600">—</div> : (
        <div className="grid grid-cols-[auto_minmax(0,1fr)_30px] items-center gap-2 whitespace-nowrap font-mono text-[12px]">
            <span className="text-slate-200">{window.fix1(x.poss)} 次<span className="text-slate-500">／</span>{typeof x.ppp === 'number' ? x.ppp.toFixed(2) : '—'} <span className="text-[10.5px] text-slate-500">PPP</span></span>
            <span className="relative h-1.5 bg-white/[0.06]"><span className="absolute inset-y-0 left-0" style={{ width: `${x.percentile || 0}%`, background: CMP_COLORS[side] }}></span></span>
            <span className="text-right text-slate-400">{typeof x.percentile === 'number' ? Math.round(x.percentile) : '—'}</span>
        </div>
    );

    // ── 分頁（tab：''＝重點）與細項類別（g：''＝投籃分區）──
    const CMP_TABS = [{ key: 'key', label: '重點' }, { key: 'detail', label: '細項對照' }, { key: 'trend', label: '逐場走勢' }, { key: 'pt', label: 'Playtype' }];
    const tabKey = CMP_TABS.some(t => t.key === tab) ? tab : 'key';
    const DETAIL_GROUPS = ['zones', 'tracking', 'defense', 'itg'];
    // 進階追蹤（NBA Inside the Game，2026-12-19 起）：整季快照，不受期間與「每 36 分鐘」影響；不進「差距最大」與逐場走勢
    const ITG_METRICS = [
        { key: 'ITG_GRAV', label: '引力', englishLabel: 'Gravity', dp: 1, signed: true },
        { key: 'ITG_LEV', label: '勝負影響值', englishLabel: 'Leverage ×10', dp: 2, signed: true },
        { key: 'ITG_XFG', label: '預期命中率', englishLabel: 'xFG%（越低越難，不分好壞）', unit: '%', neutral: true },
        { key: 'ITG_FGPLUS', label: '超出預期', englishLabel: 'FG%+（個百分點）', dp: 1, signed: true },
    ];
    const itgOf = (k, p) => {
        const sp = (snaps[k] || {}).player; const n = sp ? C.snapName(sp, p.id) : null;
        const pick = (cat, f, mul = 1) => { const v = n && sp[cat] && sp[cat][n] ? sp[cat][n][f] : null; return Number.isFinite(v) ? v * mul : null; };
        return { ITG_GRAV: pick('gravity', 'AVGGRAVITYSCORE'), ITG_LEV: pick('leverage', 'FULL', 10),
            ITG_XFG: pick('shotq', 'AVGSHOTQUALITY', 100), ITG_FGPLUS: pick('shotq', 'FGPCTABOVEEXPECTED', 100) };
    };
    const itgA = itgOf(keyA, pA), itgB = itgOf(keyB, pB);
    const detailId = DETAIL_GROUPS.includes(g) ? g : 'zones';
    const baseRows = ((C.groups().find(x => x.id === 'base') || {}).metrics || []).map(m => row(m)).filter(Boolean);
    const detailCount = C.groups().filter(x => DETAIL_GROUPS.includes(x.id)).reduce((n, x) => n + x.metrics.length, 0);

    const sameHref = window.UrlState.lineupsHref({ n: 3, picks: [tokenOf(pA), tokenOf(pB)], season: sameSeason && seasonA !== window.CURRENT_SEASON ? seasonA : '', type: type || '' });
    return (
        <div className="pb-10">
            {header}
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5 sm:gap-2.5">
                {card('a')}
                <div className="flex flex-col items-center gap-1 font-display text-[16px] text-slate-500">VS
                    <button type="button" aria-label="左右對調" title="左右對調" onClick={() => onChange({ a: tokenOf(pB), b: tokenOf(pA), sa: sb, sb: sa })}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/15 text-[13px] text-slate-300 hover:border-white/30">⇄</button>
                </div>
                {card('b')}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="flex items-center gap-2"><span className="text-[12px] text-slate-500">數值</span>
                    <UI.Seg size="sm" ariaLabel="數值" value={per36 ? '36' : ''} onChange={(v) => onChange({ per: v })}
                        options={[{ value: '', label: '場均' }, { value: '36', label: '每 36 分鐘' }]} /></span>
                <span className="flex min-w-0 items-center gap-2"><span className="shrink-0 text-[12px] text-slate-500">期間</span>
                    <span className="flex min-w-0 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
                        {C.PERIODS.map(([k, l]) => <UI.Chip key={k} active={kind === k} onClick={() => onChange({ pd: k === 'all' ? '' : k })}>{l}</UI.Chip>)}
                    </span></span>
            </div>
            {small && <div className="mt-3"><UI.Note tone="warn">樣本小：{gA.length < gB.length ? pA.short : pB.short} 只有 {Math.min(gA.length, gB.length)} 場（{periodLabel}），數字僅供參考。</UI.Note></div>}
            {failNote && <div className="mt-3">{failNote}</div>}
            {!ready ? loadErr ? null : <div className="py-16 text-center text-sm text-slate-500 animate-pulse">載入逐場資料…</div> : (gA.length === 0 || gB.length === 0) ? (
                <div className="mt-4"><UI.Note>{gA.length === 0 ? pA.short : pB.short} 在這個期間沒有比賽。</UI.Note></div>
            ) : (<>
                <UI.TabBar ariaLabel="比較頁分頁" tabs={CMP_TABS} value={tabKey} onChange={(k) => onChange({ tab: k === 'key' ? '' : k })} bleed className="mt-6 mb-4" />
                {tabKey === 'key' && (<>
                    <UI.Section className="mt-2" title="差距最大的五項" en="Biggest Gaps" accent="green"
                        sub="依「差距 ÷ 兩人逐場波動」排序，不是看絕對差多少；次數類（觸球、切入次數）不列入">
                        {gaps.length === 0 ? <UI.Note>沒有足夠的逐場資料排出差距（每人每項至少 3 場）。</UI.Note> : (
                            <div className="grid grid-cols-2 border-l border-t border-white/[0.08] sm:grid-cols-5">
                                {/* 只寫事實「誰較高」、顏色代表球員：次數類（急停出手、傳球次數）多不等於好，不下「較佳」的判斷 */}
                                {gaps.map(g => { const hi = g.a > g.b ? 'a' : 'b'; return (
                                    <div key={g.m.key} className="min-w-0 border-r border-b border-white/[0.08] px-3 pt-2.5 pb-3">
                                        <div className="truncate text-[11px] text-slate-300">{g.m.longLabel || g.m.label}</div>
                                        <div className="mt-1.5 whitespace-nowrap font-display text-[24px] font-semibold leading-none tabular-nums">
                                            <span className={hi === 'a' ? 'text-[#34D399]' : 'text-slate-400'}>{fmt(g.m, g.a)}</span>
                                            <span className="mx-1 text-[14px] text-slate-600">:</span>
                                            <span className={hi === 'b' ? 'text-[#60a5fa]' : 'text-slate-400'}>{fmt(g.m, g.b)}</span>
                                        </div>
                                        <div className={`mt-1 whitespace-nowrap text-[11px] ${hi === 'a' ? 'text-[#34D399]' : 'text-[#60a5fa]'}`}>{(hi === 'a' ? pA : pB).short} 較高</div>
                                    </div>
                                ); })}
                            </div>
                        )}
                    </UI.Section>

                    <UI.Section className="mt-8" title="基本數據" en="Traditional" accent="green"
                        sub={`${periodLabel} · 較好的一側上色；小字是成對的出手數（${pA.short}／${pB.short}）· 命中率與效率不受「每 36 分鐘」影響 · 其餘 ${detailCount} 項在「細項對照」`}>
                        <div className="grid gap-x-10 lg:grid-cols-2">
                            <div>{baseRows.slice(0, Math.ceil(baseRows.length / 2))}</div>
                            <div>{baseRows.slice(Math.ceil(baseRows.length / 2))}</div>
                        </div>
                    </UI.Section>

                    <UI.Section className="mt-8" title="在場 / 不在場" en="On/Off Court" accent="blue"
                        sub={kind === 'all'
                            ? '球隊在該球員上場 / 下場時的每 100 回合效率與節奏（整季快照，含季中轉隊前）· 大字＝在場 − 離場 · 節奏＝每 48 分鐘回合（快慢，不分好壞）· 不受每 36 分鐘影響'
                            : [`${periodLabel}（依全隊場次，離場含沒上場的場次）`, '≈ 離場效率為單場官方值加權', '大字＝在場 − 離場', '節奏＝每 48 分鐘回合（快慢，不分好壞）'].join(' · ')}>
                        {ooA === undefined || ooB === undefined ? <div className="py-6 text-center text-sm text-slate-500 animate-pulse">載入全隊逐場資料…</div> : (<>
                            <div className="grid grid-cols-2 gap-x-2.5 border-b border-white/[0.08] pb-1 text-[11px] sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)]">
                                <span className="max-sm:hidden text-slate-500">指標</span>
                                {[[pA, ooA, 'a'], [pB, ooB, 'b']].map(([p, oo, side]) => (
                                    <span key={side} className={`truncate ${side === 'b' ? 'max-sm:text-right' : ''}`}>
                                        <span style={{ color: CMP_COLORS[side] }}>● {p.short}</span>
                                        {ooGp(oo) && <span className="ml-1.5 font-mono text-[10px] text-slate-500 max-sm:ml-0 max-sm:block">{ooGp(oo)}</span>}
                                    </span>
                                ))}
                            </div>
                            {ooRows.map(m => (
                                <div key={m.on} className="grid grid-cols-2 items-center gap-x-2.5 gap-y-0.5 border-b border-white/[0.05] py-2 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)]">
                                    <div className="col-span-2 flex items-baseline justify-between gap-2 sm:col-span-1 sm:block">
                                        <span className="flex items-center text-[13px] text-slate-200">{m.label}{kind !== 'all' && !m.exact && <UI.ApproxMark />}</span>
                                        <span className="block font-mono text-[10px] text-slate-500">{m.en} · 在場 − 離場</span>
                                    </div>
                                    {ooCell(ooA, m, false)}{ooCell(ooB, m, true)}
                                </div>
                            ))}
                            {[[pA, ooA, ooRawA, seasonA, 'a'], [pB, ooB, ooRawB, seasonB, 'b']].filter(([, oo]) => !oo).map(([p, , raw, season, side]) => (
                                <p key={side} className="mt-2 text-[12px] text-slate-500">{noGameOO(raw)
                                    ? `${p.short}：${season} 沒有單場在場／不在場資料，篩選期間無法計算（切回「全季」看整季快照）。`
                                    : `${p.short} 沒有在場／不在場資料（該季不在灰狼，或快照未收錄）。`}</p>
                            ))}
                        </>)}
                    </UI.Section>

                    <UI.Section className="mt-8" title="兩人同場" en="Together" accent="blue"
                        sub={sameSeason ? '兩人同時在場上時球隊的表現（整季，不受上方期間與每 36 分鐘影響）' : '兩人不同賽季，沒有同場資料'}
                        right={sameSeason && pair ? <a href={sameHref} className="inline-flex min-h-[24px] items-center whitespace-nowrap text-[12px] text-slate-300 hover:text-slate-50">含這兩人的所有組合 →</a> : null}>
                        {!sameSeason ? null : !pair ? <UI.Note>這兩位在 {seasonA} {typ === 'playoffs' ? '季後賽' : '例行賽'}沒有同場紀錄{luDoc ? '' : '（這季沒有組合資料）'}。</UI.Note> : (
                            <div className="grid grid-cols-2 border-l border-t border-white/[0.08] sm:grid-cols-4">
                                {cellBox('同場分鐘', Math.round(pair.min), `${pair.gp} 場 · 整季總分鐘`)}
                                {cellBox('同場進攻效率', window.fix1(pair.off), '每 100 回合得分')}
                                {cellBox('同場防守效率', window.fix1(pair.def), '每 100 回合失分')}
                                {cellBox('同場淨效率', sg(pair.net), `TS% ${typeof pair.ts === 'number' ? pair.ts.toFixed(1) : '—'}`, tone(pair.net))}
                            </div>
                        )}
                    </UI.Section>
                </>)}
                {tabKey === 'detail' && (
                    <div className="mt-2">
                        <div className="flex min-w-0 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]" role="group" aria-label="細項類別">
                            {DETAIL_GROUPS.map(id => { const gg = id === 'itg' ? { title: '進階追蹤', metrics: ITG_METRICS } : C.groups().find(x => x.id === id); return (
                                <UI.Chip key={id} active={detailId === id} onClick={() => onChange({ g: id === 'zones' ? '' : id })}>
                                    {gg.title}<span className="ml-1.5 font-mono text-[10.5px] text-slate-500">{gg.metrics.length}</span>
                                </UI.Chip>
                            ); })}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-400">
                            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: CMP_COLORS.a }} aria-hidden="true"></span>{pA.short}</span>
                            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: CMP_COLORS.b }} aria-hidden="true"></span>{pB.short}</span>
                            <span className="text-slate-500">{periodLabel} · 較好的一側上色 · 小字是成對的出手數 · 命中率與效率不受「每 36 分鐘」影響</span>
                        </div>
                        {/* 子題卡片：CSS 多欄（桌機兩欄、順序由上而下），一張卡片不拆到兩欄 */}
                        {detailId === 'itg' && (() => { const rows = ITG_METRICS.map(m => row(m, itgA, itgB)).filter(Boolean); return (
                            <section aria-label="進階追蹤" className="mt-4 border border-white/[0.08] bg-white/[0.015] lg:max-w-[50%]">
                                <h3 className="flex items-baseline justify-between gap-2 border-b border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[14px] font-medium text-slate-100">
                                    <span className="truncate">進階追蹤</span><span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] font-normal text-slate-500">NBA Inside the Game · 整季快照</span>
                                </h3>
                                <div className="px-3 pb-1">{rows.length ? rows : <p className="py-2 text-[12px] text-slate-500">兩人都沒有這批數據（2025-26 起才有，且要達 NBA 門檻）</p>}</div>
                                <p className="px-3 pb-2.5 text-[11.5px] leading-relaxed text-slate-500">整季快照，不受上方「期間」與「每 36 分鐘」影響；預期命中率只看出手難度，不分好壞、不上色。</p>
                            </section>
                        ); })()}
                        <div className={`mt-4 gap-x-6 ${C.subgroups(detailId).length > 1 ? 'lg:columns-2' : ''}`}>
                            {C.subgroups(detailId).map(sgp => { const rows = sgp.metrics.map(m => row(m)).filter(Boolean); return rows.length ? (
                                <section key={sgp.id} aria-label={sgp.title} className="mb-4 break-inside-avoid border border-white/[0.08] bg-white/[0.015]">
                                    <h3 className="flex items-baseline justify-between gap-2 border-b border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[14px] font-medium text-slate-100">
                                        <span className="truncate">{sgp.title}</span>
                                        <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] font-normal text-slate-500">{sgp.en ? `${sgp.en} · ` : ''}{rows.length} 項</span>
                                    </h3>
                                    <div className="px-3 pb-1">{rows}</div>
                                </section>
                            ) : null; })}
                        </div>
                    </div>
                )}
                {tabKey === 'trend' && (
                    <UI.Section className="mt-2" title="逐場走勢" en="Game by Game" accent="green"
                        sub={sameSeason ? `${periodLabel} · 以比賽日期對齊（沒上場的日子留空）` : `${periodLabel} · 兩人不同賽季，以「出賽第 N 場」對齊`}
                        right={<>
                            <label className="sr-only" htmlFor="cmp-metric">走勢指標</label>
                            <select id="cmp-metric" value={trendKey} onChange={(e) => onChange({ metric: e.target.value })} className={UI.selectClass(true)}>
                                {C.groups().map(g => <optgroup key={g.id} label={g.title}>{g.metrics.map(m => <option key={m.key} value={m.key}>{m.longLabel || m.label}</option>)}</optgroup>)}
                            </select>
                        </>}>
                        {window.LineOverlay && tr && (
                            <window.LineOverlay xs={tr.xs} unit={trendDef.unit === '%' ? '%' : ''} height={260} ariaLabel={`${trendDef.label}逐場走勢`}
                                series={[{ key: 'a', label: pA.short, color: CMP_COLORS.a, values: tr.a, width: 2.2 }, { key: 'b', label: pB.short, color: CMP_COLORS.b, values: tr.b, width: 2.2 }]} />
                        )}
                    </UI.Section>
                )}
                {tabKey === 'pt' && (<>
                    {kind !== 'all' && <div className="mt-2"><UI.Note tone="warn">Playtype 是整季快照，不受上方期間（{periodLabel}）與「每 36 分鐘」影響。</UI.Note></div>}
                    <UI.Section className="mt-4" title="Playtype" en="Synergy · 進攻端" accent="green"
                        sub="整季快照（含季中轉隊前在他隊的比賽；不受上方期間影響）· 場均次數／每回合得分 · 橫條＝聯盟百分位">
                        {ptTypes.length === 0 ? <UI.Note>{(keyA in snaps) && (keyB in snaps) ? '沒有 Playtype 資料' : '載入快照中…'}</UI.Note> : (<>
                            <div className="hidden grid-cols-[130px_minmax(0,1fr)_minmax(0,1fr)] gap-5 border-b border-white/[0.08] pb-1 text-[11px] text-slate-500 sm:grid">
                                <span>類型</span><span style={{ color: CMP_COLORS.a }}>{pA.short}</span><span style={{ color: CMP_COLORS.b }}>{pB.short}</span>
                            </div>
                            {ptTypes.map(t => (
                                <div key={t} className="grid grid-cols-1 items-center gap-1 border-b border-white/[0.05] py-2 sm:grid-cols-[130px_minmax(0,1fr)_minmax(0,1fr)] sm:gap-5">
                                    <div className="text-[13px] text-slate-200">{window.ptName(t)}</div>
                                    {ptCell(ptA[t], 'a')}{ptCell(ptB[t], 'b')}
                                </div>
                            ))}
                        </>)}
                    </UI.Section>
                </>)}
                <p className="mt-6 text-[12px] leading-relaxed text-slate-500">資料來源：NBA.com Stats。逐項對照與走勢只算灰狼場次（逐場加總，命中率以 Σ命中 ÷ Σ出手 重算）；在場／不在場全季讀快照、篩選期間依全隊場次逐場重算；兩人同場、Playtype 為整季數字。</p>
            </>)}
        </div>
    );
};

window.ComparePage = ComparePage;
