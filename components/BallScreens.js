// 擋拆（NBA Inside the Game Ball Screens，2026-12-19 起）畫面：版型見 _mockup/ballscreens.html（使用者核可）
//   window.BallScreensPairs：組合頁「擋拆」分頁（#lineups&n=bs）——持球者 × 掩護者，點一列看各種防守策略時的效率
//   window.BallScreensSection：全隊／球員 Playtype 章節的「擋拆」區塊（跟章節的攻守切換）
//   window.BestPartners：總覽「最佳搭檔」（二人組合＋擋拆搭檔）
// 資料：window.loadItg（擋拆組合、30 隊表）＋ window.loadLineups（二人組合）；計算在 itgData.js（window.ITG）。
// 全部是整季快照：Playtype 章節本來就不吃期間；總覽的最佳搭檔包 UI.Locked。名次只有當季快照（window.leagueRank）
(function () {
    const { useState, useEffect } = React;
    const UI = window.UI;
    const I = () => window.ITG;
    const f1 = (v) => (typeof v === 'number' && isFinite(v) ? v.toFixed(1) : '—');
    const f2 = (v) => (typeof v === 'number' && isFinite(v) ? v.toFixed(2) : '—');
    const pc = (v) => (typeof v === 'number' && isFinite(v) ? `${Math.round(v * 100)}%` : '—');
    // 給 UI.StatCell 的值先四捨五入（StatCell 不會幫忙捨入）
    const rd = (v, dp) => (typeof v === 'number' && isFinite(v) ? Number(v.toFixed(dp)) : null);

    // 讀 ITG 文件（＋可選的組合文件）：{ v: undefined 載入中 | null 沒有 | 文件, err }
    const useDoc = (loader, season, type) => {
        const key = `${season}_${type}`;
        const [st, setSt] = useState({ key: null, v: undefined, err: null });
        const [retry, setRetry] = useState(0), tick = window.useRetryTick();
        useEffect(() => {
            let off = false;
            setSt({ key, v: undefined, err: null });
            (loader ? loader(season, type) : Promise.resolve(null))
                .then(v => { if (!off) setSt({ key, v: v || null, err: null }); })
                .catch(e => { console.error('itg load fail', e); if (!off) setSt({ key, v: null, err: e }); });
            return () => { off = true; };
        }, [key, retry, tick]);
        return { v: st.key === key ? st.v : undefined, err: st.key === key ? st.err : null, retry: () => setRetry(x => x + 1) };
    };
    const LoadState = ({ s, what = '擋拆數據' }) => (s.v === undefined
        ? <div className="py-8 text-center text-sm text-slate-500 animate-pulse">載入{what}…</div>
        : s.err ? (
            <UI.Note tone="warn">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span>{s.err.code === 'permission-denied' ? '讀取被拒（安全規則）' : `讀取${what}失敗，可能是連線中斷`}</span>
                    <button type="button" onClick={s.retry} className="rounded-full border border-amber-400/50 px-3 py-1 text-xs text-amber-200 hover:bg-amber-400/10">重試</button>
                </span>
            </UI.Note>
        ) : <UI.Note>這個賽季沒有擋拆數據（NBA 從 2024-25 起才有）。</UI.Note>);

    // 每回合得分上色：進攻端高於全隊擋拆平均＝綠、低於＝紅；防守端（失分）反過來；回合太少灰字
    const PPP = ({ v, base, def, poss }) => {
        const few = poss < I().RULES.fewPoss;
        const good = typeof v === 'number' && typeof base === 'number' && (def ? v <= base : v >= base);
        return (
            <span className="whitespace-nowrap">
                <span className={few ? 'text-slate-500' : good ? 'text-[#12A150]' : 'text-[#EF4444]'}>{f2(v)}</span>
                {few && <span className="ml-1 font-sans text-[10px] text-slate-500">樣本少</span>}
            </span>
        );
    };

    // 堆疊橫條＋圖例；league 給了就在下面畫一條細的聯盟平均
    const Stack = ({ title, en, row, cats, prefix, league }) => {
        const m = I().mix(row, cats, prefix);
        const lg = league ? I().mix(league, cats, prefix) : null;
        const bar = (arr, thin) => (
            <div className={`flex gap-px ${thin ? 'mt-[3px] h-[5px] opacity-60' : 'h-4'}`} aria-hidden="true">
                {arr.map(c => c.share > 0 && <span key={c.f} style={{ flex: c.share, background: c.color, minWidth: 2 }}></span>)}
            </div>
        );
        return (
            <div className="mt-4">
                <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px] text-slate-200">
                    <span className="whitespace-nowrap">{title}</span>
                    {en && <span className="truncate font-mono text-[10.5px] text-slate-500">{en}</span>}
                </div>
                {bar(m)}{lg && bar(lg, true)}
                <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[12px] text-slate-400">
                    {m.map((c, i) => (
                        <span key={c.f} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <i aria-hidden="true" className="inline-block h-[9px] w-[9px]" style={{ background: c.color }}></i>
                            {c.label}<b className="font-mono font-normal text-slate-100">{pc(c.share)}</b>
                            {lg && <span className="text-[10.5px] text-slate-500">聯盟 {pc(lg[i].share)}</span>}
                        </span>
                    ))}
                </div>
            </div>
        );
    };

    const Pair = ({ doc, a, b, gp, small }) => (
        <span className="inline-flex min-w-0 items-center gap-2">
            <UI.FaceStack ids={[a, b]} names={doc.players || {}} />
            <span className={`whitespace-nowrap ${small ? 'flex flex-col leading-tight' : ''}`}>
                <span>{I().nameOf(doc, a)}</span>
                <span><span className="mx-1 text-slate-600" aria-hidden="true">×</span>{I().nameOf(doc, b)}</span>
            </span>
            {gp != null && <span className="font-mono text-[10.5px] text-slate-500">{gp} 場</span>}
        </span>
    );

    // ── 組合頁「擋拆」分頁 ──
    const BallScreensPairs = ({ season, type }) => {
        const s = useDoc(window.loadItg, season, type);
        const [side, setSide] = useState('off');
        const [cov, setCov] = useState('All');
        const [minS, setMinS] = useState(I() ? I().RULES.pairMin : 30);
        const [open, setOpen] = useState(null);
        const [sort, setSort] = useState('n');
        const doc = s.v;
        if (!doc || !(doc.pairs && (doc.pairs.off || doc.pairs.def))) return <LoadState s={s} />;
        const isOff = side === 'off';
        const team = I().teamRow(doc, side);
        const base = I().ppp(team);
        const all = I().pairRows(doc, side, { cov });
        const rows = all.filter(r => I().num(r, 'BALL_SCREENS') >= minS);
        const valOf = (r) => ({
            n: I().num(r, 'BALL_SCREENS'), ppp: r.ppp, poss: I().num(r, 'POSS'),
            cn: r.covRow ? I().num(r.covRow, 'BALL_SCREENS') : 0, cppp: r.covRow ? I().ppp(r.covRow) : null, cshare: r.covShare,
        });
        const sorted = rows.slice().sort((x, y) => (valOf(y)[sort] ?? -Infinity) - (valOf(x)[sort] ?? -Infinity));
        const openKey = open === null ? (sorted[0] && sorted[0].key) : open;
        const covInfo = I().COV.find(c => c.key === cov);
        const pppLabel = isOff ? '每回合得分' : '每回合失分';
        const top = (r) => I().topCoverage(r);
        const th = (k, label, sub) => (
            <th scope="col" className="px-2.5 py-2 text-right font-normal whitespace-nowrap align-bottom">
                {k ? <button type="button" onClick={() => setSort(k)} className={`inline-flex min-h-[24px] flex-col items-end ${sort === k ? 'text-slate-100' : 'text-slate-400 hover:text-slate-100'}`}>
                    <span className="text-[11px]">{label}{sort === k && <span className="ml-1 text-[#12A150]">↓</span>}</span>
                    {sub && <span className="font-mono text-[10px] text-slate-500">{sub}</span>}
                </button> : <span className="inline-flex flex-col items-end text-slate-400"><span className="text-[11px]">{label}</span>{sub && <span className="font-mono text-[10px] text-slate-500">{sub}</span>}</span>}
            </th>
        );
        const breakdown = (r) => {
            const b = I().breakdown(doc, side, r.a, r.b);
            const mx = Math.max(...b.map(x => x.share), 0.0001);
            return (
                <div className="grid max-w-[760px] gap-1.5 px-3 pt-2.5 pb-3.5 sm:pl-7">
                    <div className="text-[12px] font-medium text-slate-200">{isOff ? '遇到各種防守策略時' : '用各種防守策略時'}（{I().nameOf(doc, r.a)} × {I().nameOf(doc, r.b)}）</div>
                    <div className="grid grid-cols-[68px_1fr_72px_88px] gap-2 text-[11px] text-slate-500 sm:grid-cols-[72px_1fr_88px_96px] sm:gap-2.5">
                        <span>策略</span><span>占比</span><span className="text-right">次數</span><span className="text-right">{pppLabel}</span>
                    </div>
                    {b.map(x => (
                        <div key={x.key} className="grid grid-cols-[68px_1fr_72px_88px] items-center gap-2 text-[12.5px] sm:grid-cols-[72px_1fr_88px_96px] sm:gap-2.5">
                            <span className="whitespace-nowrap text-slate-200">{x.label}</span>
                            <span className="relative h-2 bg-white/[0.05]"><i className="absolute inset-y-0 left-0" style={{ width: `${x.share / mx * 100}%`, background: x.color }}></i></span>
                            <span className="whitespace-nowrap text-right font-mono text-[11.5px] text-slate-400">{pc(x.share)} · {x.n}</span>
                            <span className="text-right font-mono"><PPP v={x.ppp} base={base} def={!isOff} poss={x.poss} /></span>
                        </div>
                    ))}
                </div>
            );
        };
        const cells = (r) => {
            const v = valOf(r);
            if (cov !== 'All') return [pc(v.cshare), v.cn, r.covRow ? I().num(r.covRow, 'POSS') : 0,
                r.covRow ? <PPP v={v.cppp} base={base} def={!isOff} poss={I().num(r.covRow, 'POSS')} /> : '—',
                <PPP v={v.ppp} base={base} def={!isOff} poss={v.poss} />];
            const pg = <>{f1(v.n / Math.max(1, I().num(r, 'GP')))}<span className="ml-0.5 text-[10.5px] text-slate-500">({v.n})</span></>;
            const head = [pg, <PPP v={v.ppp} base={base} def={!isOff} poss={v.poss} />, v.poss];
            if (isOff) {
                const t = top(r);
                return [...head, pc(I().share(r, 'SCREENS_REJECTED')), pc(I().share(r, 'SC_ROLL')), pc(I().share(r, 'SC_POP')), pc(I().share(r, 'SC_SLIP')),
                    pc(I().share(r, 'SC_GHOST')), t ? <span className="rounded bg-white/[0.06] px-1.5 py-px font-sans text-[11px] text-slate-200">{t.label} {pc(t.share)}</span> : '—'];
            }
            return [...head, pc(I().share(r, 'SC_DEF_DROP')), pc(I().share(r, 'SC_DEF_SWITCH')), pc(I().share(r, 'SC_DEF_BLITZ')), pc(I().share(r, 'SC_DEF_SHOW')),
                pc(I().share(r, 'BH_DEF_OVER')), pc(I().share(r, 'BH_DEF_UNDER'))];
        };
        const nCols = cov !== 'All' ? 6 : (isOff ? 10 : 11);
        const head = cov !== 'All'
            ? <tr className="border-b border-white/15">
                <th scope="col" className="px-2.5 py-2 text-left font-normal text-slate-400"><span className="text-[11px]">組合</span></th>
                {th('cshare', `${covInfo.label}占比`, '該組合的擋拆中')}{th('cn', '擋拆次數')}{th(null, '回合')}{th('cppp', pppLabel, `${covInfo.label}時`)}{th('ppp', pppLabel, '全部')}
            </tr>
            : <>
                <tr>
                    <th rowSpan={2} scope="col" className="px-2.5 py-2 text-left align-bottom font-normal text-slate-400">
                        <span className="text-[11px]">組合</span><span className="block font-mono text-[10px] text-slate-500">{isOff ? '持球者 × 掩護者' : '防守持球者 × 防守掩護者'}</span>
                    </th>
                    <th colSpan={3}></th>
                    {isOff ? <><th></th><th colSpan={4} scope="colgroup" className="border-b border-white/[0.08] px-2 pb-1 text-center text-[11px] font-normal text-slate-300">掩護者動作</th><th></th></>
                        : <><th colSpan={4} scope="colgroup" className="border-b border-white/[0.08] px-2 pb-1 text-center text-[11px] font-normal text-slate-300">防守掩護者的策略</th>
                            <th colSpan={2} scope="colgroup" className="border-b border-white/[0.08] px-2 pb-1 text-center text-[11px] font-normal text-slate-300">防守持球者</th></>}
                </tr>
                <tr className="border-b border-white/15">
                    {th('n', '擋拆', '場均（總數）')}{th('ppp', pppLabel)}{th('poss', '回合')}
                    {isOff ? <>{th(null, '回絕掩護')}{th(null, '順下')}{th(null, '外拆')}{th(null, '假擋順下')}{th(null, '假掩護')}{th(null, '對方最常用')}</>
                        : <>{th(null, '沉退')}{th(null, '換防')}{th(null, '夾擊')}{th(null, '上提後回位')}{th(null, '擠過掩護')}{th(null, '走掩護下方')}</>}
                </tr>
            </>;
        const toggle = (k) => setOpen(openKey === k ? '' : k);
        // 手機：每組一張卡片（數字旁直接標名稱），點卡片展開策略拆解
        const card = (r) => {
            const v = valOf(r);
            const t = top(r);
            const kv = (l, val) => <div className="flex min-w-0 flex-col gap-px"><span className="whitespace-nowrap text-[10.5px] text-slate-500">{l}</span><span className="whitespace-nowrap font-mono text-[14px] font-medium text-slate-100">{val}</span></div>;
            return (
                <li key={r.key} className="border border-white/[0.08] bg-white/[0.02]">
                    <button type="button" aria-expanded={openKey === r.key} onClick={() => toggle(r.key)} className="block w-full px-2.5 pt-2 pb-1.5 text-left">
                        <div className="flex items-center justify-between gap-2 text-[13px] text-slate-100">
                            <Pair doc={doc} a={r.a} b={r.b} gp={r.GP} />
                            <span aria-hidden="true" className="text-[11px] text-slate-500">{openKey === r.key ? '▾' : '▸'}</span>
                        </div>
                        <div className="mt-1.5 grid grid-cols-[1fr_1fr_1fr_1.3fr] border-t border-white/[0.08] pt-1.5">
                            {cov !== 'All'
                                ? <>{kv(`占比`, pc(v.cshare))}{kv('次數', v.cn)}{kv(pppLabel, r.covRow ? <PPP v={v.cppp} base={base} def={!isOff} poss={I().num(r.covRow, 'POSS')} /> : '—')}{kv('全部', <PPP v={v.ppp} base={base} def={!isOff} poss={v.poss} />)}</>
                                : <>{kv('場均擋拆', f1(v.n / Math.max(1, I().num(r, 'GP'))))}{kv(pppLabel, <PPP v={v.ppp} base={base} def={!isOff} poss={v.poss} />)}{kv('回合', v.poss)}
                                    {kv(isOff ? '對方最常用' : '沉退', isOff ? (t ? `${t.label} ${pc(t.share)}` : '—') : pc(I().share(r, 'SC_DEF_DROP')))}</>}
                        </div>
                    </button>
                    {openKey === r.key && <div className="border-t border-white/[0.06]">{breakdown(r)}</div>}
                </li>
            );
        };
        return (
            <div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span className="flex items-center gap-2"><span className="text-[12px] text-slate-500">檢視</span>
                        <UI.Seg size="sm" ariaLabel="攻守" value={side} onChange={(v) => { setSide(v); setOpen(null); setCov('All'); }}
                            options={[{ value: 'off', label: '進攻端', activeClass: UI.SIDE_OPTIONS[0].activeClass }, { value: 'def', label: '防守端', activeClass: UI.SIDE_OPTIONS[1].activeClass }]} /></span>
                    <span className="flex items-center gap-2"><span className="text-[12px] text-slate-500">擋拆次數</span>
                        <UI.Seg size="sm" ariaLabel="擋拆次數門檻" value={minS} onChange={setMinS}
                            options={[{ value: I().RULES.pairMin, label: `≥ ${I().RULES.pairMin}` }, { value: 0, label: '全部' }]} /></span>
                </div>
                <div className="mt-2 flex min-w-0 items-center gap-2">
                    <span className="shrink-0 text-[12px] text-slate-500">{isOff ? '對方策略' : '灰狼策略'}</span>
                    <div className="flex min-w-0 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]" style={UI.scrollHint}>
                        {[{ key: 'All', label: '全部' }, ...I().COV].map(c => (
                            <button key={c.key} type="button" aria-pressed={cov === c.key} onClick={() => { setCov(c.key); setSort(c.key === 'All' ? 'n' : 'cn'); }}
                                className={`min-h-[28px] shrink-0 rounded-full border px-3 text-xs whitespace-nowrap ${cov === c.key ? 'border-[#12A150] bg-[#12A150]/10 text-slate-50' : 'border-white/15 text-slate-400 hover:border-white/30 hover:text-slate-100'}`}>{c.label}</button>
                        ))}
                    </div>
                </div>
                <UI.Section className="mt-6" title={isOff ? '擋拆組合' : '防守擋拆的組合'} en={isOff ? 'Ball Screen Pairs' : 'Defending Pairs'} accent={isOff ? 'green' : 'red'}
                    sub={`${rows.length} 對（共 ${all.length} 對有紀錄）· 點表頭排序 · ${isOff ? '綠＝高於全隊擋拆平均' : '綠＝低於全隊擋拆平均失分'} ${f2(base)} · 點一列看${isOff ? '遇到' : '使用'}各種策略的效率`}>
                    {!rows.length ? <UI.Note>沒有達到 {minS} 次的組合，改成「全部」看看。</UI.Note> : (<>
                        <ul className="grid gap-1.5 sm:hidden">{sorted.map(card)}</ul>
                        <div className="overflow-x-auto border-t border-white/[0.08] max-sm:hidden" style={UI.scrollHint}>
                            <table className="w-full border-collapse text-sm">
                                <caption className="sr-only">{isOff ? '擋拆組合' : '防守擋拆的組合'}</caption>
                                <thead>{head}</thead>
                                <tbody>
                                    {sorted.map((r, i) => (
                                        <React.Fragment key={r.key}>
                                            <tr onClick={() => toggle(r.key)} aria-expanded={openKey === r.key}
                                                className={`cursor-pointer border-b border-white/[0.06] hover:bg-white/[0.04] ${openKey === r.key ? 'bg-[#12A150]/[0.06]' : i % 2 === 0 ? 'bg-white/[0.015]' : ''}`}>
                                                <td className="px-2.5 py-2 text-left text-slate-200">
                                                    <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 text-[10px] text-slate-500">{openKey === r.key ? '▾' : '▸'}</span><Pair doc={doc} a={r.a} b={r.b} gp={r.GP} /></span>
                                                </td>
                                                {cells(r).map((c, ci) => <td key={ci} className="whitespace-nowrap px-2.5 py-2 text-right font-mono tabular-nums text-slate-200">{c}</td>)}
                                            </tr>
                                            {openKey === r.key && <UI.ExpandRow colSpan={nCols} className="bg-white/[0.015]">{breakdown(r)}</UI.ExpandRow>}
                                        </React.Fragment>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>)}
                    <p className="mt-3 text-[12px] leading-relaxed text-slate-500">
                        擋拆含手遞手（DHO）。{isOff ? '「對方最常用」＝對方防守掩護者最常用的策略。' : '一列是「防守持球者 × 防守掩護者」，看灰狼這兩人怎麼防這個擋拆。'}
                        同一回合如果有兩對組合各擋一次，兩對都會算到。資料：NBA Inside the Game（AWS 追蹤模型）{doc.asOf && doc.asOf !== 'final' ? `，截至 ${doc.asOf}` : '，季末'}。
                    </p>
                </UI.Section>
            </div>
        );
    };

    // ── Playtype 章節「擋拆」區塊 ──
    const BallScreensSection = ({ season, type, side = 'offensive', isTeam, playerId, playerName, lineupsHref }) => {
        const s = useDoc(window.loadItg, season, type);
        const doc = s.v;
        const isOff = side !== 'defensive';
        const sk = isOff ? 'off' : 'def';
        const title = <span className="inline-flex items-center gap-2">擋拆</span>;
        const wrap = (body) => (
            <UI.Section className="mt-8" title={title} en="Ball Screens · NBA Inside the Game" accent={isOff ? 'green' : 'red'}
                sub={isTeam ? `含手遞手（DHO）· 名次是 30 隊中的排名 · ${isOff ? '每回合得分越高越好' : '每回合失分越低越好'}，其他是次數／占比，不分好壞`
                    : `只算在灰狼的比賽 · 回合數是各組合加總，同一回合可能重複算（近似值）`}>{body}</UI.Section>
        );
        if (!doc || !doc.bsTeam) return wrap(<LoadState s={s} />);
        const team = I().teamRow(doc, sk);
        const base = I().ppp(team);
        const pppLabel = isOff ? '每回合得分' : '每回合失分';
        if (isTeam) {
            if (!team) return wrap(<UI.Note>沒有灰狼的擋拆數據。</UI.Note>);
            const cat = `bs_${sk}`;
            const rk = (k) => window.leagueRank(cat, k);
            const league = I().leagueSum(doc, sk);
            const avg = (fn) => I().leagueAvg(doc, sk, fn);
            const topPairs = I().pairRows(doc, sk).slice(0, 3);
            return wrap(<>
                <UI.Ledger cols="grid-cols-2 sm:grid-cols-4">
                    <UI.StatCell label={isOff ? '場均擋拆' : '場均被擋拆'} value={rd(team.BS_PG, 1)} rank={rk('BS_PG')} neutral sub={`聯盟平均 ${f1(avg(r => r.BS_PG))}`} />
                    <UI.StatCell label="有擋拆的回合" value={rd(team.PCT_POSS * 100, 1)} unit="%" rank={rk('PCT_POSS')} neutral sub={`${team.POSS} 回合`} />
                    <UI.StatCell label={pppLabel} value={rd(base, 2)} rank={rk('PTS_PER_POSS')} betterIsLarger={isOff} minDp={2} sub={`聯盟平均 ${f2(avg(r => I().ppp(r)))}`} />
                    <UI.StatCell label="回絕掩護" value={rd((team.PCT_SCREENS_REJECTED || 0) * 100, 1)} unit="%" rank={rk('PCT_SCREENS_REJECTED')} neutral
                        sub={`聯盟平均 ${pc(avg(r => r.PCT_SCREENS_REJECTED))}`} />
                </UI.Ledger>
                {isOff ? <>
                    <Stack title="掩護者動作" en="Screener Action · 細條＝聯盟平均" row={team} league={league} cats={I().SCR} prefix="SC_" />
                    <Stack title="對方防守掩護者的策略" en="Screener Defender Coverage" row={team} league={league} cats={I().COV} prefix="SC_DEF_" />
                    <Stack title="對方防守持球者" en="Ball Handler Defender" row={team} league={league} cats={I().BHD} prefix="BH_DEF_" />
                </> : <>
                    <Stack title="灰狼防守掩護者的策略" en="Screener Defender Coverage · 細條＝聯盟平均" row={team} league={league} cats={I().COV} prefix="SC_DEF_" />
                    <Stack title="灰狼防守持球者" en="Ball Handler Defender" row={team} league={league} cats={I().BHD} prefix="BH_DEF_" />
                    <Stack title="對方掩護者動作" en="Screener Action" row={team} league={league} cats={I().SCR} prefix="SC_" />
                </>}
                {topPairs.length > 0 && (
                    <p className="mt-4 text-[12px] leading-relaxed text-slate-400">
                        最常{isOff ? '用' : '防'}的組合：{topPairs.map(r => `${I().nameOf(doc, r.a)} × ${I().nameOf(doc, r.b)}（${I().num(r, 'BALL_SCREENS')} 次 · ${f2(r.ppp)}）`).join('、')}
                        {lineupsHref && <a href={lineupsHref} className="ml-2 whitespace-nowrap text-slate-200 underline underline-offset-4 hover:text-white">看全部組合 →</a>}
                    </p>
                )}
            </>);
        }
        if (!playerId) return null;
        const blk = (role) => {
            const a = I().playerAgg(doc, sk, role, playerId);
            const title = isOff ? (role === 'A' ? '當持球者' : '當掩護者') : (role === 'A' ? '防守持球者' : '防守掩護者');
            const en = isOff ? (role === 'A' ? 'Ball Handler' : 'Screener') : (role === 'A' ? 'Defending the Handler' : 'Defending the Screener');
            const n = I().num(a, 'BALL_SCREENS');
            const head = <h4 className="mb-2.5 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">{title}<span className="font-mono text-[10.5px] font-normal text-slate-500">{en}</span></h4>;
            if (n < I().RULES.playerMin) return <div className="border border-white/[0.08] p-3">{head}<p className="text-[12px] text-slate-500">{n ? `本季只有 ${n} 次，不列出` : '本季沒有紀錄'}</p></div>;
            const third = isOff
                ? (role === 'A' ? { l: '回絕掩護', v: (I().share(a, 'SCREENS_REJECTED') || 0) * 100, sub: `${I().num(a, 'SCREENS_REJECTED')} 次` }
                    : { l: '順下', v: (I().share(a, 'SC_ROLL') || 0) * 100, sub: `外拆 ${pc(I().share(a, 'SC_POP'))}` })
                : (role === 'A' ? { l: '換防', v: (I().share(a, 'BH_DEF_SWITCH') || 0) * 100, sub: `擠過掩護 ${pc(I().share(a, 'BH_DEF_OVER'))}` }
                    : { l: '沉退', v: (I().share(a, 'SC_DEF_DROP') || 0) * 100, sub: `換防 ${pc(I().share(a, 'SC_DEF_SWITCH'))}` });
            const stack = isOff
                ? (role === 'A' ? <Stack title="對方防守掩護者的策略" en="Coverage Faced" row={a} cats={I().COV} prefix="SC_DEF_" /> : <Stack title="掩護後的動作" en="Screener Action" row={a} cats={I().SCR} prefix="SC_" />)
                : (role === 'A' ? <Stack title="他的防守方式" en="Ball Handler Defense" row={a} cats={I().BHD} prefix="BH_DEF_" /> : <Stack title="他的防守策略" en="Coverage Played" row={a} cats={I().COV} prefix="SC_DEF_" />);
            return (
                <div className="border border-white/[0.08] p-3">
                    {head}
                    <UI.Ledger cols="grid-cols-3">
                        <UI.StatCell label="場均擋拆" value={a.gp ? rd(n / a.gp, 1) : null} neutral sub={`共 ${n} 次`} />
                        <UI.StatCell label={pppLabel} value={rd(a.ppp, 2)} betterIsLarger={isOff} minDp={2} sub={`${I().num(a, 'POSS')} 回合`} />
                        <UI.StatCell label={third.l} value={rd(third.v, 0)} unit="%" neutral sub={third.sub} />
                    </UI.Ledger>
                    {stack}
                    <div className="mt-3 text-[12.5px]">
                        <div className="grid grid-cols-[1fr_56px_76px] gap-2 border-b border-white/[0.06] py-1.5 text-[11px] text-slate-500">
                            <span>{role === 'A' ? (isOff ? '掩護者' : '搭檔（防守掩護者）') : (isOff ? '持球者' : '搭檔（防守持球者）')}</span><span className="text-right">次數</span><span className="text-right">{pppLabel}</span>
                        </div>
                        {a.mates.map(m => (
                            <div key={m.id} className="grid grid-cols-[1fr_56px_76px] items-center gap-2 border-b border-white/[0.06] py-1.5">
                                <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap text-slate-200"><UI.Face id={m.id} name={I().nameOf(doc, m.id)} size="sm" />{I().nameOf(doc, m.id)}</span>
                                <span className="text-right font-mono text-slate-200">{m.n}</span>
                                <span className="text-right font-mono"><PPP v={m.ppp} base={base} def={!isOff} poss={m.poss} /></span>
                            </div>
                        ))}
                    </div>
                </div>
            );
        };
        return wrap(<>
            <div className="grid gap-4 lg:grid-cols-2">{blk('A')}{blk('B')}</div>
            {lineupsHref && <p className="mt-3 text-[12px]"><a href={lineupsHref} className="text-slate-200 underline underline-offset-4 hover:text-white">在組合頁看所有擋拆組合 →</a></p>}
        </>);
    };

    // ── 總覽「最佳搭檔」 ──
    const BestPartners = ({ season, type, playerId, playerName, periodOn, lineupsHref }) => {
        const si = useDoc(window.loadItg, season, type);
        const sl = useDoc(window.loadLineups, season, type);
        if (!playerId) return null;
        if (si.v === undefined || sl.v === undefined) return null;   // 載入中不佔位（總覽已經很長）
        const lu = sl.v, doc = si.v;
        const duos = lu ? I().bestDuos(lu, playerId) : [];
        const bs = doc ? I().bestScreens(doc, playerId) : [];
        if (!duos.length && !bs.length) return null;
        const nameL = (id) => ((lu && lu.players) || {})[String(id)] || I().nameOf(doc, id);
        const base = doc ? I().ppp(I().teamRow(doc, 'off')) : null;
        const sg = (v) => (typeof v === 'number' ? window.fixSigned(v) : '—');
        const row = (key, no, mate, name, extra, sub, big, bigCls, bigLabel) => (
            <div key={key} className="grid grid-cols-[22px_auto_1fr_auto] items-center gap-x-2.5 border-b border-white/[0.06] py-2">
                <span className={`text-center text-slate-500 ${no === '最常' ? 'text-[11px]' : 'font-display text-[20px]'}`}>{no}</span>
                <span className="inline-flex">
                    <span className="inline-flex rounded-full ring-2 ring-[#0A1626]"><UI.Face id={playerId} name={playerName} size="lg" /></span>
                    <span className="-ml-3 inline-flex rounded-full ring-2 ring-[#0A1626]"><UI.Face id={mate} name={name} size="lg" /></span>
                </span>
                <div className="min-w-0">
                    <div className="flex items-center gap-1.5 whitespace-nowrap text-[14px] font-medium text-slate-100">{name}{extra}</div>
                    <div className="font-mono text-[10.5px] text-slate-500">{sub.map((t, i) => <span key={i} className="block sm:inline">{i > 0 && <span className="max-sm:hidden"> · </span>}{t}</span>)}</div>
                </div>
                <div className="text-right">
                    <div className={`whitespace-nowrap font-display text-[24px] font-semibold leading-none ${bigCls}`}>{big}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">{bigLabel}</div>
                </div>
            </div>
        );
        const R = I().RULES;
        return (
            <UI.Locked on={periodOn}>
                <UI.Section jump="搭檔" title="最佳搭檔" en="Best Partners" accent="green"
                    sub={`全季 · 二人組合依淨效率、擋拆依每回合得分排序 · 「最常」＝一起最多的那一位（不在前 ${R.bestTop} 時才補上）`}>
                    <div className="grid gap-4 lg:grid-cols-2">
                        <div className="border border-white/[0.08] p-3">
                            <h4 className="mb-1 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">二人組合<span className="font-mono text-[10.5px] font-normal text-slate-500">同場至少 {R.bestDuoMin} 分鐘 · 每 100 回合</span></h4>
                            {duos.length ? duos.map((d, i) => row(`d${d.mate}`, d.most ? '最常' : i + 1, d.mate, nameL(d.mate), null,
                                [`同場 ${Math.round(d.min)} 分鐘 · ${d.gp} 場`, `進攻 ${window.fix1(d.off)} / 防守 ${window.fix1(d.def)}`],
                                sg(d.net), d.net >= 0 ? 'text-[#12A150]' : 'text-[#EF4444]', '淨效率'))
                                : <p className="py-2 text-[12px] text-slate-500">沒有二人組合資料</p>}
                            {lineupsHref && <p className="mt-2.5 text-[12px]"><a href={lineupsHref} className="text-slate-200 underline underline-offset-4 hover:text-white">在組合頁看 {playerName} 的二人組合 →</a></p>}
                        </div>
                        <div className="border border-white/[0.08] p-3">
                            <h4 className="mb-1 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">擋拆搭檔<span className="font-mono text-[10.5px] font-normal text-slate-500">至少 {R.bestScreenMin} 次 · 綠＝高於全隊平均 {f2(base)}</span></h4>
                            {bs.length ? bs.map((o, i) => row(`b${o.mate}${o.role}`, o.most ? '最常' : i + 1, o.mate, I().nameOf(doc, o.mate),
                                <span className="rounded-[3px] border border-white/15 px-1 font-sans text-[10.5px] font-normal text-slate-400">{o.role === 'handler' ? '他持球' : '他掩護'}</span>,
                                [`${o.n} 次擋拆 · ${o.poss} 回合`, `順下 ${pc(o.roll)}`],
                                f2(o.ppp), o.ppp >= base ? 'text-[#12A150]' : 'text-[#EF4444]', '每回合得分'))
                                : <p className="py-2 text-[12px] text-slate-500">沒有擋拆資料</p>}
                        </div>
                    </div>
                    <p className="mt-2 text-[12px] text-slate-500">二人組合資料：NBA.com Lineups{lu && lu.asOf && lu.asOf !== 'final' ? `（截至 ${lu.asOf}）` : ''}；擋拆：NBA Inside the Game{doc && doc.asOf && doc.asOf !== 'final' ? `（截至 ${doc.asOf}）` : ''}。</p>
                </UI.Section>
            </UI.Locked>
        );
    };

    window.BallScreensPairs = BallScreensPairs;
    window.BallScreensSection = BallScreensSection;
    window.BestPartners = BestPartners;
})();
