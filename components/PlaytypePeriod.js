// 全隊 Playtype 跟著期間篩選（Playtype 章節、全隊視角、期間生效時取代 PlaytypeSection 的整季表格）
// 資料：wolves_games_index/{season}_{type}_pt（後端 nba_common.playtype_blocks，loadPtBlocks）：
//   blocks: [{ d: [日期…], off: { 類型: [poss, pts, fgm, fga] }, def: {…} }]，每組＝每日快照能拆開的最小場次組。
//   一組裡的比賽全部在期間內才加總；只有部分在期間內的組分不開，那幾場不算、在畫面寫明
// 沒有這份文件（2025-26 以前的快照沒有整數總量、還沒寫入）→ App 維持整季表格與「不適用」提示。球員沒有逐場 Playtype
// window.PtPeriod：純計算＋引用項目（Node 測 tests/js/ptperiod.test.js）；window.PlaytypePeriodSection：畫面
(function () {
    const MIN_POSS = 10;   // 期間回合數少於此數：不判好壞、整列變淡
    const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : null);
    const f1 = (v) => (typeof v === 'number' ? window.fix1(v) : '—');
    const f2 = (v) => (typeof v === 'number' ? v.toFixed(2) : '—');

    // dates：期間內的比賽日期（Set）。→ { n 期間場數, got 有加總的場數, split 拆不開的場數, pending 還沒有賽後快照的場數, off, def }
    const sum = (blocks, dates) => {
        const out = { n: dates.size, got: 0, split: 0, pending: 0, off: {}, def: {} };
        const known = new Set();
        (blocks || []).forEach(b => {
            const hit = b.d.filter(d => dates.has(d)).length;
            b.d.forEach(d => known.add(d));
            if (!hit) return;
            if (hit < b.d.length) { out.split += hit; return; }
            out.got += hit;
            ['off', 'def'].forEach(k => Object.entries(b[k] || {}).forEach(([t, v]) => {
                const a = (out[k][t] = out[k][t] || [0, 0, 0, 0]);
                v.forEach((x, i) => { a[i] += x; });
            }));
        });
        dates.forEach(d => { if (!known.has(d)) out.pending += 1; });
        return out;
    };

    // s：sum() 的結果；stats：全季快照的 stats（對照欄）。使用率兩邊都用「畫面上這幾類合計」當分母：
    // 防守端官方使用率的分母含沒有提供的空切、其他，直接拿來比會偏低。差＝畫面上兩個兩位小數相減
    const rowsOf = (s, stats, side) => {
        const def = side === 'defensive', cur = def ? s.def : s.off;
        const season = (stats || []).filter(x => (x.side || 'offensive') === side);
        const tot = Object.values(cur).reduce((a, v) => a + v[0], 0), sTot = season.reduce((a, x) => a + (x.possTotal || 0), 0);
        return Object.entries(cur).filter(([, v]) => v[0] > 0).map(([t, [poss, pts, fgm, fga]]) => {
            const o = season.find(x => x.playType === t) || {};
            const ppp = r2(pts / poss), diff = typeof o.ppp === 'number' ? r2(ppp - o.ppp) : null, few = poss < MIN_POSS;
            const on = !few && !!diff, good = on && (def ? diff < 0 : diff > 0);
            return { t, poss, pts, fgm, fga, ppp, diff, few, good, bad: on && !good, freq: poss / tot * 100, pg: poss / s.got,
                sFreq: sTot > 0 && o.possTotal ? o.possTotal / sTot * 100 : null, sPg: typeof o.poss === 'number' ? o.poss : null,
                sPpp: typeof o.ppp === 'number' ? o.ppp : null, rank: typeof o.percentile === 'number' ? window.ptRank(o.percentile) : null };
        }).sort((a, b) => b.poss - a.poss);
    };

    const missNote = (s) => {
        const why = [s.split ? `${s.split} 場拆不出單場數字（每日快照沒有逐場分開）` : '', s.pending ? `${s.pending} 場的 Synergy 還沒更新` : ''].filter(Boolean);
        return why.length ? `${s.n} 場中有 ${why.join('、')}，${s.got ? `以下是其餘 ${s.got} 場` : '沒有可以加總的場次'}。` : null;
    };

    // 引用：一列＝成對指標「每場回合數／每回合得分」（全季 → 期間），寫法同單場頁的 GamePT.rowQuote
    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const rowQuote = (r, side, tag) => {
        const def = side === 'defensive', pre = `${def ? '防守' : ''}${window.ptName(r.t)}`;
        const mk = (label, en, gkey, a, b, better) => Object.assign(window.Quote.make({
            kind: 'compare', sep: '→', label: pre + label, en, gkey, asOf: 'none', better, pre,
            values: [{ tag: '全季', value: a }, { tag, value: b }] }), { id: uid(), subject: '灰狼全隊' });
        const parts = [mk('每場回合數', `${r.t} Poss/G`, 'POSS', f1(r.sPg), f1(r.pg), null),
            mk(def ? '每回合失分' : '每回合得分', `${r.t} PPP`, 'PPP', f2(r.sPpp), f2(r.ppp), def ? 'low' : 'high')];
        return { kind: 'compare', subject: '灰狼全隊', context: parts[0].context, sep: '→', parts };
    };

    window.PtPeriod = { MIN_POSS, sum, rowsOf, missNote, rowQuote };

    const signed = (v) => (typeof v !== 'number' ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(2)}`);

    // label：畫面上的期間短名（近 5 場）；cite：引用用的寫法；rec：{ w, l }（全勝、全敗時不寫，免得和「勝場」重複）；stats：全季快照
    window.PlaytypePeriodSection = ({ blocks, dates, stats, side, label, cite, rec, onOpen }) => {
        const UI = window.UI, def = side === 'defensive';
        const s = sum(blocks, dates), rows = rowsOf(s, stats, side), note = missNote(s);
        const tag = `${cite || label}（${s.got} 場）`;
        const th = 'px-1 sm:px-2 py-2 text-[12px] font-normal text-slate-400 whitespace-nowrap';
        const td = 'px-1 sm:px-2 text-right font-mono tabular-nums whitespace-nowrap';
        const bar = (v) => `${Math.min(100, Math.max(0, v || 0) / 40 * 100)}%`;
        return (
            <UI.Section title="全隊" en="Synergy Playtype" accent={def ? 'red' : 'green'}
                sub={`${label}（${s.n} 場${rec && rec.w && rec.l ? ` · ${rec.w} 勝 ${rec.l} 敗` : ''}）· 差＝期間減全季${def ? '，每回合失分越低越好' : ''} · 不到 ${MIN_POSS} 回合的變淡、不判好壞`}>
                {note && <div className="mb-3"><UI.Note tone="warn">{note}</UI.Note></div>}
                {rows.length > 0 && (<>
                    <table className="w-full border-collapse text-[13px]">
                        <caption className="sr-only">全隊 Playtype（{def ? '防守端' : '進攻端'}，{label}）</caption>
                        <thead><tr className="border-b border-white/15">
                            <th scope="col" className={`${th} text-left`}>類型</th>
                            <th scope="col" className={`${th} hidden text-right sm:table-cell`}>使用率（刻度＝全季）</th>
                            <th scope="col" className={`${th} text-right`}><span className="sm:hidden">回合/場</span><span className="hidden sm:inline">每場回合數</span></th>
                            <th scope="col" className={`${th} text-right`}>{def ? '每回合失分' : '每回合得分'}</th>
                            <th scope="col" className={`${th} text-right`}>差</th>
                            <th scope="col" className={`${th} text-right`}>全季</th>
                        </tr></thead>
                        <tbody>{rows.map(r => (
                            <tr key={r.t} className={`border-b border-white/[0.06] ${r.few ? 'text-slate-400' : 'text-slate-200'}`}>
                                <th scope="row" className="px-1 py-1.5 text-left font-normal sm:px-2">
                                    <button type="button" onClick={() => onOpen({ type: 'playtype', id: r.t })} title="看當季走勢"
                                        className="group inline-flex min-h-[24px] flex-col items-start text-left">
                                        <span className={`whitespace-nowrap text-[14px] font-medium group-hover:text-[#12A150] ${r.few ? '' : 'text-slate-100'}`}>{window.ptName(r.t)}</span>
                                        <span className="hidden font-mono text-[10px] text-slate-500 sm:block">{r.t}</span>
                                        <span className="font-mono text-[11px] text-slate-500 sm:hidden">{f1(r.freq)}%</span>
                                    </button>
                                </th>
                                <td className={`${td} hidden sm:table-cell`}>
                                    <span className="inline-flex items-center gap-2" title={r.sFreq != null ? `全季 ${f1(r.sFreq)}%` : undefined}>
                                        <span className="relative h-[7px] w-[110px] bg-white/[0.06]" aria-hidden="true">
                                            <i className={`absolute inset-y-0 left-0 block ${def ? 'bg-[#236192]' : 'bg-[#12A150]'}`} style={{ width: bar(r.freq) }}></i>
                                            {r.sFreq != null && <u className="absolute -inset-y-1 block w-0.5 bg-[#C4CED2]" style={{ left: bar(r.sFreq) }}></u>}
                                        </span>
                                        <span className="w-11">{f1(r.freq)}%</span>
                                    </span>
                                </td>
                                <td className={td}>{f1(r.pg)}<span className="ml-1.5 hidden text-[11px] text-slate-500 sm:inline">全季 {f1(r.sPg)}</span></td>
                                <td className={`${td} text-[15px]`}>
                                    {f2(r.ppp)}
                                    {/* 逐列「?」只在桌面 */}
                                    <span className="hidden sm:inline-flex"><UI.Info k="PPP" align="right" quote={r.sPpp == null ? undefined : () => rowQuote(r, side, tag)}
                                        cite={r.sPpp == null ? undefined : () => window.Quote.render([rowQuote(r, side, tag)], { ...window.Quote.opts(), header: 'none', asOfNote: false, source: false })} /></span>
                                </td>
                                <td className={`${td} ${r.good ? 'text-[#12A150]' : r.bad ? 'text-[#EF4444]' : 'text-slate-500'}`}>{signed(r.diff)}</td>
                                <td className={`${td} text-slate-300`}>{f2(r.sPpp)}{r.rank && <span className="block text-[11px] text-slate-500 sm:ml-1.5 sm:inline">第{r.rank.rank}</span>}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                    <p className="mt-2 text-[12px] leading-relaxed text-slate-400">
                        「全季」欄是每回合{def ? '失' : '得'}分與聯盟名次，名次只有整季的。{def && '使用率以這幾類合計為分母（防守端沒有空切、其他的資料），和整季表格的官方使用率不同。'}
                    </p>
                </>)}
            </UI.Section>
        );
    };
})();
