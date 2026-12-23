// 防守熱圖：半場 5 區依「對手命中率 − 該區聯盟平均」上色，旁邊（手機在下面）一張小表列平均、差、名次
// 綠 = 守得比平均好、紅 = 較差（用偏差而非絕對命中率，否則合理衝撞區永遠最紅、失去防守意義）
// 座標系同 ShotChart（0.1 呎，籃框在原點，y 取負向上）
// leagueAvg：快照的 leagueAvg.defense（後端 opp_zone_league_avg，2026-12-23 起的當季快照才有）；沒有 → 退回寫死的參考值並在畫面寫明
// periodNote：期間篩選時的期間說明（「近 10 場（10 場）」）；defense 換成逐場還原的對手分區命中（App 的 defPeriod），此時不列名次（名次是整季的）
window.DefZones = (() => {
    const ZONES = [['RA', '合理衝撞區'], ['PAINT', '禁區（非 RA）'], ['MID', '中距離'], ['C3', '底角三分'], ['AB3', '非底角三分']];
    const ZONE_REF = { RA: 63, PAINT: 42, MID: 41, C3: 39, AB3: 36 };   // 沒有存聯盟平均的快照（歷史賽季、2026-12-23 以前）用
    // → { real, rows: { 區: { name, pct, avg, diff（一位小數）, level } } }；level：-2 明顯較好 … 2 明顯較差（±1、±3 分界），缺資料 null
    const compare = (defense, leagueAvg) => {
        const key = (z) => `${z}_OPP_FG_PCT`;
        const real = !!leagueAvg && ZONES.every(([z]) => typeof leagueAvg[key(z)] === 'number');
        const rows = Object.fromEntries(ZONES.map(([z, name]) => {
            const v = (defense || {})[key(z)], pct = typeof v === 'number' ? v : null, avg = real ? leagueAvg[key(z)] : ZONE_REF[z];
            const diff = pct == null ? null : Math.round((pct - avg) * 10) / 10;
            return [z, { name, pct, avg, diff, level: diff == null ? null : diff <= -3 ? -2 : diff <= -1 ? -1 : diff < 1 ? 0 : diff < 3 ? 1 : 2 }];
        }));
        return { real, rows };
    };
    return { ZONES, ZONE_REF, compare };
})();

