// 出賽與缺陣（2026-12-23 起）：
//   window.GameAbsence：單場頁比分底下「缺陣」一列（桌機兩欄、手機兩行可展開）
//   window.AvailabilitySection：全隊總覽「出賽狀況」（Clutch 底下）——缺幾名主力時的戰績＋每場出賽格子圖＋有他／沒他
//   window.Avail：純計算（tests/js/availability.test.js）
// 資料：wolves_games_index/{season}_{type}_avail（build_availability.py，loadAvail）；對手的名單直接讀單場 box。
// 主力＝在灰狼場均 MAIN_MIN 分鐘以上（這季還沒出賽的看文件的 ref：上季；季後賽看同季例行賽）。
// 用詞一律「缺陣」不寫「傷停」：NBA 的名單大多不寫原因。教練沒排上場（dnp）不算缺陣，也不算「有他」
(function () {
    const UI = window.UI;
    const MAIN_MIN = 12;
    const FEW = 5;          // 有他／沒他不到這個場數就變淡
    const abbr = (n) => window.SplitCond.abbr(n);
    const sg = (v) => (typeof v === 'number' ? window.fixSigned(v) : '—');

    // 與 build_availability.absence_kind 同一條規則（tests/py/test_contracts.py 會比對）
    const isDnp = (comment) => /^DNP|Coach|G League/i.test(comment || '');
    // 單場 box → 某隊（tri；mine=false 表示「不是灰狼」的那隊）缺陣名單 [{ id, n }]
    const outOf = (box, mine) => {
        const side = (p) => p.personId && (p.tricode === 'MIN') === mine;
        const players = ((box && box.players) || []).filter(side), seen = new Set(players.map(p => p.personId));
        return [...players.filter(p => !(p.stats && p.stats.MIN) && !isDnp(p.comment)),
            ...((box && box.inactives) || []).filter(p => side(p) && !seen.has(p.personId))].map(p => ({ id: p.personId, n: p.name }));
    };

    const mains = (doc) => Object.entries((doc && doc.players) || {}).filter(([, p]) => p.m >= MAIN_MIN)
        .map(([id, p]) => ({ id: Number(id), ...p })).sort((a, b) => b.m - a.m || b.p - a.p);
    const stateOf = (g, id) => (g.on.includes(id) ? 'P' : g.out.includes(id) ? 'X' : g.dnp.includes(id) ? 'C' : '');
    // 從第 i 場往回數連續缺陣幾場
    const streakAt = (games, i, id) => { let k = 0; while (i - k >= 0 && stateOf(games[i - k], id) === 'X') k++; return k; };

    // 單場：{ main: [{…, streak, never}], back: [{…, missed}], more（非主力缺陣人數）}；名單沒有這場回 null
    const gameView = (doc, date) => {
        const games = (doc && doc.games) || [], i = games.findIndex(g => g.date === date);
        if (i < 0) return null;
        const ms = mains(doc);
        const main = ms.filter(m => stateOf(games[i], m.id) === 'X')
            .map(m => ({ ...m, streak: streakAt(games, i, m.id), never: !games.slice(0, i + 1).some(g => g.on.includes(m.id)) }));
        const back = ms.filter(m => stateOf(games[i], m.id) === 'P').map(m => ({ ...m, missed: streakAt(games, i - 1, m.id) })).filter(m => m.missed >= 2);
        return { main, back, more: games[i].out.length - main.length };
    };

    // 依「缺幾名主力」切成最多三段連續區間，讓各段場數盡量平均（不同賽季缺陣多寡差很多，不能寫死 1–2／3／4+）
    const buckets = (counts) => {
        const vals = [...new Set(counts)].sort((a, b) => a - b), n = (lo, hi) => counts.filter(c => c >= lo && c <= hi).length;
        const seg = (a, b, last) => ({ lo: vals[a], hi: vals[b], n: n(vals[a], vals[b]), label: vals[b] === 0 ? '主力到齊' : a === b && !(last && a) ? `缺 ${vals[a]} 人`
            : last && a ? `缺 ${vals[a]} 人以上` : `缺 ${vals[a]}–${vals[b]} 人` });
        const L = vals.length - 1;
        if (L < 0) return [];
        if (L < 3) return vals.map((_, i) => seg(i, i, false));
        let best = null;
        for (let i = 0; i < L - 1; i++) for (let j = i + 1; j < L; j++) {
            const s = [seg(0, i, false), seg(i + 1, j, false), seg(j + 1, L, true)], cost = s.reduce((t, x) => t + x.n * x.n, 0);
            if (!best || cost < best.cost) best = { cost, s };
        }
        return best.s;
    };

    // 一組場次的戰績與淨效率；沒有進階數據的賽季（2024-25 以前）改用場均分差
    const pack = (games, useNet) => {
        const w = games.filter(g => g.wl === 'W').length, n = games.length;
        const diffs = games.map(g => (g.opp && typeof g.opp.PTS === 'number' && g.stats ? g.stats.PTS - g.opp.PTS : (g.stats || {}).PLUS_MINUS)).filter(v => typeof v === 'number');
        const v = !n ? null : useNet ? window.GameAgg.teamAdvanced(games).NET_RATING : diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null;
        return { n, w, l: n - w, v: typeof v === 'number' ? v : null };
    };

    // teamGames：要統計的全隊逐場（已套截至日與期間）。沒有名單的場次不列
    const build = (doc, teamGames) => {
        const by = Object.fromEntries(((doc && doc.games) || []).map(g => [g.date, g]));
        const games = (teamGames || []).filter(g => by[g.date]);
        if (!games.length) return null;
        const useNet = games.every(g => g.adv && g.adv.POSS);
        const players = mains(doc).map(m => {
            const st = games.map(g => stateOf(by[g.date], m.id)), of = (s) => pack(games.filter((_, i) => st[i] === s), useNet);
            return { ...m, st, out: st.filter(s => s === 'X').length, with: of('P'), without: of('X') };
        }).filter(m => m.st.some(Boolean));
        const counts = games.map((_, i) => players.filter(m => m.st[i] === 'X').length);
        return { games, players, counts, useNet, pool: buckets(counts).map(b => ({ ...b, ...pack(games.filter((_, i) => counts[i] >= b.lo && counts[i] <= b.hi), useNet) })) };
    };

    const useAvail = (season, type, on = true) => {
        const [st, setSt] = React.useState({ key: '', doc: null });
        const key = on && season && type ? `${season}_${type}` : '', tick = window.useRetryTick();
        React.useEffect(() => {
            if (!key || !window.loadAvail) return;
            let live = true;
            window.loadAvail(season, type).then(doc => { if (live) setSt({ key, doc }); }).catch(e => { console.warn('avail load failed', e); if (live) setSt({ key, doc: null }); });
            return () => { live = false; };
        }, [key, tick]);
        return st.key === key ? { doc: st.doc, ready: true } : { doc: null, ready: !key };
    };

    // ── 單場頁「缺陣」 ──
    const GameAbsence = ({ box, date, season, type, oppAbbr }) => {
        const has = !!(box && box.players && box.players.length);
        const { doc } = useAvail(season, type, has);
        if (!has) return null;
        const opp = outOf(box, false), mine = outOf(box, true), v = gameView(doc, date);
        const names = (l) => (l.length ? l.map(p => abbr(p.n)).join('、') : '無');
        // 名單文件還沒到（或這季沒有）→ 先只列名字，不分主力
        const rows = v ? [...v.main.map(m => [m, `${typeof m.p === 'number' ? `${window.fix1(m.p)} 分${m.ref ? (type === 'regular' ? '（上季）' : '（例行賽）') : ''} · ` : ''}${m.never ? (type === 'regular' ? '本季未出賽' : `${window.SEASON_TYPE_LABEL[type] || ''}未出賽`) : m.streak === 1 ? '缺 1 場' : `連缺 ${m.streak} 場`}`]),
            ...v.back.map(m => [m, `缺 ${m.missed} 場後歸隊`])] : mine.map(m => [m, '']);
        const count = v && v.main.length ? `主力 ${v.main.length} 人${v.more ? `，另 ${v.more} 人` : ''}` : `${mine.length} 人${v && v.more ? '（都不是主力）' : ''}`;
        const list = rows.length > 0 && (
            <ul>{rows.map(([m, t]) => <li key={m.id} className="flex justify-between gap-3 whitespace-nowrap leading-6 text-slate-200">{abbr(m.n)}<span className="text-[12px] text-slate-400">{t}</span></li>)}</ul>
        );
        const line = (tri, n, l, mark) => (
            <span className="flex min-w-0 gap-2 leading-[22px]">
                <span className="w-[72px] shrink-0 whitespace-nowrap text-slate-400">{tri} 缺 {n} 人</span>
                <span className="min-w-0 flex-1 truncate text-slate-200">{names(l)}</span>
                <span aria-hidden="true" className="w-3 shrink-0 text-slate-400 group-open:-scale-y-100">{mark}</span>
            </span>
        );
        const mainOut = v && v.main.length ? v.main : mine;
        return (
            <section aria-label="缺陣名單" className="border-b border-white/10 text-[13px]">
                <div className="grid grid-cols-2 max-sm:hidden">
                    <div className="min-w-0 py-2.5 pr-6">
                        <h2 className="mb-1 text-[12px] text-slate-400"><b className="mr-1.5 font-medium text-slate-100">{oppAbbr} 缺陣</b>{opp.length} 人</h2>
                        <p className="leading-6 text-slate-300">{names(opp)}</p>
                    </div>
                    <div className="min-w-0 border-l border-white/10 py-2.5 pl-6">
                        <h2 className="mb-1 text-[12px] text-slate-400"><b className="mr-1.5 font-medium text-slate-100">MIN 缺陣</b>{count}</h2>
                        {(!v || !v.main.length) && (v || !mine.length) && <p className="leading-6 text-slate-300">{names(mine)}</p>}
                        {list}
                    </div>
                </div>
                <details className="group sm:hidden">
                    <summary className="cursor-pointer list-none py-2 text-[12.5px] [&::-webkit-details-marker]:hidden">
                        {line('MIN', mainOut.length, mainOut, '▾')}{line(oppAbbr, opp.length, opp, '')}
                    </summary>
                    <div className="pb-2.5">
                        {list}
                        {v && v.main.length > 0 && v.more > 0 && <p className="mt-1 text-[12px] text-slate-500">另有非主力 {v.more} 人缺陣（主力＝場均 {MAIN_MIN} 分鐘以上）</p>}
                        {opp.length > 0 && <p className="mt-1.5 leading-relaxed text-slate-300"><span className="text-slate-500">{oppAbbr}：</span>{names(opp)}</p>}
                    </div>
                </details>
            </section>
        );
    };

    // ── 全隊總覽「出賽狀況」 ──
    // onPick(playerId, 'played'|'absent')：點有他／沒他 → 套成「期間」條件（條件的「未出賽」另含教練沒排上場的場次）
    const RESERVE = 440, CELL = 9;   // 桌機格子以外各欄合計寬度、每格最小寬度：放不下的舊場次不畫格子（戰績仍算全部）
    const AvailabilitySection = ({ season, type, games, periodLabel = '', onPick, onGame }) => {
        const { doc } = useAvail(season, type);
        const ref = React.useRef(null);
        const [width, setWidth] = React.useState(typeof window.innerWidth === 'number' ? window.innerWidth : 1200);
        const [tab, setTab] = React.useState('grid');
        const a = React.useMemo(() => build(doc, games), [doc, games]);
        const ready = !!a;
        React.useLayoutEffect(() => {
            const el = ref.current; if (!el) return;
            const upd = () => setWidth(el.clientWidth);
            upd();
            if (!window.ResizeObserver) return;
            const ro = new ResizeObserver(upd); ro.observe(el);
            return () => ro.disconnect();
        }, [ready]);
        if (!a) return null;
        const narrow = width < 600, N = a.games.length;
        const cols = Math.min(N, narrow ? 15 : Math.max(10, Math.floor((width - RESERVE) / CELL)));
        const from = N - cols, G = a.games.slice(from), grid = !narrow || tab === 'grid', sum = !narrow || tab === 'sum';
        const mon = (g) => g.date.slice(0, 7), first = (i) => i > 0 && mon(G[i]) !== mon(G[i - 1]);
        const months = G.reduce((l, g) => { const t = l[l.length - 1]; if (t && t.k === mon(g)) t.n++; else l.push({ k: mon(g), n: 1 }); return l; }, []);
        const unit = a.useNet ? '淨效率' : '場均分差';
        const line = (i) => (first(i) ? 'border-l border-white/[0.14]' : '');
        const rec = (m, r, kind) => {
            if (!r.n) return <span className="text-slate-500">—</span>;
            const body = <>{r.w}-{r.l}<small className="ml-1.5 text-[11px] text-slate-400 max-sm:ml-0 max-sm:block">{sg(r.v)}</small></>;
            const cls = `font-mono tabular-nums text-slate-200 ${r.n < FEW ? 'opacity-50' : ''}`;
            return onPick && m.gp > 0 ? (
                <button type="button" onClick={() => onPick(m.id, kind)} title={`只看 ${abbr(m.n)} ${kind === 'played' ? '有' : '沒'}出賽的場次${kind === 'absent' ? '（篩選另含教練沒排上場的場次）' : ''}`}
                    className={`min-h-[24px] text-right underline decoration-white/20 underline-offset-4 hover:decoration-white/60 ${cls}`}>{body}</button>
            ) : <span className={cls}>{body}</span>;
        };
        const WORD = { P: '出賽', X: '缺陣', C: '教練沒排上場', '': '不在名單' };
        const mark = (s) => (s === 'C' ? <i className="mx-auto block h-1 w-1 rounded-full bg-slate-500" /> : s ? <i className={`block h-4 rounded-[2px] ${s === 'X' ? 'bg-amber-400' : 'bg-[#C4CED2]/30'}`} /> : null);
        const open = (i) => (!narrow && onGame ? () => onGame(G[i].date) : undefined);
        const th = 'py-[7px] pl-1.5 pr-2 text-left font-normal whitespace-nowrap sm:py-[5px]', num = 'whitespace-nowrap px-1.5 text-right';
        const row = 'border-b border-white/[0.06]';
        const blanks = <>{!narrow && <><td></td><td></td></>}</>;
        return (
            <UI.Section jump="出賽" title="出賽狀況" en="Availability" accent="green"
                sub={[periodLabel, `${N} 場`, `主力＝場均 ${MAIN_MIN} 分鐘以上`, !narrow && cols < N ? `格子只畫最近 ${cols} 場，戰績是全部 ${N} 場` : null,
                    narrow ? null : '點格子看那場、點戰績只看那些場次'].filter(Boolean).join(' · ')}>
                <div ref={ref}>
                    <div className="mb-4 grid border-l border-t border-white/[0.08]" style={{ gridTemplateColumns: `repeat(${a.pool.length}, minmax(0, 1fr))` }}>
                        {a.pool.map(b => (
                            <div key={b.lo} className="whitespace-nowrap border-b border-r border-white/[0.08] px-3 py-2 max-sm:px-2">
                                <div className="text-[12px] text-slate-400 max-sm:text-[11px]">{b.label}</div>
                                <div className="font-display text-[26px] font-bold leading-tight text-slate-50">{b.w}-{b.l}</div>
                                <div className="text-[12px] text-slate-400 max-sm:text-[11px]">{unit} {sg(b.v)}</div>
                            </div>
                        ))}
                    </div>
                    {narrow && <div className="mb-2"><UI.Seg size="sm" ariaLabel="出賽狀況的看法" value={tab} onChange={setTab}
                        options={[{ value: 'grid', label: N > cols ? `近 ${cols} 場` : `${N} 場` }, { value: 'sum', label: '有他／沒他' }]} /></div>}
                    <table className="w-full border-collapse text-[13px]">
                        <caption className="sr-only">主力每場出賽與缺陣，以及有他／沒他的戰績</caption>
                        <thead><tr className={`${row} text-[11px] text-slate-400`}>
                            <th scope="col" className={th}>主力</th>
                            {grid && months.map((m, i) => <th key={m.k} scope="colgroup" colSpan={m.n} className={`overflow-hidden whitespace-nowrap text-left font-normal ${i ? 'border-l border-white/[0.14] pl-1' : ''}`}>{m.n > 1 ? `${Number(m.k.slice(5))} 月` : ''}</th>)}
                            <th scope="col" className={`${num} font-normal`}>缺場</th>
                            {sum && <><th scope="col" className={`${num} font-normal`}>有他</th><th scope="col" className={`${num} font-normal`}>沒他</th></>}
                        </tr></thead>
                        <tbody>
                            {grid && <tr className={row}>
                                <th scope="row" className={`${th} text-[12px] text-slate-400`}>勝敗</th>
                                {G.map((g, i) => <td key={g.date} title={`${g.date.slice(5)} ${g.matchup} ${g.wl === 'W' ? '勝' : '敗'}`} onClick={open(i)}
                                    className={`px-px ${line(i)} ${narrow ? '' : 'cursor-pointer'}`}><i className={`block h-[5px] rounded-[2px] ${g.wl === 'W' ? 'bg-[#12A150]' : 'bg-[#EF4444]'}`} /></td>)}
                                <td></td>{blanks}
                            </tr>}
                            {a.players.map(m => (
                                <tr key={m.id} className={`${row} hover:bg-white/[0.03]`}>
                                    <th scope="row" className={`${th} text-slate-200`}><span className="flex items-center gap-2"><span className="max-sm:hidden"><UI.Face id={m.id} name={m.n} size="sm" /></span>{abbr(m.n)}</span></th>
                                    {grid && G.map((g, i) => { const s = m.st[from + i]; return (
                                        <td key={g.date} title={`${g.date.slice(5)} ${g.matchup}：${WORD[s]}`} onClick={open(i)} className={`px-px ${line(i)} ${narrow ? '' : 'cursor-pointer'}`}>{mark(s)}</td>); })}
                                    <td className={`${num} font-mono tabular-nums ${m.out ? 'font-medium text-slate-50' : 'text-slate-500'}`}>{m.out}</td>
                                    {sum && <><td className={num}>{rec(m, m.with, 'played')}</td><td className={num}>{rec(m, m.without, 'absent')}</td></>}
                                </tr>
                            ))}
                            {grid && <tr className={row}>
                                <th scope="row" className={`${th} text-[12px] text-slate-400`}>缺陣人數</th>
                                {G.map((g, i) => <td key={g.date} className={`text-center font-mono text-[11px] text-slate-400 ${line(i)}`}>{a.counts[from + i]}</td>)}
                                <td></td>{blanks}
                            </tr>}
                        </tbody>
                    </table>
                    {grid && <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-400">
                        {[['P', '出賽'], ['X', '缺陣'], ['C', '教練沒排上場']].map(([s, l]) => <span key={s} className="inline-flex items-center gap-1.5"><span className="inline-block w-3">{mark(s)}</span>{l}</span>)}
                    </div>}
                    {sum && <p className="mt-1.5 text-[12px] leading-relaxed text-slate-400">有他／沒他＝球隊在那些場次的戰績與{unit}。對手強弱、同時缺誰都會影響，不等於個人貢獻；不到 {FEW} 場變淡。</p>}
                </div>
            </UI.Section>
        );
    };

    window.Avail = { MAIN_MIN, isDnp, outOf, mains, gameView, buckets, build };
    window.GameAbsence = GameAbsence;
    window.AvailabilitySection = AvailabilitySection;
})();
