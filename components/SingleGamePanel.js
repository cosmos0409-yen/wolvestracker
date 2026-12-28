// 單場數據面板：選一場比賽，看該場的 Tracking / 投籃 / 防守單場數值
// 資料來源 wolves_player_games/{date} 與 wolves_team_games/{date}（backfill_games.py / 每日順抓）
// 單場只有部分欄位（tracking + 最近防守者 + Hustle + 分區投籃＋基本數據），故只渲染「有資料」的卡片群組；
// 投籃拆分的有效命中率、兩分／三分占比由基本數據換算（AppLogic.withShotProfile）
// 預設收合（2026-12-23 起）：只留那一場的結果（球員另列得分、籃板、助攻）與「看單場頁」，展開才看各組數據；展開狀態換球員、換章節都保留（不存到下次開站）
// 讀取一律經 gamesData.loadGameDocs（與單場頁、對戰頁共用記憶體＋window.Cache 的 gc 快取；2026-11-19 前自有一套 wt_game_v4_ 快取）

let singleGameOpen = false;   // 同一次瀏覽記住展開狀態

const SingleGamePanel = ({ viewMode, playerName, playerId, viewSide, gamesIndex }) => {
    const { useState, useEffect } = React;
    const trackingDefs = window.trackingDefs || [];
    const shootingDefs = window.shootingDefs || [];
    const defenseDefs = window.defenseDefs || [];
    const TrackingCardRow = window.TrackingCardRow;
    const [open, setOpen] = useState(singleGameOpen);
    const toggle = () => { singleGameOpen = !open; setOpen(!open); };

    // 攻守：面板自己管（2026-11-20 起總覽章節列不再有攻守切換），初始值＝全域 viewSide
    const [panelSide, setPanelSide] = useState(viewSide === 'defensive' ? 'defensive' : 'offensive');
    const dates = (gamesIndex || []).map(g => g.date);
    const [selectedDate, setSelectedDate] = useState(dates.length ? dates[dates.length - 1] : '');
    const [doc, setDoc] = useState(undefined); // undefined=載入中, null=無, obj=資料
    const [teamDoc, setTeamDoc] = useState(null); // 全隊單場（收合時的比分）
    const [loadErr, setLoadErr] = useState(null), [attempt, setAttempt] = useState(0);

    // 賽別切換後索引換一份：原選的日期不在新清單裡 → 跳到新清單最後一場
    const lastDate = dates.length ? dates[dates.length - 1] : '';
    useEffect(() => {
        if (!dates.includes(selectedDate)) setSelectedDate(lastDate);
    }, [lastDate, dates.length]);

    const side = viewMode === 'TEAM' ? 'team' : 'player';

    useEffect(() => {
        if (!selectedDate || !window.db || !window.firebaseModules || !window.loadGameDocs) return;
        let cancelled = false;
        setDoc(undefined); setTeamDoc(null); setLoadErr(null);
        window.loadGameDocs(selectedDate)
            .then(docs => { if (!cancelled) { setTeamDoc((docs && docs.team) || null); setDoc(docs ? (docs[side] || null) : null); } })
            .catch(e => {
                console.error('single game fetch fail', side, selectedDate, e);
                if (!cancelled) setLoadErr(e);
            });
        return () => { cancelled = true; };
    }, [selectedDate, side, attempt]);

    if (!dates.length) return null;

    // 取當前實體（球員 / 球隊）的單場數值
    const entity = doc == null ? null
        : viewMode === 'TEAM' ? (doc.stats || {})
        : (doc.players || {})[playerName] || {};
    const shown = window.AppLogic.withShotProfile(entity);   // 「投籃拆分」由本場出手與命中算
    const meta = gamesIndex.find(g => g.date === selectedDate) || {};

    // 依攻守選 defs，只保留「該實體有資料」的群組
    const groups = (panelSide === 'offensive' ? [...trackingDefs, ...shootingDefs] : defenseDefs)
        .filter(def => entity && def.metrics.some(m => entity[m.key] !== undefined));

    const gameLink = selectedDate && window.UrlState && (
        <a href={window.UrlState.gameHref(selectedDate, viewMode === 'PLAYER' ? window.UrlState.playerToken(playerId, playerName) : '')}
            className={open ? 'inline-flex min-h-[24px] items-center rounded-full border border-[#12A150]/50 px-3 py-1 text-xs text-[#12A150] hover:bg-[#12A150]/10'
                : 'inline-flex min-h-[28px] items-center whitespace-nowrap text-[12.5px] text-slate-300 hover:text-slate-50'}>看單場頁 →</a>
    );

    // 收合：一行結果。比分與球員數據來自同一份單場文件，還沒到先只寫對戰
    const num = (v) => <b className="font-mono font-medium tabular-nums">{v}</b>;
    const score = teamDoc && teamDoc.stats && teamDoc.opp && typeof teamDoc.stats.PTS === 'number' && typeof teamDoc.opp.PTS === 'number' ? `${teamDoc.stats.PTS}-${teamDoc.opp.PTS}` : '';
    const line = viewMode !== 'PLAYER' || !doc ? null : typeof entity.PTS === 'number'
        ? <>{playerName} {num(entity.PTS)} 分 {num(entity.REB)} 籃板 {num(entity.AST)} 助攻</> : <>{playerName} 這場沒有出賽</>;
    if (!open) return (
        <window.UI.Section jump="單場" title="單場數據" en="Single Game" accent="blue" sub="單場的 Tracking、投籃、最近防守者與 Hustle">
            <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[13.5px] text-slate-200">
                <span className="whitespace-nowrap">{selectedDate === lastDate ? '最近一場 ' : ''}{num(selectedDate.slice(5))} {String(meta.matchup || '').replace(/^MIN\s*/, '')}
                    {meta.wl && <span className={`mx-1.5 ${meta.wl === 'W' ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>{meta.wl === 'W' ? '勝' : '敗'}</span>}{num(score)}</span>
                {line && <span className="whitespace-nowrap">{line}</span>}
                {gameLink}
            </div>
            {loadErr && <div className="mt-2"><window.UI.LoadFail what="單場資料" err={loadErr} onRetry={() => setAttempt(n => n + 1)} /></div>}
            <window.UI.MoreBtn open={false} onClick={toggle}>展開單場數據（選場次、看 Tracking 與投籃）</window.UI.MoreBtn>
        </window.UI.Section>
    );

    return (
        <window.UI.Section jump="單場" title="單場數據" en="Single Game" accent="blue"
            sub="單場的 Tracking、投籃、最近防守者與 Hustle · 本場 Playtype（全隊）在「看單場頁」"
            right={<>
                <window.UI.Seg ariaLabel="單場攻守" size="sm" value={panelSide} onChange={setPanelSide} options={window.UI.SIDE_OPTIONS} />
                {meta.wl && <span className={`px-2 py-0.5 font-mono text-[11px] ${meta.wl === 'W' ? 'bg-[#12A150]/[0.08] text-[#12A150]' : 'bg-[#EF4444]/[0.08] text-[#EF4444]'}`}>{meta.matchup} {meta.wl}</span>}
                <label className="sr-only" htmlFor="single-game-date">選擇比賽</label>
                <select id="single-game-date" value={selectedDate} onChange={e => setSelectedDate(e.target.value)}
                    className="rounded-full border border-white/15 bg-[#0A1626] px-3 py-1 text-xs text-slate-200 focus:outline-none focus:border-[#12A150]">
                    {gamesIndex.slice().reverse().map(g => (
                        <option key={g.date} value={g.date}>{g.date} {g.matchup} {g.wl}</option>
                    ))}
                </select>
                {gameLink}
            </>}>
            {loadErr && <window.UI.LoadFail what="單場資料" err={loadErr} onRetry={() => setAttempt(n => n + 1)} />}
            {doc === undefined && !loadErr && <div className="py-6 text-center text-sm text-slate-500 animate-pulse">載入單場資料中…</div>}
            {doc !== undefined && groups.length === 0 && (
                <div className="py-6 text-center text-sm text-slate-500">
                    {viewMode === 'PLAYER' ? `${playerName} 該場無${panelSide === 'offensive' ? '進攻' : '防守'}端單場資料` : `該場無${panelSide === 'offensive' ? '進攻' : '防守'}端單場資料`}
                </div>
            )}
            {groups.map(def => (
                <TrackingCardRow
                    key={def.id} title={def.title} category={def.id}
                    metrics={def.metrics} current={shown} prev={null}
                    clickable={false}
                    citeAsOf="none" citeNote={`單場 ${selectedDate}${meta.matchup ? ` ${meta.matchup}` : ''}${meta.wl ? ` ${meta.wl}` : ''}`}
                />
            ))}
            <window.UI.MoreBtn open onClick={toggle} />
        </window.UI.Section>
    );
};

window.SingleGamePanel = SingleGamePanel;