const DefenseHeatmap = ({ defense, periodNote = null, leagueAvg = null }) => {
    const { real, rows } = window.DefZones.compare(defense, leagueAvg);

    // 偏差 → 顏色（+ = 對手投更準 = 守得差 = 紅；− = 守得好 = 綠；±1 內視為約略均值＝銀灰）。
    // 必須是「不透明」的最終色：各區色塊由外而內疊畫，若用半透明，內層會混到外層顏色，
    // 顏色就不再只代表該區本身（例：紅色禁區被綠色外圈混成咖啡色）
    const blend = (hex, a) => {   // 把 hex 以透明度 a 疊在底色 #0A1626 上，回傳不透明 rgb
        const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), bg = [10, 22, 38];
        const m = c.map((v, i) => Math.round(bg[i] + (v - bg[i]) * a));
        return `rgb(${m[0]}, ${m[1]}, ${m[2]})`;
    };
    const FILL = { '-2': blend('#12A150', 0.6), '-1': blend('#12A150', 0.28), 0: blend('#C4CED2', 0.12), 1: blend('#EF4444', 0.28), 2: blend('#EF4444', 0.6) };
    const fill = (z) => ({ fill: rows[z].level == null ? '#0A1626' : FILL[rows[z].level] });
    const lineStyle = { stroke: 'rgba(196, 206, 210, 0.3)', strokeWidth: 2, fill: 'none' };
    const pctLabel = (z) => (rows[z].pct == null ? '-' : `${window.fix1(rows[z].pct)}%`);

    // 標籤：對手命中率 + 中文區名（zoneKey 對應 DefZones.ZONES）
    const Label = ({ x, y, name, zoneKey }) => (
        <g>
            <text x={x} y={y} textAnchor="middle" fill="#F8FAFC" fontSize="17" fontWeight="600" fontFamily="'Barlow Condensed', sans-serif">{pctLabel(zoneKey)}</text>
            <text x={x} y={y + 15} textAnchor="middle" fill="#C4CED2" fontSize="11">{name}</text>
        </g>
    );

    // 名次只給整季快照（篩選期間時不列，也不把整季名次放在期間數字旁邊）
    const ranked = Object.fromEntries(window.DefZones.ZONES.map(([z]) => [z, periodNote ? null : window.leagueRank('defense', `${z}_OPP_FG_PCT`)]));
    const showRank = Object.values(ranked).some(Boolean);
    const heads = ['區域', '對手', real ? '聯盟平均' : '參考基準', '差', ...(showRank ? ['名次'] : [])];
    const cell = 'whitespace-nowrap px-1.5 text-right font-mono tabular-nums';

    return (
        <window.UI.Section title="防守熱圖" en="Opponent FG% by Zone" accent="red"
            sub={`${periodNote ? `${periodNote} · ` : ''}數字為對手在各區的命中率；顏色為與${real ? '本季聯盟平均' : '參考基準'}的差（綠＝守得較好、紅＝較差、銀＝±1 以內）`}>
            <div className="flex flex-wrap items-center justify-center gap-x-12 gap-y-4">
                <svg viewBox="-285 -470 570 522" className="w-full max-w-[560px]" role="img" aria-label="防守熱圖：對手分區命中率">
                    {/* 分區色塊（由外而內疊，內層蓋外層） */}
                    <rect x="-250" y="-470" width="500" height="517.5" {...fill('AB3')} />
                    <path d="M -220 47.5 L -220 -89.5 A 237.5 237.5 0 0 1 220 -89.5 L 220 47.5 Z" {...fill('MID')} />
                    <rect x="-250" y="-89.5" width="30" height="137" {...fill('C3')} />
                    <rect x="220" y="-89.5" width="30" height="137" {...fill('C3')} />
                    <rect x="-80" y="-142.5" width="160" height="190" {...fill('PAINT')} />
                    <path d="M -60 0 A 60 60 0 0 1 60 0 L 60 47.5 L -60 47.5 Z" {...fill('RA')} />
                    <path d="M -60 47.5 L -60 0 A 60 60 0 0 1 60 0 L 60 47.5" {...lineStyle} />

                    {/* 球場線 */}
                    <rect x="-250" y="-470" width="500" height="517.5" {...lineStyle} />
                    <rect x="-80" y="-142.5" width="160" height="190" {...lineStyle} />
                    <circle cx="0" cy="-142.5" r="60" {...lineStyle} />
                    <line x1="-30" y1="12.5" x2="30" y2="12.5" stroke="rgba(196, 206, 210, 0.45)" strokeWidth="3" />
                    <circle cx="0" cy="0" r="7.5" stroke="rgba(196, 206, 210, 0.45)" strokeWidth="2.5" fill="none" />
                    <line x1="-220" y1="47.5" x2="-220" y2="-89.5" {...lineStyle} />
                    <line x1="220" y1="47.5" x2="220" y2="-89.5" {...lineStyle} />
                    <path d="M -220 -89.5 A 237.5 237.5 0 0 1 220 -89.5" {...lineStyle} />

                    {/* 標籤 */}
                    <Label x={0} y={-8} name="合理衝撞區" zoneKey="RA" />
                    <Label x={0} y={-95} name="禁區(非RA)" zoneKey="PAINT" />
                    <Label x={0} y={-215} name="中距離" zoneKey="MID" />
                    <Label x={0} y={-370} name="非底角三分" zoneKey="AB3" />
                    <Label x={-235} y={-15} name="底角" zoneKey="C3" />
                </svg>
                <div className="w-full max-w-[400px]">
                    <table className="w-full border-collapse text-[13px]">
                        <caption className="sr-only">對手分區命中率與{real ? '聯盟平均' : '參考基準'}的比較</caption>
                        <thead><tr className="border-b border-white/15 text-[12px] text-slate-400">
                            {heads.map((t, i) => <th key={t} scope="col" className={`whitespace-nowrap px-1.5 py-2 font-normal ${i ? 'text-right' : 'text-left'}`}>{t}</th>)}
                        </tr></thead>
                        <tbody>{window.DefZones.ZONES.map(([z, name]) => {
                            const o = rows[z], rk = ranked[z];
                            return (
                                <tr key={z} className="border-b border-white/[0.06]">
                                    <th scope="row" className="whitespace-nowrap px-1.5 py-2.5 text-left font-normal text-slate-100">{name}</th>
                                    <td className={`${cell} text-slate-50`}>{pctLabel(z)}</td>
                                    <td className={`${cell} text-slate-300`}>{window.fix1(o.avg)}%</td>
                                    <td className={`${cell} ${!o.level ? 'text-slate-400' : o.level < 0 ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>{o.diff == null ? '—' : window.fixSigned(o.diff)}</td>
                                    {showRank && <td className={`${cell} text-slate-300`}>{rk ? `第${rk.rank}` : '—'}</td>}
                                </tr>
                            );
                        })}</tbody>
                    </table>
                    <p className="mt-2 text-[12px] leading-relaxed text-slate-400">
                        {real ? `聯盟平均＝${leagueAvg._n || window.LEAGUE_TEAMS} 隊依出手數加權${periodNote ? '（整季）' : ''}。` : '這份資料沒有存聯盟平均，基準是固定的參考值，不是該季實際平均。'}
                        {showRank && '名次 1＝守得最好。'}
                    </p>
                </div>
            </div>
        </window.UI.Section>
    );
};

window.DefenseHeatmap = DefenseHeatmap;
