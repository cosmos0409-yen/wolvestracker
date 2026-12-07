// 投籃熱圖元件：讀取 wolves_shotcharts/{playerId}_{season}_{type}，SVG 畫球場線 + Canvas 畫出手點／熱區（避免數千顆 SVG DOM 節點卡頓）
// 座標系：NBA 官方 shotchartdetail（單位 0.1 呎，籃框在原點），SVG/Canvas y 軸取負值翻轉
// teamMode=true 時讀 wolves_shotcharts/TEAM_{season}_{type}（全隊出手）
const ShotChart = ({ playerId, playerName, teamMode = false, externalShots, periodLabel }) => {
    const { useState, useEffect, useMemo, useRef } = React;
    const [loadedShots, setLoadedShots] = useState(null);   // null=載入中, []=無資料
    const [filter, setFilter] = useState('all'); // 'all' | 'made' | 'missed'
    const [userMode, setUserMode] = useState(null); // null=自動（全隊大量出手預設熱區，其餘預設點圖）, 'dots' | 'heat'
    const [tip, setTip] = useState(null);
    const chartRef = useRef(null);   // 匯出配圖用；hook 須在下方提早 return 之前
    const canvasRef = useRef(null);
    // externalShots 提供時（ShootingTab 傳入已篩選出手），直接用它、不自行載入
    const useExternal = externalShots !== undefined;
    const shots = useExternal ? externalShots : loadedShots;

    const season = window.CURRENT_SEASON;
    const idPart = teamMode ? 'TEAM' : playerId;
    // 依目前賽季階段選 doc；季後賽讀不到時退回例行賽
    const phase = window.getSeasonPhase ? window.getSeasonPhase() : { type: 'regular' };
    const preferredTypes = phase.type === 'playoffs' ? ['playoffs', 'regular'] : ['regular'];

    useEffect(() => {
        if (useExternal) return; // 外部提供出手，不載入
        if ((!playerId && !teamMode) || !window.db || !window.firebaseModules) return;
        let cancelled = false;
        setLoadedShots(null);
        (async () => {
            const cache = (window.__shotchartCache = window.__shotchartCache || {});
            const { doc: docFn, getDoc } = window.firebaseModules;
            for (const typeKey of preferredTypes) {
                const docId = `${idPart}_${season}_${typeKey}`;
                if (cache[docId] !== undefined) {
                    if (cache[docId] && !cancelled) { setLoadedShots(cache[docId]); return; }
                    continue; // 快取記錄此 doc 不存在，試下一個
                }
                try {
                    const snap = await getDoc(docFn(window.db, 'wolves_shotcharts', docId));
                    cache[docId] = snap.exists() ? (snap.data().shots || []) : null;
                    if (cache[docId] && !cancelled) { setLoadedShots(cache[docId]); return; }
                } catch (e) {
                    console.error('shotchart fetch fail', docId, e);
                }
            }
            if (!cancelled) setLoadedShots([]);
        })();
        return () => { cancelled = true; };
    }, [playerId, season, teamMode, useExternal]);

    const total = shots ? shots.length : 0;
    const made = useMemo(() => (shots ? shots.filter(s => s.made === 1).length : 0), [shots]);
    const fgPctNum = total > 0 ? (made / total) * 100 : 0;
    const fgPct = total > 0 ? fgPctNum.toFixed(1) : '-';
    const canHeat = total >= 40;
    const mode = canHeat ? (userMode || (teamMode && total > 600 ? 'heat' : 'dots')) : 'dots';

    const visible = useMemo(() => (shots ? shots.filter(s =>
        filter === 'all' || (filter === 'made' ? s.made === 1 : s.made !== 1)
    ) : []), [shots, filter]);

    // 熱區格點：2.4 呎（24 單位）六角形分箱，顏色對照整組平均命中率（紅冷／銀平／綠熱）、大小依出手量
    const STEP = 24;
    const heatBins = useMemo(() => {
        if (mode !== 'heat' || !shots || !shots.length) return [];
        const map = new Map();
        for (let i = 0; i < shots.length; i++) {
            const s = shots[i];
            if (typeof s.x !== 'number' || typeof s.y !== 'number') continue;
            const gx = Math.round(s.x / STEP) * STEP;
            const gy = Math.round(s.y / STEP) * STEP;
            const k = `${gx},${gy}`;
            let b = map.get(k);
            if (!b) { b = { gx, gy, m: 0, n: 0 }; map.set(k, b); }
            b.n++;
            if (s.made === 1) b.m++;
        }
        const minN = total >= 1000 ? 4 : total >= 200 ? 2 : 1;
        const bins = [];
        let maxN = 1;
        map.forEach(b => { if (b.n >= minN) { bins.push(b); if (b.n > maxN) maxN = b.n; } });
        bins.forEach(b => {
            b.pct = (b.m / b.n) * 100;
            b.r = Math.min(STEP * 0.48, 3.8 + Math.sqrt(b.n / maxN) * (STEP * 0.42));
        });
        return bins;
    }, [shots, mode, total]);

    const UI = window.UI;
    const MADE = '#12A150', MISS = '#EF4444';

    // Canvas 繪製出手點或熱區（零 SVG DOM 負擔；支援高 DPI 與匯出 PNG）
    useEffect(() => {
        const cv = canvasRef.current;
        if (!cv || !shots || !shots.length) return;
        const W = 500, H = 522;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        if (cv.width !== W * dpr || cv.height !== H * dpr) {
            cv.width = W * dpr;
            cv.height = H * dpr;
        }
        const ctx = cv.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);

        if (mode === 'heat') {
            for (let i = 0; i < heatBins.length; i++) {
                const b = heatBins[i];
                const sx = b.gx + 250, sy = 470 - b.gy;
                const score = Math.max(0, Math.min(100, 50 + ((b.pct - fgPctNum) / 18) * 50));
                ctx.beginPath();
                for (let k = 0; k < 6; k++) {
                    const ang = (Math.PI / 3) * k - Math.PI / 6;
                    const hx = sx + b.r * Math.cos(ang), hy = sy + b.r * Math.sin(ang);
                    if (k === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
                }
                ctx.closePath();
                ctx.globalAlpha = 0.82;
                ctx.fillStyle = UI.pctColor(score);
                ctx.fill();
                ctx.globalAlpha = 0.35;
                ctx.strokeStyle = '#0A1626';
                ctx.lineWidth = 1;
                ctx.stroke();
            }
            ctx.globalAlpha = 1;
            return;
        }

        const r = teamMode ? 2.4 : 4.2;
        // 未中先畫（空心紅環）
        ctx.strokeStyle = MISS;
        ctx.lineWidth = teamMode ? 1 : 1.6;
        ctx.globalAlpha = teamMode ? 0.35 : 0.6;
        for (let i = 0; i < visible.length; i++) {
            const s = visible[i];
            if (s.made === 1) continue;
            ctx.beginPath();
            ctx.arc(s.x + 250, 470 - s.y, r, 0, Math.PI * 2);
            ctx.stroke();
        }
        // 命中後畫（實心綠點，壓在上面）
        ctx.fillStyle = MADE;
        ctx.globalAlpha = teamMode ? 0.5 : 0.8;
        for (let i = 0; i < visible.length; i++) {
            const s = visible[i];
            if (s.made !== 1) continue;
            ctx.beginPath();
            ctx.arc(s.x + 250, 470 - s.y, r, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    }, [shots, visible, heatBins, mode, teamMode, fgPctNum]);

    const onMove = (e) => {
        const cv = canvasRef.current;
        if (!cv || !shots || !shots.length) return;
        const rect = cv.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const cx = ((e.clientX - rect.left) / rect.width) * 500 - 250;
        const cy = -(((e.clientY - rect.top) / rect.height) * 522 - 470);
        if (mode === 'heat') {
            let best = null, bestD = (STEP * 0.58) ** 2;
            for (let i = 0; i < heatBins.length; i++) {
                const b = heatBins[i];
                const d2 = (b.gx - cx) ** 2 + (b.gy - cy) ** 2;
                if (d2 < bestD) { bestD = d2; best = b; }
            }
            if (!best) { setTip(null); return; }
            const diff = best.pct - fgPctNum;
            setTip(`${best.m}/${best.n}（${best.pct.toFixed(1)}%，${diff >= 0 ? '+' : ''}${diff.toFixed(1)}% vs 平均）· 佔 ${(100 * best.n / total).toFixed(1)}%`);
            return;
        }
        let best = null, bestD = 100; // 10 單位內（約 1 呎）
        for (let i = visible.length - 1; i >= 0; i--) {
            const s = visible[i];
            const d2 = (s.x - cx) ** 2 + (s.y - cy) ** 2;
            if (d2 < bestD) { bestD = d2; best = s; }
        }
        if (!best) { setTip(null); return; }
        const parts = [best.made === 1 ? '命中' : '未中'];
        if (typeof best.dist === 'number') parts.push(`${best.dist} 呎`);
        if (best.action) parts.push(best.action);
        if (best.gdate) parts.push(best.gdate);
        setTip(parts.join(' · '));
    };

    if (!playerId && !teamMode) return null;

    // 球場線：淡月光銀，先畫（壓在出手點下面），點才看得清楚
    const lineStyle = { stroke: 'rgba(196, 206, 210, 0.28)', strokeWidth: 2, fill: 'none' };

    return (
        <UI.Section title="投籃分布" en="Shot Chart" accent="green"
            sub={mode === 'heat'
                ? `${periodLabel ? periodLabel + ' · ' : ''}六角大小＝出手量，綠＝高於平均命中率（${fgPct}%）、紅＝低於平均 · 滑鼠移上可看區域數據`
                : `${periodLabel ? periodLabel + ' · ' : ''}實心綠點＝命中，空心紅環＝未中 · 逐球座標賽後隔天更新`}
            right={<>
                {total > 0 && <span className="font-mono text-[12px] tabular-nums text-slate-400">{made}/{total}（{fgPct}%）</span>}
                {total > 0 && <UI.ExportMenu title={`投籃分布（${periodLabel || '全季'}，${mode === 'heat' ? `熱區 ${made}/${total}，${fgPct}%` : filter === 'made' ? '只看命中' : filter === 'missed' ? '只看未中' : `${made}/${total}，${fgPct}%`}）`} getNode={() => chartRef.current} />}
                {canHeat && (
                    <UI.Seg ariaLabel="圖表模式" size="sm" value={mode} onChange={(m) => { setUserMode(m); setTip(null); }}
                        options={[{ value: 'heat', label: '熱區' }, { value: 'dots', label: '點圖' }]} />
                )}
                {mode === 'dots' && (
                    <UI.Seg ariaLabel="顯示出手" size="sm" value={filter} onChange={setFilter}
                        options={[{ value: 'all', label: '全部' }, { value: 'made', label: '命中' }, { value: 'missed', label: '未中' }]} />
                )}
            </>}>
            {shots === null && (
                <div className="py-16 text-center text-sm text-slate-500 animate-pulse">載入投籃資料中…</div>
            )}
            {shots !== null && total === 0 && (
                <UI.Note>{playerName} 尚無投籃座標資料（賽後隔天更新）</UI.Note>
            )}
            {shots !== null && total > 0 && (
                <div ref={chartRef} className="flex flex-col items-center">
                    <div className="relative w-full max-w-[520px]">
                        <svg viewBox="-250 -470 500 522" className="block w-full" role="img" aria-label={`${playerName} 投籃分布：${made} 命中 / ${total} 出手`}>
                            <rect x="-250" y="-470" width="500" height="517.5" fill="rgba(255, 255, 255, 0.015)" />
                            {/* 球場線（NBA 半場，單位 0.1 呎） */}
                            <rect x="-250" y="-470" width="500" height="517.5" {...lineStyle} />
                            <rect x="-80" y="-142.5" width="160" height="190" {...lineStyle} />
                            <circle cx="0" cy="-142.5" r="60" {...lineStyle} />
                            <path d="M -40 0 A 40 40 0 0 1 40 0" {...lineStyle} />
                            <line x1="-30" y1="12.5" x2="30" y2="12.5" stroke="rgba(196, 206, 210, 0.45)" strokeWidth="3" />
                            <circle cx="0" cy="0" r="7.5" stroke="rgba(196, 206, 210, 0.45)" strokeWidth="2.5" fill="none" />
                            <line x1="-220" y1="47.5" x2="-220" y2="-89.5" {...lineStyle} />
                            <line x1="220" y1="47.5" x2="220" y2="-89.5" {...lineStyle} />
                            <path d="M -220 -89.5 A 237.5 237.5 0 0 1 220 -89.5" {...lineStyle} />
                        </svg>
                        <canvas ref={canvasRef} onMouseMove={onMove} onMouseLeave={() => setTip(null)}
                            className="absolute inset-0 h-full w-full cursor-crosshair" />
                    </div>
                    <div className="mt-2 min-h-[20px] font-mono text-[11px] tabular-nums text-slate-300">
                        {tip || '\u00A0'}
                    </div>
                    {mode === 'heat' ? (
                        <div className="mt-1 flex items-center gap-4 text-[12px] text-slate-400">
                            <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full bg-[#EF4444]"></span>低於平均</span>
                            <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full bg-[#C4CED2]"></span>平均（{fgPct}%）</span>
                            <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full bg-[#12A150]"></span>高於平均</span>
                        </div>
                    ) : (
                        <div className="mt-1 flex gap-5 text-[12px] text-slate-400">
                            <span className="flex items-center gap-1.5"><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill={MADE} /></svg>命中</span>
                            <span className="flex items-center gap-1.5"><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3.5" fill="none" stroke={MISS} strokeWidth="1.5" /></svg>未中</span>
                        </div>
                    )}
                </div>
            )}
        </UI.Section>
    );
};

window.ShotChart = ShotChart;
