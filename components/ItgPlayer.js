// 引力／勝負影響值／出手難度（NBA Inside the Game，2026-12-19 起）畫面：版型見 _mockup/itg-player.html（使用者核可；出手難度用「新版」）
//   window.AdvancedTracking：球員總覽「進階追蹤」（引力＋勝負影響值）
//   window.ShotDifficulty：球員投籃章節「出手難度」（一句話結論、預期 vs 實際、出手有多難、防守有多緊）
//   window.ItgTeamRanking：全隊總覽「灰狼進階追蹤排行」
// 資料：每日球員快照的 gravity／leverage／shotq（以名字為 key；歷史快照經 normalizeHistoryPlayer 也是名字 key，但沒有名次），
//   聯盟中位數來自 ITG 小文件的 shotqLeague（window.loadItgLite）。名次＝window.leagueRank（只有當季快照）
// 用語：勝負影響值照 NBA 網頁 ×10 顯示（API 值是勝率變化，0.1＝10 個百分點）；出手難度名次「第 1」＝最難，灰字不分好壞
(function () {
    const { useState, useEffect } = React;
    const UI = window.UI;
    const isNum = (v) => typeof v === 'number' && isFinite(v);
    const sg = (v, d = 1) => (isNum(v) ? (v > 0 ? '+' : '') + v.toFixed(d) : '—');
    const pct = (v) => (isNum(v) ? (v * 100).toFixed(1) : '—');
    // 歷史快照會替每個人塞 playerId 等欄位：要看真的數值欄才算有資料
    const has = (o, k) => !!o && isNum(o[k]);
    const rankOf = (cat, key) => window.leagueRank ? window.leagueRank(cat, key) : null;
    const RankTxt = ({ r, neutral, word = '聯盟第' }) => (r ? (
        <span className="font-mono text-[12px] tabular-nums">
            <span className={!neutral && r.top ? 'text-[#12A150]' : 'text-slate-400'}>{word} {r.rank}</span>
            {r.n ? <span className="text-slate-500"> / {r.n}</span> : null}
        </span>
    ) : null);
    const NotQualified = ({ name, what, extra }) => (
        <p className="border-l-2 border-white/15 py-1 pl-2.5 text-[12.5px] leading-relaxed text-slate-400">
            {name}{extra}，<b className="font-medium text-slate-200">未達 NBA 的{what}門檻</b>，NBA 沒有公布他的數字。
        </p>
    );
    // 以 0 為中線的橫條（往右＝正、往左＝負）
    const DivRows = ({ rows, scale }) => (
        <div className="mt-3">
            {rows.map(r => {
                const w = Math.min(Math.abs(r.v || 0), scale) / scale * 50;
                return (
                    <div key={r.l} className="grid grid-cols-[72px_1fr_50px_56px] items-center gap-2 border-b border-white/[0.05] py-[5px] text-[12.5px] sm:grid-cols-[86px_1fr_54px_64px] sm:gap-2.5">
                        <span className="whitespace-nowrap text-slate-300">{r.l}</span>
                        <span className="relative h-2.5 bg-white/[0.04]" aria-hidden="true">
                            <span className="absolute -top-[3px] -bottom-[3px] left-1/2 w-px bg-white/20"></span>
                            <span className="absolute inset-y-0" style={r.v >= 0 ? { left: '50%', width: `${w}%`, background: '#12A150' } : { right: '50%', width: `${w}%`, background: '#EF4444' }}></span>
                        </span>
                        <span className={`whitespace-nowrap text-right font-mono tabular-nums ${r.v >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg(r.v, r.d || 1)}</span>
                        <span className={`whitespace-nowrap text-right font-mono text-[11px] tabular-nums ${r.r && r.r.top ? 'text-[#12A150]' : 'text-slate-500'}`}>{r.r ? `第 ${r.r.rank}` : ''}</span>
                    </div>
                );
            })}
        </div>
    );
    const Blk = ({ title, en, children }) => (
        <div className="min-w-0 border border-white/[0.08] p-3">
            <h4 className="mb-2 flex items-baseline justify-between gap-2 whitespace-nowrap text-[14px] font-medium text-slate-100">{title}<span className="truncate font-mono text-[10.5px] font-normal text-slate-500">{en}</span></h4>
            {children}
        </div>
    );
    const Hero = ({ value, cls, rank, meta }) => (
        <div className="flex flex-wrap items-end gap-x-3.5 gap-y-1">
            <span className={`font-display text-[44px] font-semibold leading-[.95] tabular-nums ${cls}`}>{value}</span>
            <div className="pb-1">
                <div><RankTxt r={rank} /></div>
                <div className="text-[12px] leading-snug text-slate-400">{meta}</div>
            </div>
        </div>
    );

    // ── 總覽「進階追蹤」──
    const GRAV_SITS = [['ONBALLPERIMETER', '持球外線'], ['OFFBALLPERIMETER', '無球外線'], ['ONBALLINTERIOR', '持球禁區'], ['OFFBALLINTERIOR', '無球禁區']];
    const LEV_PARTS = [['SHOOTING', '投籃'], ['CREATION', '創造'], ['REBOUNDS', '籃板'], ['TURNOVERS', '失誤'], ['ONBALLDEF', '持球防守']];
    const AdvancedTracking = ({ gravity, leverage, name, gp, periodOn }) => {
        if (!gravity && !leverage) return null;
        const g = has(gravity, 'AVGGRAVITYSCORE') ? gravity : null;
        const L = has(leverage, 'FULL') ? leverage : null;
        const gpTxt = isNum(gp) ? `本季出賽 ${gp} 場` : '';
        const x10 = (v) => (isNum(v) ? v * 10 : null);
        const min = g && isNum(g.FRAMES) ? g.FRAMES / 600 : null;
        return (
            <UI.Locked on={periodOn}>
                <UI.Section jump="追蹤" title="進階追蹤" en="NBA Inside the Game" accent="green" sub="整季 · AWS 追蹤模型 · 名次在 NBA 公布的合格名單內排">
                    <div className="grid gap-4 lg:grid-cols-2">
                        <Blk title="引力" en="Gravity · 比預期多吸引的防守壓迫">
                            {g ? (<>
                                <Hero value={sg(g.AVGGRAVITYSCORE)} cls={g.AVGGRAVITYSCORE >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'} rank={rankOf('gravity', 'AVGGRAVITYSCORE')}
                                    meta={`0＝聯盟平均${min ? ` · 計算到 ${Math.round(min)} 分鐘（場均 ${(min / Math.max(1, g.GAMESPLAYED || 1)).toFixed(1)}）` : ''}`} />
                                <DivRows scale={25} rows={GRAV_SITS.map(([k, l]) => ({ l, v: g[`AVG${k}GRAVITYSCORE`], r: rankOf('gravity', `AVG${k}GRAVITYSCORE`) }))} />
                                <p className="mt-2.5 text-[12px] leading-relaxed text-slate-500">外線／禁區以距籃框 20 呎為界；只在 10 人都在前場時計算，搶籃板時不算。</p>
                            </>) : <NotQualified name={name} what="出賽" extra={gpTxt ? `（${gpTxt}）` : ''} />}
                        </Blk>
                        <Blk title="勝負影響值" en="Leverage · 場均，NBA 顯示 ×10">
                            {L ? (<>
                                <Hero value={sg(x10(L.FULL), 2)} cls={L.FULL >= 0 ? 'text-[#34D399]' : 'text-[#F87171]'} rank={rankOf('leverage', 'FULL')}
                                    meta={`1.0 ≈ 勝率 +10%${isNum(L.GAMESPLAYED) ? ` · ${L.GAMESPLAYED} 場` : ''}`} />
                                <UI.Ledger cols="grid-cols-2">
                                    <UI.StatCell label="進攻端" value={Number(x10(L.OFFENSE).toFixed(2))} signed minDp={2} rank={rankOf('leverage', 'OFFENSE')} />
                                    <UI.StatCell label="防守端" value={Number(x10(L.DEFENSE).toFixed(2))} signed minDp={2} rank={rankOf('leverage', 'DEFENSE')} />
                                </UI.Ledger>
                                <DivRows scale={3} rows={LEV_PARTS.map(([k, l]) => ({ l, v: x10(L[k]), d: 2, r: rankOf('leverage', k) }))} />
                                <p className="mt-2.5 text-[12px] leading-relaxed text-slate-500">每一球和「相反結果」比勝率變化（投進對比沒進被搶下籃板），功勞分給場上攻守雙方；細項加總約等於總值。</p>
                            </>) : <NotQualified name={name} what="出賽" extra={gpTxt ? `（${gpTxt}）` : ''} />}
                        </Blk>
                    </div>
                </UI.Section>
            </UI.Locked>
        );
    };

    // ── 投籃「出手難度」（新版）──
    const useItg = (season, type) => {
        const [st, setSt] = useState({ key: null, v: undefined });
        const key = `${season}_${type}`, tick = window.useRetryTick();
        useEffect(() => {
            let off = false;
            if (!season || !window.loadItgLite) return;
            window.loadItgLite(season, type).then(v => { if (!off) setSt({ key, v: v || null }); }).catch(() => { if (!off) setSt({ key, v: null }); });
            return () => { off = true; };
        }, [key, tick]);
        return st.key === key ? st.v : undefined;
    };
    const ShotDifficulty = ({ shotq, name, fga, gp, season, type, periodOn }) => {
        const doc = useItg(season, type);
        const LG = (doc && doc.shotqLeague) || null;
        const q = has(shotq, 'AVGSHOTQUALITY') ? shotq : null;
        const head = { title: '出手難度', en: 'Shot Difficulty · xFG%' };
        if (!q) {
            if (!shotq) return null;
            const att = isNum(fga) && isNum(gp) ? Math.round(fga * gp) : null;
            return (
                <UI.Locked on={periodOn}>
                    <UI.Section {...head} accent="blue" sub="整季 · NBA Inside the Game">
                        <NotQualified name={name} what="出手" extra={att != null ? `（本季出手約 ${att} 次）` : ''} />
                    </UI.Section>
                </UI.Locked>
            );
        }
        const med = (k) => (LG && LG[k] ? LG[k].med : null);
        const fg2 = q.FG2A ? q.FG2M / q.FG2A : null;
        const rows = [
            ['全部', q.AVGSHOTQUALITY, q.FGPCT, med('AVGSHOTQUALITY'), q.FGPCTABOVEEXPECTED],
            ['兩分', q.AVGSHOTQUALITY2PT, fg2, med('AVGSHOTQUALITY2PT'), isNum(fg2) && isNum(q.AVGSHOTQUALITY2PT) ? fg2 - q.AVGSHOTQUALITY2PT : null],
            ['三分', q.AVGSHOTQUALITY3PT, q.FG3PCT, med('AVGSHOTQUALITY3PT'), q.FG3PCTABOVEEXPECTED],
        ].filter(r => isNum(r[1]) && isNum(r[2]));
        const lo = 0.25, hi = 0.75, X = (v) => Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100));
        // 一句話結論（±1.5 個百分點內算差不多）
        const dd = med('AVGSHOTQUALITY') != null ? (q.AVGSHOTQUALITY - med('AVGSHOTQUALITY')) * 100 : null;
        const hardTxt = dd == null ? '' : dd <= -1.5 ? '比聯盟一般球員難投' : dd >= 1.5 ? '比聯盟一般球員好投' : '和聯盟一般球員差不多難';
        const make = (v) => !isNum(v) ? null : v * 100 >= 1.5 ? <span className="text-[#34D399]">比預期準 {(v * 100).toFixed(1)} 個百分點</span>
            : v * 100 <= -1.5 ? <span className="text-[#F87171]">比預期少進 {Math.abs(v * 100).toFixed(1)} 個百分點</span> : '和預期差不多';
        const r = rankOf('shotq', 'AVGSHOTQUALITY');
        const n = r && r.n;
        const pos = r && n > 1 ? (r.rank - 1) / (n - 1) * 100 : null;
        const zone = pos == null ? '' : pos <= 33 ? '偏難' : pos >= 67 ? '偏好投' : '中間';
        const inch = (v) => (isNum(v) ? (v / 12).toFixed(1) : '—');
        const cmp = (v, m, more, less, same, tol) => (!isNum(v) || !isNum(m) ? '' : Math.abs(v - m) < tol ? same : v > m ? more : less);
        const dist = q.AVGDEFENDERBALLDISTANCE, distM = med('AVGDEFENDERBALLDISTANCE');
        const ps = q.AVGDEFENDERPRESSURESCORE, psM = med('AVGDEFENDERPRESSURESCORE');
        const Rw = ({ l, v, sub }) => (
            <div className="grid grid-cols-[1fr_auto] gap-x-2.5 gap-y-0.5 border-t border-white/[0.05] py-2 text-[13px] first:border-t-0">
                <span className="text-slate-200">{l}</span><b className="whitespace-nowrap text-right font-mono font-medium text-slate-100">{v}</b>
                <span className="col-span-2 text-[11.5px] leading-snug text-slate-400">{sub}</span>
            </div>
        );
        return (
            <UI.Locked on={periodOn}>
                <UI.Section {...head} accent="blue" sub="整季 · NBA Inside the Game · 預期命中率＝聯盟平均球員投「同樣的球」（同樣距離、姿勢、防守者位置）會進幾成">
                    <p className="mb-3.5 border-l-[3px] border-[#12A150] py-1.5 pl-3 text-[15px] leading-relaxed text-slate-100">
                        {name} 的出手{hardTxt ? <b className="font-medium">{hardTxt}</b> : '的預期命中率'}（預期命中率 {pct(q.AVGSHOTQUALITY)}%{med('AVGSHOTQUALITY') != null ? `，聯盟中位數 ${pct(med('AVGSHOTQUALITY'))}%` : ''}）；
                        實際投 {pct(q.FGPCT)}%，{make(q.FGPCTABOVEEXPECTED)}。{isNum(q.FG3PCTABOVEEXPECTED) && <>三分{make(q.FG3PCTABOVEEXPECTED)}。</>}
                    </p>
                    <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
                        <div className="min-w-0 border border-white/[0.08] p-3">
                            <h4 className="flex items-baseline justify-between gap-2 whitespace-nowrap text-[13.5px] font-medium text-slate-100">預期 vs 實際命中率<span className="font-mono text-[10.5px] font-normal text-slate-500">xFG% → FG%</span></h4>
                            <div className="mt-1 mb-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[11.5px] text-slate-400">
                                <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><i className="inline-block h-[11px] w-[11px] rounded-full border-2 border-[#C4CED2]"></i>預期（一般球員投同樣的球）</span>
                                <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><i className="inline-block h-[11px] w-[11px] rounded-full bg-[#12A150]"></i>他實際投進</span>
                                {LG && <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><i className="inline-block h-3 w-0.5 bg-slate-500"></i>聯盟中位數的預期</span>}
                                <span className="whitespace-nowrap">右邊＝實際 − 預期（個百分點）</span>
                            </div>
                            <div className="grid grid-cols-[40px_1fr_86px] gap-2.5 font-mono text-[10px] text-slate-500"><span></span><div className="flex justify-between"><span>25%</span><span>50%</span><span>75%</span></div><span></span></div>
                            {rows.map(([l, e, a, m, d]) => {
                                const good = (d ?? a - e) >= 0;
                                return (
                                    <div key={l} className="grid grid-cols-[40px_1fr_86px] items-center gap-2.5 border-t border-white/[0.05] py-2">
                                        <span className="whitespace-nowrap text-[13px] text-slate-200">{l}</span>
                                        <span className="relative h-[22px]" aria-hidden="true">
                                            <span className="absolute inset-x-0 top-2.5 h-0.5 bg-white/[0.06]"></span>
                                            <span className="absolute top-[9px] h-1" style={{ left: `${Math.min(X(e), X(a))}%`, width: `${Math.abs(X(a) - X(e))}%`, background: good ? 'rgba(18,161,80,.55)' : 'rgba(239,68,68,.55)' }}></span>
                                            {isNum(m) && <span className="absolute top-[3px] -ml-px h-4 w-0.5 bg-slate-500" style={{ left: `${X(m)}%` }}></span>}
                                            <span className="absolute top-[5px] z-[1] -ml-1.5 h-3 w-3 rounded-full border-2 border-[#C4CED2] bg-[#0A1626]" style={{ left: `${X(e)}%` }}></span>
                                            <span className="absolute top-[5px] z-[2] -ml-1.5 h-3 w-3 rounded-full" style={{ left: `${X(a)}%`, background: good ? '#12A150' : '#EF4444' }}></span>
                                        </span>
                                        <span className="whitespace-nowrap text-right font-mono text-[11.5px] leading-tight text-slate-400">
                                            <b className={`block text-[13.5px] font-medium ${good ? 'text-[#34D399]' : 'text-[#F87171]'}`}>{sg((d ?? a - e) * 100)}</b>{pct(e)}→{pct(a)}%
                                        </span>
                                    </div>
                                );
                            })}
                            <p className="mt-1.5 text-[12px] leading-relaxed text-slate-500">綠／紅線段＝實際比預期高／低；圓圈越往左，代表他投的球越難。</p>
                        </div>
                        <div className="grid content-start gap-3">
                            {pos != null && (
                                <div className="border border-white/[0.08] p-3">
                                    <h4 className="flex items-baseline justify-between gap-2 whitespace-nowrap text-[13.5px] font-medium text-slate-100">出手有多難<span className="font-mono text-[10.5px] font-normal text-slate-500">{n} 位合格球員</span></h4>
                                    {/* 刻度是中性的藍到灰：難不代表好或壞 */}
                                    <div className="relative mt-3 mb-1 h-3.5" style={{ background: 'linear-gradient(to right, rgba(35,97,146,.75), rgba(196,206,210,.12))' }}>
                                        <span className="absolute -top-1 -ml-[1.5px] h-[22px] w-[3px] bg-slate-100" style={{ left: `${pos}%` }}></span>
                                    </div>
                                    <div className="flex justify-between text-[11px] text-slate-500"><span>最難</span><span>最好投</span></div>
                                    <p className="mt-2 text-[13px] text-slate-200">第 {r.rank} 難 · <b className="font-medium">{zone}</b>{r.rank <= 30 ? '（聯盟前 30 難）' : ''}</p>
                                </div>
                            )}
                            <div className="border border-white/[0.08] p-3">
                                <h4 className="flex items-baseline justify-between gap-2 whitespace-nowrap text-[13.5px] font-medium text-slate-100">防守有多緊<span className="font-mono text-[10.5px] font-normal text-slate-500">{LG ? '和聯盟中位數比' : ''}</span></h4>
                                <Rw l="防守者的手離球" v={`${inch(dist)} 呎`} sub={LG ? `聯盟中位 ${inch(distM)} 呎 · ${cmp(dist / 12, distM / 12, '比一般人空檔一些', '比一般人貼得緊', '和一般人差不多', 0.15)}` : '出手時最近防守者的手到球的平均距離'} />
                                <Rw l="防守壓迫" v={isNum(ps) ? ps.toFixed(3) : '—'} sub={`0～1，越高越緊${LG ? ` · 聯盟中位 ${isNum(psM) ? psM.toFixed(3) : '—'} · ${cmp(ps, psM, '比一般人緊', '比一般人鬆', '和一般人差不多', 0.005)}` : ''}`} />
                                {isNum(q.MINSHOTQUALITYONMAKE) && <Rw l="最難的一顆進球" v={`${pct(q.MINSHOTQUALITYONMAKE)}%`} sub={`那一球一般人 100 次只進 ${Math.round(q.MINSHOTQUALITYONMAKE * 100)} 次`} />}
                            </div>
                        </div>
                    </div>
                    <p className="mt-3 text-[12px] leading-relaxed text-slate-500">
                        名次：出手難度「第 1」＝最難（不分好壞）；超出預期「第 1」＝最會把球投進{rankOf('shotq', 'FGPCTABOVEEXPECTED') ? `（他是第 ${rankOf('shotq', 'FGPCTABOVEEXPECTED').rank}）` : ''}。
                        資料：NBA Inside the Game{LG ? `；聯盟中位數取自 NBA 公布的 ${LG.n} 位合格球員` : ''}。
                    </p>
                </UI.Section>
            </UI.Locked>
        );
    };

    // ── 全隊總覽「灰狼進階追蹤排行」──
    // playerDoc：球員快照（名字為 key 的 gravity／leverage／shotq），ranks：快照的 ranks（當季才有；歷史賽季不顯示名次）
    // 先列前 TOP 名，其餘按「顯示全部」（2026-12-23 起：手機一人一張卡片，九人占掉一個半螢幕）
    const TOP = 3;
    const ItgTeamRanking = ({ playerDoc, periodOn }) => {
        const [all, setAll] = React.useState(false);
        const gv = (playerDoc && playerDoc.gravity) || {};
        const names = Object.keys(gv).filter(n => has(gv[n], 'AVGGRAVITYSCORE')).sort((a, b) => gv[b].AVGGRAVITYSCORE - gv[a].AVGGRAVITYSCORE);
        if (!names.length) return null;
        const R = (playerDoc && playerDoc.ranks) || {};
        const rk = (cat, n, k) => ((R[cat] || {})[n] || {})[k];
        const lev = (playerDoc.leverage || {}), sq = (playerDoc.shotq || {});
        const short = (n) => { const p = n.split(' '); return p.length > 1 ? `${p[0][0]}. ${p.slice(1).join(' ')}` : n; };
        const pid = (n) => gv[n].playerId;
        const list = all ? names : names.slice(0, TOP);
        const cols = [
            { l: '引力', en: 'Gravity', v: n => gv[n].AVGGRAVITYSCORE, r: n => rk('gravity', n, 'AVGGRAVITYSCORE'), f: v => sg(v) },
            { l: '無球外線引力', en: 'Off-ball Perim.', v: n => gv[n].AVGOFFBALLPERIMETERGRAVITYSCORE, r: n => rk('gravity', n, 'AVGOFFBALLPERIMETERGRAVITYSCORE'), f: v => sg(v), desk: true },
            { l: '勝負影響值', en: 'Leverage ×10', v: n => (has(lev[n], 'FULL') ? lev[n].FULL * 10 : null), r: n => rk('leverage', n, 'FULL'), f: v => sg(v, 2) },
            { l: '預期命中率', en: 'xFG% · 第 1＝最難', v: n => (has(sq[n], 'AVGSHOTQUALITY') ? sq[n].AVGSHOTQUALITY : null), r: n => rk('shotq', n, 'AVGSHOTQUALITY'), f: v => `${pct(v)}%`, neutral: true },
            { l: '超出預期', en: 'FG%+', v: n => (has(sq[n], 'FGPCTABOVEEXPECTED') ? sq[n].FGPCTABOVEEXPECTED * 100 : null), r: n => rk('shotq', n, 'FGPCTABOVEEXPECTED'), f: v => sg(v) },
        ];
        const tone = (c, v) => (c.neutral || !isNum(v) ? 'text-slate-200' : v >= 0 ? 'text-[#34D399]' : 'text-[#F87171]');
        const rkCls = (c, r) => (!c.neutral && r && r <= 30 ? 'text-[#12A150]' : 'text-slate-500');
        return (
            <UI.Locked on={periodOn}>
                <UI.Section jump="追蹤" title="灰狼進階追蹤排行" en="NBA Inside the Game" accent="green" sub="整季 · 只列 NBA 公布名單裡的灰狼球員 · 小字＝聯盟名次 · 依引力排序">
                    <ul className="grid gap-1.5 sm:hidden">
                        {list.map(n => (
                            <li key={n} className="border border-white/[0.08] bg-white/[0.02] px-2.5 py-2">
                                <div className="flex items-center gap-2 text-[13.5px] font-medium text-slate-100"><UI.Face id={pid(n)} name={n} size="sm" />{short(n)}</div>
                                <div className="mt-1.5 grid grid-cols-4 border-t border-white/[0.08] pt-1.5">
                                    {cols.filter(c => !c.desk).map(c => { const v = c.v(n), r = c.r(n); return (
                                        <div key={c.l} className="flex min-w-0 flex-col">
                                            <span className="whitespace-nowrap text-[10.5px] text-slate-500">{c.l}</span>
                                            <b className={`whitespace-nowrap font-mono text-[14px] font-medium ${tone(c, v)}`}>{isNum(v) ? c.f(v) : '—'}</b>
                                            <span className={`font-mono text-[10px] ${rkCls(c, r)}`}>{isNum(v) ? (r ? `第 ${r}` : '') : '未達門檻'}</span>
                                        </div>
                                    ); })}
                                </div>
                            </li>
                        ))}
                    </ul>
                    <div className="overflow-x-auto border-t border-white/[0.08] max-sm:hidden" style={UI.scrollHint}>
                        <table className="w-full border-collapse text-sm">
                            <caption className="sr-only">灰狼進階追蹤排行</caption>
                            <thead><tr className="border-b border-white/15">
                                <th scope="col" className="px-3 py-2 text-left text-[11px] font-normal text-slate-400">球員</th>
                                {cols.map(c => <th key={c.l} scope="col" className="whitespace-nowrap px-3 py-2 text-right font-normal"><span className="block text-[11px] text-slate-400">{c.l}</span><span className="font-mono text-[10px] text-slate-500">{c.en}</span></th>)}
                            </tr></thead>
                            <tbody>
                                {list.map((n, i) => (
                                    <tr key={n} className={`border-b border-white/[0.06] ${i % 2 === 0 ? 'bg-white/[0.015]' : ''}`}>
                                        <td className="whitespace-nowrap px-3 py-2 text-slate-200"><span className="inline-flex items-center gap-2"><UI.Face id={pid(n)} name={n} size="sm" />{short(n)}</span></td>
                                        {cols.map(c => { const v = c.v(n), r = c.r(n); return (
                                            <td key={c.l} className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">
                                                <span className={tone(c, v)}>{isNum(v) ? c.f(v) : '—'}</span>
                                                {isNum(v) && r ? <span className={`ml-1.5 text-[10.5px] ${rkCls(c, r)}`}>第 {r}</span> : null}
                                            </td>
                                        ); })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {names.length > TOP && <UI.MoreBtn open={all} onClick={() => setAll(v => !v)}>{`顯示全部 ${names.length} 人`}</UI.MoreBtn>}
                    <p className="mt-2.5 text-[12px] text-slate-500">「—」＝未達 NBA 的出手門檻。資料：NBA Inside the Game。</p>
                </UI.Section>
            </UI.Locked>
        );
    };

    window.AdvancedTracking = AdvancedTracking;
    window.ShotDifficulty = ShotDifficulty;
    window.ItgTeamRanking = ItgTeamRanking;
})();
