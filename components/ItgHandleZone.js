// 持球分數／區域聯防（NBA Inside the Game，2026-12-19 起）畫面：版型見 _mockup/itg-handle-zone.html（使用者核可）
//   window.GameHandles：單場頁概要「本場精彩持球」（灰狼那場被 NBA 收錄的片段；影片連到 NBA，不嵌入）
//   window.PlayerHandles：球員總覽「持球分數」（整季段數、招式合計、最高分 5 段；沒有片段整塊不顯示）
//   window.ZoneSection：全隊 Playtype 章節「區域聯防」（跟章節的攻守切換：進攻端＝灰狼碰到 zone、防守端＝灰狼用 zone）
//   window.OpponentTendencies：對戰頁「{對手} 的打法」（對手整季用多少 zone、怎麼防擋拆）
// 資料：window.loadItg 的 handle／zone／bsTeam（單場頁只讀小文件 window.loadItgLite）；計算在 itgData.js（window.ITG）。
// 全部是整季快照：總覽的區塊包 UI.Locked；名次：灰狼用 window.leagueRank（只有當季快照）、對手由 30 隊表推（也只在當季顯示）
// zone 的每回合得分是 NBA 口徑（半場、推定不含罰球），只比 zone 對人盯人，不跟站內效率並列
(function () {
    const { useState, useEffect } = React;
    const UI = window.UI;
    const I = () => window.ITG;
    const isNum = (v) => typeof v === 'number' && isFinite(v);
    const pc = (v, d = 1) => (isNum(v) ? (v * 100).toFixed(d) : '—');
    const f3 = (v) => (isNum(v) ? v.toFixed(3) : '—');
    const qtr = (p) => (p <= 4 ? `第 ${p} 節` : `延長 ${p - 4}`);
    const kmh = (mph) => (isNum(mph) ? Math.round(mph * 1.609) : '—');
    const ft = (v) => (isNum(v) ? Math.round(v) : '—');
    const asOfTxt = (doc) => (doc && doc.asOf && doc.asOf !== 'final' ? `（截至 ${doc.asOf}）` : '');

    // 讀 ITG 文件：undefined＝載入中、null＝沒有／讀取失敗（這幾塊是附加資訊，失敗就不顯示）
    // lite＝只要持球片段時讀小文件
    const useItg = (season, type, lite = false) => {
        const key = `${season}_${type}`;
        const [st, setSt] = useState({ key: null, v: undefined });
        const tick = window.useRetryTick();
        useEffect(() => {
            let off = false;
            if (!season || !window.loadItg) { setSt({ key, v: null }); return; }
            setSt({ key, v: undefined });
            (lite ? window.loadItgLite : window.loadItg)(season, type).then(v => { if (!off) setSt({ key, v: v || null }); })
                .catch(e => { console.error('itg load fail', e); if (!off) setSt({ key, v: null }); });
            return () => { off = true; };
        }, [key, tick]);
        return st.key === key ? st.v : undefined;
    };

    const Tag = ({ children, hot }) => (
        <span className={`whitespace-nowrap rounded-full border px-[7px] py-px text-[11.5px] ${hot ? 'border-[#12A150]/60 text-[#34D399]' : 'border-white/15 text-slate-300'}`}>{children}</span>
    );
    const VideoLink = ({ url, short }) => (url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" title="NBA 的影片，另開分頁播放"
            className="inline-flex min-h-[28px] items-center whitespace-nowrap border border-[#12A150]/45 px-2.5 text-[12.5px] text-[#7DD3A8] hover:bg-[#12A150]/10">
            {short ? '影片' : '看影片'} ↗
        </a>
    ) : null);
    const Thumb = ({ x }) => {
        const [bad, setBad] = useState(false);
        const v = x.video || {};
        if (!v.url) return <span className="hidden sm:block" />;
        return (
            <a href={v.url} target="_blank" rel="noopener noreferrer" aria-label={`看影片：${x.name} 持球分數 ${x.HANDLE_SCORE.toFixed(1)}`}
                className="relative hidden h-[74px] w-[132px] bg-[#0d1b2e] sm:block">
                {v.thumb && !bad && <img src={v.thumb} alt="" loading="lazy" onError={() => setBad(true)} className="h-full w-full object-cover" />}
                <span className="absolute inset-0 flex items-center justify-center text-[18px] text-white/85 [text-shadow:0_1px_4px_rgba(0,0,0,.6)]" aria-hidden="true">▶</span>
            </a>
        );
    };

    // ── 單場頁「本場精彩持球」 ──
    // 預設只列分數最高的幾段（手機上一段約 190px 高），其餘按「看全部」
    const TOP_N = 2;
    const GameHandles = ({ season, type, date }) => {
        const doc = useItg(season, type, true);
        const [openDate, setOpenDate] = useState('');   // 展開全部的那一場；換場次自動收合
        if (!doc || !doc.handle) return null;   // 載入中、沒有這批數據的賽季：不佔位
        const H = doc.handle;
        const list = I().gameHandles(doc, date);
        const all = openDate === date, shown = all ? list : I().topHandles(list, TOP_N);
        const perGame = H.games ? (H.n / H.games).toFixed(1) : null;
        return (
            <UI.Section title="本場精彩持球" en="Handle Score · NBA Inside the Game" accent="amber"
                sub="持球分數＝NBA 依運球節奏、胯下／背後／轉身等招式、甩開防守者的程度替一段運球打分（0～100，95 以上算頂尖；只收 60 分以上）· 隔天更新">
                {list.length ? <>
                    <div className="mb-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-400">
                        <span>本場 <b className="font-mono font-medium text-slate-200">{list.length}</b> 段</span>
                        <span>全聯盟本季 <b className="font-mono font-medium text-slate-200">{H.n}</b> 段／<b className="font-mono font-medium text-slate-200">{H.games}</b> 場</span>
                        <span>灰狼本季 <b className="font-mono font-medium text-slate-200">{(H.mine || []).length}</b> 段</span>
                    </div>
                    <div className="grid gap-2">
                        {shown.map(x => (
                            <div key={`${x.GAME_ID}-${x.POSSESSION}-${x.PLAYER_ID}`}
                                className="grid grid-cols-[54px_1fr] items-center gap-x-2.5 gap-y-1 border border-white/[0.08] bg-white/[0.02] p-2.5 sm:grid-cols-[132px_64px_1fr_auto] sm:gap-x-3.5 sm:py-2 sm:pl-2 sm:pr-3">
                                <Thumb x={x} />
                                <div className="row-span-2 text-center font-display text-[30px] font-semibold leading-none tabular-nums text-slate-50 sm:row-span-1 sm:text-[34px]">
                                    {x.HANDLE_SCORE.toFixed(1)}<span className="mt-[3px] block whitespace-nowrap font-sans text-[10.5px] font-normal text-slate-500">持球分數</span>
                                </div>
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100"><UI.Face id={x.PLAYER_ID} name={x.name} size="md" />{x.name}</div>
                                    <div className="mt-1.5 flex flex-wrap gap-x-1.5 gap-y-1">
                                        {I().MOVES.filter(m => x[m.f]).map(m => <Tag key={m.f}>{m.label} {x[m.f]}</Tag>)}
                                        {x.DEFENDER_ON_GROUND && <Tag hot>晃倒防守者</Tag>}
                                    </div>
                                    <div className="mt-1.5 text-[12px] leading-relaxed text-slate-400">
                                        {qtr(x.PERIOD)} {x.START_GAME_CLOCK}→{x.END_GAME_CLOCK}（{I().segSeconds(x)} 秒）· 運球 <b className="font-mono font-medium text-slate-300">{x.DRIBBLES}</b> 次 ·
                                        距籃框 <b className="font-mono font-medium text-slate-300">{ft(x.START_DISTANCE_TO_BASKET)}</b>→<b className="font-mono font-medium text-slate-300">{ft(x.END_DISTANCE_TO_BASKET)}</b> 呎 ·
                                        最高時速 <b className="font-mono font-medium text-slate-300">{kmh(x.MAX_SPEED)}</b> 公里
                                        {isNum(x.AVG_PRIMARY_DEFENDER_DISTANCE) && <> · 防守者平均距離 <b className="font-mono font-medium text-slate-300">{x.AVG_PRIMARY_DEFENDER_DISTANCE.toFixed(1)}</b> 呎</>}
                                    </div>
                                </div>
                                <div className="col-start-2 mt-1 justify-self-start sm:col-start-auto sm:mt-0 sm:justify-self-auto"><VideoLink url={(x.video || {}).url} /></div>
                            </div>
                        ))}
                    </div>
                    {list.length > TOP_N && (
                        <button type="button" aria-expanded={all} onClick={() => setOpenDate(all ? '' : date)}
                            className="mt-2.5 inline-flex min-h-[32px] items-center whitespace-nowrap rounded-full border border-white/15 px-3.5 text-[12.5px] text-slate-200 hover:border-[#12A150] hover:text-[#12A150]">
                            {all ? `只看分數最高 ${TOP_N} 段` : `看全部 ${list.length} 段`}
                        </button>
                    )}
                    <p className="mt-2 text-[12px] text-slate-500">影片是 NBA 的，點了另開分頁播放，本站不嵌入。距離單位是呎（1 呎≈30 公分），半場長 47 呎。資料：NBA Inside the Game{asOfTxt(doc)}。</p>
                </> : (
                    <p className="border-l-2 border-white/15 py-1 pl-2.5 text-[12.5px] leading-relaxed text-slate-400">
                        這場沒有被 NBA 收錄的灰狼持球片段{doc.asOf && doc.asOf !== 'final' && doc.asOf < date ? `（資料截至 ${doc.asOf}，這場隔天才會更新）` : ''}。
                        NBA 只收 60 分以上的片段{perGame ? `，全聯盟本季平均一場約 ${perGame} 段（兩隊合計）` : ''}。
                    </p>
                )}
            </UI.Section>
        );
    };

    // ── 球員總覽「持球分數」 ──
    const PlayerHandles = ({ season, type, playerId, playerName, periodOn }) => {
        const doc = useItg(season, type);
        const s = doc && doc.handle && playerId ? I().playerHandles(doc, playerId) : null;
        if (!s) return null;
        const mx = Math.max(1, ...s.moves.map(m => m.n));
        return (
            <UI.Locked on={periodOn}>
                <UI.Section jump="持球" title="持球分數" en="Handle Score · NBA Inside the Game" accent="amber"
                    sub="整季 · NBA 只收 60 分以上的持球片段 · 0～100，95 以上算頂尖">
                    <div className="grid gap-3.5 lg:grid-cols-[300px_1fr]">
                        <div className="min-w-0 border border-white/[0.08] p-3">
                            <h4 className="mb-2 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">本季被收錄<span className="font-mono text-[10.5px] font-normal text-slate-500">灰狼共 {s.teamN} 段</span></h4>
                            <div className="mb-3 flex flex-wrap items-end gap-x-4 gap-y-1">
                                <span className="font-display text-[44px] font-semibold leading-[.95] tabular-nums text-slate-50">{s.n}<span className="ml-0.5 text-[18px]">段</span></span>
                                <div className="pb-1 text-[12px] leading-snug text-slate-400">
                                    灰狼第 <b className="font-mono font-medium text-slate-200">{s.rank}</b> 多 · {s.games} 場有片段<br />
                                    最高 <b className="font-mono font-medium text-slate-200">{s.best.toFixed(1)}</b> · 平均 <b className="font-mono font-medium text-slate-200">{s.avg.toFixed(1)}</b>
                                </div>
                            </div>
                            {s.moves.map(m => (
                                <div key={m.f} className="grid grid-cols-[72px_1fr_40px] items-center gap-2.5 border-b border-white/[0.05] py-[5px] text-[12.5px]">
                                    <span className="whitespace-nowrap text-slate-300">{m.label}</span>
                                    <span className="relative h-2 bg-white/[0.05]" aria-hidden="true"><span className="absolute inset-y-0 left-0 bg-[#236192]" style={{ width: `${m.n / mx * 100}%` }}></span></span>
                                    <span className="text-right font-mono tabular-nums text-slate-200">{m.n}</span>
                                </div>
                            ))}
                            <p className="mt-1.5 text-[12px] text-slate-500">招式是這些片段的次數合計。</p>
                        </div>
                        <div className="min-w-0 border border-white/[0.08] p-3">
                            <h4 className="mb-1 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">最高分 {s.top.length} 段<span className="truncate font-mono text-[10.5px] font-normal text-slate-500">點日期看那場的片段</span></h4>
                            {s.top.map(x => (
                                <div key={`${x.GAME_ID}-${x.POSSESSION}`} className="grid grid-cols-[70px_40px_1fr_auto] items-center gap-2 border-b border-white/[0.05] py-[7px] text-[12.5px] sm:grid-cols-[88px_46px_1fr_auto] sm:gap-2.5">
                                    <a href={window.UrlState.gameHref(x.date)} className="whitespace-nowrap font-mono text-slate-300 underline-offset-4 hover:text-white hover:underline">{(x.date || '').slice(5)} {x.opp}</a>
                                    <span className="font-display text-[22px] font-semibold leading-none tabular-nums text-slate-50">{x.HANDLE_SCORE.toFixed(1)}</span>
                                    <span className="min-w-0 text-[11.5px] leading-snug text-slate-400 sm:truncate sm:text-[12.5px]">{qtr(x.PERIOD)} {x.START_GAME_CLOCK} · 運球 {x.DRIBBLES} 次{x.DEFENDER_ON_GROUND ? ' · 晃倒防守者' : ''}</span>
                                    <VideoLink url={(x.video || {}).url} short />
                                </div>
                            ))}
                            <p className="mt-1.5 text-[12px] text-slate-500">影片是 NBA 的，另開分頁播放。資料：NBA Inside the Game{asOfTxt(doc)}。</p>
                        </div>
                    </div>
                </UI.Section>
            </UI.Locked>
        );
    };

    // zone 對人盯人的比較列（rows＝ITG.ZONE_ROWS 的子集）；rankFn(row) → {rank} 或 null
    const ZoneRows = ({ T, side, rows, rankFn }) => (
        <div className="min-w-0">
            <div className="grid grid-cols-[88px_1fr_54px_54px] gap-2 py-1 text-[11px] text-slate-500 sm:grid-cols-[104px_1fr_62px_62px] sm:gap-2.5">
                <span></span><span></span><span className="text-right">zone</span><span className="text-right">人盯人</span>
            </div>
            {rows.map(r => {
                const z = T[r.z], m = T[r.m];
                const fmt = r.kind === 'ppp' ? f3 : (v) => (isNum(v) ? `${pc(v)}%` : '—');
                const rk = rankFn ? rankFn(r) : null;
                const sub = r.sub || (I().zoneLowerBetter(r, side) ? '越低越好' : '越高越好');
                return (
                    <div key={r.z} className="grid grid-cols-[88px_1fr_54px_54px] items-center gap-2 border-b border-white/[0.05] py-[7px] text-[12.5px] sm:grid-cols-[104px_1fr_62px_62px] sm:gap-2.5">
                        <span className="whitespace-nowrap text-slate-300">{side === 'off' ? r.off : r.def}<span className="block text-[10.5px] text-slate-500">{sub}</span></span>
                        <span className="relative h-4" aria-hidden="true">
                            <span className="absolute left-0 top-px h-1.5 bg-[#12A150]" style={{ width: `${Math.min((z || 0) / r.scale, 1) * 100}%` }}></span>
                            <span className="absolute left-0 top-[9px] h-1.5 bg-[#C4CED2]/45" style={{ width: `${Math.min((m || 0) / r.scale, 1) * 100}%` }}></span>
                        </span>
                        <span className="whitespace-nowrap text-right font-mono tabular-nums text-slate-100">{fmt(z)}{rk && <span className="block text-[10px] text-slate-400">第 {rk.rank}</span>}</span>
                        <span className="whitespace-nowrap text-right font-mono tabular-nums text-slate-400">{fmt(m)}</span>
                    </div>
                );
            })}
        </div>
    );
    const SmallWarn = ({ children }) => (
        <p className="mb-2.5 border border-amber-400/35 bg-amber-400/[0.06] px-2.5 py-1.5 text-[12px] leading-relaxed text-amber-300">{children}</p>
    );
    const ZoneLegend = ({ zoneLabel, extra }) => (
        <div className="mb-1.5 mt-0.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[11.5px] text-slate-400">
            <span className="whitespace-nowrap"><i className="mr-1.5 inline-block h-1.5 w-2.5 bg-[#12A150] align-middle"></i>{zoneLabel}</span>
            <span className="whitespace-nowrap"><i className="mr-1.5 inline-block h-1.5 w-2.5 bg-[#C4CED2]/45 align-middle"></i>人盯人時</span>
            {extra && <span>{extra}</span>}
        </div>
    );
    const PPP_NOTE = '每回合得分是 NBA 自己的口徑（只算半場陣地戰、推定不含罰球，聯盟平均約 0.79），不能跟本站其他效率數字比，只看 zone 和人盯人誰高。';

    // ── 全隊 Playtype「區域聯防」 ──
    const ZoneSection = ({ season, type, side = 'offensive' }) => {
        const doc = useItg(season, type);
        const sk = side === 'defensive' ? 'def' : 'off', off = sk === 'off';
        const T = I().zoneRow(doc, sk);
        if (!T) return null;   // 載入中、2024-25 等沒有這批數據的賽季：不顯示
        const cat = `zone_${sk}`;
        const rk = (k) => (window.leagueRank ? window.leagueRank(cat, k) : null);
        const use = rk('PCT_POSS_ZONE');
        const rows = I().ZONE_ROWS;
        return (
            <UI.Section className="mt-8" title="區域聯防" en="Zone Defense · NBA Inside the Game" accent={off ? 'green' : 'red'}
                sub={off ? '灰狼進攻時碰到對手用區域聯防的情況 · 整季、只算半場回合' : '灰狼自己防守時用區域聯防的情況 · 整季、只算半場回合'}>
                <div className="mb-3 mt-1 flex flex-wrap items-end gap-x-4 gap-y-1">
                    <span className="font-display text-[44px] font-semibold leading-[.95] tabular-nums text-slate-50">{pc(T.PCT_POSS_ZONE)}<span className="ml-0.5 text-[18px]">%</span></span>
                    <div className="pb-[3px] text-[12px] leading-snug text-slate-400">
                        {off ? '的半場回合碰到 zone' : '的半場回合用 zone'} · <b className="font-mono font-medium text-slate-200">{T.POSS_ZONE}</b>／{T.POSS} 回合<br />
                        {use ? <>聯盟第 <b className="font-mono font-medium text-slate-200">{use.rank}</b> 多（{use.n} 隊 · 聯盟平均約 2.5%）</> : '聯盟平均約 2.5%'}
                    </div>
                </div>
                {T.POSS_ZONE < I().ZONE_SMALL && <SmallWarn>樣本小：{off ? '灰狼本季只碰到' : '灰狼本季只用了'} {T.POSS_ZONE} 個 zone 回合，下面的比較看看就好。</SmallWarn>}
                <ZoneLegend zoneLabel={off ? '對手用 zone 時' : '灰狼用 zone 時'} extra={use ? '小字＝zone 那一欄的聯盟名次（越前面越好）' : null} />
                <div className="grid gap-x-6 lg:grid-cols-2">
                    <ZoneRows T={T} side={sk} rows={rows.slice(0, 3)} rankFn={r => rk(r.z)} />
                    <ZoneRows T={T} side={sk} rows={rows.slice(3)} rankFn={r => rk(r.z)} />
                </div>
                <p className="mt-2 text-[12px] text-slate-500">{PPP_NOTE}資料：NBA Inside the Game{asOfTxt(doc)}。</p>
            </UI.Section>
        );
    };

    // ── 對戰頁「{對手} 的打法」 ──
    const OpponentTendencies = ({ team, season, type }) => {
        const doc = useItg(season, type);
        if (!doc || !team) return null;
        const Z = I().zoneRow(doc, 'def', team);
        const cov = I().coverageVsLeague(doc, team);
        const B = I().teamRow(doc, 'def', team);
        if (!Z && !cov) return null;
        const showRank = season === window.CURRENT_SEASON;   // 名次只給當季
        const zr = Z && showRank ? I().tableRank(I().zoneTable(doc, 'def'), team, 'PCT_POSS_ZONE') : null;
        const W = I().zoneRow(doc, 'off', 'MIN');
        const top = cov ? cov.filter(c => c.diff !== null).slice().sort((a, b) => b.diff - a.diff)[0] : null;
        const Blk = ({ title, en, children }) => (
            <div className="min-w-0 border border-white/[0.08] p-3">
                <h4 className="mb-2 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">{title}<span className="truncate font-mono text-[10.5px] font-normal text-slate-500">{en}</span></h4>
                {children}
            </div>
        );
        return (
            <UI.Section title={`${team} 的打法`} en="Opponent Tendencies" accent="blue"
                sub={`${team} 整季面對所有對手的數字（不是只打灰狼）· NBA Inside the Game${asOfTxt(doc)}`}>
                <div className="grid gap-3.5 lg:grid-cols-2">
                    {Z && (
                        <Blk title="區域聯防" en={`Zone · ${team} 防守時`}>
                            <div className="mb-2 flex flex-wrap items-end gap-x-4 gap-y-1">
                                <span className="font-display text-[36px] font-semibold leading-none tabular-nums text-slate-50">{pc(Z.PCT_POSS_ZONE)}<span className="text-[16px]">%</span></span>
                                <div className="text-[12px] leading-snug text-slate-400">的半場回合用 zone · <b className="font-mono font-medium text-slate-200">{Z.POSS_ZONE}</b> 回合<br />
                                    {zr ? <>聯盟第 <b className="font-mono font-medium text-slate-200">{zr.rank}</b> 多（平均約 2.5%）</> : '聯盟平均約 2.5%'}</div>
                            </div>
                            {Z.POSS_ZONE < I().ZONE_SMALL && <SmallWarn>{team} 整季只用了 {Z.POSS_ZONE} 個 zone 回合，下面的比較看看就好。</SmallWarn>}
                            <ZoneRows T={Z} side="def" rows={I().ZONE_ROWS.slice(0, 3)} />
                            {W && <p className="mt-2 text-[12px] text-slate-500">灰狼整季碰到 zone 時每回合得 <b className="font-mono font-medium text-slate-300">{f3(W.PTS_PER_POSS_ZONE)}</b>、人盯人 <b className="font-mono font-medium text-slate-300">{f3(W.PTS_PER_POSS_NO_ZONE)}</b>（{W.POSS_ZONE} 回合{W.POSS_ZONE < I().ZONE_SMALL ? '，樣本小' : ''}）。{PPP_NOTE}</p>}
                        </Blk>
                    )}
                    {cov && B && (
                        <Blk title="怎麼防擋拆" en="防守掩護者的策略 · 白線＝聯盟平均">
                            <div className="mb-2 text-[12px] leading-relaxed text-slate-400">
                                {top && top.diff > 0 && <>最有特色：<b className="font-medium text-slate-200">{top.label}</b>比聯盟平均多 <b className="font-mono font-medium text-slate-200">{Math.round(top.diff * 100)}</b> 個百分點<br /></>}
                                擋拆每回合失分 <b className="font-mono font-medium text-slate-200">{isNum(B.PTS_PER_POSS) ? B.PTS_PER_POSS.toFixed(2) : '—'}</b> · 場均 <b className="font-mono font-medium text-slate-200">{isNum(B.BS_PG) ? B.BS_PG.toFixed(1) : '—'}</b> 次擋拆
                            </div>
                            {cov.map(c => {
                                const d = c.diff === null ? null : Math.round(c.diff * 100);
                                return (
                                    <div key={c.key} className="grid grid-cols-[76px_1fr_44px_36px] items-center gap-2 border-b border-white/[0.05] py-1.5 text-[12.5px] sm:grid-cols-[96px_1fr_54px_40px] sm:gap-2.5">
                                        <span className="whitespace-nowrap text-slate-300">{c.label}<span className="block font-mono text-[10.5px] text-slate-500">{c.key}</span></span>
                                        <span className="relative h-2.5 bg-white/[0.05]" aria-hidden="true">
                                            <span className="absolute inset-y-0 left-0 bg-[#236192]" style={{ width: `${Math.min(c.share / 0.6, 1) * 100}%` }}></span>
                                            {isNum(c.avg) && <span className="absolute -bottom-[3px] -top-[3px] -ml-px w-0.5 bg-slate-100" style={{ left: `${Math.min(c.avg / 0.6, 1) * 100}%` }}></span>}
                                        </span>
                                        <span className="whitespace-nowrap text-right font-mono tabular-nums text-slate-100">{pc(c.share, 0)}%</span>
                                        <span className={`whitespace-nowrap text-right font-mono text-[11px] tabular-nums ${d !== null && Math.abs(d) >= 5 ? 'text-slate-200' : 'text-slate-500'}`}>{d === null ? '' : `${d > 0 ? '+' : ''}${d}`}</span>
                                    </div>
                                );
                            })}
                            <p className="mt-1.5 text-[12px] text-slate-500">占比＝該策略次數 ÷ 擋拆次數（「其他」不列）。右欄＝比聯盟平均多／少幾個百分點，差 5 以上變亮。</p>
                        </Blk>
                    )}
                </div>
            </UI.Section>
        );
    };

    window.GameHandles = GameHandles;
    window.PlayerHandles = PlayerHandles;
    window.ZoneSection = ZoneSection;
    window.OpponentTendencies = OpponentTendencies;
})();
