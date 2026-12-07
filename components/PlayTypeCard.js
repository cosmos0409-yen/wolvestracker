// PlayType 卡片元件：PPP 大字 + 百分位色階條（Synergy PERCENTILE）+ FG% / 使用率 / 每場回合數
// 漲跌比對前一份快照；防守面 PPP 與 FG% 越低越好（betterIsLarger=false），百分位一律越高越好
const PlayTypeCard = ({ type, current, prev, onClick, side, teamRank = false }) => {
    if (!current) return null;
    const UI = window.UI;
    const isDefensive = side === 'defensive';
    const num = (v) => (typeof v === 'number' ? v : null);
    // NBA 在部分快照（例：2025-26 球員季後賽 06-15）的 POSS_PCT 全回 0。有回合卻 0% 不可能是真值，
    // 視為「未提供」顯示「—」。不自行用 possTotal 推算：NBA 不列低回合類型，總和偏少、推算值會失真
    const freqMissing = current.freq === 0 && (current.possTotal > 0 || current.poss > 0);
    const freq = freqMissing ? null : num(current.freq);
    const ppp = num(current.ppp), fgPct = num(current.fgPct), poss = num(current.poss), pr = num(current.percentile);
    const rank = teamRank ? window.ptRank(pr) : null;
    const open = () => onClick({ type: 'playtype', id: type });
    const onKey = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    return (
        <div role="button" tabIndex={0} onClick={open} onKeyDown={onKey}
            className="group p-4 border border-white/[0.08] bg-white/[0.02] hover:border-white/20 hover:bg-white/[0.04] transition-colors cursor-pointer min-w-0">
            <div className="flex items-start justify-between gap-2">
                <h3 className="flex min-w-0 items-baseline gap-1.5" title={type}>
                    <span className="text-[14px] font-medium text-slate-200 whitespace-nowrap">{window.ptName(type)}</span>
                    <span className="font-mono text-[10px] text-slate-500 truncate">{type}</span>
                </h3>
                <span className="flex shrink-0 items-center gap-1" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                    <UI.Info k={`PT_${type}`} align="right"
                        quote={ppp != null ? () => window.Quote.make({
                            label: isDefensive ? `防守${window.ptName(type)}每回合失分` : `${window.ptName(type)}每回合得分`,
                            en: `${type} PPP`, gkey: 'PPP', values: [{ value: ppp.toFixed(2) }],
                            rank, pr, better: isDefensive ? 'low' : 'high', asOf: 'snap' }) : undefined}
                        cite={() => UI.citeLine({ label: `${type} Playtype（${isDefensive ? '防守' : '進攻'}）`, gkey: 'PPP',
                            value: `PPP ${ppp != null ? ppp.toFixed(2) : '—'}、聯盟百分位 ${pr != null ? pr.toFixed(1) : '—'}${rank ? `（聯盟第${rank.rank}）` : ''}、使用率 ${freq != null ? freq.toFixed(1) + '%' : '未提供'}、每場回合數 ${poss != null ? poss.toFixed(1) : '—'}` })} />
                    <span className="hidden sm:inline font-mono text-[10px] text-slate-500 group-hover:text-[#12A150] transition-colors">走勢 →</span>
                </span>
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
                <span className="font-display text-[34px] font-semibold leading-none tabular-nums text-slate-50">{ppp != null ? ppp.toFixed(2) : '—'}</span>
                <span className="font-mono text-[10px] text-slate-500">PPP</span>
                <span className="ml-auto"><UI.Delta value={ppp} prevValue={prev?.ppp} betterIsLarger={!isDefensive} digits={2} /></span>
            </div>
            <UI.PctBar value={pr} label={rank ? `PR · 第${rank.rank}` : 'PR'} />
            <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.08] pt-2.5">
                <div className="min-w-0">
                    <dt className="font-mono text-[10px] text-slate-500">FG%</dt>
                    <dd className="flex items-baseline gap-1 font-mono text-[12px] tabular-nums text-slate-200">
                        {fgPct != null ? fgPct.toFixed(1) + '%' : '—'}
                    </dd>
                    <UI.Delta value={fgPct} prevValue={prev?.fgPct} unit="%" betterIsLarger={!isDefensive} />
                </div>
                <div className="min-w-0">
                    <dt className="font-mono text-[10px] text-slate-500" title="此類型佔全部回合的比例">Freq</dt>
                    <dd className={`font-mono text-[12px] tabular-nums ${freq != null ? 'text-slate-200' : 'text-slate-600'}`}
                        title={freqMissing ? 'NBA 未提供此快照的使用率（POSS_PCT 回傳 0）' : undefined}>{freq != null ? freq.toFixed(1) + '%' : '—'}</dd>
                </div>
                <div className="min-w-0">
                    <dt className="font-mono text-[10px] text-slate-500" title="每場回合數">Poss/G</dt>
                    <dd className="font-mono text-[12px] tabular-nums text-slate-200">{poss != null ? poss.toFixed(1) : '—'}</dd>
                </div>
            </dl>
        </div>
    );
};

window.PlayTypeCard = PlayTypeCard;
