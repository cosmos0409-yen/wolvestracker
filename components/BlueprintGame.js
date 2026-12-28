// 賽後 Blueprint 單場數值（NBA Inside the Game 賽後報告，2026-12-19 起）畫面：版型見 _mockup/blueprint.html（使用者核可）
//   window.GameShotQuality：單場頁投籃分頁「出手品質」（兩隊預期 vs 實際、每一球的難度圖、球員表、最難的 3 顆進球）
//   window.GameSpotlight：單場頁概要「NBA 單場聚焦」（NBA 每隊挑一人的引力、勝負影響值，防守聚焦）
// 資料：window.loadBlueprint(date) 讀 wolves_blueprints/{日期}（後端 nba_common.blueprint_doc，只存數值）；計算在 itgData.js（bp*）。
// 報告隔天美東 06:00 才產出：還沒有就整塊不顯示。NBA 約涵蓋 95% 的出手，畫面寫「涵蓋幾球／全場幾球」
(function () {
    const { useState, useEffect } = React;
    const UI = window.UI;
    const I = () => window.ITG;
    const isNum = (v) => typeof v === 'number' && isFinite(v);
    const P = (v) => (isNum(v) ? (v * 100).toFixed(1) : '—');
    const sg = (v, d = 1) => (isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(d) : '—');
    const qtr = (p) => (p <= 4 ? `第 ${p} 節` : `延長 ${p - 4}`);
    const teamLabel = (tm) => (tm === 'MIN' ? '灰狼' : tm);

    const useBlueprint = (date) => {
        const [st, setSt] = useState({ date: null, v: undefined });
        const tick = window.useRetryTick();
        useEffect(() => {
            let off = false;
            if (!date || !window.loadBlueprint) { setSt({ date, v: null }); return; }
            setSt({ date, v: undefined });
            window.loadBlueprint(date).then(v => { if (!off) setSt({ date, v: v || null }); })
                .catch(e => { console.error('blueprint load fail', e); if (!off) setSt({ date, v: null }); });
            return () => { off = true; };
        }, [date, tick]);
        return st.date === date ? st.v : undefined;
    };

    // 預期命中率 → 顏色（低＝難＝深藍，高＝好投＝亮銀；中性色，不分好壞）
    const RAMP = [[0.1, [30, 79, 122]], [0.35, [59, 130, 196]], [0.55, [157, 180, 200]], [0.75, [232, 237, 240]]];
    const xc = (v) => {
        const x = Math.max(RAMP[0][0], Math.min(RAMP[3][0], isNum(v) ? v : 0.45));
        for (let i = 0; i < 3; i++) {
            const [a, ca] = RAMP[i], [b, cb] = RAMP[i + 1];
            if (x <= b) { const t = (x - a) / (b - a); return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * t)).join(',')})`; }
        }
        return 'rgb(232,237,240)';
    };

    const Blk = ({ title, en, children, className = '' }) => (
        <div className={`min-w-0 border border-white/[0.08] p-3 ${className}`}>
            <h4 className="mb-2 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">{title}<span className="truncate font-mono text-[10.5px] font-normal text-slate-500">{en}</span></h4>
            {children}
        </div>
    );

    // 預期（白圈）→ 實際（實心）的啞鈴列
    const Dumb = ({ label, a }) => {
        if (!a.n) return null;
        const lo = 0.2, hi = 0.75, X = (v) => Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100));
        const d = a.diff * 100, good = d >= 0;
        return (
            <div className="grid grid-cols-[40px_1fr_104px] items-center gap-2.5 border-t border-white/[0.05] py-[7px] text-[12.5px]">
                <span className="text-slate-300">{label}</span>
                <span className="relative h-[18px]" aria-hidden="true">
                    <span className="absolute inset-x-0 top-2 h-0.5 bg-white/[0.06]"></span>
                    <span className="absolute top-[7px] h-1" style={{ left: `${Math.min(X(a.xfg), X(a.fg))}%`, width: `${Math.abs(X(a.fg) - X(a.xfg))}%`, background: good ? 'rgba(18,161,80,.55)' : 'rgba(239,68,68,.55)' }}></span>
                    <span className="absolute top-[3px] -ml-1.5 h-3 w-3 rounded-full border-2 border-[#C4CED2] bg-[#0A1626]" style={{ left: `${X(a.xfg)}%` }}></span>
                    <span className="absolute top-[3px] -ml-1.5 h-3 w-3 rounded-full" style={{ left: `${X(a.fg)}%`, background: good ? '#12A150' : '#EF4444' }}></span>
                </span>
                <span className="whitespace-nowrap text-right font-mono text-[11.5px] leading-tight tabular-nums text-slate-400">
                    <b className={`block text-[13.5px] font-medium ${good ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg(d)}</b>{P(a.xfg)}→{P(a.fg)}%
                </span>
            </div>
        );
    };
    const TeamCard = ({ doc, tm, fga }) => {
        const t = I().bpTeam(doc, tm), a = t.all;
        if (!a.n) return null;
        const d = a.diff * 100;
        return (
            <Blk title={teamLabel(tm)} en={`涵蓋 ${a.n}／${isNum(fga) ? fga : '?'} 球`}>
                <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                    <span className={`font-display text-[40px] font-semibold leading-[.95] tabular-nums ${d >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg(d)}</span>
                    <span className="pb-[3px] text-[12px] leading-snug text-slate-400">個百分點（超出預期）<br />
                        進 <b className="font-mono font-medium text-slate-200">{a.m}</b> 球 · 預期 <b className="font-mono font-medium text-slate-200">{a.e.toFixed(1)}</b> 球（{sg(a.m - a.e)}）</span>
                </div>
                <div className="mt-2.5"><Dumb label="全部" a={a} /><Dumb label="兩分" a={t.two} /><Dumb label="三分" a={t.three} /></div>
            </Blk>
        );
    };

    // 半場圖（座標同 shotchartdetail：x −250～250、y 從籃框 0 往外，單位 0.1 呎；籃框在上）
    const Court = ({ doc, shots }) => {
        const ox = 250, oy = 52.5;
        const L = { stroke: 'rgba(196,206,210,.28)', strokeWidth: 2, fill: 'none' };
        return (
            <svg viewBox="0 0 500 470" className="mx-auto block w-full max-w-[460px]" role="img" aria-label={`投籃圖，${shots.length} 球`}>
                <rect x="0" y="5" width="500" height="465" {...L} /><rect x="170" y="5" width="160" height="190" {...L} />
                <circle cx="250" cy="195" r="60" {...L} /><circle cx="250" cy="52.5" r="7.5" {...L} /><line x1="220" y1="45" x2="280" y2="45" {...L} />
                <line x1="30" y1="5" x2="30" y2="145" {...L} /><line x1="470" y1="5" x2="470" y2="145" {...L} />
                <path d="M30 145 A237.5 237.5 0 0 0 470 145" {...L} /><path d="M210 52.5 A40 40 0 0 0 290 52.5" {...L} />
                {shots.filter(s => isNum(s.x) && isNum(s.y)).map((s, i) => {
                    const c = xc(s.xfg), tip = `${I().bpName(doc, s.s)} ${qtr(s.p)} ${s.gc} · 預期 ${P(s.xfg)}% · ${s.m ? '進' : '沒進'}`;
                    return s.m
                        ? <circle key={i} cx={ox + s.x} cy={oy + s.y} r="7" fill={c} stroke="#0A1626" strokeWidth="1.5"><title>{tip}</title></circle>
                        : <circle key={i} cx={ox + s.x} cy={oy + s.y} r="6" fill="none" stroke={c} strokeWidth="2.2"><title>{tip}</title></circle>;
                })}
            </svg>
        );
    };

    // ── 投籃分頁「出手品質」 ──
    // fga：{三碼: 全場出手數}（box score，用來寫涵蓋率）
    const GameShotQuality = ({ date, fga = {} }) => {
        const doc = useBlueprint(date);
        const [side, setSide] = useState('MIN');
        const [pid, setPid] = useState('ALL');
        useEffect(() => { setSide('MIN'); setPid('ALL'); }, [date]);
        if (!doc || !(doc.shots || []).length) return null;
        const opp = doc.home === 'MIN' ? doc.away : doc.home;
        const rows = I().bpPlayers(doc, side);
        const all = I().bpShots(doc, side);
        const shown = pid === 'ALL' ? all : all.filter(s => String(s.s) === String(pid));
        const hard = I().bpHardest(doc, side);
        const nm = (id) => I().bpName(doc, id);
        const pick = (s) => { setSide(s); setPid('ALL'); };
        return (
            <UI.Section className="mt-8" title="出手品質" en="Shot Quality · NBA Inside the Game" accent="blue"
                sub="預期命中率（xFG%）＝聯盟一般球員投「同樣的球」（同樣距離、姿勢、防守者位置）會進幾成 · 賽後隔天更新">
                <div className="grid gap-3 md:grid-cols-2">
                    <TeamCard doc={doc} tm="MIN" fga={fga.MIN} />
                    <TeamCard doc={doc} tm={opp} fga={fga[opp]} />
                </div>
                <p className="mt-2 text-[12px] text-slate-500">白圈＝預期命中率、實心＝實際命中率；右邊數字＝實際 − 預期（個百分點）。「涵蓋」＝NBA 有評分的出手 ÷ 全場出手，沒評分的多半是補籃這類球，所以命中率和 Box Score 會差一點。</p>
                <div className="mt-3.5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                    <Blk title="每一球的難度" en={`${shown.length} 球`}>
                        <div className="inline-flex rounded-full border border-white/15 p-0.5">
                            {[['MIN', '灰狼'], [opp, opp]].map(([k, l]) => (
                                <button key={k} type="button" onClick={() => pick(k)} aria-pressed={side === k}
                                    className={`min-h-[26px] whitespace-nowrap rounded-full px-3 text-[12.5px] ${side === k ? 'bg-[#12A150]/15 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}>{l}</button>
                            ))}
                        </div>
                        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
                            <UI.Chip active={pid === 'ALL'} onClick={() => setPid('ALL')}>全隊</UI.Chip>
                            {rows.map(r => <UI.Chip key={r.id} active={String(pid) === String(r.id)} onClick={() => setPid(String(r.id))}>{nm(r.id)}</UI.Chip>)}
                        </div>
                        <div className="my-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-slate-400">
                            <span className="inline-flex items-center whitespace-nowrap">難<span className="mx-1.5 inline-block h-2 w-[120px] bg-[linear-gradient(to_right,#1E4F7A,#3B82C4,#9DB4C8,#E8EDF0)]" aria-hidden="true"></span>好投</span>
                            <span className="whitespace-nowrap">實心＝進　空心＝沒進</span>
                        </div>
                        <Court doc={doc} shots={shown} />
                    </Blk>
                    <div className="grid content-start gap-3">
                        <Blk title={`${teamLabel(side)} 球員`} en="只算 NBA 有評分的出手">
                            <div className="overflow-x-auto max-sm:hidden">
                                <table className="w-full border-collapse text-[13px]">
                                    <caption className="sr-only">{teamLabel(side)} 球員的出手品質</caption>
                                    <thead><tr className="border-b border-white/15">
                                        {[['球員', ''], ['出手', 'FGA'], ['進球', 'FGM'], ['預期進球', 'xFGM'], ['多進', 'FGM − xFGM'], ['預期命中率', 'xFG%'], ['超出預期', 'FG%+'], ['防守者距離', '呎']].map(([h, en], i) => (
                                            <th key={h} scope="col" className={`whitespace-nowrap px-2 py-1.5 text-[11px] font-normal text-slate-400 ${i ? 'text-right' : 'text-left'}`}>{h}<span className="block font-mono text-[10px] text-slate-500">{en}</span></th>
                                        ))}
                                    </tr></thead>
                                    <tbody>{rows.map(r => (
                                        <tr key={r.id} className="border-b border-white/[0.05]">
                                            <th scope="row" className="px-2 py-1.5 text-left font-normal"><span className="inline-flex items-center gap-2 whitespace-nowrap text-slate-200"><UI.Face id={r.id} name={nm(r.id)} size="md" />{nm(r.id)}</span></th>
                                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.n}</td>
                                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.m}</td>
                                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{r.e.toFixed(1)}</td>
                                            <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${r.m - r.e >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg(r.m - r.e)}</td>
                                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{P(r.xfg)}%</td>
                                            <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${r.diff >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg(r.diff * 100)}</td>
                                            <td className="px-2 py-1.5 text-right font-mono tabular-nums">{isNum(r.dist) ? r.dist.toFixed(1) : '—'}</td>
                                        </tr>
                                    ))}</tbody>
                                </table>
                            </div>
                            <div className="grid gap-1.5 sm:hidden">
                                {rows.map(r => (
                                    <div key={r.id} className="border border-white/[0.08] bg-white/[0.02] px-2.5 py-2">
                                        <div className="flex items-center gap-2 text-[13.5px] font-medium text-slate-100"><UI.Face id={r.id} name={nm(r.id)} size="md" />{nm(r.id)}</div>
                                        <div className="mt-1.5 grid grid-cols-4 border-t border-white/[0.08] pt-1.5">
                                            {[['進／出手', `${r.m}／${r.n}`, ''], ['預期進球', r.e.toFixed(1), ''], ['多進', sg(r.m - r.e), r.m - r.e >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'], ['預期命中率', `${P(r.xfg)}%`, '']].map(([l, v, c]) => (
                                                <div key={l}><span className="block whitespace-nowrap text-[10.5px] text-slate-500">{l}</span><b className={`whitespace-nowrap font-mono text-[14px] font-medium ${c}`}>{v}</b></div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </Blk>
                        {hard.length > 0 && (
                            <Blk title={`最難的 ${hard.length} 顆進球`} en="預期命中率最低">
                                {hard.map((s, i) => (
                                    <div key={i} className="grid grid-cols-[52px_1fr] items-center gap-2.5 border-t border-white/[0.05] py-2">
                                        <div className="text-center font-display text-[24px] font-semibold leading-none tabular-nums" style={{ color: xc(s.xfg) }}>
                                            {P(s.xfg)}<span className="mt-0.5 block font-sans text-[10px] font-normal text-slate-500">預期 %</span>
                                        </div>
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 whitespace-nowrap text-[13.5px] font-medium text-slate-100"><UI.Face id={s.s} name={nm(s.s)} size="md" />{nm(s.s)}</div>
                                            <div className="mt-0.5 text-[12px] leading-relaxed text-slate-400">
                                                {qtr(s.p)} {s.gc} · {s.t3 ? '三分' : '兩分'}{isNum(s.dist) ? ` ${Math.round(s.dist)} 呎` : ''}
                                                {s.d ? ` · 防守者 ${nm(s.d)}${isNum(s.cd) ? ` ${(s.cd / 12).toFixed(1)} 呎` : ''}` : ''}
                                                {isNum(s.sc) ? ` · 進攻時間剩 ${s.sc} 秒` : ''}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                                <p className="mt-1.5 text-[12px] text-slate-500">預期 {P(hard[0].xfg)}%＝聯盟一般球員投同樣的球，100 次大約進 {Math.round(hard[0].xfg * 100)} 次。</p>
                            </Blk>
                        )}
                    </div>
                </div>
                <p className="mt-2 text-[12px] text-slate-500">資料：NBA Inside the Game 賽後報告。</p>
            </UI.Section>
        );
    };

    // 以 0 為中線的橫條
    const DivRows = ({ rows, scale, dp }) => (
        <div className="mt-1.5">
            {rows.filter(r => isNum(r[1])).map(([l, v]) => {
                const w = Math.min(Math.abs(v), scale) / scale * 50;
                return (
                    <div key={l} className="grid grid-cols-[62px_1fr_48px] items-center gap-2 py-1 text-[12px]">
                        <span className="whitespace-nowrap text-slate-300">{l}</span>
                        <span className="relative h-2 bg-white/[0.04]" aria-hidden="true">
                            <span className="absolute -bottom-[3px] -top-[3px] left-1/2 w-px bg-white/20"></span>
                            <span className="absolute inset-y-0" style={v >= 0 ? { left: '50%', width: `${w}%`, background: '#12A150' } : { right: '50%', width: `${w}%`, background: '#EF4444' }}></span>
                        </span>
                        <span className={`whitespace-nowrap text-right font-mono tabular-nums ${v >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg(v, dp)}</span>
                    </div>
                );
            })}
        </div>
    );
    const Who = ({ doc, id, tag }) => (
        <div className="mb-1 mt-2 flex items-center gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">
            <UI.Face id={id} name={I().bpName(doc, id)} size="md" />{I().bpName(doc, id)}<span className="font-mono text-[11px] font-normal text-slate-500">{tag}</span>
        </div>
    );
    const Big = ({ v, dp, extra }) => (
        <div className={`font-display text-[34px] font-semibold leading-none tabular-nums ${v >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>
            {sg(v, dp)}{extra && <span className="ml-2 font-sans text-[12px] font-normal text-slate-400">{extra}</span>}
        </div>
    );

    // ── 概要「NBA 單場聚焦」 ──
    // 整季值：ITG 小文件（loadItgLite）的 seasonVals（{PlayerID: {g 引力, l 勝負影響值}}；單場頁不讀每日快照）
    const useItgVals = (season, type) => {
        const [st, setSt] = useState({ key: null, v: null });
        const key = `${season}_${type}`, tick = window.useRetryTick();
        useEffect(() => {
            let off = false;
            if (!season || !window.loadItgLite) return;
            window.loadItgLite(season, type).then(v => { if (!off) setSt({ key, v: (v && v.seasonVals) || null }); }).catch(() => {});
            return () => { off = true; };
        }, [key, tick]);
        return st.key === key ? st.v : null;
    };
    const GameSpotlight = ({ date, season, type }) => {
        const doc = useBlueprint(date);
        const vals = useItgVals(season, type);
        if (!doc) return null;
        const g = doc.gravity || {}, lv = doc.leverage || {}, df = doc.defense || {};
        if (!Object.keys(g).length && !Object.keys(lv).length && !Object.keys(df).length) return null;
        const order = doc.home === 'MIN' ? ['home', 'away'] : ['away', 'home'];
        const tag = (s) => teamLabel(doc[s]);
        const sv = (pid, k) => { const x = vals && vals[String(pid)]; return x && isNum(x[k]) ? x[k] : null; };
        const sep = (i) => (i > 0 ? 'mt-2.5 border-t border-white/[0.08] pt-0.5' : '');
        return (
            <UI.Section title="NBA 單場聚焦" en="Blueprint Spotlight · NBA Inside the Game" accent="silver" sub="NBA 賽後報告每隊各挑一人 · 賽後隔天更新">
                <div className="grid gap-3 lg:grid-cols-3">
                    {Object.keys(g).length > 0 && (
                        <Blk title="引力" en="Gravity · 本場">
                            {order.filter(s => g[s]).map((s, i) => {
                                const x = g[s], v = sv(x.pid, 'g');
                                return (
                                    <div key={s} className={sep(i)}>
                                        <Who doc={doc} id={x.pid} tag={tag(s)} />
                                        <Big v={x.overall} dp={1} extra={v !== null ? `整季 ${sg(v)}` : null} />
                                        <DivRows scale={25} dp={1} rows={[['持球外線', x.onPerim], ['無球外線', x.offPerim], ['持球禁區', x.onInt], ['無球禁區', x.offInt]]} />
                                    </div>
                                );
                            })}
                        </Blk>
                    )}
                    {Object.keys(lv).length > 0 && (
                        <Blk title="勝負影響值" en="Leverage · 本場 ×10">
                            {order.filter(s => lv[s]).map((s, i) => {
                                const x = lv[s], v = sv(x.pid, 'l');
                                const t = (v) => (isNum(v) ? v * 10 : null);
                                return (
                                    <div key={s} className={sep(i)}>
                                        <Who doc={doc} id={x.pid} tag={tag(s)} />
                                        <Big v={t(x.overall)} dp={2} extra={v !== null ? `整季場均 ${sg(v * 10, 2)}` : null} />
                                        <DivRows scale={3} dp={2} rows={[['投籃', t(x.shooting)], ['創造', t(x.creation)], ['持球防守', t(x.onBallDefense)], ['籃板', t(x.rebounding)], ['失誤', t(x.turnovers)]]} />
                                    </div>
                                );
                            })}
                        </Blk>
                    )}
                    {Object.keys(df).length > 0 && (
                        <Blk title="防守聚焦" en="Defensive Spotlight">
                            {order.filter(s => df[s]).map((s, i) => {
                                const x = df[s];
                                return (
                                    <div key={s} className={sep(i)}>
                                        <Who doc={doc} id={x.def} tag={`${tag(s)} 防守`} />
                                        <p className="text-[13px] leading-relaxed text-slate-200">
                                            守 <b className="font-medium">{I().bpName(doc, x.off)}</b> 共 <b className="font-mono font-medium">{x.time}</b>：讓他投 <b className="font-mono font-medium">{x.fgm}／{x.fga}</b>（三分 <b className="font-mono font-medium">{x.fg3m}／{x.fg3a}</b>）、助攻 <b className="font-mono font-medium">{x.ast}</b>
                                            <span className="block text-[12px] text-slate-400">他整場防守時間 {x.total} · 對位期間他那隊投籃得 {x.teamPts} 分</span>
                                        </p>
                                    </div>
                                );
                            })}
                        </Blk>
                    )}
                </div>
                <p className="mt-2 text-[12px] text-slate-500">人選是 NBA 賽後報告挑的，不是本站挑的。勝負影響值 1.0 ≈ 勝率 +10%。資料：NBA Inside the Game 賽後報告。</p>
            </UI.Section>
        );
    };

    window.GameShotQuality = GameShotQuality;
    window.GameSpotlight = GameSpotlight;
})();
