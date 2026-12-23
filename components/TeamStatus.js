// 球隊現況列（window.TeamStatus）：首頁（最新一場的單場頁）賽程條下面的一列——戰績、淨效率、近 5 場、下一場
// 版型見 _mockup/home-order.html（使用者核可，2026-12-23）。計算在 AppLogic.teamStatus（有測試）
// 只在「最新一場」顯示：這是「現在」的狀況，看舊比賽時放上來會和當時混在一起
// 資料全是單場頁本來就讀的：比賽索引（戰績、近況）＋賽前預覽文件（淨效率名次、下一場），0 額外讀取
(function () {
    const cell = 'block min-w-0 border-b border-r border-white/[0.08] px-2 py-2 transition-colors min-[360px]:px-2.5 hover:bg-white/[0.03] md:px-4 md:py-2.5';
    const lbl = 'text-[11px] leading-snug text-slate-400 md:text-[12px]';
    const val = 'flex h-[26px] items-center font-display text-[22px] font-bold tabular-nums text-slate-50 md:h-[30px] md:text-[26px]';
    const sub = 'overflow-hidden text-ellipsis text-[11px] leading-snug text-slate-400 md:text-[12px]';

    // 平板（768–1023）一格只有約 140px：攻守名次與對手戰績到 lg 才顯示
    // preview：undefined＝載入中（先留位置，免得載入後把比分往下推）
    // pending：比賽索引還沒到、但這場是上次開站時的最新一場（多半還是）→ 先用同樣高度的空格留位置
    const TeamStatus = ({ index, preview, date, typeKey, season, pending }) => {
        const s = window.AppLogic.teamStatus({ index, preview, date, typeKey, isCurrent: season === window.CURRENT_SEASON });
        if (!s && !(pending && typeKey !== 'playin' && season === window.CURRENT_SEASON)) return null;
        if (!s) return (
            <div aria-hidden="true" className="mt-3 whitespace-nowrap">
                <window.UI.Ledger cols="grid-cols-3 md:grid-cols-4">
                    {[0, 1, 2, 3].map(i => <div key={i} className={`${cell} ${i === 1 ? 'hidden md:block' : ''}`}><div className={lbl}>{'\u00a0'}</div><div className={val}>…</div><div className={sub}>{'\u00a0'}</div></div>)}
                </window.UI.Ledger>
            </div>
        );
        const UI = window.UI, loading = preview === undefined;
        const teamHref = '#' + window.UrlState.serialize({ viewMode: 'TEAM', activeTab: 'overview', seasonTypeView: typeKey });
        const rk = (k) => (s.net && typeof s.net.ranks[k] === 'number' ? s.net.ranks[k] : null);
        const netRk = rk('NET_RATING'), offRk = rk('OFF_RATING'), defRk = rk('DEF_RATING');
        const n = s.next;
        // 欄數：手機 3 格（沒有下一場時 2 格）；桌面多一格淨效率
        const showNext = loading || !!n, showNet = loading || !!s.net;
        const cols = showNext ? (showNet ? 'grid-cols-3 md:grid-cols-4' : 'grid-cols-3') : (showNet ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2');
        return (
            <nav aria-label="球隊現況" className="mt-3 whitespace-nowrap">
                <UI.Ledger cols={cols}>
                    <a href={window.UrlState.schedHref()} className={cell} title="看完整賽程">
                        <div className={lbl}>{typeKey === 'playoffs' ? '季後賽戰績' : '本季戰績'}</div>
                        <div className={val}>{s.w}-{s.l}</div>
                        <div className={sub}>
                            <span className="md:hidden">{loading ? '…' : netRk ? `淨效率第 ${netRk}` : `主 ${s.home} · 客 ${s.away}`}</span>
                            <span className="hidden md:inline">主場 {s.home} · 客場 {s.away}</span>
                        </div>
                    </a>
                    {showNet && (
                        <a href={teamHref} className={`${cell} hidden md:block`} title="看灰狼全隊總覽">
                            <div className={lbl}>淨效率</div>
                            <div className={val}>{s.net ? window.fixSigned(s.net.value) : '…'}</div>
                            <div className={sub}>{netRk ? `聯盟第 ${netRk}` : '\u00a0'}{netRk && offRk && defRk && <span className="hidden lg:inline"> · 進攻第 {offRk} · 防守第 {defRk}</span>}</div>
                        </a>
                    )}
                    <a href={window.UrlState.schedHref()} className={cell} title="看完整賽程">
                        <div className={lbl}>近 {s.form.length} 場</div>
                        <div className={val}>
                            <span className="inline-flex gap-[3px]">
                                {s.form.map(g => <i key={g.date} title={`${g.date} ${g.wl === 'W' ? '勝' : '敗'}`} className={`inline-block h-3.5 w-3.5 rounded-sm ${g.wl === 'W' ? 'bg-[#12A150]' : 'bg-[#EF4444]'}`}></i>)}
                            </span>
                        </div>
                        <div className={sub}>{s.formW}-{s.form.length - s.formW}{s.streak.n >= 2 ? ` · ${s.streak.n} ${s.streak.wl === 'W' ? '連勝' : '連敗'}` : ''}</div>
                    </a>
                    {showNext && (
                        <a href={n ? window.UrlState.gameHref(n.date) : undefined} className={cell} title={n ? `看賽前預覽：${n.date} ${n.home ? 'vs' : '@'} ${window.teamName(n.opp)}` : undefined}>
                            <div className={lbl}>下一場</div>
                            <div className={val}>{n ? `${n.home ? 'vs' : '@'} ${n.opp}` : '…'}</div>
                            <div className={sub}>{n ? window.kickoffTPEDate(n) || n.date : '\u00a0'}{n && n.rec && <span className="hidden lg:inline"> · {window.teamName(n.opp)} {n.rec}</span>}</div>
                        </a>
                    )}
                </UI.Ledger>
            </nav>
        );
    };
    window.TeamStatus = TeamStatus;
})();
