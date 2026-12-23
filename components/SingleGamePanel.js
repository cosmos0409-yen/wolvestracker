// 單場數據面板：選一場比賽，看該場的 Tracking / 投籃 / 防守單場數值
// 資料來源 wolves_player_games/{date} 與 wolves_team_games/{date}（backfill_games.py / 每日順抓）
// 單場只有部分欄位（tracking + 最近防守者 + Hustle + 分區投籃＋基本數據），故只渲染「有資料」的卡片群組；
// 投籃拆分的有效命中率、兩分／三分占比由基本數據換算（AppLogic.withShotProfile）
// 讀取一律經 gamesData.loadGameDocs（與單場頁、對戰頁共用記憶體＋window.Cache 的 gc 快取；2026-11-19 前自有一套 wt_game_v4_ 快取）

const SingleGamePanel = ({ viewMode, playerName, playerId, viewSide, gamesIndex }) => {
    const { useState, useEffect } = React;
    const trackingDefs = window.trackingDefs || [];
    const shootingDefs = window.shootingDefs || [];
    const defenseDefs = window.defenseDefs || [];
    const TrackingCardRow = window.TrackingCardRow;

    // 攻守：面板自己管（2026-11-20 起總覽章節列不再有攻守切換），初始值＝全域 viewSide
    const [panelSide, setPanelSide] = useState(viewSide === 'defensive' ? 'defensive' : 'offensive');
    const dates = (gamesIndex || []).map(g => g.date);
    const [selectedDate, setSelectedDate] = useState(dates.length ? dates[dates.length - 1] : '');
    const [doc, setDoc] = useState(undefined); // undefined=載入中, null=無, obj=資料

    // 賽別切換後索引換一份：原選的日期不在新清單裡 → 跳到新清單最後一場
    const lastDate = dates.length ? dates[dates.length - 1] : '';
    useEffect(() => {
        if (!dates.includes(selectedDate)) setSelectedDate(lastDate);
    }, [lastDate, dates.length]);

    const side = viewMode === 'TEAM' ? 'team' : 'player';

    useEffect(() => {
        if (!selectedDate || !window.db || !window.firebaseModules || !window.loadGameDocs) return;
        let cancelled = false;
        setDoc(undefined);
        window.loadGameDocs(selectedDate)
            .then(docs => { if (!cancelled) setDoc(docs ? (docs[side] || null) : null); })
            .catch(e => {
                console.error('single game fetch fail', side, selectedDate, e);
                if (!cancelled) setDoc(null);
            });
        return () => { cancelled = true; };
    }, [selectedDate, side]);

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

    return (
        <window.UI.Section title="單場數據" en="Single Game" accent="blue"
            sub="單場的 Tracking、投籃、最近防守者與 Hustle · 本場 Playtype（全隊）在「看完整比賽」"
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
                {selectedDate && window.UrlState && (
                    <a href={window.UrlState.gameHref(selectedDate, viewMode === 'PLAYER' ? window.UrlState.playerToken(playerId, playerName) : '')}
                        className="inline-flex min-h-[24px] items-center rounded-full border border-[#12A150]/50 px-3 py-1 text-xs text-[#12A150] hover:bg-[#12A150]/10">
                        看完整比賽 →
                    </a>
                )}
            </>}>
            {doc === undefined && <div className="py-6 text-center text-sm text-slate-500 animate-pulse">載入單場資料中…</div>}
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
        </window.UI.Section>
    );
};

window.SingleGamePanel = SingleGamePanel;
