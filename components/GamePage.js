// 單場比賽頁（Game Center）：網址 #game=YYYY-MM-DD[&tab=box|compare|shots|pt][&p=球員]
// 版面：賽程條＋比分看板常駐，下方單場分頁（概要／Box Score／對比／投籃／Playtype，UI.TabBar；數字鍵切分頁）
//   Playtype 分頁畫面在 GamePlaytype.js（資料＝wolves_team_games.playtype，每日快照相減）
// 資料：wolves_team_games/{date}（box/stats/opp）＋ wolves_player_games/{date}（players/oppPlayers）
//   季平均：該員逐場 bundle 取「此場之前」的比賽（GameAgg）；投籃點：wolves_shotcharts 以 gdate 篩（每日增量、每週整季對帳）
// 灰狼球員一律用 box score 的 personId 對應 players 文件的 playerId（名字寫法兩邊可能不同，且早期文件含非當時隊員）
// 舊場次沒有 box（2026-10 以前、未回補者）→ 比分看板／Box Score／焦點／Four Factors 降級隱藏
// 進階 box（效率／使用率等，boxscoreadvancedv3）與單場 On/Off「不在場」（只有灰狼）2024-25 起才有；
//   效率季均＝此場之前各場依回合數加權（逐場 bundle 的 ON_PTS／ON_POSS，GameAgg 的 ON_*_RATING）
// props：date、gamePlayer（展開的球員，網址 p=ID-名字；舊連結可能是名字）、onExpand(token|'')、gameTab（網址 tab=，''＝概要）、onGameTab(tab|'')、
//        gameBox（Box Score 欄組，網址 bx=，''＝傳統／adv＝進階）、onGameBox(v)
const GamePage = ({ date, gamePlayer, onExpand, gameTab = '', onGameTab, gameBox = '', onGameBox }) => {
    const { useState, useEffect, useMemo } = React;
    const UI = window.UI;
    const GA = window.GameAgg;

    const [docs, setDocs] = useState(undefined);      // undefined=載入中, null=查無, {team, player}
    const [loadErr, setLoadErr] = useState(null);
    const [indexDoc, setIndexDoc] = useState(null);   // null＝比賽索引還沒到（不能當成「還沒有比賽」，否則開幕戰會被標成下一場）
    const index = indexDoc || [];
    const [boxSide, setBoxSide] = useState('MIN');
    const [oppOpen, setOppOpen] = useState(null);   // 對手 Box Score 展開的球員 personId（只有本場數據一行，不寫網址）
    const [avgCache, setAvgCache] = useState({});     // {playerId: aggregate|null}（null=無 bundle）
    const [avgErr, setAvgErr] = useState({});         // {playerId: Error}（讀取失敗；和 null＝沒有更早的比賽分開）
    const [vsWho, setVsWho] = useState(null);
    const [shotWho, setShotWho] = useState('TEAM');
    const [shots, setShots] = useState(undefined);    // undefined=載入中, null=無文件, []=該場無點位
    const [shotsErr, setShotsErr] = useState(null), [shotsTry, setShotsTry] = useState(0);
    const boxRef = React.useRef(null);
    const avgInflight = React.useRef({});
    const dateRef = React.useRef(date);
    dateRef.current = date;
    // 單場分頁：可見分頁要等資料載入才知道（render 後段填 tabKeysRef），數字鍵 hook 得在提早 return 之前掛
    const tabTopRef = React.useRef(null);
    const tabKeysRef = React.useRef([]);
    const goTab = (k) => {
        // 已捲過分頁列才捲回分頁列位置（比分看板不再擠進畫面）；還沒捲到就不動
        const el = tabTopRef.current;
        if (el && el.getBoundingClientRect().top < 0) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY);
        onGameTab(k === 'overview' ? '' : k);
    };
    UI.useTabKeys(() => tabKeysRef.current, goTab);

    // ── 載入單場兩份文件（gamesData.loadGameDocs：記憶體＋localStorage，與對戰頁共用快取）──
    useEffect(() => {
        if (!window.db || !window.firebaseModules) return;
        let cancelled = false;
        setDocs(undefined); setLoadErr(null); setBoxSide('MIN'); setShots(undefined);
        setAvgCache({}); setAvgErr({}); avgInflight.current = {};   // 季平均是「這場之前」，換場次要重算
        (async () => {
            try {
                const v = await window.loadGameDocs(date);
                if (!cancelled) setDocs(v);
            } catch (e) {
                console.error('game page fetch fail', date, e);
                if (!cancelled) { setLoadErr(String(e.code || e.message || e)); setDocs(null); }
            }
        })();
        return () => { cancelled = true; };
    }, [date]);

    const meta = (docs && (docs.team || docs.player)) || {};
    const season = window.seasonForDate(new Date(date + 'T12:00:00Z'));
    // 賽前預覽文件（只有當季；gamesData.loadPreview）：未開打場次的預覽模式＋賽程條「下一場」卡。undefined=載入中, null=沒有
    const [preview, setPreview] = useState(undefined);
    const tick = window.useRetryTick();
    useEffect(() => {
        let cancelled = false;
        if (!window.loadPreview) { setPreview(null); return; }
        window.loadPreview(season).then(v => { if (!cancelled) setPreview(v || null); });
        return () => { cancelled = true; };
    }, [season, tick]);
    const pvGame = preview ? (preview.games || []).find(g => g.date === date) || null : null;
    // 賽別：有單場文件看文件；預覽模式看 GameID（004＝季後賽、005＝附加賽）
    const pvType = (g) => window.gameTypeOfId(g.id);
    const typeKey = meta.seasonType ? window.typeKeyOfLabel(meta.seasonType) : pvGame ? pvType(pvGame) : 'regular';
    // 附加賽本身最多兩場、沒有「季平均」：季平均與主畫面連結一律改用例行賽
    const isPlayin = typeKey === 'playin';
    const avgType = isPlayin ? 'regular' : typeKey;
    const box = docs && docs.team && docs.team.box && (docs.team.box.teams || []).length === 2 ? docs.team.box : null;

    // 賽程條：同季同賽別的比賽索引（預覽模式 docs=null 也要）
    useEffect(() => {
        if (docs === undefined || !window.loadGamesIndex) return;
        let cancelled = false;
        window.loadGamesIndex(season, typeKey).then(g => { if (!cancelled) setIndexDoc(g); })
            .catch(e => { console.error('game index fail', e); if (!cancelled) setIndexDoc(x => x || []); });
        return () => { cancelled = true; };
    }, [season, typeKey, docs === undefined, tick]);

    // ── 灰狼球員：box 名單（personId）× players 文件（playerId）──
    const playersDoc = (docs && docs.player && docs.player.players) || {};
    const byPid = useMemo(() => {
        const m = {};
        Object.entries(playersDoc).forEach(([name, d]) => { if (d && d.playerId) m[d.playerId] = { name, stats: d }; });
        return m;
    }, [docs]);
    const minBox = box ? box.players.filter(p => p.tricode === 'MIN') : [];
    const oppTeam = box ? box.teams.find(t => t.tricode !== 'MIN') : null;
    const minTeam = box ? box.teams.find(t => t.tricode === 'MIN') : null;
    const oppAbbr = (oppTeam && oppTeam.tricode) || meta.oppAbbr || String(meta.matchup || '').replace(/^.*?(vs\.|@)\s*/, '');
    // 灰狼上場球員清單：[{pid, name(數據 API 寫法，連結用), boxName, stats(單場進階)}]
    const minPlayers = box
        ? minBox.filter(p => p.stats && Object.keys(p.stats).length).map(p => ({ pid: p.personId, name: (byPid[p.personId] || {}).name || p.name, boxName: p.name, adv: (byPid[p.personId] || {}).stats || null, box: p }))
        : Object.entries(playersDoc).map(([name, d]) => ({ pid: d.playerId, name, boxName: name, adv: d, box: null }));

    // 季平均（此場之前）：lazily 讀該員 bundle
    const ensureAvg = (pid) => {
        if (!pid || avgCache[pid] !== undefined || avgInflight.current[`${season}_${avgType}_${pid}`] || !window.loadSeasonGames) return;
        avgInflight.current[`${season}_${avgType}_${pid}`] = true;   // 同一人只讀一次（多個區塊會同時要）
        const forDate = date;
        setAvgErr(m => (m[pid] ? { ...m, [pid]: null } : m));
        window.loadSeasonGames(season, avgType, 'PLAYER', pid).then(({ games }) => {
            if (dateRef.current !== forDate) return;   // 已換到別場，丟掉舊結果
            const prior = (games || []).filter(g => g.date < date);
            setAvgCache(c => ({ ...c, [pid]: prior.length ? GA.aggregate(prior, null, 'TEAM') : null }));
        }).catch(e => {
            if (dateRef.current !== forDate) return;
            delete avgInflight.current[`${season}_${avgType}_${pid}`];   // 重試要能再讀
            setAvgErr(m => ({ ...m, [pid]: e }));
        });
    };
    const avgFail = (pid) => avgErr[pid] ? <div className="mb-3"><UI.LoadFail what="季平均" err={avgErr[pid]} onRetry={() => ensureAvg(pid)} /></div> : null;
    // 展開的球員：網址 p 開頭是 ID 就用 ID 對（名字寫錯、改名都不影響），舊連結才比名字
    const tokenOf = (p) => window.UrlState.playerToken(p.pid, p.name);
    const wantPid = window.UrlState.tokenPlayerId(gamePlayer);
    const expanded = minPlayers.find(p => wantPid ? Number(p.pid) === wantPid : (p.name === gamePlayer || p.boxName === gamePlayer)) || null;
    // 舊連結（名字）或名字部分過時 → 網址改寫成目前的「ID-名字」
    useEffect(() => { if (expanded && gamePlayer !== tokenOf(expanded)) onExpand(tokenOf(expanded)); }, [expanded && expanded.pid, gamePlayer]);
    const vsPlayer = minPlayers.find(p => p.name === vsWho) || expanded
        || minPlayers.slice().sort((a, b) => ((b.box && b.box.stats.PTS) || (b.adv && b.adv.PTS) || 0) - ((a.box && a.box.stats.PTS) || (a.adv && a.adv.PTS) || 0))[0] || null;
    useEffect(() => { if (expanded) ensureAvg(expanded.pid); }, [expanded && expanded.pid, season, typeKey]);
    useEffect(() => { if (vsPlayer) ensureAvg(vsPlayer.pid); }, [vsPlayer && vsPlayer.pid, season, typeKey]);
    useEffect(() => { if (shotWho !== 'TEAM') ensureAvg(Number(shotWho)); }, [shotWho, season, typeKey]);

    // ── 投籃點：wolves_shotcharts/{TEAM|pid}_{season}_{type}，以 gdate 篩這場 ──
    useEffect(() => {
        if (!docs || !window.db) return;
        let cancelled = false;
        setShots(undefined); setShotsErr(null);
        const docId = `${shotWho}_${season}_${typeKey}`;
        window.loadShotDoc(docId)   // 和投籃章節、對戰頁共用快取
            .then(v => { if (!cancelled) setShots(v ? v.shots.filter(s => s.gdate === date) : null); })
            .catch(e => { console.error('game shots fail', docId, e); if (!cancelled) setShotsErr(e); });
        return () => { cancelled = true; };
    }, [shotWho, season, typeKey, date, !!docs, shotsTry]);

    // ── 指標中繼資料（名稱／原文／方向／中性）一律取 constants.js defs ──
    const ALL_DEFS = [window.SPLITS_BASE_DEF, ...(window.trackingDefs || []), ...(window.shootingDefs || []), ...(window.defenseDefs || [])].filter(Boolean);
    // 進階 box 的效率（球員＝在場時球隊每 100 回合得失分）：defs 沒有（逐場 bundle 不含），在這裡補名稱與方向
    const ADV_META = {
        OFF_RATING: { key: 'OFF_RATING', label: '進攻效率', englishLabel: 'OffRtg' },
        DEF_RATING: { key: 'DEF_RATING', label: '防守效率', englishLabel: 'DefRtg', betterIsLarger: false },
        NET_RATING: { key: 'NET_RATING', label: '淨效率', englishLabel: 'NetRtg' },
    };
    const metaOf = (k) => { if (ADV_META[k]) return ADV_META[k]; for (const d of ALL_DEFS) { const m = d.metrics.find(x => x.key === k); if (m) return m; } return { key: k, label: k }; };
    // 比率類的分母（判斷樣本少、顯示 命中/出手）
    // 最近防守者 vs 平常（GA.NORMAL_DEFS）只取出手數當分母：判斷樣本少，不顯示 命中/出手
    const RATIO = { ...GA.RATIO_DEFS, ...Object.fromEntries(Object.entries(GA.EFG_DEFS).map(([k, [fgm, , fga]]) => [k, [fgm, fga]])),
        ...Object.fromEntries(Object.entries(GA.NORMAL_DEFS || {}).map(([k, [, fga]]) => [k, [null, fga]])) };
    // 單場 vs 平常出手少於 DEF_SHOT_RULES.gameMin → 顯示「—」（1 投 1 中就變 +50 的噪音）
    const tooFew = (k, ent) => !!((GA.NORMAL_DEFS || {})[k] && ent && typeof ent[RATIO[k][1]] === 'number' && ent[RATIO[k][1]] < (window.DEF_SHOT_RULES || {}).gameMin);
    const MIN_N = 5;
    // isAvg：季均一律一位小數（季均 10.0，不寫成 10）；本場的次數是整數照原樣
    const fmtV = (k, v, isAvg = false) => {
        if (typeof v !== 'number') return '—';
        const m = metaOf(k);
        const s = m.unit === '%' || /_PCT$|PLUSMINUS$|_RATING$/.test(k) ? window.fix1(v) : (Number.isInteger(v) && !isAvg ? String(v) : v.toFixed(1));
        return ((/PLUSMINUS$/.test(k) || /NET_RATING$/.test(k)) ? window.fixSigned(v) : s) + (m.unit === '%' ? '%' : '');
    };
    // 本場 vs 季平均：中性→不判；樣本少→不判；否則依 betterIsLarger
    const judge = (k, v, avg, ent) => {
        const m = metaOf(k);
        const r = RATIO[k], den = r && ent ? ent[r[1]] : null;
        const small = r && typeof den === 'number' && den < MIN_N;
        if (m.neutral || small || typeof v !== 'number' || typeof avg !== 'number' || Math.abs(v - avg) < 1e-9) return { good: false, bad: false, small };
        const better = (v > avg) === (m.betterIsLarger !== false);
        return { good: better, bad: !better, small };
    };
    const fracOf = (k, ent) => { const r = RATIO[k]; if (!r || !r[0] || !ent || typeof ent[r[1]] !== 'number') return null; return `${ent[r[0]]}/${ent[r[1]]}`; };

    // 連結：球員頁／Splits 指標走勢（帶 hl 圈出這場）
    const seasonState = season === window.CURRENT_SEASON ? { selectedSeasonKey: 'current', seasonTypeView: avgType } : { selectedSeasonKey: `${season}_${avgType}` };
    const pidOf = (name) => (minPlayers.find(p => p.name === name) || {}).pid;
    const playerHref = (name) => '#' + window.UrlState.serialize({ viewMode: 'PLAYER', selectedPlayer: name, playerId: pidOf(name), activeTab: 'overview', ...seasonState });
    const metricHref = (name, k) => '#' + window.UrlState.serialize({ viewMode: 'PLAYER', selectedPlayer: name, playerId: pidOf(name), activeTab: 'splits', ...seasonState, focusMetric: k, highlightDate: date });

    // 複製引用情境（StatCell／citeLine 讀）
    // context：引用籃的情境標頭，比照使用者賽後文寫法「10/25 vs. 熱火 118:110 勝」
    const gameCtx = [`${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`,
        `${String(meta.matchup || '').includes('@') ? '@' : 'vs.'} ${window.teamName(oppAbbr)}`,
        box && minTeam && oppTeam ? `${minTeam.score}:${oppTeam.score}` : '',
        meta.wl === 'W' ? '勝' : meta.wl === 'L' ? '敗' : ''].filter(Boolean).join(' ');
    // game：引用籃「單場比分」標頭用（季後賽 gameId 末碼＝系列賽第幾戰；例行賽＝本季第幾場，取賽季場次索引的順序）
    const quoteGame = box && minTeam && oppTeam ? {
        date, home: !!minTeam.home, opp: oppAbbr, ms: minTeam.score, os: oppTeam.score, wl: meta.wl || null,
        periods: (minTeam.periods || []).map((p, i) => [p.pts, ((oppTeam.periods || [])[i] || {}).pts]),
        gameNo: isPlayin ? null : /^004/.test(meta.gameId || '') ? Number(String(meta.gameId).slice(-1))
            : (index.some(g => g.date === date) ? index.filter(g => g.date <= date).length : null),
        stage: isPlayin ? '附加賽' : null,
    } : null;
    window.CiteCtx = { subject: expanded ? expanded.name : 'Minnesota Timberwolves', season: `${season} ${meta.seasonType || ''}`.trim(), context: gameCtx, asOfSnap: null, asOfAgg: null, isHistory: false, game: quoteGame };

    // 單場文件沒有時先等預覽文件，避免「找不到」閃一下又變成預覽
    if (docs === undefined || (docs === null && preview === undefined && !loadErr)) return <div className="py-16 text-center text-sm text-slate-500 animate-pulse">載入比賽資料中…</div>;
    if (docs === null && !pvGame) return (
        <UI.Note tone="warn">{loadErr ? `比賽資料讀取失敗：${loadErr}` : `找不到 ${date} 的比賽資料（灰狼當天可能沒有比賽，或這場尚未抓取）`}</UI.Note>
    );

    const final = meta.final !== false;
    const wl = meta.wl;
    // inline-block＋leading-6：連結點擊區至少 24px 高（無障礙下限；原本只有 19–20px）
    const linkCls = 'inline-block leading-6 border-b border-transparent hover:border-[#12A150] hover:text-white transition-colors';

    // ── 賽程條 ──
    // 已打完的場次（索引）＋預覽文件裡還沒有單場資料的「下一場」（虛框）；正在看更後面的預覽場次時那場也放上來
    const lastIdx = index.length ? index[index.length - 1].date : '';
    const upcoming = preview ? (preview.games || []).filter(g => g.date > lastIdx && pvType(g) === typeKey) : [];
    const futureCards = upcoming.filter((g, i) => (indexDoc && i === 0) || g.date === date).map((g, i) => ({ ...g, future: true, isNext: !!indexDoc && i === 0 }));
    const stripGames = [...index, ...futureCards];
    const idxPos = stripGames.findIndex(g => g.date === date);
    const prevG = idxPos > 0 ? stripGames[idxPos - 1] : null, nextG = idxPos >= 0 && idxPos < stripGames.length - 1 ? stripGames[idxPos + 1] : null;
    const stripHref = (g) => g.future ? window.UrlState.gameHref(g.date) : window.UrlState.gameHref(g.date, '', gameTab, gameBox);
    const strip = (
        <nav aria-label="賽程" className="flex items-stretch gap-1.5 border-b border-white/10 pb-3">
            <a href={prevG ? stripHref(prevG) : undefined} aria-label="上一場" aria-disabled={!prevG}
                className={`flex w-8 shrink-0 items-center justify-center rounded border border-white/15 text-slate-400 ${prevG ? 'hover:border-white/40 hover:text-slate-100' : 'opacity-30 pointer-events-none'}`}>‹</a>
            {/* 捲動一律停在卡片左緣（snap＋初始位置取整到卡片寬），左邊不會露出半張看似空白的卡；
                尾端墊片把最大捲動量補成卡片寬的整數倍，否則捲到最後幾場時被瀏覽器夾住、又停在半張卡 */}
            <div className="flex flex-1 snap-x snap-mandatory gap-1.5 overflow-x-auto [scrollbar-width:none]" ref={el => {
                if (!el) return;
                const cards = [...el.querySelectorAll('a')], on = el.querySelector('[aria-current="page"]'), pad = el.querySelector('[data-strip-pad]');
                if (cards.length < 2 || !on || !pad) return;
                const step = cards[1].offsetLeft - cards[0].offsetLeft;
                pad.style.width = '0px';
                const rem = (el.scrollWidth - el.clientWidth) % step;
                if (el.scrollWidth > el.clientWidth && rem) pad.style.width = `${step - rem}px`;
                el.scrollLeft = Math.max(0, Math.round((cards.indexOf(on) * step - (el.clientWidth - on.offsetWidth) / 2) / step) * step);
            }}>
                {/* 換場次保留目前分頁（連看好幾場的 Box Score）；不帶展開的球員 */}
                {stripGames.map(g => g.future ? (
                    // 還沒有單場資料的場次（預覽模式）：虛框，第三行寫台北開賽時間
                    <a key={g.date} href={stripHref(g)} aria-current={g.date === date ? 'page' : undefined} title={`${g.date} ${g.home ? 'vs.' : '@'} ${g.opp} · ${window.kickoffTPE(g)}`}
                        className={`w-[104px] shrink-0 snap-start whitespace-nowrap rounded border px-2.5 py-1.5 text-[11px] ${g.date === date ? 'border-[#12A150] bg-[#12A150]/10 text-slate-50' : 'border-dashed border-[#C4CED2]/35 text-slate-400 hover:border-[#C4CED2]/70 hover:text-slate-100'}`}>
                        <div className="font-mono text-[10px]">{g.date.slice(5)}{g.isNext && <span className="ml-1 font-sans text-[#C4CED2]">下一場</span>}</div>
                        <div className="font-medium text-slate-100">{g.home ? 'vs.' : '@'} {g.opp}</div>
                        <div className="font-mono text-[10px] text-slate-300">{g.score ? `${g.score[0] > g.score[1] ? 'W' : 'L'} ${g.score[0]}-${g.score[1]}` : window.kickoffTPE(g)}</div>
                    </a>
                ) : (
                    <a key={g.date} href={stripHref(g)} aria-current={g.date === date ? 'page' : undefined}
                        className={`w-[104px] shrink-0 snap-start rounded border px-2.5 py-1.5 text-[11px] ${g.date === date ? 'border-[#12A150] bg-[#12A150]/10 text-slate-50' : 'border-white/10 text-slate-400 hover:border-white/25 hover:text-slate-100'}`}>
                        <div className="font-mono text-[10px]">{g.date.slice(5)}</div>
                        <div className="font-medium text-slate-100">{String(g.matchup || '').replace(/^MIN\s*/, '')}</div>
                        <div className={`font-mono ${g.wl === 'W' ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>{g.wl}</div>
                    </a>
                ))}
                <div data-strip-pad aria-hidden="true" className="shrink-0" />
            </div>
            <a href={nextG ? stripHref(nextG) : undefined} aria-label="下一場" aria-disabled={!nextG}
                className={`flex w-8 shrink-0 items-center justify-center rounded border border-white/15 text-slate-400 ${nextG ? 'hover:border-white/40 hover:text-slate-100' : 'opacity-30 pointer-events-none'}`}>›</a>
        </nav>
    );

    // ── 賽前預覽模式：還沒有單場文件、預覽賽程裡有這場 ──
    if (docs === null) return (
        <div>
            {strip}
            {window.PreviewPanel ? <window.PreviewPanel date={date} preview={preview} game={pvGame} /> : null}
        </div>
    );

    // ── 比分看板 ──
    const logo = (id) => `https://cdn.nba.com/logos/nba/${id}/primary/L/logo.svg`;
    const away = box && box.teams.find(t => !t.home), home = box && box.teams.find(t => t.home);
    const teamBlock = (t, side) => {
        const lose = t.score < (side === 'away' ? home.score : away.score);
        const score = <div className={`font-display text-[56px] sm:text-[80px] font-bold leading-none tabular-nums ${lose ? 'text-slate-50/40' : 'text-slate-50'}`}>{t.score}</div>;
        // 手機半欄只有約 170px：隊徽＋隊名一列、比分放下一列（同一列會把隊名擠到剩幾 px、三碼蓋住隊徽）
        return (
            <div className={`flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4 ${side === 'home' ? 'items-end text-right sm:flex-row-reverse' : 'items-start'}`}>
                <div className={`flex min-w-0 max-w-full items-center gap-2 sm:gap-4 ${side === 'home' ? 'flex-row-reverse' : ''}`}>
                    <img src={logo(t.teamId)} alt="" className="h-10 w-10 sm:h-20 sm:w-20 shrink-0" />
                    <div className="min-w-0">
                        <div className="font-display text-[26px] sm:text-[40px] font-bold leading-none">{t.tricode}</div>
                        {/* 平板（sm–lg）半欄放不下全名 → 允許換行，不截成「Minnesota Timber…」 */}
                        <div className="text-[12px] leading-tight text-slate-400 lg:truncate">{t.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{side === 'home' ? '主' : '客'}</div>
                    </div>
                </div>
                <div className={side === 'home' ? 'sm:mr-auto' : 'sm:ml-auto'}>{score}</div>
            </div>
        );
    };
    const periodLabel = (p, i) => p.type === 'OVERTIME' || i >= 4 ? `OT${i - 3 > 1 ? i - 3 : ''}` : `Q${i + 1}`;
    // 對戰分析：這個對手的歷次交手（#vs=三碼）
    const vsLink = /^[A-Z]{3}$/.test(oppAbbr) ? (
        <a href={window.UrlState.vsHref(oppAbbr)} className={`mt-1 text-[12px] text-slate-300 ${linkCls}`}>與 {oppAbbr} 歷次交手 →</a>
    ) : null;
    const margin = box ? minTeam.score - oppTeam.score : null;
    const nOT = box ? Math.max(0, away.periods.length - 4) : 0;   // 延長節數（舊場次沒有每節比分 → 0，只顯示 FINAL）
    const stageTag = isPlayin ? <span className="ml-2 inline-block whitespace-nowrap rounded-full border border-sky-300/50 px-2 py-px align-middle text-[11px] text-sky-300">附加賽</span> : null;
    const finalTag = <span className="inline-block bg-[#C4CED2] px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.14em] text-[#0A1626]">FINAL{nOT > 0 ? `/${nOT > 1 ? nOT : ''}OT` : ''}</span>;
    const lineScore = box && away.periods.length > 0 && (
        <table className="mx-auto mt-3 border-collapse font-mono text-[12px]" aria-label="每節比分">
            <thead><tr>
                <th className="px-2"></th>
                {away.periods.map((p, i) => <th key={i} className="px-2 py-1 text-[10px] font-normal text-slate-500">{periodLabel(p, i)}</th>)}
                <th className="border-l border-white/15 px-2 text-[10px] font-normal text-slate-500">T</th>
            </tr></thead>
            <tbody>{[away, home].map(t => {
                const other = t === away ? home : away;
                return (
                    <tr key={t.tricode} className="border-t border-white/10">
                        <td className="px-2 py-1 text-left font-display text-[14px] font-bold">{t.tricode}</td>
                        {t.periods.map((p, i) => <td key={i} className={`px-2 py-1 tabular-nums ${p.pts > ((other.periods[i] || {}).pts || 0) ? 'text-[#12A150]' : 'text-slate-300'}`}>{p.pts}</td>)}
                        <td className="border-l border-white/15 px-2 py-1 font-semibold text-slate-50 tabular-nums">{t.score}</td>
                    </tr>
                );
            })}</tbody>
        </table>
    );
    // 手機（< sm）精簡版：比分一列（隊徽＋三碼＋主客＋比分，不放全名以免被截）、場次資訊兩行、逐節比分
    // 原本的直排看板在手機上約 400px 高，內容要捲過大半屏才出現
    const miniTeam = (t, side) => {
        const lose = t.score < (side === 'away' ? home.score : away.score);
        return (
            <div className={`flex min-w-0 flex-1 items-center gap-2 ${side === 'home' ? 'flex-row-reverse text-right' : ''}`}>
                <img src={logo(t.teamId)} alt="" className="h-9 w-9 shrink-0" />
                <div className="min-w-0">
                    <div className="font-display text-[22px] font-bold leading-none">{t.tricode}</div>
                    <div className="font-mono text-[10px] text-slate-500">{side === 'home' ? '主' : '客'}</div>
                </div>
                <div className={`font-display text-[40px] font-bold leading-none tabular-nums ${side === 'home' ? 'mr-auto' : 'ml-auto'} ${lose ? 'text-slate-50/40' : 'text-slate-50'}`}>{t.score}</div>
            </div>
        );
    };
    const mobileBoard = box ? (
        <div className="border-b border-white/10 py-4 sm:hidden">
            <div className="flex items-center gap-3">
                {miniTeam(away, 'away')}
                <span aria-hidden="true" className="text-slate-600">–</span>
                {miniTeam(home, 'home')}
            </div>
            <div className="mt-3 text-center">
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
                    {finalTag}{stageTag}
                    {!final && <span className="inline-block border border-amber-500/40 px-2 py-0.5 text-[10px] text-amber-300">數據可能更新</span>}
                    <span className="text-[13px] text-slate-200">{date}</span>
                    <span className={`font-mono text-[11px] ${margin > 0 ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>灰狼{margin > 0 ? '勝' : '敗'} {margin > 0 ? '+' : ''}{margin}</span>
                </div>
                {box.arena && <div className="mt-1 text-[11px] text-slate-400">{box.arena}{box.attendance ? ` · ${box.attendance.toLocaleString()} 人` : ''}</div>}
                {vsLink}
                {lineScore}
            </div>
        </div>
    ) : null;
    const board = box ? (
        <div className="hidden sm:grid grid-cols-2 gap-4 border-b border-white/10 py-6 lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-6">
            <div className="order-2 lg:order-1">{teamBlock(away, 'away')}</div>
            <div className="order-1 col-span-2 text-center lg:order-2 lg:col-span-1">
                {finalTag}{stageTag}
                {!final && <span className="ml-2 inline-block border border-amber-500/40 px-2 py-0.5 text-[10px] text-amber-300">數據可能更新</span>}
                <div className="mt-2 text-[13px] text-slate-200">{date}</div>
                {box.arena && <div className="text-[11px] text-slate-400">{box.arena}{box.attendance ? ` · ${box.attendance.toLocaleString()} 人` : ''}</div>}
                <div className={`mt-1.5 font-mono text-[11px] ${margin > 0 ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>灰狼{margin > 0 ? '勝' : '敗'} {margin > 0 ? '+' : ''}{margin}</div>
                {vsLink}
                {lineScore}
            </div>
            <div className="order-3">{teamBlock(home, 'home')}</div>
        </div>
    ) : (
        <div className="border-b border-white/10 py-6">
            <div className="font-display text-[34px] font-bold">{meta.matchup} <span className={wl === 'W' ? 'text-[#12A150]' : 'text-[#EF4444]'}>{wl}</span></div>
            <div className="text-[13px] text-slate-400">{date}{docs.team && docs.team.stats && typeof docs.team.stats.PTS === 'number' ? ` · 灰狼 ${docs.team.stats.PTS} 分` : ''}</div>
            {vsLink}
            <div className="mt-3"><UI.Note>這場沒有 box score（2024-25 起才有），所以沒有比分看板、Box Score 與 Four Factors。下方灰狼的單場進階數據照常顯示。</UI.Note></div>
        </div>
    );

    // ── 焦點：兩隊各項最高 ＋ Four Factors ──
    const played = (tri) => box.players.filter(p => p.tricode === tri && p.stats && Object.keys(p.stats).length);
    const leaderOf = (tri, k) => played(tri).reduce((a, b) => (b.stats[k] > (a ? a.stats[k] : -1) ? b : a), null);
    const ff = (t, o) => ({
        efg: (t.FGM + 0.5 * t.FG3M) / t.FGA * 100,
        tov: t.TOV / (t.FGA + 0.44 * t.FTA + t.TOV) * 100,
        orb: t.OREB / (t.OREB + o.DREB) * 100,
        ftr: t.FTM / t.FGA * 100,
    });
    const leaders = box && (
        <UI.Section title="本場焦點" en="Game Leaders" accent="green" sub="兩隊各項最高；Four Factors 由兩隊合計計算（有效命中率、失誤率、進攻籃板率、罰球率）">
            <div className="grid grid-cols-1 border-l border-t border-white/[0.08] sm:grid-cols-3">
                {[['PTS', '得分'], ['REB', '籃板'], ['AST', '助攻']].map(([k, zh]) => (
                    <div key={k} className="border-b border-r border-white/[0.08] px-3 py-2.5">
                        <div className="mb-1 font-mono text-[10px] tracking-[0.14em] text-slate-500">{zh} {k}</div>
                        {['MIN', oppAbbr].map(tri => {
                            const p = leaderOf(tri, k); if (!p) return null;
                            const mine = tri === 'MIN';
                            const pName = mine ? ((byPid[p.personId] || {}).name || p.name) : p.name;
                            return (
                                <div key={tri} className="flex items-center gap-2.5 border-t border-white/[0.06] py-1.5 first:border-t-0">
                                    <UI.Face id={p.personId} name={p.name} size="lg" />
                                    <div className="min-w-0 flex-1 text-[13px]">
                                        {mine ? <a href={playerHref(pName)} className={linkCls}>{p.name}</a> : <span title="對手球員沒有個人頁（只抓灰狼的季資料）">{p.name}</span>}
                                        <div className="font-mono text-[10px] text-slate-500">{tri} · {p.stats.PTS}分 {p.stats.REB}板 {p.stats.AST}助</div>
                                    </div>
                                    <div className={`font-display text-[28px] font-bold leading-none ${mine ? 'text-[#12A150]' : 'text-slate-100'}`}>{p.stats[k]}</div>
                                </div>
                            );
                        })}
                    </div>
                ))}
            </div>
            {(() => {
                const a = ff(minTeam.totals, oppTeam.totals), b = ff(oppTeam.totals, minTeam.totals);
                return (
                    <div className="mt-4 grid grid-cols-2 border-l border-t border-white/[0.08] sm:grid-cols-4">
                        {[['efg', '有效命中率', 'eFG%', false], ['tov', '失誤率', 'TOV%', true], ['orb', '進攻籃板率', 'OREB%', false], ['ftr', '罰球率', 'FTM/FGA', false]].map(([k, zh, en, low]) => {
                            const mWin = low ? a[k] < b[k] : a[k] > b[k];
                            return (
                                <div key={k} className="border-b border-r border-white/[0.08] px-3 py-2.5">
                                    <div className="text-[11px] text-slate-300">{zh}<span className="ml-1.5 font-mono text-[10px] text-slate-500">{en}</span></div>
                                    <div className="mt-1 flex items-baseline justify-between font-display text-[24px] font-semibold tabular-nums">
                                        <span className={mWin ? 'text-[#12A150]' : 'text-slate-200'}>{a[k].toFixed(1)}</span>
                                        <span className={!mWin ? 'text-slate-100' : 'text-slate-500'}>{b[k].toFixed(1)}</span>
                                    </div>
                                    <div className="mt-1.5 flex h-1 gap-0.5"><i className="block bg-[#12A150]" style={{ flex: a[k] }}></i><i className="block bg-[#C4CED2]/40" style={{ flex: b[k] }}></i></div>
                                    <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500"><span>MIN</span><span>{oppAbbr}</span></div>
                                </div>
                            );
                        })}
                    </div>
                );
            })()}
        </UI.Section>
    );

    // ── 本場題材與歷史定位共用：場次寫法（同一季只寫月/日、跨季寫完整日期；賽季＝起始年 10 月到隔年 9 月）──
    const shortMatchup = (m) => String(m || '').replace(/^MIN\s*/, '').replace(/^vs\.\s*/, 'vs ').replace(/^@\s*/, '@');
    const y0 = Number(season.slice(0, 4));
    const sameSeason = (d) => d >= `${y0}-10-01` && d <= `${y0 + 1}-09-30`;
    const when = (r) => `${sameSeason(r.date) ? r.date.slice(5).replace('-', '/') : r.date} ${shortMatchup(r.matchup)}${r.playoffs ? ' 季後賽' : ''}`;
    // 用「多／少」而非「高／低」的指標：越少越好（對應 nba_common.INSIGHT_TEAM_METRICS 的 low）與次數類
    const FEWER_IS_BETTER = new Set(['OPP_PTS', 'TOV']);
    // 標籤框色：綠＝好的方向、紅＝不好的方向、灰＝次數類或已被超越（本場題材、歷史定位標籤共用）
    const CHIP = {
        pos: 'border-[#12A150]/50 text-[#12A150]',
        neg: 'border-[#EF4444]/50 text-[#EF4444]',
        neu: 'border-[#C4CED2]/30 text-slate-300',
    };

    // ── 本場題材：後端 build_insights.py 算好的 wolves_team_games/{date}.insights（文案在這裡組）──
    // 名次截至當場；tag.after＝之後第一場超越它的比賽 → 標籤改灰框並加註；排名範圍 since 起（球員只算灰狼場次）
    const insights = docs.team && docs.team.insights;
    const story = insights && ((insights.cards || []).length > 0 || insights.key) && (() => {
        const since = insights.since || '2022-23';
        const EN = { OPP_PTS: 'OPP PTS' };
        const countLike = (c) => c.tone === 'neu' || FEWER_IS_BETTER.has(c.key);
        const fmt = (k, v) => typeof v !== 'number' ? '—' : /_PCT$/.test(k) ? `${v.toFixed(1)}%` : String(Math.round(v * 10) / 10);
        // inline＝引用用：不附場數括號（避免貼文出現雙層括號）
        const tagText = (c, t, inline = false) => {
            const hi = countLike(c) ? '多' : '高', lo = countLike(c) ? '少' : '低', w = t.side === 'high' ? hi : lo;
            if (t.scope === 'season') return countLike(c) ? `本季最${w}` : t.side === 'high' ? '本季新高' : '本季最低';
            return `${since} 起${t.ties ? '並列' : ''}${t.rank === 1 ? `最${w}` : `第 ${t.rank} ${w}`}${inline ? '' : `（${t.n} 場）`}`;
        };
        // inline＝引用用（不再套括號，貼文裡整段已在括號內）
        const prevText = (c, inline = false) => {
            const t = c.tags[0], p = c.prev;
            if (!p) return '';
            const w = t.side === 'high' ? (countLike(c) ? '多' : '高') : (countLike(c) ? '少' : '低');
            const lead = t.rank > 1 ? `最${w}` : t.ties ? '追平' : countLike(c) ? '前紀錄' : `前${w}`;
            return inline ? `${lead} ${fmt(c.key, p.value)}，${when(p)}` : `${lead} ${fmt(c.key, p.value)}（${when(p)}）`;
        };
        const afterOf = (c) => c.tags.map(t => t.after).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
        const FF = { efg: ['有效命中率', 'eFG%'], tov: ['失誤率', 'TOV%'], orb: ['進攻籃板率', 'OREB%'], ftr: ['罰球率', 'FTM/FGA'] };
        const inSplits = (k) => ALL_DEFS.some(d => d.metrics.some(x => x.key === k));
        const teamMetricHref = (k) => '#' + window.UrlState.serialize({ viewMode: 'TEAM', activeTab: 'splits', ...seasonState, focusMetric: k, highlightDate: date });
        const cell = 'min-w-0 border-b border-r border-white/[0.08] px-3 py-2.5';

        const card = (c, i) => {
            const isTeam = c.kind === 'team';
            const mp = isTeam ? null : minPlayers.find(p => Number(p.pid) === Number(c.pid));
            const who = isTeam ? '灰狼' : (mp ? mp.name : c.name);
            const en = EN[c.key] || metaOf(c.key).englishLabel || c.key;
            const value = fmt(c.key, c.value);
            const after = afterOf(c);
            const tags = c.tags.map(t => tagText(c, t));
            const note = [prevText(c), after ? `之後被 ${when(after)}（${fmt(c.key, after.value)}）超越` : ''].filter(Boolean).join(' · ');
            const labelEl = !inSplits(c.key) ? c.label
                : <a href={isTeam ? teamMetricHref(c.key) : metricHref(who, c.key)} className={linkCls} title="看這項指標的逐場走勢（圈出這場）">{c.label}</a>;
            const quoteNote = [c.tags.map(t => tagText(c, t, true)).join('、'), prevText(c, true)].filter(Boolean).join('；');
            return (
                <div key={i} className={cell}>
                    <div className="flex items-baseline gap-1.5">
                        <span className="shrink-0 font-mono text-[10px] text-slate-500">{isTeam ? '全隊' : '個人'}</span>
                        <span className="min-w-0 truncate text-[14px] font-medium text-slate-100">
                            {mp ? <a href={playerHref(mp.name)} className={linkCls}>{who}</a> : who}・{labelEl}
                        </span>
                        <span className="ml-auto shrink-0 pl-1.5 font-display text-[22px] font-semibold leading-none tabular-nums text-slate-50">{value}</span>
                        <UI.Info k={c.key} align="right"
                            cite={() => [who === '灰狼' ? '灰狼全隊' : who, gameCtx, `${c.label}（${en}） ${value}（${quoteNote}）`, '資料：NBA.com Stats', `${location.origin}${location.pathname}${location.hash}`].join('｜')}
                            quote={() => window.Quote.make({ subject: isTeam ? '灰狼全隊' : who, context: gameCtx, label: c.label, en, gkey: c.key,
                                values: [{ tag: '', value, unit: '' }], note: quoteNote || null, asOf: 'none' })} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {c.tags.map((t, j) => (
                            <span key={j} className={`inline-flex items-center whitespace-nowrap rounded-sm border px-1.5 text-[11px] leading-[18px] ${CHIP[t.after ? 'neu' : c.tone] || CHIP.neu}`}>{tags[j]}</span>
                        ))}
                        {note && <span className="font-mono text-[11px] text-slate-500">{note}</span>}
                    </div>
                </div>
            );
        };

        const k = insights.key, kf = k && k.factors && k.factors[k.factor];
        const keyCell = kf && (
            <div className={`${cell} bg-[#C4CED2]/[0.04]`}>
                <div className="flex items-baseline gap-1.5">
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">勝負關鍵</span>
                    <span className="min-w-0 truncate text-[14px] font-bold text-slate-100">{FF[k.factor][0]}<span className="ml-1.5 font-mono text-[10px] font-normal text-slate-500">{FF[k.factor][1]}</span></span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                    <span className={`font-display text-[22px] font-semibold leading-none tabular-nums ${k.win ? 'text-[#12A150]' : 'text-[#EF4444]'}`}>{kf.min.toFixed(1)}</span>
                    <span className="font-mono text-[11px] text-slate-500">vs {k.oppAbbr} {kf.opp.toFixed(1)}</span>
                </div>
                <div className="mt-1 text-[11px] leading-snug text-slate-500">Four Factors 依權重（40／25／20／15）換算，對這場{k.win ? '勝' : '敗'}場貢獻最大的一項</div>
            </div>
        );

        return (
            <UI.Section title="本場題材" en="Story Leads" accent="silver"
                sub={`名次截至當場（只和這場之前的比賽比）· 排名範圍 ${since} 起，球員只算灰狼場次 · 灰框＝次數類，或之後已被超越 · 點「?」複製或加入引用籃`}>
                {/* 每格要放「誰・指標＋數字＋標籤」，比本場焦點寬：640 寬三欄會把名字截掉 → 768 起兩欄、1024 起三欄 */}
                <div className="grid grid-cols-1 border-l border-t border-white/[0.08] md:grid-cols-2 lg:grid-cols-3">
                    {keyCell}
                    {(insights.cards || []).map(card)}
                </div>
            </UI.Section>
        );
    })();

    // ── 歷史定位 ──
    // 「本場 vs 季平均」格子：後端 insights.marks 的前 3 名標籤（markBadge，門檻在 nba_common.INSIGHT_MARK_RULES）
    // Box Score 展開列「?」小卡：點開才讀該員 HISTORY_RULES.since 起各季逐場 bundle（loadSeasonGames 有記憶體快取），
    //   算「現在」排名（含之後的比賽）；前後 reportPct% 寫名次、其餘寫中段；「自 X 以來」相隔 ≥ sinceGap 場才寫
    const HR = window.HISTORY_RULES;
    const histSeasons = () => {
        const out = [];
        for (let y = Number(HR.since.slice(0, 4)); y <= Number(window.CURRENT_SEASON.slice(0, 4)); y++) out.push(`${y}-${String((y + 1) % 100).padStart(2, '0')}`);
        return out;
    };
    // 命中率類寫高／低；次數類（neutral、名稱以「次數／數」結尾，如傳球次數、觸球總數）與越少越好的次數（失誤）寫多／少
    const histWord = (k, side) => {
        const m = metaOf(k), cnt = m.unit !== '%' && !/_PCT$/.test(k) && (m.neutral || m.betterIsLarger === false || /數$/.test(m.label || ''));
        return side === 'high' ? (cnt ? '多' : '高') : (cnt ? '少' : '低');
    };
    const playerHistory = async (pid, k) => {
        if (!pid || !window.loadSeasonGames) return null;
        const lists = await Promise.all(histSeasons().flatMap(s => ['regular', 'playoffs'].map(t =>
            window.loadSeasonGames(s, t, 'PLAYER', pid).then(r => (r.games || []).map(g => ({ ...g, playoffs: t === 'playoffs' }))))));
        const den = (RATIO[k] || [])[1];
        const ok = (st) => st && typeof st[k] === 'number' && (!den || (st[den] || 0) >= HR.minAtt);
        const games = [].concat(...lists).filter(g => ok(g.stats)).sort((a, b) => (a.date < b.date ? -1 : 1));
        const me = games.find(g => g.date === date);
        if (!me) return null;   // 本場不符門檻（命中率出手太少）或還沒併入 bundle
        const x = me.stats[k], n = games.length, title = `${HR.since} 起 · 灰狼場次`;
        if (n < HR.minN) return { title, main: `灰狼才 ${n} 場，樣本少`, sub: '', note: '' };
        const above = games.filter(g => g.stats[k] > x).length, below = games.filter(g => g.stats[k] < x).length, ties = n - above - below - 1;
        const pHi = (above + ties / 2) / n * 100, pLo = (below + ties / 2) / n * 100;   // 中位名次：並列算一半
        const side = pHi < HR.reportPct ? 'high' : pLo < HR.reportPct ? 'low' : null;
        if (!side) return { title, main: `中段（前 ${Math.round(pHi)}%，${n} 場）`, sub: '', note: '' };
        const w = histWord(k, side), rank = (side === 'high' ? above : below) + 1;
        const rankTxt = `灰狼 ${n} 場${ties ? '並列' : ''}第 ${rank} ${w}`;
        // 往前找最近一場「至少這麼高（低）」的比賽
        const idx = games.indexOf(me);
        let j = idx - 1;
        while (j >= 0 && !(side === 'high' ? games[j].stats[k] >= x : games[j].stats[k] <= x)) j--;
        const ref = j >= 0 ? games[j] : null;
        const sub = !ref ? `當時為 ${HR.since} 起最${w}`
            : idx - j - 1 >= HR.sinceGap ? `自 ${when(ref)}（${fmtV(k, ref.stats[k])}）以來最${w}` : '';
        return { title, main: `${rankTxt}（${side === 'high' ? '前' : '後'} ${Math.max(1, Math.round(side === 'high' ? pHi : pLo))}%）`, sub,
            note: ref && sub ? `${rankTxt}，自 ${when(ref)} 以來最${w}` : rankTxt };
    };
    const markBadge = (pid, k) => {
        const mk = insights && insights.marks && (insights.marks[String(pid)] || {})[k];
        if (!mk) return null;
        const m = metaOf(k), good = (mk.side === 'high') === (m.betterIsLarger !== false);
        return (
            <span title={`${HR.since} 起他所有灰狼場次中的名次（含之後的比賽）`}
                className={`ml-auto self-center whitespace-nowrap rounded-sm border px-1.5 text-[11px] leading-[18px] ${CHIP[m.neutral ? 'neu' : good ? 'pos' : 'neg']}`}>
                灰狼{mk.ties ? '並列' : ''}第 {mk.rank} {histWord(k, mk.side)}
            </span>
        );
    };

    // ── 展開列：該員單場進階（Tracking／最近防守者／Hustle）vs 季平均 ──
    const EXP_GROUPS = [...(window.trackingDefs || []).filter(d => ['Touches', 'Drives', 'CatchShoot', 'PullUpShot', 'Passing', 'Rebounding'].includes(d.id)),
        ...(window.defenseDefs || []).filter(d => (window.GAME_DEFENSE_IDS || []).includes(d.id))];
    const metricRow = (name, k, v, avg, ent, link = true, sub = null) => {
        if (tooFew(k, ent)) v = null;   // 顯示「—」、不判好壞、不給引用
        const m = metaOf(k), j = judge(k, v, avg, ent), frac = fracOf(k, ent);
        return (
            <div key={k} title={((window.GLOSSARY || {})[k] || {}).def || undefined}
                className={`-mx-1.5 flex items-baseline justify-between gap-2 border-b border-dotted border-white/10 px-1.5 py-1 text-[12px] ${j.good ? 'bg-[#12A150]/10 shadow-[inset_2px_0_0_#12A150]' : ''}`}>
                <span className="min-w-0">
                    {link ? <a href={metricHref(name, k)} className={`text-slate-200 ${linkCls}`}>{window.metricLabel(m)}</a> : <span className="text-slate-200">{window.metricLabel(m)}</span>}
                    {typeof v === 'number' && <UI.Info k={k}
                        history={ADV_META[k] ? undefined : () => playerHistory(pidOf(name), k)}
                        quote={(h) => window.Quote.make({ subject: name, label: ADV_META[k] ? `在場${m.label}` : window.metricLabel(m), en: m.englishLabel, gkey: k,
                            values: [{ value: fmtV(k, v) }], note: (h && h.note) || null, better: m.neutral ? null : (m.betterIsLarger === false ? 'low' : 'high'), asOf: 'none' })} />}
                    {m.englishLabel && <span className="block font-mono text-[9px] text-slate-500">{m.englishLabel}</span>}
                </span>
                <span className="shrink-0 text-right">
                    <b className={`font-mono font-semibold ${j.good ? 'text-[#12A150]' : 'text-slate-100'}`}>{fmtV(k, v)}</b>
                    {frac && <span className="ml-1 font-mono text-[10px] text-slate-500">{frac}</span>}
                    {j.small && <span className="ml-1 text-[10px] text-amber-300/80">樣本少</span>}
                    <span className="block font-mono text-[10px] text-slate-500">季均 {avg === undefined ? '…' : fmtV(k, avg, true)}</span>
                    {sub && <span className="block font-mono text-[10px] text-slate-500">{sub}</span>}
                </span>
            </div>
        );
    };
    // 球員本場一行（引用籃 kind 'line'）：得分籃板助攻、投籃（有三分出手才括號三分）、有罰球出手才寫罰球、抄截／阻攻 ≥ 2 才寫、正負值
    const statLine = (s) => {
        if (!s || typeof s.PTS !== 'number') return null;
        const pm = typeof s.PLUS_MINUS === 'number' ? Math.round(s.PLUS_MINUS) : null;
        return [`${s.PTS} 分 ${s.REB} 籃板 ${s.AST} 助攻`, `投籃 ${s.FGM}/${s.FGA}${s.FG3A ? `（三分 ${s.FG3M}/${s.FG3A}）` : ''}`,
            s.FTA ? `罰球 ${s.FTM}/${s.FTA}` : '', s.STL >= 2 ? `${s.STL} 抄截` : '', s.BLK >= 2 ? `${s.BLK} 阻攻` : '',
            pm == null ? '' : `${pm > 0 ? '+' : ''}${pm}`].filter(Boolean).join('、');
    };
    const expandRow = (p) => {
        const ent = p.adv;
        const avgAgg = avgCache[p.pid];
        // 效率：box 的在場效率＋單場 On/Off 不在場（灰狼才有），季均＝此場之前各場依回合數加權（GameAgg ON_*_RATING）
        const bs = p.box && p.box.stats;
        const hasEff = !!(bs && typeof bs.OFF_RATING === 'number');
        const effAvg = (k) => avgAgg === undefined ? undefined : (avgAgg && typeof avgAgg['ON_' + k] === 'number' ? avgAgg['ON_' + k] : null);
        if (!ent && !hasEff) return <UI.Note>這位球員本場沒有進階數據</UI.Note>;
        const groups = ent ? EXP_GROUPS.map(d => ({ d, ms: d.metrics.filter(m => typeof ent[m.key] === 'number') })).filter(g => g.ms.length) : [];
        const line = statLine(bs);
        const addLine = () => {
            const r = window.Quote.add(window.Quote.make({ kind: 'line', subject: p.name, label: '本場數據', en: 'Box Score', gkey: 'BOX_LINE', values: [{ value: line }], asOf: 'none' }));
            UI.toast(r.added ? `已加入引用籃（共 ${r.total} 項）` : '這一行已在引用籃裡');
        };
        return (
            <div className="px-3 pb-3 pt-2 sm:pl-10">
                {avgFail(p.pid)}
                {line && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border border-dashed border-white/15 px-2.5 py-2">
                        <p className="min-w-0 text-[12px] leading-relaxed text-slate-300">
                            <span className="block font-mono text-[10px] text-slate-500">本場數據 · 加入引用籃會寫成這一行</span>{line}</p>
                        <button type="button" onClick={addLine}
                            className="inline-flex min-h-[28px] shrink-0 items-center whitespace-nowrap rounded-full border border-white/15 px-3 text-[12px] text-slate-300 hover:border-[#12A150] hover:text-[#12A150]">＋ 加入本場數據</button>
                    </div>
                )}
                <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                    {hasEff && (
                        <div>
                            <h4 className="mb-1 font-mono text-[10px] tracking-[0.1em] text-slate-500">效率（在場）</h4>
                            {['OFF_RATING', 'DEF_RATING', 'NET_RATING'].map(k => metricRow(p.name, k, bs[k],
                                effAvg(k), bs, false,
                                typeof bs['OFF_' + k] === 'number' ? `不在場 ${fmtV(k, bs['OFF_' + k])}` : null))}
                        </div>
                    )}
                    {groups.map(({ d, ms }) => (
                        <div key={d.id}>
                            <h4 className="mb-1 font-mono text-[10px] tracking-[0.1em] text-slate-500">{d.title}</h4>
                            {ms.map(m => metricRow(p.name, m.key, ent[m.key], avgAgg === undefined ? undefined : (avgAgg ? avgAgg[m.key] : null), ent))}
                        </div>
                    ))}
                </div>
                <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                    <span className="inline-block h-3 w-3 bg-[#12A150]/25 shadow-[inset_2px_0_0_#12A150]" aria-hidden="true"></span>
                    優於賽前季平均（失誤率、對手命中率越低越好；觸球、切入次數等次數類不標色）· 比率類出手少於 {MIN_N} 次標「樣本少」· 點指標名稱看逐場走勢 · 滑過看定義
                    {hasEff && <span>· 效率＝在場時球隊每 100 回合得失分，季均＝這場之前各場依回合數加權，「不在場」＝他坐板凳時</span>}
                    {avgAgg === null && <span className="text-amber-300/80">（本季沒有更早的逐場資料，無季平均）</span>}
                </p>
            </div>
        );
    };

    // ── Box Score ──
    const BOX_COLS = [['MIN', 'MIN'], ['PTS', 'PTS'], ['FG', 'FG'], ['FG_PCT', 'FG%'], ['3P', '3P'], ['FG3_PCT', '3P%'], ['FT', 'FT'], ['OREB', 'OREB'], ['DREB', 'DREB'], ['REB', 'REB'], ['AST', 'AST'], ['STL', 'STL'], ['BLK', 'BLK'], ['TOV', 'TOV'], ['PF', 'PF'], ['PLUS_MINUS', '+/-']];
    // 進階欄組（bx=adv）：效率對球員是在場時球隊每 100 回合得失分；「不在場」只有灰狼（單場 On/Off）
    const ADV_COLS = [['MIN', 'MIN'], ['POSS', 'POSS'], ['OFF_RATING', 'OffRtg'], ['DEF_RATING', 'DefRtg'], ['NET_RATING', 'NetRtg'],
        ['USG_PCT', 'USG%'], ['TS_PCT', 'TS%'], ['AST_PCT', 'AST%'], ['REB_PCT', 'REB%'], ['PIE', 'PIE']];
    const OFFCOURT_COLS = [['OFF_OFF_RATING', 'OffRtg'], ['OFF_DEF_RATING', 'DefRtg']];
    const COL_TITLE = { POSS: '回合數（在場時）', OFF_RATING: '進攻效率：在場時球隊每 100 回合得分', DEF_RATING: '防守效率：在場時球隊每 100 回合失分（越低越好）',
        NET_RATING: '淨效率：進攻效率 − 防守效率', USG_PCT: '使用率：在場時由他結束的回合比例', TS_PCT: '真實命中率：三分與罰球都算進去的得分效率',
        AST_PCT: '助攻率：在場時隊友進球中由他助攻的比例', REB_PCT: '籃板率：在場時搶下的可搶籃板比例', PIE: 'PIE：本場所有數據中由他貢獻的比例（NBA 綜合指標）',
        OFF_OFF_RATING: '不在場進攻效率：他坐板凳時球隊每 100 回合得分', OFF_DEF_RATING: '不在場防守效率：他坐板凳時球隊每 100 回合失分' };
    const ADV_KEYS = new Set([...ADV_COLS, ...OFFCOURT_COLS].map(c => c[0]).filter(k => k !== 'MIN'));
    const hasAdvBox = !!(box && box.players.some(p => p.stats && typeof p.stats.OFF_RATING === 'number'));
    const advView = hasAdvBox && gameBox === 'adv';
    const TOP_KEYS = ['PTS', 'REB', 'AST', 'STL', 'BLK'];
    const sideTri = boxSide === 'MIN' ? 'MIN' : oppAbbr;
    const sidePlayers = box ? box.players.filter(p => p.tricode === sideTri) : [];
    const sideTeam = box ? box.teams.find(t => t.tricode === sideTri) : null;
    const cols = advView ? [...ADV_COLS, ...(sideTri === 'MIN' ? OFFCOURT_COLS : [])] : BOX_COLS;
    const activeP = sidePlayers.filter(p => p.stats && Object.keys(p.stats).length);
    const topOf = (k) => Math.max(0, ...activeP.map(p => p.stats[k] || 0));
    const cell = (s, k) => {
        if (ADV_KEYS.has(k)) {
            const v = s[k];
            if (typeof v !== 'number') return '—';
            if (k === 'POSS') return String(Math.round(v));
            return k === 'NET_RATING' ? window.fixSigned(v) : window.fix1(v);
        }
        if (k === 'FG') return `${s.FGM}-${s.FGA}`;
        if (k === '3P') return `${s.FG3M}-${s.FG3A}`;
        if (k === 'FT') return `${s.FTM}-${s.FTA}`;
        if (k === 'FG_PCT') return s.FGA ? s.FG_PCT.toFixed(1) : '—';
        if (k === 'FG3_PCT') return s.FG3A ? s.FG3_PCT.toFixed(1) : '—';
        if (k === 'PLUS_MINUS') return s.PLUS_MINUS > 0 ? `+${s.PLUS_MINUS}` : String(s.PLUS_MINUS);
        return s[k] == null ? '' : String(s[k]);
    };
    const tdCls = (s, k) => {
        if (k === 'NET_RATING') return s.NET_RATING > 0 ? 'text-[#12A150]' : s.NET_RATING < 0 ? 'text-[#EF4444]' : '';
        if (ADV_KEYS.has(k)) return '';
        if (k === 'PLUS_MINUS') return s.PLUS_MINUS > 0 ? 'text-[#12A150]' : s.PLUS_MINUS < 0 ? 'text-[#EF4444]' : '';
        if (k === 'PTS') return TOP_KEYS.includes(k) && s[k] > 0 && s[k] === topOf(k) ? 'font-semibold text-[#12A150]' : 'font-semibold text-slate-50';
        return TOP_KEYS.includes(k) && s[k] > 0 && s[k] === topOf(k) ? 'font-semibold text-[#12A150]' : '';
    };
    // 手機名字縮成「J. McDaniels」：首欄是 sticky，全名會吃掉一半寬度、數字只剩兩欄看得到
    const shortName = (n) => {
        const parts = String(n || '').split(' ');
        if (parts.length < 2) return n;
        return (<><span className="sm:hidden">{parts[0][0]}. {parts.slice(1).join(' ')}</span><span className="hidden sm:inline">{n}</span></>);
    };
    // 對手球員展開：只有本場數據一行可加入引用籃（對手沒有逐場季資料，不做進階與季平均）；主體寫「名字（拓荒者）」
    const oppExpand = (p) => {
        const line = statLine(p.stats);
        if (!line) return <UI.Note>這位球員本場沒有數據</UI.Note>;
        const addLine = () => {
            const r = window.Quote.add(window.Quote.make({ kind: 'line', subject: `${p.name}（${window.teamName(oppAbbr)}）`, label: '本場數據', en: 'Box Score', gkey: 'BOX_LINE', values: [{ value: line }], asOf: 'none' }));
            UI.toast(r.added ? `已加入引用籃（共 ${r.total} 項）` : '這一行已在引用籃裡');
        };
        return (
            <div className="px-3 pb-3 pt-2 sm:pl-10">
                <div className="flex flex-wrap items-center justify-between gap-2 border border-dashed border-white/15 px-2.5 py-2">
                    <p className="min-w-0 text-[12px] leading-relaxed text-slate-300">
                        <span className="block font-mono text-[10px] text-slate-500">本場數據 · 加入引用籃會寫成這一行</span>{line}</p>
                    <button type="button" onClick={addLine}
                        className="inline-flex min-h-[28px] shrink-0 items-center whitespace-nowrap rounded-full border border-white/15 px-3 text-[12px] text-slate-300 hover:border-[#12A150] hover:text-[#12A150]">＋ 加入本場數據</button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">對手球員只有本場 box，沒有進階與季平均</p>
            </div>
        );
    };
    const boxRow = (p) => {
        const mine = sideTri === 'MIN';
        const mp = mine ? minPlayers.find(x => x.pid === p.personId) : null;
        const dnp = !p.stats || !Object.keys(p.stats).length;
        const canOpen = !dnp && (mine ? !!mp : true);
        const open = mine ? !!(mp && expanded && expanded.pid === p.personId) : oppOpen === p.personId;
        const toggle = () => {
            if (!canOpen) return;
            if (mine) onExpand(open ? '' : tokenOf(mp));
            else setOppOpen(open ? null : p.personId);
        };
        const nameEl = mine && mp
            ? <a href={playerHref(mp.name)} onClick={e => e.stopPropagation()} className={linkCls}>{shortName(p.name)}</a>
            : <span title={mine ? undefined : '對手球員沒有個人頁（只抓灰狼的季資料）'}>{shortName(p.name)}</span>;
        return (
            <React.Fragment key={p.personId}>
                <tr onClick={canOpen ? toggle : undefined} className={`border-b border-white/[0.05] ${canOpen ? 'cursor-pointer hover:bg-white/[0.03]' : ''} ${open ? 'bg-[#12A150]/[0.07]' : ''}`}>
                    <th scope="row" className="sticky left-0 bg-[#0A1626] px-2 py-1.5 text-left font-normal whitespace-nowrap">
                        <span className="inline-block w-6 font-mono text-[10px] text-slate-500">{p.jersey}</span>
                        {nameEl}
                        {p.position && <span className="ml-1.5 font-mono text-[10px] text-slate-500 max-sm:hidden">{p.position}</span>}
                        {canOpen && <span className="ml-2 font-mono text-[10px] text-slate-500">{open ? '▴' : '▾'}<span className="max-sm:hidden">{open ? ' 收合' : mine ? ' 進階' : ' 本場'}</span></span>}
                    </th>
                    {dnp ? (
                        <td colSpan={cols.length} className="px-2 py-1.5 text-left text-[12px] text-slate-500">{p.comment || 'DNP'}</td>
                    ) : cols.map(([k]) => (
                        <td key={k} className={`px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${tdCls(p.stats, k)}`}>{cell(p.stats, k)}</td>
                    ))}
                </tr>
                {open && <UI.ExpandRow colSpan={cols.length + 1} className="bg-[#12A150]/[0.04]">{mine ? expandRow(mp) : oppExpand(p)}</UI.ExpandRow>}
            </React.Fragment>
        );
    };
    // CSV 含兩隊；進階欄組時「不在場」只有灰狼有值（對手為「—」）
    const csvCols = advView ? [...ADV_COLS, ...OFFCOURT_COLS] : BOX_COLS;
    const boxCsv = () => ({
        header: ['球隊', '球員', '背號', '先發', ...csvCols.map(c => OFFCOURT_COLS.includes(c) ? `不在場 ${c[1]}` : c[1])],
        rows: box.players.map(p => [p.tricode, p.name, p.jersey, p.starter ? '先發' : '', ...(p.stats && Object.keys(p.stats).length ? csvCols.map(([k]) => cell(p.stats, k)) : csvCols.map((c, i) => i === 0 ? (p.comment || 'DNP') : ''))]),
    });
    const boxSection = box && (
        <UI.Section title="Box Score" en={advView ? 'Advanced' : 'Traditional'} accent="silver"
            sub={advView
                ? '效率＝在場時球隊每 100 回合得失分（NetRtg 綠正紅負）；「不在場」＝他坐板凳時，只有灰狼 · 點灰狼球員那一列展開本場進階'
                : '點灰狼球員那一列展開本場進階（網址會記住，可分享）、點對手球員那一列可把本場數據加入引用籃；點名字到球員頁 · 綠字＝該欄全隊最高'}
            right={<>
                {hasAdvBox && <UI.Seg ariaLabel="Box Score 欄組" size="sm" value={advView ? 'adv' : 'trad'} onChange={v => onGameBox(v === 'adv' ? 'adv' : '')}
                    options={[{ value: 'trad', label: '傳統' }, { value: 'adv', label: '進階' }]} />}
                <UI.Seg ariaLabel="Box Score 球隊" size="sm" value={boxSide} onChange={setBoxSide}
                    options={[{ value: 'MIN', label: 'MIN 灰狼' }, { value: 'OPP', label: `${oppAbbr} 對手` }]} />
                <UI.ExportMenu title={`Box Score${advView ? '（進階）' : ''} ${date} ${meta.matchup || ''}`} getNode={() => boxRef.current} csv={boxCsv} />
            </>}>
            <div ref={boxRef} className="overflow-x-auto border-t border-white/[0.08]" style={UI.scrollHint}>
                <table className={`w-full border-collapse text-[13px] ${advView ? 'min-w-[760px]' : 'min-w-[820px]'}`}>
                    <caption className="sr-only">{sideTri} Box Score</caption>
                    <thead><tr className="border-b border-white/15">
                        <th scope="col" className="sticky left-0 bg-[#0A1626] px-2 py-2 text-left font-mono text-[10px] font-normal text-slate-500">球員</th>
                        {cols.map(([k, l]) => <th key={k} scope="col" title={COL_TITLE[k]} className="px-2 py-2 text-right font-mono text-[10px] font-normal text-slate-500">
                            {OFFCOURT_COLS.some(c => c[0] === k) && <span className="block font-sans text-slate-400">不在場</span>}{l}</th>)}
                    </tr></thead>
                    <tbody>
                        <tr><td colSpan={cols.length + 1} className="px-2 pt-3 pb-1 font-mono text-[10px] tracking-[0.14em] text-slate-500">先發 STARTERS</td></tr>
                        {sidePlayers.filter(p => p.starter).map(boxRow)}
                        <tr><td colSpan={cols.length + 1} className="px-2 pt-3 pb-1 font-mono text-[10px] tracking-[0.14em] text-slate-500">替補 BENCH</td></tr>
                        {sidePlayers.filter(p => !p.starter).map(boxRow)}
                        {sideTeam && (
                            <tr className="border-t border-white/20 font-semibold text-slate-50">
                                <th scope="row" className="sticky left-0 bg-[#0A1626] px-2 py-2 text-left">合計</th>
                                {cols.map(([k]) => <td key={k} className="px-2 py-2 text-right font-mono tabular-nums">{['MIN', 'PLUS_MINUS', 'USG_PCT', 'OFF_OFF_RATING', 'OFF_DEF_RATING'].includes(k) ? '' : cell(sideTeam.totals, k)}</td>)}
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
            {(box.inactives || []).filter(p => p.tricode === sideTri).length > 0 && (
                <p className="mt-2 text-[12px] text-slate-400"><span className="mr-2 font-mono text-[10px] text-slate-500">INACTIVE</span>
                    {box.inactives.filter(p => p.tricode === sideTri).map(p => `${p.jersey ? '#' + p.jersey + ' ' : ''}${p.name}`).join('　')}</p>
            )}
        </UI.Section>
    );
    // 沒有 box 的舊場次：灰狼球員清單（只有進階）
    const noBoxPlayers = !box && minPlayers.length > 0 && (
        <UI.Section title="灰狼球員本場進階" en="Tracking" accent="silver" sub="點球員展開本場進階；點名字到球員頁">
            <div className="border-t border-white/[0.08]">
                {minPlayers.map(p => {
                    const open = expanded && expanded.pid === p.pid;
                    return (
                        <div key={p.pid || p.name} className={`border-b border-white/[0.06] ${open ? 'bg-[#12A150]/[0.05]' : ''}`}>
                            <button type="button" onClick={() => onExpand(open ? '' : tokenOf(p))} className="flex w-full items-center justify-between px-2 py-2 text-left text-[13px] hover:bg-white/[0.03]">
                                <a href={playerHref(p.name)} onClick={e => e.stopPropagation()} className={linkCls}>{p.name}</a>
                                <span className="font-mono text-[11px] text-slate-500">{p.adv && typeof p.adv.PTS === 'number' ? `${p.adv.PTS} 分 · ` : ''}{open ? '▴ 收合' : '▾ 進階'}</span>
                            </button>
                            {open && expandRow(p)}
                        </div>
                    );
                })}
            </div>
        </UI.Section>
    );

    // ── 球隊對比（鏡像長條）──
    const MS = (docs.team && docs.team.stats) || {}, OS = (docs.team && docs.team.opp) || null;
    const T = box ? minTeam.totals : null, O = box ? oppTeam.totals : null;
    const pctOf = (a, b) => (typeof a === 'number' && b ? a / b * 100 : null);
    // 四因素（Dean Oliver）＋效率：全由兩隊 box 合計算；失誤率有回合數用回合數（同全隊進階 TM_TOV_PCT），舊場次用估計回合
    const tovPct = (t) => typeof t.POSS === 'number' && t.POSS ? t.TOV / t.POSS * 100 : (t.FGA + 0.44 * t.FTA + t.TOV ? t.TOV / (t.FGA + 0.44 * t.FTA + t.TOV) * 100 : null);
    const FOUR = box ? [
        ['EFG_PCT', T.FGA ? (T.FGM + 0.5 * T.FG3M) / T.FGA * 100 : null, O.FGA ? (O.FGM + 0.5 * O.FG3M) / O.FGA * 100 : null],
        ['TM_TOV_PCT', tovPct(T), tovPct(O)],
        ['OREB_PCT', pctOf(T.OREB, T.OREB + O.DREB), pctOf(O.OREB, O.OREB + T.DREB)],
        ['FT_RATE', T.FGA ? T.FTM / T.FGA : null, O.FGA ? O.FTM / O.FGA : null],
        ['OFF_RATING', T.OFF_RATING, O.OFF_RATING], ['PACE', T.PACE, O.PACE],
    ] : [];
    // 投籃分區：灰狼與對手的單場分區（stats／opp），附命中／出手
    const CMP_ZONES = [['RA', '合理衝撞區', 'RA FG%'], ['PAINT', '禁區非 RA', 'Paint FG%'], ['MID', '中距離', 'Mid FG%'], ['C3', '底角三分', 'Corner 3 FG%'], ['AB3', '非底角三分', 'AB3 FG%']];
    const frac = (S, z) => S && typeof S[z + '_FGA'] === 'number' ? `${S[z + '_FGM']}/${S[z + '_FGA']}` : '';
    const CMP = [
        ['基本 BOX', box ? [
            ['FG_PCT', pctOf(T.FGM, T.FGA), pctOf(O.FGM, O.FGA)], ['FG3_PCT', pctOf(T.FG3M, T.FG3A), pctOf(O.FG3M, O.FG3A)], ['FT_PCT', pctOf(T.FTM, T.FTA), pctOf(O.FTM, O.FTA)],
            ['REB', T.REB, O.REB], ['OREB', T.OREB, O.OREB], ['AST', T.AST, O.AST], ['STL', T.STL, O.STL], ['BLK', T.BLK, O.BLK], ['TOV', T.TOV, O.TOV], ['PF', T.PF, O.PF],
        ] : []],
        ['四因素 FOUR FACTORS', FOUR],
        ['投籃分區 SHOT ZONES', CMP_ZONES.map(([z]) => [`${z}_FG_PCT`, pctOf(MS[z + '_FGM'], MS[z + '_FGA']), OS ? pctOf(OS[z + '_FGM'], OS[z + '_FGA']) : null, frac(MS, z), frac(OS, z)])],
        ['TRACKING', ['TOUCHES', 'PASSES_MADE', 'DRIVES', 'POTENTIAL_AST', 'CATCH_SHOOT_EFG_PCT', 'PULL_UP_EFG_PCT'].map(k => [k, MS[k], OS ? OS[k] : null])],
        ['HUSTLE', ['DEFLECTIONS', 'CONTESTED_SHOTS', 'SCREEN_ASSISTS', 'SCREEN_AST_PTS', 'LOOSE_BALLS', 'BOX_OUTS', 'CHARGES_DRAWN'].map(k => [k, MS[k], OS ? OS[k] : null])],
    ].map(([g, rows]) => [g, rows.filter(r => typeof r[1] === 'number')]).filter(([, rows]) => rows.length);
    const LOW_BETTER = new Set(['TOV', 'PF', 'TM_TOV_PCT']);
    const NEUTRAL = new Set(['PACE']);
    const ZONE_LABEL = Object.fromEntries(CMP_ZONES.map(([z, zh, en]) => [`${z}_FG_PCT`, [zh, en]]));
    const cmpLabel = (k) => ({ OREB: ['進攻籃板', 'OREB'], PF: ['犯規', 'PF'], EFG_PCT: ['有效命中率', 'eFG%'], TM_TOV_PCT: ['失誤率', 'TOV%'], OREB_PCT: ['進攻籃板率', 'OREB%'],
        FT_RATE: ['罰球率', 'FT/FGA'], OFF_RATING: ['進攻效率', 'OffRtg'], PACE: ['節奏', 'Pace'] }[k] || ZONE_LABEL[k] || [metaOf(k).label, metaOf(k).englishLabel]);
    const cmpFmt = (k, v) => typeof v !== 'number' ? '—' : k === 'FT_RATE' ? v.toFixed(3).replace(/^0/, '')
        : /_PCT$/.test(k) || k === 'OFF_RATING' || k === 'PACE' ? v.toFixed(1) : (Number.isInteger(v) ? v : v.toFixed(1));
    // 引用籃：兩隊並列（A vs. B）；分區附命中／出手
    const cmpQuote = ([k, a, b, fa, fb]) => {
        const [zh, en] = cmpLabel(k), pct = /_PCT$/.test(k);
        const qv = (v, fr) => `${cmpFmt(k, v)}${pct && typeof v === 'number' ? '%' : ''}${fr ? `（${fr}）` : ''}`;
        return window.Quote.make({ kind: 'compare', sep: 'vs.', subject: '', label: ZONE_LABEL[k] ? `${zh}命中率` : zh, en, gkey: k, asOf: 'none',
            better: NEUTRAL.has(k) ? null : LOW_BETTER.has(k) ? 'low' : 'high',
            values: [{ tag: '灰狼', value: qv(a, fa) }, { tag: window.teamName(oppAbbr), value: qv(b, fb) }] });
    };
    const addGroup = (rows) => {
        const ok = rows.filter(r => typeof r[2] === 'number');
        const n = ok.filter(r => window.Quote.add(cmpQuote(r)).added).length;
        UI.toast(n ? `已加入引用籃 ${n} 項${n < ok.length ? `（${ok.length - n} 項已在籃子裡）` : ''}` : '這組都已在引用籃裡');
    };
    const cmpSection = CMP.length > 0 && (
        <UI.Section title="球隊對比" en="Team Comparison" accent="blue"
            sub={`左灰狼、右 ${oppAbbr}；條長以兩隊合計為分母，較佳一方粗體（失誤、犯規、失誤率越少越好）· 分組右側可整組加入引用籃${OS ? '' : ' · 這場沒有抓對手的 Tracking／Hustle（2026-10 起才有），右側顯示「—」'}`}>
            <div className="mb-1 grid grid-cols-[1fr_96px_1fr] items-center font-display text-[18px] font-bold sm:grid-cols-[1fr_170px_1fr]">
                <span className="text-[#12A150]">MIN</span><span className="text-center font-mono text-[10px] font-normal text-slate-500">指標</span><span className="text-right">{oppAbbr}</span>
            </div>
            {CMP.map(([g, rows]) => (
                <div key={g}>
                    <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-1 pt-3 font-mono text-[10px] tracking-[0.14em] text-slate-500">
                        <span>{g}</span>
                        {rows.some(r => typeof r[2] === 'number') && (
                            <button type="button" onClick={() => addGroup(rows)} title="把這組每一列（兩隊並列）加入引用籃"
                                className="inline-flex min-h-[24px] shrink-0 items-center whitespace-nowrap rounded-full border border-white/15 px-2.5 font-sans text-[11px] tracking-normal text-slate-300 hover:border-[#12A150] hover:text-[#12A150]">＋ 整組加入</button>
                        )}
                    </div>
                    {rows.map((r) => {
                        const [k, a, b, fa, fb] = r;
                        const [zh, en] = cmpLabel(k);
                        const has = typeof b === 'number';
                        const sum = (a || 0) + (has ? b : 0) || 1;
                        const low = LOW_BETTER.has(k);
                        const mWin = has && !NEUTRAL.has(k) && a !== b && (low ? a < b : a > b), oWin = has && !NEUTRAL.has(k) && a !== b && !mWin;
                        return (
                            <div key={k} className="grid grid-cols-[40px_1fr_96px_1fr_40px] items-center gap-2 border-b border-white/[0.04] py-1.5 sm:grid-cols-[52px_1fr_170px_1fr_52px]">
                                <span className={`font-mono text-[13px] tabular-nums ${mWin ? 'font-bold text-slate-50' : 'text-slate-300'}`}>{cmpFmt(k, a)}{fa && <span className="block text-[9px] font-normal text-slate-500">{fa}</span>}</span>
                                <div className="relative h-2 bg-white/[0.04]"><i className="absolute inset-y-0 right-0 block bg-[#12A150]" style={{ width: `${(a || 0) / sum * 100}%` }}></i></div>
                                <div className="flex min-w-0 items-center justify-center gap-0.5 text-center text-[11px] text-slate-400 sm:gap-1 sm:text-[12px]">
                                    <span className="min-w-0 whitespace-nowrap">{zh}{en && <span className="block overflow-hidden text-ellipsis font-mono text-[9px] text-slate-500">{en}</span>}</span>
                                    {/* 逐列「?」只在桌面：手機版面太雜，手機用分組的「整組加入」 */}
                                    {has && <span className="hidden sm:inline-flex"><UI.Info k={k} align="right" quote={() => cmpQuote(r)} /></span>}
                                </div>
                                <div className="relative h-2 bg-white/[0.04]">{has && <i className="absolute inset-y-0 left-0 block bg-[#C4CED2]/45" style={{ width: `${b / sum * 100}%` }}></i>}</div>
                                <span className={`text-right font-mono text-[13px] tabular-nums ${oWin ? 'font-bold text-slate-50' : 'text-slate-300'}`}>{cmpFmt(k, b)}{fb && <span className="block text-[9px] font-normal text-slate-500">{fb}</span>}</span>
                            </div>
                        );
                    })}
                </div>
            ))}
        </UI.Section>
    );

    // ── 本場 vs 季平均 ──
    const VS_KEYS = ['PTS', 'REB', 'AST', 'FG_PCT', 'FG3_PCT', 'TOV', 'PLUS_MINUS', 'DRIVES', 'TOUCHES', 'D_FG_PCT', 'CONTESTED_SHOTS', 'DEFLECTIONS'];
    const vsSection = vsPlayer && vsPlayer.adv && (() => {
        const ent = vsPlayer.adv, avgAgg = avgCache[vsPlayer.pid];
        const keys = VS_KEYS.filter(k => typeof ent[k] === 'number');
        return (
            <UI.Section title={isPlayin ? '本場 vs 例行賽平均' : '本場 vs 季平均'} en={isPlayin ? 'Game vs Regular Season' : 'Game vs Season'} accent="green"
                sub={`銀色刻度＝${isPlayin ? `${season} 例行賽平均（附加賽不算進任何平均）` : '賽前季平均（不含本場）'}；條＝本場值，綠＝優於平均、紅＝低於平均，次數類（觸球、切入）為中性灰色`}>
                {/* 球員選擇放內容第一行（可換行）：Section 標題右側不換行，十幾個人會把手機版面撐寬 */}
                <div className="mb-3 flex flex-wrap gap-1.5">{minPlayers.filter(p => p.adv).map(p => (
                    <UI.Chip key={p.pid || p.name} active={p.pid === vsPlayer.pid} onClick={() => setVsWho(p.name)}>{p.boxName}</UI.Chip>
                ))}</div>
                {avgFail(vsPlayer.pid)}
                {avgAgg === null && <div className="mb-3"><UI.Note>本季沒有更早的逐場資料，無季平均可比（例如球季第一場）</UI.Note></div>}
                {avgAgg && window.smallSampleNote(avgAgg.GP, '賽前季平均') && <div className="mb-3"><UI.Note tone="warn">{window.smallSampleNote(avgAgg.GP, '賽前季平均')}</UI.Note></div>}
                <div className="grid grid-cols-2 border-l border-t border-white/[0.08] sm:grid-cols-3 lg:grid-cols-4">
                    {keys.map(k => {
                        // undefined＝載入中（顯示 …）；null＝本季無更早逐場（fmtV 顯示 —），與展開列同規則
                        const m = metaOf(k), v = ent[k], avg = avgAgg === undefined ? undefined : (avgAgg ? avgAgg[k] : null);
                        const j = judge(k, v, avg, ent);
                        const hi = Math.max(Math.abs(v), Math.abs(avg || 0)) * 1.3 || 1;
                        const color = j.good ? 'bg-[#12A150]' : j.bad ? 'bg-[#EF4444]' : 'bg-[#C4CED2]/50';
                        const d = typeof avg === 'number' ? v - avg : null;
                        return (
                            <a key={k} href={metricHref(vsPlayer.name, k)} className="group block border-b border-r border-white/[0.08] px-3 pb-3 pt-2.5 hover:bg-white/[0.03]">
                                <div className="flex justify-between text-[11px] text-slate-300"><span>{window.metricLabel(m)}</span><span className="font-mono text-[10px] text-slate-500">{m.englishLabel}</span></div>
                                <div className="mb-2 mt-1 flex items-baseline gap-2">
                                    <span className="font-display text-[26px] font-semibold leading-none tabular-nums text-slate-50">{fmtV(k, v)}</span>
                                    {d != null && <span className={`font-mono text-[11px] ${j.good ? 'text-[#12A150]' : j.bad ? 'text-[#EF4444]' : 'text-slate-500'}`}>{d >= 0 ? '+' : ''}{d.toFixed(1)}</span>}
                                    {j.small && <span className="text-[10px] text-amber-300/80">樣本少</span>}
                                    {markBadge(vsPlayer.pid, k)}
                                </div>
                                <div className="relative h-2.5 bg-white/[0.05]">
                                    <i className={`absolute inset-y-0.5 left-0 block ${color}`} style={{ width: `${Math.max(0, v) / hi * 100}%` }}></i>
                                    {typeof avg === 'number' && avg >= 0 && <u className="absolute -inset-y-1 block w-0.5 bg-[#C4CED2]" style={{ left: `${avg / hi * 100}%` }}></u>}
                                </div>
                                <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500"><span>本場</span><span>季均 {avg === undefined ? '…' : fmtV(k, avg, true)}</span></div>
                            </a>
                        );
                    })}
                </div>
                <p className="mt-2 text-[11px] text-slate-500">點任一格 → 該指標逐場走勢（圈出這場）</p>
            </UI.Section>
        );
    })();

    // ── 本場投籃 ──
    const ZONES = [['RA', '合理衝撞區', 'Restricted Area'], ['PAINT', '禁區（非 RA）', 'In The Paint'], ['MID', '中距離', 'Mid-Range'], ['C3', '底角三分', 'Corner 3'], ['AB3', '非底角三分', 'Above the Break 3']];
    const shotEnt = shotWho === 'TEAM' ? MS : ((minPlayers.find(p => String(p.pid) === String(shotWho)) || {}).adv || {});
    const shotAvg = shotWho === 'TEAM' ? null : avgCache[shotWho];
    const shotPlayers = minPlayers.filter(p => p.adv && p.adv.FGA > 0);
    const ShotChart = window.ShotChart;
    const shotSection = (
        <UI.Section title="本場投籃" en="Shot Chart" accent="green"
            sub="投籃點來自 shotchart（賽後隔天併入）；右表分區命中來自單場文件（每天更新）">
            <div className="mb-3 flex flex-wrap gap-1.5">
                <UI.Chip active={shotWho === 'TEAM'} onClick={() => setShotWho('TEAM')}>全隊</UI.Chip>
                {shotPlayers.map(p => <UI.Chip key={p.pid} active={String(shotWho) === String(p.pid)} onClick={() => setShotWho(String(p.pid))}>{p.boxName}</UI.Chip>)}
            </div>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
                <div>
                    {shotsErr ? <UI.LoadFail what="投籃點位" err={shotsErr} onRetry={() => setShotsTry(n => n + 1)} />
                        : shots === undefined ? <div className="py-10 text-center text-sm text-slate-500 animate-pulse">載入投籃點…</div>
                        : !shots || shots.length === 0 ? <UI.Note>這場還沒有投籃點位（賽後隔天才會併入）</UI.Note>
                        : ShotChart && <ShotChart playerId={shotWho === 'TEAM' ? 0 : Number(shotWho)} teamMode={shotWho === 'TEAM'}
                            playerName={shotWho === 'TEAM' ? '灰狼全隊' : (shotPlayers.find(p => String(p.pid) === String(shotWho)) || {}).boxName}
                            externalShots={shots} periodLabel={`${date} ${meta.matchup || ''}`} />}
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-[13px]">
                        <caption className="sr-only">本場分區命中</caption>
                        <thead><tr className="border-b border-white/15">
                            {['分區', 'FGM-FGA', 'FG%', shotAvg ? '季均' : ''].map((h, i) => <th key={i} scope="col" className={`px-2 py-2 font-mono text-[10px] font-normal text-slate-500 ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}
                        </tr></thead>
                        <tbody>{ZONES.map(([z, zh, en]) => {
                            const m = shotEnt[`${z}_FGM`], a = shotEnt[`${z}_FGA`];
                            const pct = a ? m / a * 100 : null, avg = shotAvg ? shotAvg[`${z}_FG_PCT`] : null;
                            const cls = pct == null || avg == null || a < MIN_N ? 'text-slate-200' : pct >= avg ? 'text-[#12A150]' : 'text-[#EF4444]';
                            return (
                                <tr key={z} className="border-b border-white/[0.06]">
                                    <th scope="row" className="px-2 py-1.5 text-left font-normal text-slate-200">{zh}<span className="ml-1.5 font-mono text-[10px] text-slate-500">{en}</span></th>
                                    <td className="px-2 py-1.5 text-right font-mono tabular-nums">{typeof a === 'number' ? `${m}-${a}` : '—'}</td>
                                    <td className={`px-2 py-1.5 text-right font-mono tabular-nums ${cls}`}>{pct == null ? '—' : pct.toFixed(1)}</td>
                                    <td className="px-2 py-1.5 text-right font-mono tabular-nums text-slate-500">{shotAvg ? (typeof avg === 'number' ? avg.toFixed(1) : '—') : ''}</td>
                                </tr>
                            );
                        })}</tbody>
                    </table>
                    {shotWho !== 'TEAM' && avgFail(shotWho)}
                    {shotAvg && <p className="mt-2 text-[11px] text-slate-500">綠／紅＝高於／低於賽前季均（出手少於 {MIN_N} 次不標色）</p>}
                </div>
            </div>
        </UI.Section>
    );

    // ── 比賽資訊 ──
    const info = box && (box.arena || (box.officials || []).length > 0) && (
        <UI.Section title="比賽資訊" en="Game Info" accent="silver">
            <dl className="grid grid-cols-2 border-l border-t border-white/[0.08] sm:grid-cols-4">
                {[['場館', box.arena], ['觀眾', box.attendance ? box.attendance.toLocaleString() : ''], ['比賽時間', box.duration], ['裁判', (box.officials || []).join(' · ')]].filter(([, v]) => v).map(([k, v]) => (
                    <div key={k} className="border-b border-r border-white/[0.08] px-3 py-2.5">
                        <dt className="font-mono text-[10px] tracking-[0.12em] text-slate-500">{k}</dt><dd className="mt-1 text-[13px] text-slate-200">{v}</dd>
                    </div>
                ))}
            </dl>
        </UI.Section>
    );

    // ── 單場分頁：沒有內容的分頁不顯示；網址指定的分頁不在清單裡（如舊場次沒有對比）→ 退回概要 ──
    // 本場精彩持球（NBA Inside the Game 持球分數，ItgHandleZone.js；附加賽沒有這批數據）
    const handles = !isPlayin && window.GameHandles ? <window.GameHandles season={season} type={typeKey} date={date} /> : null;
    // NBA 單場聚焦（賽後 Blueprint，BlueprintGame.js；整季值取自同賽季的 ITG 文件）
    const spotlight = !isPlayin && window.GameSpotlight ? <window.GameSpotlight date={date} season={season} type={typeKey} /> : null;
    // 概要順序（2026-12-23 使用者選定）：焦點 → 題材 → vs 季平均 → NBA 的兩塊（精彩持球、單場聚焦）→ 比賽資訊
    const overviewBody = (leaders || story || vsSection || info) ? <>{leaders}{story}{vsSection}{handles}{spotlight}{info}</> :<UI.Note>這場沒有可摘要的資料，請看其他分頁</UI.Note>;
    const TABS = [
        { key: 'overview', label: '概要', body: overviewBody },
        (boxSection || noBoxPlayers) && { key: 'box', label: box ? 'Box Score' : '球員進階', body: boxSection || noBoxPlayers },
        cmpSection && { key: 'compare', label: '對比', body: cmpSection },
        { key: 'shots', label: '投籃', body: <>{shotSection}{!isPlayin && window.GameShotQuality && <window.GameShotQuality date={date} fga={Object.fromEntries(((box && box.teams) || []).map(t => [t.tricode, (t.totals || {}).FGA]))} />}</> },
        // Playtype（全隊）：單場文件有 playtype 才顯示（2026-27 起、賽後快照寫好後；拆不開的場次 ok=false 顯示無資料說明）
        docs && docs.team && docs.team.playtype && { key: 'pt', label: 'Playtype',
            body: <window.GamePlaytypeSection pt={docs.team.playtype} pts={minTeam ? minTeam.score : null} oppPts={oppTeam ? oppTeam.score : null} /> },
    ].filter(Boolean);
    tabKeysRef.current = TABS.map(t => t.key);
    const cur = TABS.find(t => t.key === gameTab) || TABS[0];

    return (
        <div>
            {strip}
            {window.TeamStatus && <window.TeamStatus index={index} pending={!indexDoc && window.Cache.get('home', 'last') === date} preview={preview} date={date} typeKey={typeKey} season={season} />}
            {mobileBoard}
            {board}
            {window.GameAbsence && <window.GameAbsence box={box} date={date} season={season} type={typeKey} oppAbbr={oppAbbr} />}
            <div ref={tabTopRef} aria-hidden="true"></div>
            <UI.TabBar ariaLabel="單場分頁" tabs={TABS} value={cur.key} onChange={goTab} numbered bleed className="mt-6" />
            <div className="space-y-10 pt-6">
                {cur.body}
            </div>
            <p className="mt-10 text-[11px] leading-relaxed text-slate-500">
                資料：NBA.com Stats（boxscoretraditionalv3／boxscoresummaryv3、leaguedash 單日 Tracking／Hustle、shotchartdetail）。
                {meta.partial ? ' 這場部分來源抓取不完整，之後的每日補抓會再補齊。' : ''}
            </p>
        </div>
    );
};

window.GamePage = GamePage;
