// Splits 分組對照表（window.SplitsTable）：一列一個指標，全季＋主客＋勝敗＋月份（季後賽為系列賽）並排。計算在 splitTableData.js
// 手機放不下全部欄位 → 用「主客｜勝敗｜月份」選一組看（其餘欄用 CSS 藏起來），桌面全部並排；「?」（定義與引用）只在桌面
// games：要分組的場次（全季或篩選後）；totalLabel：第一欄名稱（「全季」，篩選時「合計」）
// onPick(period)：點表頭改成只看那一組；篩選期間時不給（換期間會離開目前的篩選，數字對不起來）
// csvRef：匯出 CSV 用（表格在這裡算，匯出選單在 SplitsTab 的標題列）；periodCite：篩選時引用要寫的期間
(function () {
    const TONE = { good: 'font-semibold text-[#12A150]', bad: 'font-semibold text-[#EF4444]', diff: 'font-semibold text-slate-50' };

    const SplitsTable = ({ games, defs, isTeam, isPlayoffs, official, totalLabel, onPick, csvRef, periodCite }) => {
        const UI = window.UI, D = window.SplitTableData;
        const [by, setBy] = React.useState('ha');
        // games 在篩選期間時每次渲染都是新陣列 → 用日期當記憶的鍵
        const key = games.map(g => g.date).join();
        const t = React.useMemo(() => D.build({ games, defs, isTeam, isPlayoffs, official }),
            [key, games[0], defs.map(d => d.id).join(), isTeam, isPlayoffs, official && official.base, official && official.advanced]);
        const cols = t.sets.flatMap(s => s.cols.map((c, i) => ({ ...c, set: s.id, first: i === 0, few: c.n < D.MIN_N })));
        const shown = t.sets.some(s => s.id === by) ? by : (t.sets[0] || {}).id;

        const num = (m, v) => { if (typeof v !== 'number') return '—'; const s = UI.cellNum(v, m.unit, undefined, 1); return m.signed && v > 0 ? `+${s}` : s; };
        const txt = (m, v) => `${num(m, v)}${typeof v === 'number' ? m.unit || '' : ''}`;
        if (csvRef) csvRef.current = () => ({
            header: ['群組', '指標', '原文', `${totalLabel}（${t.total.w}-${t.total.l}）`, ...cols.map(c => `${c.label}（${c.w}-${c.l}）`)],
            rows: t.sections.flatMap(s => s.rows.map(r => [s.title, window.metricLabel(r.m), r.m.englishLabel || '', r.total, ...cols.map(c => { const v = r.cells[c.id].v; return v == null ? '' : v; })])),
        });
        if (!t.sets.length) return <UI.Note>這個期間的比賽都在同一組，沒有可以對照的分組；切到「卡片」看和全季的差別</UI.Note>;

        // 引用：一個指標的整列；籃子裡是多值比較（每組一行）
        const ctx = () => [(window.CiteCtx || {}).season, periodCite].filter(Boolean).join(' ');
        const subject = () => { const s = (window.CiteCtx || {}).subject; return isTeam || s === 'Minnesota Timberwolves' ? '灰狼全隊' : s || ''; };
        const cite = (r) => () => [subject(), ctx(), `${window.metricLabel(r.m)}：${totalLabel} ${txt(r.m, r.total)}；${t.sets.map(s => s.cols.map(c => `${c.label} ${txt(r.m, r.cells[c.id].v)}`).join('、')).join('；')}`,
            '資料：NBA.com Stats', `${location.origin}${location.pathname}${location.hash}`].filter(Boolean).join('｜');
        const quote = (r) => () => window.Quote.make({ kind: 'compare', sep: 'vs.', context: ctx(), label: window.metricLabel(r.m), en: r.m.englishLabel, gkey: r.m.gkey || r.m.key, asOf: 'none',
            values: [{ tag: totalLabel, value: num(r.m, r.total), unit: r.m.unit || '' },
                ...cols.filter(c => typeof r.cells[c.id].v === 'number').map(c => ({ tag: c.label, value: num(r.m, r.cells[c.id].v), unit: r.m.unit || '' }))] });

        const colCls = (c) => `${c.set === shown ? '' : 'max-md:hidden'} ${c.first ? 'border-l border-l-white/[0.14]' : ''} ${c.few ? 'opacity-50' : ''}`;
        const cellPad = 'border-b border-white/[0.06] px-1 py-2 md:px-2 md:py-[7px]';
        const stick = 'sticky left-0 z-[1] text-left font-normal';
        const rec = (c) => <span className="block font-mono text-[11px] font-normal text-slate-400">{c.w}-{c.l}</span>;
        const few = cols.filter(c => c.few);
        const fewText = (list) => `${list.map(c => c.label).join('、')} 不到 ${D.MIN_N} 場，變淡`;
        return (
            <div>
                {t.sets.length > 1 && (
                    <div className="mb-3 md:hidden" data-export-hide>
                        <UI.Seg ariaLabel="對照的分組" size="sm" value={shown} onChange={setBy} options={t.sets.map(s => ({ value: s.id, label: s.label }))} />
                    </div>
                )}
                <div className="overflow-x-auto border-t border-white/[0.08]" style={UI.scrollHint}>
                    <table className="w-full border-separate border-spacing-0 whitespace-nowrap text-[13px]">
                        <caption className="sr-only">各指標依{t.sets.map(s => s.label).join('、')}分組對照</caption>
                        <thead>
                            <tr className="max-md:hidden text-[11px] text-slate-400">
                                <td className="sticky left-0 z-[1] bg-[#0A1626]"></td><td></td>
                                {t.sets.map(s => <th key={s.id} scope="colgroup" colSpan={s.cols.length} className="border-l border-white/[0.14] px-2 pt-1.5 text-center font-normal">{s.label}</th>)}
                            </tr>
                            <tr className="align-bottom text-slate-100">
                                <th scope="col" className={`${stick} border-b border-white/15 bg-[#0A1626] px-1 py-2 font-medium md:px-2`}>指標</th>
                                <th scope="col" className="border-b border-white/15 px-1 py-2 text-right font-medium md:px-2">{totalLabel}{rec(t.total)}</th>
                                {cols.map(c => (
                                    <th key={c.id} scope="col" className={`border-b border-b-white/15 px-1 py-2 text-right font-medium md:px-2 ${colCls(c)}`}>
                                        {onPick
                                            ? <button type="button" onClick={() => onPick(c.period)} title={`篩選成${c.label}（${c.n} 場）`} className="min-h-[24px] min-w-[24px] text-right hover:text-[#12A150]">{c.label}{rec(c)}</button>
                                            : <>{c.label}{rec(c)}</>}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        {t.sections.map(s => (
                            <tbody key={s.id}>
                                <tr className="bg-[#101F33] text-[11.5px] text-slate-400">
                                    <th scope="rowgroup" className={`${stick} bg-[#101F33] px-1 py-1.5 md:px-2`}>{UI.splitTitle(s.title)[0]}</th>
                                    <td></td>{cols.map(c => <td key={c.id} className={c.set === shown ? '' : 'max-md:hidden'}></td>)}
                                </tr>
                                {s.rows.map(r => (
                                    <tr key={r.m.key} data-m={r.m.key} className="group/row hover:bg-[#0F1E32]">
                                        <th scope="row" className={`${stick} ${cellPad} bg-[#0A1626] text-slate-200 group-hover/row:bg-[#0F1E32]`}>
                                            <span className="flex items-center justify-between gap-2">
                                                <span>{r.m.label}{r.m.englishLabel && <span className="ml-1.5 font-mono text-[10px] text-slate-500 max-lg:hidden">{r.m.englishLabel}</span>}</span>
                                                <span className="max-md:hidden" data-export-hide><UI.Info k={r.m.gkey || r.m.key} cite={cite(r)} quote={quote(r)} /></span>
                                            </span>
                                        </th>
                                        <td className={`${cellPad} bg-white/[0.025] text-right font-mono tabular-nums text-slate-50`}>{txt(r.m, r.total)}</td>
                                        {cols.map(c => {
                                            const x = r.cells[c.id];
                                            return <td key={c.id} title={typeof x.rest === 'number' ? `其他 ${x.restN} 場：${txt(r.m, x.rest)}` : undefined}
                                                className={`${cellPad} text-right font-mono tabular-nums ${TONE[x.mark] || 'text-slate-300'} ${colCls(c)}`}>{txt(r.m, x.v)}</td>;
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        ))}
                    </table>
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-slate-400">
                    綠／紅＝和其他場次差距明顯（超過半個逐場標準差）；白色粗體＝次數或比例類，不分好壞；任一邊不到 {D.MIN_N} 場不標色
                    {few.length > 0 && <span className="max-md:hidden"> · {fewText(few)}</span>}
                    {few.some(c => c.set === shown) && <span className="md:hidden"> · {fewText(few.filter(c => c.set === shown))}</span>}
                </p>
            </div>
        );
    };
    window.SplitsTable = SplitsTable;
})();
