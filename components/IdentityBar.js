// 精簡身分列：頭像（球隊為 Logo）＋ 名稱 ＋ 出賽/戰績 ＋ 4 個主數字，單行高度，第一屏就是數據（手機戰績行不重複賽季，和「數據截至」同一行）
// 數字與總覽「季平均」同源：逐場 bundle 以 GameAgg 算截至 untilDate；bundle 缺時退回快照 base
// 要換顯示的指標 → 改下方 FIELDS（格式同 OverviewTab 的 SUMMARY）
// salary：球員檢視時的薪資膠囊 { season, text, title, badge }（App 依 playerId 對薪資資料組好），onSalary 點擊開薪資頁
// asOf：時光機（僅當季）{ value, min, max, onChange }——所有章節的快照數據與季平均都只算到這天，所以放在每章都看得到的身分列；歷史賽季傳 null
// periodSlot：期間膠囊（只在手機顯示，放「數據截至」下一行；桌機在章節列右側，見 PeriodControl.js）
// 身分列的 4 個主數字一律是「整季（截至該日）」，不跟期間篩選
// onCompare：球員視角的「比較」（開 #cmp，帶入目前球員；另一位自動挑上場時間最接近的隊友）
// seasonLabel：季別標籤「2026-27 例行賽」（純標示；切換在刊頭「資料」群組，2026-11-19 起手機也顯示）
// playin：{ w, l, onOpen }｜null——該季灰狼有打附加賽才給（全隊檢視），點了開最近一場附加賽
const IdentityBar = ({ viewMode, playerName, playerId, tag, games, untilDate, base, seasonLabel, playin, salary, onSalary, asOf, periodSlot, onCompare, loading = false }) => {
    const GA = window.GameAgg;
    const FIELDS = viewMode === 'TEAM'
        ? [{ key: 'PTS', en: 'PTS', label: '得分' }, { key: 'REB', en: 'REB', label: '籃板' },
           { key: 'AST', en: 'AST', label: '助攻' }, { key: 'PLUS_MINUS', en: '+/-', label: '正負值', plus: true }]
        : [{ key: 'PTS', en: 'PTS', label: '得分' }, { key: 'REB', en: 'REB', label: '籃板' },
           { key: 'AST', en: 'AST', label: '助攻' }, { key: 'FG_PCT', en: 'FG%', label: '命中率', pct: true }];

    const bundleAgg = (games && games.length) ? GA.seasonToDate(games, untilDate, null, 'TEAM') : null;
    const baseAgg = (base && typeof base.GP === 'number' && base.GP > 0) ? base : null;
    const agg = (bundleAgg && bundleAgg.GP > 0) ? bundleAgg : baseAgg;

    const fmt = (v, f) => {
        if (typeof v !== 'number') return '—';
        return f.plus ? window.fixSigned(v) : window.fix1(v);
    };
    const record = agg ? [`${agg.GP} 場`, (agg.W || agg.L) ? `${agg.W} 勝 ${agg.L} 敗` : null].filter(Boolean).join(' · ') : null;
    const name = viewMode === 'TEAM' ? 'Minnesota Timberwolves' : (playerName || '—');

    return (
        <section aria-label="目前檢視對象" className="border-b border-white/10">
            <div className="max-w-7xl mx-auto px-4 md:px-6 py-3 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
                <div className="flex items-center gap-3 min-w-0">
                    {viewMode === 'TEAM' ? (
                        <img src="https://cdn.nba.com/logos/nba/1610612750/primary/L/logo.svg" alt="" className="h-12 w-12 shrink-0" />
                    ) : (
                        <img src={`https://cdn.nba.com/headshots/nba/latest/260x190/${playerId || 0}.png`} alt=""
                            onError={(e) => { e.target.style.visibility = 'hidden'; }}
                            className="h-12 w-12 shrink-0 rounded-full bg-white/[0.06] object-cover object-top" />
                    )}
                    <div className="min-w-0">
                        <h1 className="font-display text-[23px] sm:text-[28px] font-bold uppercase leading-none tracking-wide text-slate-50 truncate">
                            {name}{tag && <span className="ml-2 align-middle font-mono text-[12px] font-normal normal-case text-amber-400/80">{tag}</span>}
                        </h1>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                            {seasonLabel && <span className="inline-flex items-center whitespace-nowrap rounded-[4px] border border-white/15 bg-[#C4CED2]/[0.08] px-2 py-px font-mono text-[11px] text-slate-200">{seasonLabel}</span>}
                            {record && <p className="text-[12px] text-slate-400 truncate">{record}</p>}
                            {playin && (
                                <button type="button" onClick={playin.onOpen} title="附加賽不算進例行賽與季後賽的數據；點一下看最近一場附加賽"
                                    className="inline-flex min-h-[24px] items-center whitespace-nowrap rounded-full border border-sky-300/45 px-2.5 text-[12px] text-sky-300 hover:border-sky-300/80">
                                    附加賽 {playin.w} 勝 {playin.l} 敗<span aria-hidden="true" className="ml-1">↗</span>
                                </button>
                            )}
                            {asOf && (<span className="inline-flex items-center gap-1.5">
                                <label htmlFor="asof-date" className="font-mono text-[10px] text-slate-500">數據截至</label>
                                {/* 只有一天快照時（min＝max）停用，避免看起來能選卻只有一個選項 */}
                                <input id="asof-date" type="date" value={asOf.value || ''} min={asOf.min} max={asOf.max}
                                    onChange={e => asOf.onChange(e.target.value)} disabled={!!asOf.min && asOf.min === asOf.max}
                                    title={asOf.min && asOf.min === asOf.max ? '本季目前只有一天的快照' : '選一天：季平均、Splits、防守、Playtype 等都只算到那天'}
                                    className="min-h-[24px] rounded-full border border-white/15 bg-[#0A1626] px-2.5 py-0.5 font-mono text-[11px] text-slate-200 focus:outline-none focus:border-[#12A150] disabled:cursor-not-allowed disabled:border-white/10 disabled:text-slate-500" />
                                {asOf.value && asOf.max && asOf.value !== asOf.max && (
                                    <button type="button" onClick={() => asOf.onChange('')}
                                        className="min-h-[24px] px-1 text-[11px] text-slate-400 hover:text-slate-100">回最新</button>
                                )}
                            </span>)}
                            {periodSlot && <span className="flex basis-full sm:hidden">{periodSlot}</span>}
                        </div>
                        {viewMode === 'PLAYER' && (salary || onCompare) && (<div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {onCompare && (
                            <button type="button" onClick={onCompare} title="和另一位球員並排比較"
                                className="inline-flex min-h-[24px] items-center gap-1 whitespace-nowrap rounded-full border border-white/15 px-2.5 text-[12px] text-slate-300 hover:border-white/30 hover:text-slate-100">
                                比較<span aria-hidden="true" className="text-slate-500">↗</span>
                            </button>
                        )}
                        {salary && (
                            <button type="button" onClick={onSalary} title={salary.title}
                                className="inline-flex min-h-[24px] max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 px-2.5 text-[12px] text-slate-300 hover:border-white/30 hover:text-slate-100">
                                <span className="font-mono text-[10px] text-slate-500">{salary.season} 薪資</span>
                                <span className="font-mono tabular-nums text-slate-100">{salary.text}</span>
                                {salary.badge && <span className="text-[11px] text-amber-300">{salary.badge}</span>}
                                <span aria-hidden="true" className="text-slate-500">↗</span>
                            </button>
                        )}
                        </div>)}
                    </div>
                </div>
                <dl className={`grid grid-cols-4 sm:ml-auto sm:flex sm:items-end gap-x-6 gap-y-1 transition-opacity ${loading ? 'opacity-45 animate-pulse' : ''}`}>
                    {FIELDS.map(f => {
                        const v = agg ? agg[f.key] : null;
                        const color = f.plus && typeof v === 'number' ? (v > 0 ? 'text-[#12A150]' : v < 0 ? 'text-[#EF4444]' : 'text-slate-50') : 'text-slate-50';
                        // 聯盟名次：全隊與球員（window.RankCtx 已限當季快照）
                        const rank = typeof v === 'number' ? window.leagueRank('base', f.key) : null;
                        const rankWhy = typeof v === 'number' ? window.rankWhy('base', f.key) : null;
                        return (
                            <div key={f.key} className="group/cell relative min-w-0">
                                <dt className="flex items-center font-mono text-[10px] text-slate-500" title={f.label}>
                                    {f.en}<window.UI.Info k={f.key} align="right" rank={rank} rankWhy={rankWhy}
                                        cite={typeof v === 'number' ? () => window.UI.citeLine({ label: f.label, en: f.en, value: fmt(v, f), unit: f.pct ? '%' : '', gkey: f.key, asOf: 'agg', note: '季平均', rank, periodless: true }) : undefined} />
                                </dt>
                                <dd className={`font-display text-[28px] font-semibold leading-none tabular-nums ${color}`}>
                                    {fmt(v, f)}{f.pct && typeof v === 'number' && <span className="ml-0.5 text-[14px] text-slate-400">%</span>}
                                </dd>
                                {rank && <dd className="mt-1 font-mono text-[10px] tabular-nums text-slate-400">聯盟第{rank.rank}</dd>}
                            </div>
                        );
                    })}
                </dl>
            </div>
        </section>
    );
};

window.IdentityBar = IdentityBar;
