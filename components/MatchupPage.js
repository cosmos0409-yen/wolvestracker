// 單隊對戰頁：網址 #vs=DEN[&r=cur|YYYY-YY][&t=regular|playoffs][&m=指標]（獨立整頁）
// 順序（2026-12-24 改版，手機約 2.5 個螢幕）：頁首 → 本季雙方對照 → 雙方主力 → 交手紀錄 → 不一樣的地方 → 更多（打法／box 合計／投籃分布，點開才看）
// 資料：範圍內球隊逐場 bundle（同對戰首頁，window.Matchup）
//       ＋交手場次的單場文件（gamesData.loadGameDocs：每節比分、對手 box、灰狼球員；只讀不寫 localStorage）
//       ＋30 隊本季檔案（loadMatchupTeams）、各季全聯盟球員例行賽場均（loadPlayerAvg）——build_matchup.py 每日寫
//       ＋按了才讀的投籃點（wolves_shotcharts/TEAM_{season}_{type}，ShootingTab 的 loadShotDoc）
// 2024-25 以前沒有 box score：每節分差、缺陣、對手球員只算有 box 的場次
// props：team（三碼）、range、type、metric（網址 m=：展開全部指標、標亮並捲過去）、onRange、onType、onOpenGame(date)
(function () {
    const isNum = window.Num.isNum;
    const fmt = v => (isNum(v) ? window.fix1(v) : '—');
    const signed = v => (isNum(v) ? window.fixSigned(v) : '—');
    const signedInt = v => signed(v).replace(/\.0$/, '');
    const toneText = t => (t === 'good' ? 'text-[#12A150]' : t === 'bad' ? 'text-[#EF4444]' : 'text-slate-300');
    const signText = v => (v > 0 ? 'text-[#12A150]' : v < 0 ? 'text-[#EF4444]' : 'text-slate-400');
    const abbr = n => window.SplitCond.abbr(n);
    const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
    const narrow = () => window.matchMedia && window.matchMedia('(max-width: 639px)').matches;
    // 已在頁首的比賽結果，不列入「不一樣的地方」
    const RESULT_KEYS = ['PLUS_MINUS', 'PTS', 'OPP_PTS'];
    // 同時最多 limit 個讀取（一次讀十幾場時不要全部併發，long-polling 會卡）
    const mapLimit = async (items, limit, fn) => {
        const out = new Array(items.length);
        let next = 0;
        const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
        await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
        return out;
    };

    // 兩隊 box 合計（只算有 box 的場次）
    const BOX_ROWS = [
        { key: 'PTS', label: '得分' }, { key: 'FG_PCT', label: '命中率', num: 'FGM', den: 'FGA' },
        { key: 'FG3_PCT', label: '三分%', num: 'FG3M', den: 'FG3A' }, { key: 'FG3A', label: '三分出手' },
        { key: 'FT_PCT', label: '罰球%', num: 'FTM', den: 'FTA' }, { key: 'FTA', label: '罰球出手' },
        { key: 'REB', label: '籃板' }, { key: 'OREB', label: '進攻籃板' }, { key: 'AST', label: '助攻' },
        { key: 'TOV', label: '失誤', low: true }, { key: 'STL', label: '抄截' }, { key: 'BLK', label: '阻攻' }, { key: 'PF', label: '犯規', low: true },
    ];
    function boxTotals(boxes) {
        const side = (mine) => {
            const s = {};
            boxes.forEach(box => { const t = (box.teams.find(x => (x.tricode === 'MIN') === mine) || {}).totals || {}; Object.keys(t).forEach(k => { if (isNum(t[k])) s[k] = (s[k] || 0) + t[k]; }); });
            const out = {};
            BOX_ROWS.forEach(r => { out[r.key] = r.den ? (s[r.den] ? 100 * s[r.num] / s[r.den] : null) : (boxes.length ? (s[r.key] || 0) / boxes.length : null); });
            return out;
        };
        return { n: boxes.length, me: side(true), op: side(false) };
    }

    const Loading = ({ children }) => <div className="animate-pulse py-6 text-center text-[12px] text-slate-500">{children}</div>;
    const Tile = ({ label, value, sub, tone }) => (
        <div className="min-w-0 border-b border-r border-white/[0.08] px-3 py-2.5 max-sm:px-2">
            <div className="truncate text-[12px] text-slate-400">{label}</div>
            <div className={`mt-0.5 whitespace-nowrap font-display text-[26px] font-semibold leading-none tabular-nums max-sm:text-[20px] ${tone || 'text-slate-50'}`}>{value}</div>
            {sub && <div className="mt-1 whitespace-nowrap text-[11px] text-slate-400 max-sm:text-[10.5px]">{sub}</div>}
        </div>
    );

    // ── 本季雙方對照：一方進攻 × 另一方防守（30 隊本季檔案；計算在 Matchup.compareRows／compareKeys）──
    const rankCls = r => (r <= 10 ? 'text-[#12A150]' : r >= 21 ? 'text-[#EF4444]' : 'text-slate-400');
    const Compare = ({ doc, team }) => {
        const UI = window.UI, M = window.Matchup;
        const [off, setOff] = React.useState('MIN');
        const [full, setFull] = React.useState(() => !narrow());
        const def = off === 'MIN' ? team : 'MIN';
        const keys = M.compareKeys(doc, team), rows = M.compareRows(doc, off, def);
        const Side = ({ x, dp, end }) => (
            <div className={`flex items-baseline gap-2 ${end ? 'flex-row-reverse' : ''}`}>
                <b className="font-display text-[20px] font-semibold leading-none tabular-nums text-slate-50 max-sm:text-[18px]">{isNum(x.v) ? x.v.toFixed(dp) : '—'}</b>
                <span className={`font-mono text-[12px] ${rankCls(x.r)}`}>{isNum(x.r) ? `第${x.r}` : '—'}</span>
            </div>
        );
        const grid = 'grid grid-cols-[1fr_112px_1fr] max-sm:grid-cols-[1fr_96px_1fr]';
        return (
            <UI.Section jump="對照" title="本季雙方對照" accent="green"
                sub={keys.length ? `聯盟名次差最多的 ${keys.length} 項，截至 ${md(doc.statsAsOf)}。` : `雙方本季沒有名次差很多的項目，截至 ${md(doc.statsAsOf)}。`}>
                {keys.length > 0 && (
                    <ul className="border-t border-white/[0.08]" aria-label="名次差最多的項目">
                        {keys.map(r => (
                            <li key={r.off + r.key} className="flex items-baseline gap-3 border-b border-white/[0.08] py-2 text-[14px] text-slate-100 max-sm:gap-2 max-sm:py-[7px] max-sm:text-[13px]">
                                <span className={`w-[76px] shrink-0 whitespace-nowrap text-[12px] max-sm:w-16 ${r.win === 'MIN' ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>{r.win === 'MIN' ? '灰狼占優' : `${team} 占優`}</span>
                                <span>{r.label}：{r.off} 進攻第 <b className="font-mono font-medium">{r.a.r}</b>，{r.def} 防守第 <b className="font-mono font-medium">{r.b.r}</b></span>
                            </li>
                        ))}
                    </ul>
                )}
                {full && (
                    <div className="mt-4">
                        <UI.Seg ariaLabel="攻守方向" size="sm" value={off} onChange={setOff}
                            options={[{ value: 'MIN', label: `灰狼進攻 × ${team} 防守` }, { value: team, label: `${team} 進攻 × 灰狼防守` }]} />
                        <div className="mt-3 grid gap-x-7 gap-y-5 md:grid-cols-2">
                            {[['整體', '投籃分區命中率'], ['Playtype']].map((gs, i) => (
                                <div key={i} className="space-y-5">
                                    {gs.map(g => (
                                        <div key={g}>
                                            <div className={`${grid} mb-1 items-baseline border-b border-white/15 pb-1 text-[12px] text-slate-400`}>
                                                <span>{off} 進攻</span><span className="whitespace-nowrap text-center text-[13px] font-medium text-slate-100">{g}</span><span className="text-right">{def} 防守</span>
                                            </div>
                                            {rows.filter(r => r.group === g).map(r => {
                                                const mine = r.edge && (r.edge > 0 ? off : def) === 'MIN';
                                                return (
                                                    <div key={r.key} className={`${grid} items-center whitespace-nowrap border-b border-white/[0.08] py-1.5`}
                                                        style={r.edge ? { background: `linear-gradient(${r.edge > 0 ? 90 : 270}deg, ${mine ? 'rgba(18,161,80,.2)' : 'rgba(239,68,68,.18)'}, transparent 55%)` } : undefined}>
                                                        <Side x={r.a} dp={r.dp} />
                                                        <div className="text-center text-[12.5px] leading-snug text-slate-300">{r.label}<span className="block text-[11px] text-slate-400">{r.note}</span></div>
                                                        <Side x={r.b} dp={r.dp} end />
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>
                        <p className="mt-3 text-[12px] text-slate-400">底色＝雙方名次差 {window.MATCHUP_RULES.edgeRank} 名以上，靠哪一邊就是哪一邊占優。Playtype 為每回合得分／失分。</p>
                    </div>
                )}
                <UI.MoreBtn open={full} onClick={() => setFull(!full)}>看完整對照（效率、投籃分區、Playtype）</UI.MoreBtn>
            </UI.Section>
        );
    };

    // 灰狼球員展開：讀他在範圍內的逐場 bundle，比較「打這隊」與「他自己各季的平均」
    const PlayerDetail = ({ pid, name, team, seasons, type }) => {
        const UI = window.UI, M = window.Matchup;
        const [games, setGames] = React.useState(null);
        const [err, setErr] = React.useState(null), [attempt, setAttempt] = React.useState(0);
        React.useEffect(() => {
            let off = false;
            setGames(null); setErr(null);
            M.loadWindowGames(seasons, type, pid).then(gs => { if (!off) setGames(gs); })
                .catch(e => { console.error('matchup player detail', e); if (!off) setErr(e); });
            return () => { off = true; };
        }, [pid, seasons.join(','), type, attempt]);
        if (err) return <UI.LoadFail what={`${name} 的逐場資料`} err={err} onRetry={() => setAttempt(n => n + 1)} />;
        if (games === null) return <Loading>載入 {name} 的逐場資料…</Loading>;
        const sub = games.filter(g => g.oppAbbr === team);
        if (!sub.length) return <UI.Note>{name} 的逐場資料裡沒有對 {team} 的比賽。</UI.Note>;
        const CORE = ['FG_PCT', 'FG3_PCT', 'PLUS_MINUS'], SHOWN = ['PTS', 'REB', 'AST'];
        const all = M.flatMetrics(M.groupDefs('PLAYER')).map(m => ({ m, dev: M.deviation(M.baseline(games, m.key), sub, m) })).filter(x => x.dev);
        const list = CORE.map(k => all.find(x => x.m.key === k)).filter(Boolean).concat(
            all.filter(x => !CORE.includes(x.m.key) && !SHOWN.includes(x.m.key) && x.dev.z !== null && !x.m.neutral)
                .sort((a, b) => Math.abs(b.dev.z) - Math.abs(a.dev.z)).slice(0, 5));
        return (
            <div className="border-l-2 border-[#12A150]/50 bg-white/[0.02] px-3 py-2">
                <ul className="divide-y divide-white/[0.06]">
                    {list.map(({ m, dev }) => (
                        <li key={m.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto_3rem] items-baseline gap-3 py-1 text-[13px]">
                            <span className="truncate text-slate-200">{window.metricLabel(m)}</span>
                            <span className="font-mono tabular-nums text-slate-50">{fmt(dev.value)}</span>
                            <span className="font-mono text-[11px] tabular-nums text-slate-400">平均 {fmt(dev.base)}</span>
                            <span className={`text-right font-mono text-[12px] tabular-nums ${toneText(dev.tone)}`}>{signed(dev.diff)}</span>
                        </li>
                    ))}
                </ul>
            </div>
        );
    };

    // ── 雙方主力：本季上場時間最多的 5 人，數字是範圍內打對方的平均，下方 +/− 是和自己整季平均的差 ──
    const PCOL = 'grid grid-cols-[34px_minmax(0,1fr)_repeat(3,64px)] items-center gap-x-2 text-right max-sm:grid-cols-[34px_minmax(0,1fr)_repeat(3,48px)] max-sm:gap-x-1.5';
    const PlayerRow = ({ p, open, onToggle, children }) => {
        const UI = window.UI, x = p.vs || p.season;
        const Tag = onToggle ? 'button' : 'div';
        const small = p.gone ? `${p.vs.n} 場 · 已離隊` : p.vs ? `${p.vs.n} 場 · ${Math.round(p.vs.min)} 分鐘` : '沒交手過 · 本季平均';
        return (
            <div className={`border-b border-white/[0.08] ${p.gone ? 'opacity-60' : ''}`}>
                <Tag {...(onToggle ? { type: 'button', onClick: onToggle, 'aria-expanded': open } : {})} className={`${PCOL} w-full py-1.5 text-[14px] max-sm:text-[13px] ${onToggle ? 'hover:bg-white/[0.03]' : ''}`}>
                    <UI.Face id={p.pid} name={p.name} size="lg" />
                    <span className="min-w-0 text-left leading-tight">
                        <span className="block truncate text-slate-100">{p.name}</span>
                        <span className="block whitespace-nowrap text-[11px] text-slate-400">{small}</span>
                    </span>
                    {['pts', 'reb', 'ast'].map(k => {
                        const d = p.vs && p.vs.base ? window.Num.round1(p.vs[k] - p.vs.base[k]) : null;
                        return (
                            <span key={k} className={`font-mono leading-tight tabular-nums ${p.vs ? 'text-slate-50' : 'text-slate-400'}`}>
                                {fmt(x[k])}
                                {p.vs && <span className={`block text-[11.5px] ${d === null || p.vs.n < 3 ? 'text-slate-400' : signText(d)}`}>{d === null ? '—' : signed(d)}</span>}
                            </span>
                        );
                    })}
                </Tag>
                {open && children}
            </div>
        );
    };
    const People = ({ view, team, seasons, type }) => {
        const UI = window.UI;
        const [side, setSide] = React.useState(view.op.length ? team : 'MIN'), [more, setMore] = React.useState(false), [pid, setPid] = React.useState(null);
        const col = (k) => {
            const list = view[k === 'MIN' ? 'me' : 'op'];
            return (
                <div key={k} className={side === k ? '' : 'max-sm:hidden'}>
                    <div className={`${PCOL} py-1 text-[12px] text-slate-400`}>
                        <span className="col-span-2 text-left text-[13px] font-medium text-slate-100">{k === 'MIN' ? `灰狼打 ${team}` : `${team} 打灰狼`}</span><span>得分</span><span>籃板</span><span>助攻</span>
                    </div>
                    {!list.length && <p className="border-t border-white/[0.08] py-3 text-[13px] text-slate-400">{k === 'MIN' ? '沒有球員資料。' : '這個範圍沒有對手的 box score。'}</p>}
                    {(more ? list : list.slice(0, 5)).map(p => (
                        <PlayerRow key={p.pid} p={p} open={pid === p.pid} onToggle={k === 'MIN' && p.vs ? () => setPid(pid === p.pid ? null : p.pid) : null}>
                            <PlayerDetail pid={p.pid} name={p.name} team={team} seasons={seasons} type={type} />
                        </PlayerRow>
                    ))}
                </div>
            );
        };
        return (
            <UI.Section jump="主力" title="雙方主力" accent="green" sub="打對方的平均，下方 +/− 是比他自己的整季平均多或少。點灰狼球員看更多。">
                <div className="mb-2 sm:hidden">
                    <UI.Seg ariaLabel="球隊" size="sm" value={side} onChange={setSide} options={[{ value: team, label: `${team} 主力` }, { value: 'MIN', label: '灰狼主力' }]} />
                </div>
                <div className="grid gap-x-7 sm:grid-cols-2">{col(team)}{col('MIN')}</div>
                {(view.me.length > 5 || view.op.length > 5) && <UI.MoreBtn open={more} onClick={() => setMore(!more)}>顯示其他球員</UI.MoreBtn>}
            </UI.Section>
        );
    };

    // ── 交手紀錄：一場一行，點開看各節比分與缺陣主力 ──
    const GCOL = 'grid w-full grid-cols-[190px_110px_80px_1fr_16px] items-center gap-x-2 whitespace-nowrap text-left text-[13px] max-sm:grid-cols-[118px_72px_38px_1fr_12px] max-sm:gap-x-1.5';
    const Games = ({ rows, team, bySeason, onOpenGame }) => {
        const UI = window.UI;
        const [all, setAll] = React.useState(false), [open, setOpen] = React.useState(null);
        const q = window.Matchup.quarterDiffs(rows);
        const names = l => (l === null ? '沒有資料' : l.length ? l.map(p => abbr(p.n)).join('、') : '無');
        return (
            <UI.Section jump="交手" title="交手紀錄" accent="green"
                sub={<>點一場看各節比分與缺陣主力。{bySeason.length > 1 && <span className="whitespace-nowrap">{bySeason.map(s => `${s.season} ${s.W}-${s.L}`).join(' · ')}</span>}</>}>
                {q && (
                    <div className="mb-2 grid grid-cols-[auto_repeat(4,1fr)] items-center gap-3 whitespace-nowrap border border-white/[0.08] px-3 py-2 text-[12px] text-slate-400 max-sm:grid-cols-4 max-sm:gap-x-1.5 max-sm:gap-y-0.5 max-sm:px-2">
                        <span className="max-sm:col-span-4">各節平均分差{q.n < rows.length ? `（${q.n} 場有資料）` : ''}</span>
                        {q.avg.map((v, i) => <span key={i}><span className="mr-2 max-sm:mr-0 max-sm:block">第 {i + 1} 節</span><b className={`font-display text-[18px] font-semibold tabular-nums ${signText(v)}`}>{signed(v)}</b></span>)}
                    </div>
                )}
                <div className={`${GCOL} min-h-[28px] border-b border-white/15 text-[12px] text-slate-400`}><span>日期</span><span>比分</span><span>分差</span><span>缺陣主力<span className="max-sm:hidden">（灰狼／{team}）</span></span><span></span></div>
                {(all ? rows : rows.slice(0, 5)).map(g => (
                    <div key={g.date}>
                        <button type="button" aria-expanded={open === g.date} onClick={() => setOpen(open === g.date ? null : g.date)} className={`${GCOL} min-h-[38px] border-b border-white/[0.08] hover:bg-white/[0.03]`}>
                            <span className="font-mono">{g.date.slice(2).replace(/-/g, '/')}<span className="ml-1.5 font-sans text-[11.5px] text-slate-400 max-sm:ml-1 max-sm:text-[11px]">{g.home ? '主' : '客'}{g.type === 'playoffs' ? '·季後' : ''}</span></span>
                            <b className="font-display text-[18px] font-semibold tabular-nums text-slate-50">{g.pts}–{g.opp}</b>
                            <span className={`font-mono tabular-nums ${signText(g.pts - g.opp)}`}>{signedInt(g.pts - g.opp)}</span>
                            <span className="font-mono text-slate-300">{g.outMe && g.outOp ? `${g.outMe.length}／${g.outOp.length} 人` : '—'}</span>
                            <span aria-hidden="true" className="text-slate-400">{open === g.date ? '▴' : '▾'}</span>
                        </button>
                        {open === g.date && (
                            <div className="bg-white/[0.03] px-3 py-2 text-[12.5px] leading-[1.8] text-slate-300">
                                {g.q && <div>各節：<span className="font-mono">{g.q.map(x => x.join('–')).join('　')}</span></div>}
                                <div>灰狼缺：{names(g.outMe)}</div>
                                <div>{team} 缺：{names(g.outOp)}</div>
                                <button type="button" onClick={() => onOpenGame(g.date)} className="min-h-[24px] text-slate-100 underline underline-offset-2 hover:text-[#12A150]">看單場頁</button>
                            </div>
                        )}
                    </div>
                ))}
                {rows.length > 5 && <UI.MoreBtn open={all} onClick={() => setAll(!all)}>顯示全部 {rows.length} 場</UI.MoreBtn>}
            </UI.Section>
        );
    };

    // ── 打這隊時不一樣的地方：比較基準是各季自己的平均；全部指標點開才看 ──
    const StandOuts = ({ devs, groups, team, metric }) => {
        const UI = window.UI, M = window.Matchup, R = window.MATCHUP_RULES;
        const [open, setOpen] = React.useState(!!metric);
        React.useEffect(() => { if (metric) setOpen(true); }, [metric]);
        // 從首頁熱圖點進來（m=）：展開後捲到該指標
        React.useEffect(() => {
            const el = open && metric && document.getElementById(`mu-m-${metric}`);
            if (el) el.scrollIntoView({ block: 'center' });
        }, [open, metric]);
        const top = Object.values(devs).filter(x => !RESULT_KEYS.includes(x.m.key) && !x.m.neutral && x.dev.n >= R.minGames && x.dev.z !== null && Math.abs(x.dev.z) >= R.standOutZ)
            .sort((a, b) => Math.abs(b.dev.z) - Math.abs(a.dev.z)).slice(0, 5);
        return (
            <UI.Section jump="指標" title={`打 ${team} 時不一樣的地方`} accent="green" sub={<>過去交手和當季平均差最多的項目，不代表下一場也會這樣。<UI.Info k="MU_Z" /></>}>
                {!top.length ? <p className="text-[13px] text-slate-400">沒有明顯突出的項目，和平常打法差不多。</p> : (
                    <div className="grid grid-cols-3 border-l border-t border-white/[0.08] sm:grid-cols-5">
                        {top.map(({ m, dev }, i) => (
                            <div key={m.key} className={i > 2 ? 'max-sm:hidden' : ''}><Tile label={window.metricLabel(m)} value={fmt(dev.value)} tone={toneText(dev.tone)} sub={`平均 ${fmt(dev.base)}`} /></div>
                        ))}
                    </div>
                )}
                {open && (
                    <div className="mt-4 grid items-start gap-x-7 gap-y-5 md:grid-cols-2">
                        {groups.map(gr => {
                            const ms = M.flatMetrics([gr]).filter(m => devs[m.key]);
                            return ms.length > 0 && (
                                <table key={gr.key} className="w-full border-collapse text-[13px]">
                                    <thead>
                                        <tr className="border-b border-white/15 text-[12px] text-slate-400">
                                            <th scope="col" className="px-2 py-1.5 text-left font-medium text-slate-100">{gr.label}</th>
                                            <th scope="col" className="whitespace-nowrap px-2 py-1.5 text-right font-normal">對 {team}</th>
                                            <th scope="col" className="whitespace-nowrap px-2 py-1.5 text-right font-normal">平均</th>
                                            <th scope="col" className="px-2 py-1.5 text-right font-normal">z</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {ms.map(m => {
                                            const { dev } = devs[m.key], hit = dev.z !== null && Math.abs(dev.z) >= R.standOutZ;
                                            return (
                                                <tr key={m.key} id={`mu-m-${m.key}`} className={`border-b border-white/[0.06] ${m.key === metric ? 'bg-[#12A150]/10 outline outline-1 outline-[#12A150]' : ''}`}>
                                                    <th scope="row" className="px-2 py-1.5 text-left font-normal text-slate-200">{window.metricLabel(m)}</th>
                                                    <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-50">{fmt(dev.value)}</td>
                                                    <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-400">{fmt(dev.base)}</td>
                                                    <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${hit ? toneText(dev.tone) : 'text-slate-400'}`}>{dev.z === null ? '—' : signed(dev.z)}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            );
                        })}
                    </div>
                )}
                <UI.MoreBtn open={open} onClick={() => setOpen(!open)}>顯示全部 {Object.keys(devs).length} 項指標</UI.MoreBtn>
            </UI.Section>
        );
    };

    // ── 更多：點開才看、才讀 ──
    const Fold = ({ title, note, children }) => {
        const [open, setOpen] = React.useState(false);
        return (
            <div className="border-b border-white/[0.08]">
                <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[44px] w-full items-center justify-between text-left text-[14px] text-slate-100 hover:text-white">
                    <span>{title}<span className="ml-2.5 text-[12px] text-slate-400">{note}</span></span><span aria-hidden="true" className="text-slate-400">{open ? '▴' : '▾'}</span>
                </button>
                {open && <div className="pb-4 pt-1">{children}</div>}
            </div>
        );
    };
    const BoxTable = ({ bt, team }) => (
        <table className="w-full max-w-xl border-collapse text-[13px]">
            <thead>
                <tr className="border-b border-white/15 text-[12px] text-slate-400">
                    <th scope="col" className="px-2 py-1.5 text-left font-normal">項目</th><th scope="col" className="px-2 py-1.5 text-right font-normal">灰狼</th><th scope="col" className="px-2 py-1.5 text-right font-normal">{team}</th>
                </tr>
            </thead>
            <tbody>
                {BOX_ROWS.map(r => {
                    const a = bt.me[r.key], b = bt.op[r.key], cmp = isNum(a) && isNum(b) && a !== b ? ((a > b) !== !!r.low ? 1 : -1) : 0;
                    const cls = on => `px-2 py-1.5 text-right font-mono tabular-nums ${on ? 'font-semibold text-slate-50' : 'text-slate-400'}`;
                    return (
                        <tr key={r.key} className="border-b border-white/[0.06]">
                            <th scope="row" className="px-2 py-1.5 text-left font-normal text-slate-200">{r.label}</th><td className={cls(cmp > 0)}>{fmt(a)}</td><td className={cls(cmp < 0)}>{fmt(b)}</td>
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );
    // 打開才掛上來 → 這時才讀投籃點（每季約 0.5 MB；只讀有交手的賽季／賽別）
    const Shots = ({ opp, team }) => {
        const UI = window.UI;
        const [shots, setShots] = React.useState(null);
        const tick = window.useRetryTick();
        React.useEffect(() => {
            let off = false;
            const want = new Set(opp.map(g => g.date));
            Promise.all([...new Set(opp.map(g => `TEAM_${g.season}_${g.type}`))].map(id => window.loadShotDoc(id)))
                .then(ds => { if (!off) setShots(ds.flatMap(d => (d ? d.shots.filter(s => want.has(s.gdate)) : []))); })
                .catch(e => { console.error('matchup shots', e); if (!off) setShots({ error: String(e.code || e.message || e) }); });
            return () => { off = true; };
        }, [opp, tick]);
        if (!shots) return <Loading>載入投籃資料…</Loading>;
        if (shots.error) return <UI.LoadFail what="投籃資料" err={shots.error} onRetry />;
        if (!shots.length || !window.ShotChart) return <UI.Note>這些場次沒有投籃點資料。</UI.Note>;
        return <window.ShotChart teamMode playerName="灰狼全隊" externalShots={shots} periodLabel={`灰狼對 ${team} · ${opp.length} 場`} />;
    };

    const MatchupPage = ({ team, range, type, metric, onRange, onType, onOpenGame }) => {
        const UI = window.UI, M = window.Matchup, R = window.MATCHUP_RULES;
        const { useState, useEffect, useMemo } = React;
        const [data, setData] = useState(null);
        const [err, setErr] = useState(null);
        const [docs, setDocs] = useState(null);          // {date: {team, player}|null}；null＝載入中
        const [attempt, setAttempt] = useState(0), tick = window.useRetryTick();
        const [docsErr, setDocsErr] = useState(null);
        const [avg, setAvg] = useState(null);            // {season: 球員場均文件|null}；null＝載入中
        const [teams, setTeams] = useState(null);        // 30 隊本季檔案
        const [next, setNext] = useState([]);

        useEffect(() => {
            let off = false;
            setData(null); setErr(null);
            const win = M.windowSeasons(range);
            M.loadWindowGames(win.seasons, type).then(games => { if (!off) setData({ win, games }); })
                .catch(e => { console.error('matchup page load', e); if (!off) setErr(e); });
            return () => { off = true; };
        }, [range, type, attempt]);

        useEffect(() => {
            let off = false;
            const seasons = [...new Set([window.CURRENT_SEASON, ...M.windowSeasons(range).seasons])];
            setAvg(null);
            Promise.all(seasons.map(s => window.loadPlayerAvg(s))).then(ds => { if (!off) setAvg(Object.fromEntries(seasons.map((s, i) => [s, ds[i]]))); });
            return () => { off = true; };
        }, [range, tick]);

        useEffect(() => {
            let off = false;
            window.loadMatchupTeams(window.CURRENT_SEASON).then(v => { if (!off) setTeams(v); });
            window.loadPreview(window.CURRENT_SEASON).then(v => { if (!off) setNext(M.upcoming(v, window.etToday(), team)); });
            return () => { off = true; };
        }, [team, tick]);

        const opp = useMemo(() => (data ? data.games.filter(g => g.oppAbbr === team) : []), [data, team]);
        const dates = opp.map(g => g.date).join(',');

        // 交手場次的單場文件（每節比分／對手 box／灰狼球員）
        useEffect(() => {
            if (!data) return;
            let off = false;
            setDocs(null); setDocsErr(null);
            mapLimit(opp.map(g => g.date), 6, d => window.loadGameDocs(d, false))
                .then(vs => { if (!off) setDocs(Object.fromEntries(opp.map((g, i) => [g.date, vs[i]]))); })
                .catch(e => { console.error('matchup game docs', e); if (!off) { setDocsErr(String(e.code || e.message || e)); setDocs({}); } });
            return () => { off = true; };
        }, [dates, !!data, tick]);

        const derived = useMemo(() => {
            if (!data || !opp.length) return null;
            const groups = M.groupDefs('TEAM');
            const row = M.tagOpponents(M.byOpponent(data.games), data.games).find(r => r.abbr === team);
            const devs = {};
            M.flatMetrics(groups).forEach(m => {
                const dev = M.deviation(M.baseline(data.games, m.key), opp, m);
                if (dev) devs[m.key] = { m, dev };
            });
            return { groups, row, devs };
        }, [data, team]);

        // 指定過去某一季時：主力改列那一季實際交手的人，也不放「本季對照」
        const past = data && !data.win.seasons.includes(window.CURRENT_SEASON);
        const rows = useMemo(() => (docs && avg ? M.gameRows(opp, docs, avg) : null), [docs, avg, dates]);
        const people = useMemo(() => (docs && avg ? M.peopleView(opp, docs, avg, team, past ? null : avg[window.CURRENT_SEASON]) : null), [docs, avg, dates, past]);

        window.CiteCtx = { subject: 'Minnesota Timberwolves', season: data ? `對 ${team} · ${data.win.label}` : '', asOfSnap: null, asOfAgg: null, isHistory: false };
        const me = teams && teams.teams && teams.teams[team];
        const row = derived && derived.row;
        const head = (
            <div>
                <h1 className="font-display text-[30px] font-bold leading-tight text-slate-50">
                    MIN <span className="text-slate-500">vs</span> {team}
                    <span className="ml-2 whitespace-nowrap font-sans text-[16px] font-normal text-slate-400">{window.teamName(team)}{me && isNum(me.v.W) ? `　本季 ${me.v.W}-${me.v.L}` : ''}</span>
                    {row && window.MatchupTag && <window.MatchupTag tag={row.tag} />}
                </h1>
                {next.length > 0 && (
                    <p className="mt-2 text-[13px] text-slate-400">下次交手 {next.slice(0, 3).map((g, i) => <React.Fragment key={g.date}>{i ? '、' : ''}<b className="font-mono font-medium text-slate-100">{md(g.date)}</b> {g.home ? '主' : '客'}</React.Fragment>)}</p>
                )}
                <window.MatchupRangeBar range={range} type={type} onRange={onRange} onType={onType}
                    note={data ? `${data.win.span} · 交手 ${opp.length} 場${row && row.playoffGames ? `（季後賽 ${row.playoffGames} 場）` : ''}` : null} />
            </div>
        );
        if (err) return <div className="space-y-6">{head}<UI.LoadFail what="逐場資料" err={err} onRetry={() => setAttempt(n => n + 1)} /></div>;
        if (!data) return <div className="space-y-6">{head}<div className="animate-pulse py-16 text-center text-sm text-slate-500">載入逐場資料…</div></div>;

        const compare = !past && me && teams.teams.MIN ? <Compare key={team} doc={teams} team={team} /> : null;
        const tendencies = window.OpponentTendencies && (
            <Fold title={`${team} 的打法`} note="區域聯防、怎麼防擋拆">
                <window.OpponentTendencies team={team} type={type === 'playoffs' ? 'playoffs' : 'regular'} season={past ? range : window.CURRENT_SEASON} />
            </Fold>
        );
        if (!derived) return (
            <div className="space-y-6">{head}<UI.Note>這個範圍沒有和 {team} 交手的比賽{range !== 'recent' ? '，可以改看近三季' : ''}。</UI.Note>{compare}</div>
        );

        const side = s => (s.n ? `${s.W}-${s.L}` : '—');
        const boxes = docs ? opp.map(g => M.boxOf(docs[g.date])).filter(Boolean) : [];
        const wait = docsErr ? <UI.LoadFail what="單場資料" err={docsErr} onRetry /> : null;
        return (
            <div className="space-y-6 sm:space-y-8">
                {head}
                {row.n < R.minGames && (
                    <UI.Note tone="warn">這個範圍只和 {team} 交手 {row.n} 場，數字容易被單場手感左右{range !== 'recent' ? <>，建議改看<button type="button" onClick={() => onRange('recent')} className="mx-1 underline underline-offset-2 hover:text-slate-50">近三季</button></> : ''}。</UI.Note>
                )}
                <div className="grid grid-cols-3 border-l border-t border-white/[0.08]">
                    <Tile label="戰績" value={`${row.W}-${row.L}`} sub={`主 ${side(row.home)} · 客 ${side(row.away)}`} />
                    <Tile label="場均比分" value={`${fmt(row.pts)}–${fmt(row.oppPts)}`} sub={`灰狼–${team}`} />
                    <Tile label="場均分差" value={signed(row.margin)} tone={signText(row.margin)} sub={`主 ${signed(row.home.margin)} · 客 ${signed(row.away.margin)}`} />
                </div>
                {window.JumpBar && <nav aria-label="頁內導覽" className="sticky top-0 z-20 -mx-4 !mt-2 bg-[#0A1626] px-4 pt-2 md:-mx-6 md:px-6"><window.JumpBar /></nav>}
                {compare}
                {wait || (!people ? <Loading>載入交手場次的單場資料…</Loading> : <>
                    <People key={team} view={people} team={team} seasons={data.win.seasons} type={type} />
                    <Games rows={rows} team={team} bySeason={row.bySeason} onOpenGame={onOpenGame} />
                </>)}
                <StandOuts devs={derived.devs} groups={derived.groups} team={team} metric={metric} />
                <UI.Section jump="更多" title="更多" accent="green">
                    {tendencies}
                    {boxes.length > 0 && <Fold title="兩隊數據合計" note={`${boxes.length} 場平均`}><BoxTable bt={boxTotals(boxes)} team={team} /></Fold>}
                    <Fold title="投籃分布" note="打開才載入"><Shots opp={opp} team={team} /></Fold>
                </UI.Section>
            </div>
        );
    };

    window.MatchupPage = MatchupPage;
})();
