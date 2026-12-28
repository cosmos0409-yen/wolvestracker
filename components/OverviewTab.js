// 總覽章節（不隨章節列攻守切換：Playtype 強弱項攻守並列，雷達與單場面板各自帶切換；viewSide 只當它們的初始值）：
// 季平均（扣掉身分列已顯示的 4 項）＋ Playtype 強弱項 ＋ 雷達 ＋ On/Off（球員）＋ Clutch ＋ Lineups（球隊）＋ 單場面板
// games：逐場 bundle（每場 {stats}）；untilDate：截至日期；base：快照 base（bundle 缺時退回，如更早無 games 的歷史季）
// stats：該實體的 Synergy 陣列（強弱項用）；radarSlot：App 組好的雷達＋疊加比較
// advanced：全隊進階快照（doc.advanced，只有全隊視角、2026-10-28 起的快照才有），有值才顯示「全隊效率」
// period／periodCtx：全域期間（periodFilter.js）。季平均、近期異動、全隊效率、個人效率、在場／不在場跟著期間
// （後三者 2026-11-20 起，用逐場 bundle 的 adv 重算，見 GameAgg.teamAdvanced／playerAdvanced／onOff；篩選時不排名、近似值標 ≈）；
// 其他區塊（Playtype 強弱項、雷達、Clutch、陣容）是整季快照，篩選時包 UI.Locked（變淡、不能點）；單場面板本來就是單場，不受影響
// teamGames：全隊逐場（球員視角的在場／不在場要用全隊場次；全隊視角＝games；還沒載入＝null）
// 季平均欄位、全隊效率欄位、身分列已顯示的欄位（搜尋面板 MetricSearch.js 也讀）
window.overviewSummaryDefs = [
    { key: 'PTS', label: '得分', en: 'PTS' },
    { key: 'REB', label: '籃板', en: 'REB' },
    { key: 'AST', label: '助攻', en: 'AST' },
    { key: 'STL', label: '抄截', en: 'STL' },
    { key: 'BLK', label: '阻攻', en: 'BLK' },
    { key: 'FG_PCT', label: '命中率', en: 'FG%', pct: true },
    { key: 'FG3_PCT', label: '三分命中率', en: '3P%', pct: true },
    { key: 'FT_PCT', label: '罰球命中率', en: 'FT%', pct: true },
    { key: 'TOV', label: '失誤', en: 'TOV' },
    { key: 'PLUS_MINUS', label: '正負值', en: '+/-', plus: true },
    // 球員才有（全隊的在「全隊效率」）：逐場 PTS／FGA／FTA 等重算，跟著期間（GameAgg.TS_DEFS／EFG_DEFS）
    { key: 'TS_PCT', label: '真實命中率', en: 'TS%', pct: true, playerOnly: true },
    { key: 'EFG_PCT', label: '有效命中率', en: 'eFG%', pct: true, playerOnly: true },
];
window.teamAdvancedDefs = [
    { key: 'OFF_RATING', label: '進攻效率', en: 'OffRtg' },
    { key: 'DEF_RATING', label: '防守效率', en: 'DefRtg', lower: true },
    { key: 'NET_RATING', label: '淨效率', en: 'NetRtg', plus: true },
    { key: 'PACE', label: '節奏', en: 'Pace', neutral: true },
    { key: 'TS_PCT', label: '真實命中率', en: 'TS%', pct: true },
    { key: 'EFG_PCT', label: '有效命中率', en: 'eFG%', pct: true },
    { key: 'AST_PCT', label: '助攻率', en: 'AST%', pct: true },
    { key: 'TM_TOV_PCT', label: '失誤率', en: 'TOV%', pct: true, lower: true },
    { key: 'OREB_PCT', label: '進攻籃板率', en: 'OREB%', pct: true },
    { key: 'DREB_PCT', label: '防守籃板率', en: 'DREB%', pct: true },
];
window.identityKeys = (isTeam) => (isTeam ? ['PTS', 'REB', 'AST', 'PLUS_MINUS'] : ['PTS', 'REB', 'AST', 'FG_PCT']);

const OverviewTab = ({ viewMode, selectedPlayer, games, gamesErr = null, untilDate, base, snapshotClutch, snapshotOnoff, lineups, lineupsHref, gamesIndex, seasonLabel, onoffNA = null, viewSide = 'offensive', radarSlot = null, stats = [], playerId = null, advanced = null, period = null, periodCtx = {}, playerAdvanced = null, teamGames = null, itgSeason = null, itgType = 'regular', partnersHref = null, itgPlayerDoc = null, onPeriodChange = null, onGame = null }) => {
    // 這一季有沒有 Inside the Game 球員數據（2025-26 起）：歷史快照會替每個人塞 playerId，要看真的數值欄
    const itgAvailable = !!itgPlayerDoc && Object.values(itgPlayerDoc.gravity || {}).some(v => v && typeof v.AVGGRAVITYSCORE === 'number');
    const GA = window.GameAgg;
    const UI = window.UI;
    const clutchDefs = window.clutchDefs || [];
    const SingleGamePanel = window.SingleGamePanel;

    // 季平均欄位（NBA.com traditional 主體）。身分列已顯示的不重複列出：
    //   球隊身分列 = PTS/REB/AST/+-；球員身分列 = PTS/REB/AST/FG%（見 IdentityBar.js 的 FIELDS）
    const SUMMARY = window.overviewSummaryDefs.filter(s => !(s.playerOnly && viewMode === 'TEAM'));
    // 期間：全域期間篩選（章節列／身分列的「期間」膠囊）。先套「數據截至」，再套期間。
    // 篩選時身分列（全季數字）不再重複，故顯示完整 10 項，箭頭＝vs 全季（截至同一天）
    const P = window.Period;
    const IN_IDENTITY = window.identityKeys(viewMode === 'TEAM');

    // 優先用 bundle 逐場算（截至該日，任何日期皆穩定）；bundle 未載入或無資料則退回快照 base（沒有逐場就不能篩期間）
    const gamesUntil = (games && games.length) ? games.filter(g => !untilDate || g.date <= untilDate) : null;
    const periodOn = !!(P && period && P.isActive(period));
    const res = gamesUntil && periodOn ? P.apply(gamesUntil, period, { ...periodCtx, isTeam: viewMode === 'TEAM' }) : null;
    const seasonAgg = gamesUntil ? GA.withOfficial(GA.aggregate(gamesUntil, null, 'TEAM'), base) : null;
    const condWaiting = !!(res && res.cond !== undefined && !(res.cond && res.cond.ready));   // 條件資料還沒到齊或沒填完
    const bundleAgg = res ? GA.aggregate(res.games, null, 'TEAM') : seasonAgg;
    const baseAgg = (base && typeof base.GP === 'number' && base.GP > 0) ? base : null;
    const isRecent = !!(res && seasonAgg && seasonAgg.GP > 0);   // 期間篩選生效（有逐場可篩）
    const agg = isRecent ? bundleAgg : ((bundleAgg && bundleAgg.GP > 0) ? bundleAgg : baseAgg);
    const summary = isRecent ? SUMMARY : SUMMARY.filter(s => !IN_IDENTITY.includes(s.key));
    // 引用：全季寫「季平均」；篩選中不寫說明，由 citeLine 統一補「期間（N 場）」
    const rangeNote = isRecent ? undefined : '季平均';
    const loadingAvg = games === null && !baseAgg && !gamesErr;
    // 近期異動：近 5／10 場時比那幾場；其他期間比「篩選出的場次」（太少場不比）
    const hlSubset = isRecent && !['last5', 'last10'].includes(period.kind) && !condWaiting ? res.games : null;
    const hlN = isRecent && period.kind === 'last10' ? 10 : 5;

    const valOf = (v, s) => {
        if (typeof v !== 'number') return null;
        return s.plus ? window.fixSigned(v) : window.fix1(v);
    };
    // 聯盟名次：全隊與球員（window.RankCtx 已限當季快照）；季平均只在「全季」時有名次。
    // 球員的真實／有效命中率名次在 advanced 類別，所以季平均找 base 再找 advanced
    const isTeam = viewMode === 'TEAM';
    const rankOf = (cat, key) => window.leagueRank(cat, key);
    const whyOf = (cat, key) => window.rankWhy(cat, key);

    // 全隊效率（Advanced 快照，每 100 回合／百分比）；lower：越低越好（篩選時的 vs 全季箭頭用）；neutral：不判好壞
    const ADVANCED = window.teamAdvancedDefs;
    const hasAdvanced = isTeam && advanced && typeof advanced.OFF_RATING === 'number';
    // 個人效率（球員整季進階快照，2026-11-12 起；時光機選到更早的日期沒有這欄 → 整區不顯示）
    const PLAYER_ADV = window.playerAdvancedDefs || [];
    const hasPlayerAdv = !isTeam && playerAdvanced && typeof playerAdvanced.USG_PCT === 'number';
    const fmtAdv = (m, v) => typeof v !== 'number' ? null : (m.key === 'AST_TO' ? v.toFixed(2) : v.toFixed(1));

    // 期間篩選中（條件到齊）：全隊效率／個人效率／在場不在場改用逐場 adv 重算，箭頭＝vs 全季（同一個「數據截至」）
    // 在場／不在場的場次範圍依全隊（含該員沒上場的場次），所以球員視角要另外拿全隊逐場套同一個期間
    const advOn = isRecent && !condWaiting;
    const teamUntil = isTeam ? gamesUntil : (teamGames ? teamGames.filter(g => !untilDate || g.date <= untilDate) : null);
    const teamAdvP = advOn && isTeam && hasAdvanced ? { cur: GA.teamAdvanced(res.games), all: GA.teamAdvanced(gamesUntil) } : null;
    const playerAdvP = advOn && hasPlayerAdv ? { cur: GA.playerAdvanced(res.games), all: GA.playerAdvanced(gamesUntil) } : null;
    const teamRes = advOn && !isTeam && teamUntil ? P.apply(teamUntil, period, { ...periodCtx, isTeam: true }) : null;
    const onoffP = teamRes ? { cur: GA.onOff(gamesUntil, teamRes.games), all: GA.onOff(gamesUntil, teamUntil) } : null;
    const approxOf = (r, k) => !!(r && r.approx.includes(k));
    const periodSub = (gp, adv) => [`${res.label}（${gp} 場）`, '箭頭＝vs 全季', '篩選時不排名',
        adv === 0 ? '這個期間沒有單場進階數據' : (adv != null && adv < gp ? `效率類只計有單場進階數據的 ${adv} 場` : null),
        '≈ 為逐場加權近似'].filter(Boolean).join(' · ');

    // Playtype 強弱項（BBall Index 式）：只用 Synergy 百分位（真有聯盟排名的數字）。
    // 攻守兩面百分位皆「越高越好」（已用資料驗證：防守 PPP 越低 → 百分位越高）。
    // 門檻：每場球權 ≥ 1.0（球權太少的類型百分位很極端）；排除 Misc（雜項，不是戰術類型）。
    // 強項只列百分位 ≥ 50、弱項只列 < 50：「排最後三名」不等於弱項，高於中位數的不可標成弱項
    // 攻守兩面並列（2026-11-20 起；之前跟著章節列的攻守切換，只看得到一面）
    const MIN_POSS_PG = 1.0;
    const rankSide = (side) => (stats || [])
        .filter(x => (x.side || 'offensive') === side && typeof x.percentile === 'number' && x.playType !== 'Misc')
        .filter(x => typeof x.poss === 'number' && x.poss >= MIN_POSS_PG)
        .sort((a, b) => b.percentile - a.percentile);
    const ptSides = ['offensive', 'defensive'].map(side => {
        const r = rankSide(side);
        return { side, ranked: r, strengths: r.filter(x => x.percentile >= 50).slice(0, 3), weaknesses: r.filter(x => x.percentile < 50).slice(-3).reverse() };
    }).filter(s => s.ranked.length > 0);
    const ranked = ptSides.flatMap(s => s.ranked);

    // On/Off（球員快照）
    const onoff = viewMode === 'PLAYER' ? (snapshotOnoff || {}) : null;
    const hasOnoff = onoff && typeof onoff.ON_NET_RATING === 'number';

    // Clutch（快照，無資料整段隱藏）
    const clutchEntity = snapshotClutch || {};
    const clutchMetrics = clutchDefs[0] ? clutchDefs[0].metrics : [];
    const hasClutch = clutchMetrics.some(m => clutchEntity[m.key] !== undefined);

    // 陣容名：桌面全名「R. Gobert - J. Randle …」，手機只留姓氏，避免表格被撐高
    const f1 = (v) => typeof v === 'number' ? v.toFixed(1) : '—';   // 表格數字統一一位小數（避免「48」與「48.2」並列）
    const shortLineup = (s) => String(s || '').split(' - ').map(n => n.replace(/^[A-Z]\.\s*/, '')).join(' · ');

    const PtRow = ({ x }) => (
        <li className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4 border-b border-white/[0.08] py-2.5 last:border-b-0">
            <div className="min-w-0">
                <div className="flex min-w-0 items-baseline gap-1.5">
                    <span className="text-[14px] font-medium text-slate-100 whitespace-nowrap">{window.ptName(x.playType)}</span>
                    <span className="font-mono text-[10px] text-slate-500 truncate">{x.playType}</span>
                </div>
                <div className="font-mono text-[10px] text-slate-500">{typeof x.ppp === 'number' ? x.ppp.toFixed(2) : '—'} PPP · {x.poss.toFixed(1)} poss/G{isTeam && window.ptRank(x.percentile) ? ` · 聯盟第${window.ptRank(x.percentile).rank}` : ''}</div>
            </div>
            <div className="w-28 sm:w-36"><UI.PctBar value={x.percentile} label="PR" /></div>
        </li>
    );

    return (
        <div className="space-y-10">
            {window.Highlights && !condWaiting && (
                <window.Highlights games={games} untilDate={untilDate} season={seasonAgg} n={hlN} subset={hlSubset} subsetLabel={isRecent ? res.label : ''} />
            )}

            <UI.Section jump="平均" title={isRecent ? <span className="block truncate max-sm:text-[18px]">{res.label}</span> : '季平均'} en={isRecent ? 'Filtered Averages' : 'Season Averages'} accent="green"
                sub={[agg && !condWaiting ? `${agg.GP} 場${(agg.W || agg.L) ? ` · ${agg.W} 勝 ${agg.L} 敗` : ''}` : null, seasonLabel, untilDate ? `截至 ${untilDate}` : '整季',
                    isRecent ? '箭頭＝vs 全季' : null, '百分比以 Σ命中 ÷ Σ出手 重算'].filter(Boolean).join(' · ')}>
                {condWaiting ? (
                    <div className="py-6 text-center text-sm text-slate-500 animate-pulse">{res.cond === null ? '讀取條件需要的逐場資料…' : '條件還沒填完（在「期間」面板填入數值）'}</div>
                ) : isRecent && agg.GP === 0 ? (
                    <UI.Note>這個期間沒有比賽</UI.Note>
                ) : !agg ? (
                    <div className={`py-6 text-center text-sm text-slate-500 ${loadingAvg ? 'animate-pulse' : ''}`}>
                        {loadingAvg ? '載入季平均中…' : gamesErr ? '逐場資料讀取失敗，暫時算不出季平均' : '此賽季尚無季平均資料'}
                    </div>
                ) : (<>
                    {isRecent && !['last5', 'last10'].includes(period.kind) && window.smallSampleNote(agg.GP, '這個期間') && <div className="mb-3"><UI.Note tone="warn">{window.smallSampleNote(agg.GP, '這個期間')}</UI.Note></div>}
                    <UI.Ledger cols={UI.ledgerCols(summary.length)}>
                        {summary.map(s => (
                            <UI.StatCell key={s.key} label={s.label} en={s.en} value={valOf(agg[s.key], s)} unit={s.pct ? '%' : ''}
                                prevValue={isRecent && seasonAgg ? seasonAgg[s.key] : undefined} betterIsLarger={s.key !== 'TOV'}
                                gkey={s.key} citeAsOf="agg" citeNote={rangeNote} rank={isRecent ? null : rankOf(['base', 'advanced'], s.key)}
                                rankWhy={isRecent ? null : whyOf(['base', 'advanced'], s.key)} />
                        ))}
                    </UI.Ledger>
                </>)}
            </UI.Section>

            {playerAdvP && (
                <UI.Section jump="效率" title="個人效率" en="Player Efficiency" accent="green" sub={periodSub(playerAdvP.cur.GP, playerAdvP.cur.advGP)}>
                    {playerAdvP.cur.GP === 0 ? <UI.Note>{selectedPlayer} 這個期間沒有出賽</UI.Note> : (
                        <UI.Ledger cols={UI.ledgerCols(PLAYER_ADV.length)}>
                            {PLAYER_ADV.map(m => (
                                <UI.StatCell key={m.key} label={m.label} fullLabel={window.metricLabel(m)} en={m.englishLabel}
                                    value={fmtAdv(m, playerAdvP.cur[m.key])} unit={m.unit || ''} neutral={!!m.neutral}
                                    prevValue={playerAdvP.all[m.key]} betterIsLarger={m.betterIsLarger !== false}
                                    gkey={m.key} citeAsOf="agg" approx={approxOf(playerAdvP.cur, m.key)} />
                            ))}
                        </UI.Ledger>
                    )}
                </UI.Section>
            )}

            {hasPlayerAdv && !playerAdvP && (<UI.Locked on={periodOn}>
                <UI.Section jump="效率" title="個人效率" en="Player Efficiency" accent="green"
                    sub="比率類 · 整季快照（在場的進攻／防守效率見「在場／不在場」）">
                    <UI.Ledger cols={UI.ledgerCols(PLAYER_ADV.length)}>
                        {PLAYER_ADV.map(m => (
                            <UI.StatCell key={m.key} label={m.label} fullLabel={window.metricLabel(m)} en={m.englishLabel}
                                value={fmtAdv(m, playerAdvanced[m.key])} unit={m.unit || ''} neutral={!!m.neutral}
                                betterIsLarger={m.betterIsLarger !== false} gkey={m.key} citeNote="整季快照"
                                rank={rankOf('advanced', m.key)} rankWhy={whyOf('advanced', m.key)} />
                        ))}
                    </UI.Ledger>
                </UI.Section>
            </UI.Locked>)}

            {teamAdvP && (
                <UI.Section jump="效率" title="全隊效率" en="Advanced" accent="green" sub={periodSub(teamAdvP.cur.GP, teamAdvP.cur.advGP)}>
                    <UI.Ledger cols={UI.ledgerCols(ADVANCED.length)}>
                        {ADVANCED.map(s => (
                            <UI.StatCell key={s.key} label={s.label} en={s.en} value={valOf(teamAdvP.cur[s.key], s)} unit={s.pct ? '%' : ''}
                                prevValue={teamAdvP.all[s.key]} betterIsLarger={!s.lower} neutral={!!s.neutral}
                                gkey={s.key} citeAsOf="agg" approx={approxOf(teamAdvP.cur, s.key)} />
                        ))}
                    </UI.Ledger>
                </UI.Section>
            )}

            {hasAdvanced && !teamAdvP && (<UI.Locked on={periodOn}>
                <UI.Section jump="效率" title="全隊效率" en="Advanced" accent="green"
                    sub={`每 100 回合效率與比率 · 整季快照${window.RankCtx ? ` · 小字為 ${(window.RankCtx.ranks.advanced || {})._n || window.LEAGUE_TEAMS} 隊聯盟名次` : ''}`}>
                    <UI.Ledger cols={UI.ledgerCols(ADVANCED.length)}>
                        {ADVANCED.map(s => (
                            <UI.StatCell key={s.key} label={s.label} en={s.en} value={valOf(advanced[s.key], s)} unit={s.pct ? '%' : ''}
                                gkey={s.key} citeNote="整季快照" rank={rankOf('advanced', s.key)} />
                        ))}
                    </UI.Ledger>
                </UI.Section>
            </UI.Locked>)}

            {/* 進階追蹤（NBA Inside the Game，2026-12-19 起，ItgPlayer.js）：球員＝引力＋勝負影響值；全隊＝灰狼排行。該季沒有這批數據就不顯示 */}
            {itgPlayerDoc && itgAvailable && viewMode === 'PLAYER' && window.AdvancedTracking && (
                <window.AdvancedTracking name={selectedPlayer} periodOn={periodOn}
                    gravity={(itgPlayerDoc.gravity || {})[selectedPlayer] || {}} leverage={(itgPlayerDoc.leverage || {})[selectedPlayer] || {}}
                    gp={((itgPlayerDoc.base || {})[selectedPlayer] || {}).GP} />
            )}
            {/* 持球分數（ItgHandleZone.js）：該員本季沒有被收錄的片段就整塊不顯示 */}
            {viewMode === 'PLAYER' && playerId && itgSeason && window.PlayerHandles && (
                <window.PlayerHandles season={itgSeason} type={itgType} playerId={playerId} playerName={selectedPlayer} periodOn={periodOn} />
            )}
            {itgPlayerDoc && itgAvailable && viewMode === 'TEAM' && window.ItgTeamRanking && (
                <window.ItgTeamRanking playerDoc={itgPlayerDoc} periodOn={periodOn} />
            )}

            {ranked.length > 0 && (<UI.Locked on={periodOn}>
                <UI.Section jump="Playtype" title="Playtype 強弱項" en="Strengths & Weaknesses" accent="green"
                    sub={`攻守兩面 · Synergy 聯盟百分位 · 只計每場回合數 ≥ ${MIN_POSS_PG} 的類型（回合數太少百分位會失真），不含 Misc`}>
                    {window.smallSampleNote(Math.max(...ranked.map(x => x.gp || 0)), 'Synergy 快照') && (
                        <div className="mb-4"><UI.Note tone="warn">{window.smallSampleNote(Math.max(...ranked.map(x => x.gp || 0)), 'Synergy 快照')}</UI.Note></div>
                    )}
                    <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
                        {ptSides.map(s => (
                            <div key={s.side} className="min-w-0">
                                <h3 className={`mb-2 flex items-baseline gap-2 whitespace-nowrap text-[14px] font-medium ${s.side === 'offensive' ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>
                                    {s.side === 'offensive' ? '進攻端' : '防守端'}<span className="font-mono text-[10px] font-normal text-slate-500">{s.side === 'offensive' ? 'Offense' : 'Defense'}</span>
                                </h3>
                                <h4 className="mt-1 text-[12px] font-medium text-[#12A150]">強項 · 高於聯盟中位數</h4>
                                {s.strengths.length ? <ul>{s.strengths.map(x => <PtRow key={x.playType} x={x} />)}</ul>
                                    : <p className="py-3 text-[13px] text-slate-500">沒有高於聯盟中位數的類型</p>}
                                <h4 className="mt-3 text-[12px] font-medium text-[#EF4444]">弱項 · 低於聯盟中位數</h4>
                                {s.weaknesses.length ? <ul>{s.weaknesses.map(x => <PtRow key={x.playType} x={x} />)}</ul>
                                    : <p className="py-3 text-[13px] text-slate-500">沒有低於聯盟中位數的類型</p>}
                            </div>
                        ))}
                    </div>
                </UI.Section>
            </UI.Locked>)}

            {radarSlot && (<UI.Locked on={periodOn}>
                <UI.Section jump="雷達" title="雷達與疊加比較" en="Radar" accent="silver" sub="軸可自選；可疊加歷史賽季或同季隊友">
                    {radarSlot}
                </UI.Section>
            </UI.Locked>)}

            {/* On/Off 跨隊不適用（新援該季不在灰狼，API 綁 TeamID 抓不到）。
                onoffNA 預設 null → 留隊球員、以及本來就沒抓 onoff 的舊賽季 doc，
                行為與改動前完全相同（整段隱藏）。「舊季沒抓」不可冒充「跨隊不適用」 */}
            {!hasOnoff && onoffNA && (<UI.Locked on={periodOn}>
                <UI.Section jump="在場" title="在場 / 不在場" en="On/Off Court" accent="blue"
                    right={<span className="border border-white/15 px-1.5 py-0.5 text-[10px] text-slate-400">{window.NA_BADGE}</span>}>
                    <UI.Note>{onoffNA}</UI.Note>
                </UI.Section>
            </UI.Locked>)}

            {/* 期間篩選中（onoffP）：場次範圍依全隊，離場含該員沒上場的場次；離場是單場官方值加權的近似（≈） */}
            {hasOnoff && (<UI.Locked on={periodOn && !onoffP}>
                <UI.Section jump="在場" title="在場 / 不在場" en="On/Off Court" accent="blue"
                    sub={onoffP ? [`${res.label}（全隊 ${onoffP.cur.teamGP} 場，出賽 ${onoffP.cur.GP} 場）`, '離場含沒上場的場次', '篩選時不排名', '≈ 離場效率為單場官方值加權', '節奏＝每 48 分鐘回合（快慢，不分好壞）'].join(' · ')
                        : '球隊在該球員上場 / 下場時的每 100 回合效率與節奏（整季快照）· 節奏＝每 48 分鐘回合（快慢，不分好壞）'}>
                    <UI.Ledger cols="grid-cols-1 sm:grid-cols-2 md:grid-cols-4">
                        {(() => { const oo = onoffP ? onoffP.cur : onoff; return [
                            { label: '進攻效率', en: 'OffRtg', gk: 'OFF_RATING', on: oo.ON_OFF_RATING, off: oo.OFF_OFF_RATING, better: 'high' },
                            { label: '防守效率', en: 'DefRtg', gk: 'DEF_RATING', on: oo.ON_DEF_RATING, off: oo.OFF_DEF_RATING, better: 'low' },
                            { label: '淨效率', en: 'NetRtg', gk: 'NET_RATING', on: oo.ON_NET_RATING, off: oo.OFF_NET_RATING, better: 'high' },
                            // 節奏（2026-11-21 起）：快慢不分好壞（better: null，不上綠紅色）；期間值與快照一致，不標 ≈
                            { label: '節奏', en: 'Pace', gk: 'PACE', on: oo.ON_PACE, off: oo.OFF_PACE, better: null, exact: true },
                        ]; })().map(m => {
                            const diff = (typeof m.on === 'number' && typeof m.off === 'number') ? m.on - m.off : null;
                            const good = diff != null && (m.better === 'high' ? diff > 0 : diff < 0);
                            const asOf = onoffP ? 'agg' : 'snap';
                            const approx = !!onoffP && !m.exact;
                            const tone = diff == null ? 'text-slate-600' : !m.better ? 'text-slate-50' : good ? 'text-[#12A150]' : 'text-[#EF4444]';
                            return (
                                <div key={m.label} className="group/cell relative border-r border-b border-white/[0.08] px-3 pt-2.5 pb-3 min-w-0">
                                    <div className="flex items-center text-[11px] leading-tight text-slate-300">{m.label}{approx && <UI.ApproxMark />}<UI.Info k={m.gk}
                                        quote={diff == null ? undefined : () => window.Quote.make({ kind: 'compare', sep: 'vs.', label: m.label, en: m.en, gkey: m.gk, better: m.better, asOf,
                                            ...(approx ? { ctxNote: `離場${UI.APPROX_NOTE}` } : {}),
                                            values: [{ tag: '在場', value: m.on.toFixed(1) }, { tag: '離場', value: m.off.toFixed(1) }] })}
                                        cite={diff == null ? undefined : () => UI.citeLine({ label: `${m.label}在場 − 離場`, en: m.en, value: (diff > 0 ? '+' : '') + diff.toFixed(1),
                                            gkey: m.gk, asOf, note: `On/Off（在場 ${m.on.toFixed(1)}／離場 ${m.off.toFixed(1)}，${m.gk === 'PACE' ? '每 48 分鐘回合' : '每 100 回合'}${approx ? `；離場${UI.APPROX_NOTE}` : ''}）` })} /></div>
                                    <div className="font-mono text-[10px] leading-tight text-slate-500">{m.en} · 在場 − 離場</div>
                                    <div className={`mt-2 font-display text-[26px] font-semibold leading-none tabular-nums ${tone}`}>
                                        {diff == null ? '—' : (diff > 0 ? '+' : '') + diff.toFixed(1)}
                                    </div>
                                    <div className="mt-1.5 font-mono text-[11px] tabular-nums text-slate-400">
                                        在場 {typeof m.on === 'number' ? m.on.toFixed(1) : '—'}<span className="mx-1.5 text-slate-600">/</span>離場 {typeof m.off === 'number' ? m.off.toFixed(1) : '—'}
                                    </div>
                                </div>
                            );
                        })}
                    </UI.Ledger>
                </UI.Section>
            </UI.Locked>)}

            {/* 最佳搭檔（2026-12-19 起，BallScreens.js）：二人組合＋擋拆搭檔，整季資料 */}
            {viewMode === 'PLAYER' && playerId && itgSeason && window.BestPartners && (
                <window.BestPartners season={itgSeason} type={itgType} playerId={playerId} playerName={selectedPlayer}
                    periodOn={periodOn} lineupsHref={partnersHref} />
            )}

            {hasClutch && (<UI.Locked on={periodOn}>
                <UI.Section jump="Clutch" title="Clutch" en="Per Game" accent="amber" sub="第四節或延長賽最後 5 分鐘、分差 5 分內（NBA 定義）· 整季快照 · 場均">
                    <UI.Ledger cols={UI.ledgerCols(clutchMetrics.length)}>
                        {clutchMetrics.map(m => (
                            <UI.StatCell key={m.key} label={m.label} en={m.englishLabel} value={clutchEntity[m.key]} unit={m.unit}
                                gkey={m.key} citeNote="Clutch（第四節或延長賽最後 5 分鐘、分差 5 分內，場均）" rank={rankOf('clutch', m.key)}
                                quote={{ label: `關鍵時刻${m.label}`, en: `Clutch ${m.englishLabel}` }} />
                        ))}
                    </UI.Ledger>
                </UI.Section>
            </UI.Locked>)}

            {/* 出賽狀況（2026-12-23 起，Availability.js）：跟著期間；沒有名單的賽季（2024-25 以前）不顯示 */}
            {isTeam && itgSeason && window.AvailabilitySection && !condWaiting && (
                <window.AvailabilitySection season={itgSeason} type={itgType} games={res ? res.games : gamesUntil} periodLabel={isRecent ? res.label : ''}
                    onPick={onPeriodChange && ((pid, kind) => onPeriodChange({ kind: 'cond', conds: [{ who: pid, kind }] }))} onGame={onGame} />
            )}

            {viewMode === 'TEAM' && lineups && lineups.length > 0 && (<UI.Locked on={periodOn}>
                <UI.Section jump="陣容" title="五人陣容" en="Lineups" accent="blue" sub="上場最久的 10 組，點欄位標題可改排序（效率值為每 100 回合，整季快照）"
                    right={lineupsHref && <a href={lineupsHref} className="inline-flex min-h-[24px] items-center whitespace-nowrap text-[12px] text-slate-300 hover:text-slate-50">看全部組合 →</a>}>
                    <UI.DataTable caption="五人陣容進階數據" rows={lineups} exportTitle="五人陣容" limit={3} unit="組" exportAll
                        initialSort={{ key: 'MIN', dir: 'desc' }} rowKey={(r) => r.players} stackFirst
                        columns={[
                            { key: 'players', label: '陣容', align: 'left',
                                render: (r) => (<><span className="hidden sm:inline">{r.players}</span><span className="sm:hidden">{shortLineup(r.players)}</span></>) },
                            { key: 'GP', label: '場次', en: 'GP' },
                            { key: 'MIN', label: '總分鐘', en: 'MIN' },
                            { key: 'OFF_RATING', label: '進攻效率', en: 'OffRtg', render: (r) => f1(r.OFF_RATING) },
                            { key: 'DEF_RATING', label: '防守效率', en: 'DefRtg', render: (r) => f1(r.DEF_RATING) },
                            { key: 'NET_RATING', label: '淨效率', en: 'NetRtg',
                                render: (r) => typeof r.NET_RATING !== 'number' ? '—' : (
                                    <span className={r.NET_RATING > 0 ? 'text-[#12A150]' : r.NET_RATING < 0 ? 'text-[#EF4444]' : 'text-slate-200'}>
                                        {r.NET_RATING > 0 ? '+' : ''}{r.NET_RATING.toFixed(1)}
                                    </span>) },
                            { key: 'TS_PCT', label: '真實命中率', en: 'TS%', render: (r) => typeof r.TS_PCT === 'number' ? r.TS_PCT.toFixed(1) + '%' : '—' },
                        ]} />
                </UI.Section>
            </UI.Locked>)}

            {/* 單場面板（當季，有比賽索引才顯示） */}
            {SingleGamePanel && gamesIndex && gamesIndex.length > 0 && (
                <SingleGamePanel viewMode={viewMode} playerName={selectedPlayer} playerId={playerId} viewSide={viewSide} gamesIndex={gamesIndex} />
            )}
        </div>
    );
};

window.OverviewTab = OverviewTab;
