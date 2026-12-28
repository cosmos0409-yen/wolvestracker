// App.js 的資料載入 hooks。isCloud＝讀取層已就緒（firestoreLite.js 在 bundle 最前面同步建立，2026-12-22 起開站就是 true）。
// 2026-11-19 由 App.js 拆出（技術債 F 批）。各 hook 掛在 window，與 App.js 同一個打包作用域，所以一律寫 React.useState 等
//   useCloudReady       移除載入畫面、回傳 isCloud
//   useSeasonSnapshots  主畫面快照：當季每日快照（先近期、需要時整季）／歷史期末快照；跨季比較與雷達疊加的載入
//   useScheduleData     比賽索引（單場面板）、整季賽程（刊頭月曆）、賽前預覽（未開打場次）
//   useSeasonGames      逐場 bundle（總覽季平均、Splits、期間篩選）＋條件戰績需要的全隊／其他球員逐場
(function () {
    const { useState, useEffect, useMemo, useRef } = React;

    window.useCloudReady = function () {
        useEffect(() => {
            const loadingScreen = document.getElementById('loading-screen');
            if (loadingScreen) {
                loadingScreen.style.opacity = '0';
                setTimeout(() => loadingScreen.remove(), 500);
            }
        }, []);
        return !!window.isCloudEnabled;
    };

    // 當季每日快照的範圍讀取（doc id＝日期）；fields＝只取這些欄位（省略＝整份）。回傳新到舊
    const readSnaps = async (name, since, until, fields) => {
        const { collection, getDocs, query, where, documentId, select } = window.firebaseModules;
        const snap = await getDocs(query(collection(window.db, name), where(documentId(), '>=', since), where(documentId(), '<=', until),
            ...(fields ? [select(...fields)] : [])));
        return snap.docs.map(d => ({ ...d.data(), date: d.id })).sort((a, b) => (a.date < b.date ? 1 : -1));
    };

    // 走勢視窗（HistoryModal）的整季資料：只取這個實體的走勢類別，整季約 1.3 MB（整份讀要 32 MB）。
    // 五類一次讀完、同頁面共用：換看同一人的其他卡片不必再讀。卡片的 source 有新類別要加進 TREND_CATS。失敗往上拋、不留快取
    const TREND_CATS = ['stats', 'tracking', 'shooting', 'clutch', 'defense'];
    window.loadTrendDocs = function (viewMode, player) {
        if (!window.db || !window.firebaseModules) return Promise.reject(new Error('Firestore 未就緒'));
        const team = viewMode === 'TEAM', key = team ? 'TEAM' : `P:${player}`;
        const mem = (window.__trendMem = window.__trendMem || {});
        if (mem[key]) return mem[key];
        const { fieldPath } = window.firebaseModules;
        const p = readSnaps(team ? 'wolves_team_stats' : 'wolves_player_stats', window.SNAPSHOT_SINCE, window.SNAPSHOT_UNTIL,
            ['seasonType', ...TREND_CATS.map(c => (team ? c : fieldPath(c, player)))]);
        p.catch(() => { if (mem[key] === p) delete mem[key]; });
        return (mem[key] = p);
    };
    window.TREND_CATS = TREND_CATS;

    // selectedSeasonKey：'current'＝當季 getDocs 範圍查詢；其他＝歷史期末快照 getDoc（＋Cache hist）。
    // 換賽季時把 selectedDate 設成 pendingDateRef（網址帶的日期，首次載入用）或清空（回到最新日）
    // selectedDate／typeLabel（'例行賽'／'季後賽'）：選了日期時另讀那天附近的快照（teamDocs／playerDocs、dateReady）
    window.useSeasonSnapshots = function ({ isCloud, selectedSeasonKey, selectedDate, typeLabel, setSelectedDate, pendingDateRef, enabled = true }) {
        const SEASON_OPTIONS = window.SEASON_OPTIONS || [];
        const L = window.AppLogic;
        const [teamHistory, setTeamHistory] = useState([]);
        const [playerHistory, setPlayerHistory] = useState([]);
        const [historyLoading, setHistoryLoading] = useState(false);
        const [compareCache, setCompareCache] = useState({}); // { docId: { team, player (normalized) } }
        // 當季快照是否已收到回應（用來區分「還在載入」與「真的一份都沒有」）
        const [curSnapReceived, setCurSnapReceived] = useState(false);
        const [snapError, setSnapError] = useState(null);   // 當季快照讀取失敗訊息
        // 當季快照分段讀（第一屏只需要「當期＋前一期」）：0＝近 3 天、1＝近 10 天、2＝整季（SNAPSHOT_STAGES）。
        // 整季約 120 份、首次傳輸近 9 MB，每次開站都整包讀會拖慢手機首屏，也吃 Firestore 每日讀取額度。
        // 由 App 判斷何時往下一段（moreSnaps）或直接要整季（setSnapFull）。選日期與走勢視窗不讀整季（2026-12-28 起）
        const FULL = window.SNAPSHOT_STAGES.length;
        const [snapStage, setSnapStage] = useState(0);
        const snapFull = snapStage >= FULL;
        const setSnapFull = () => setSnapStage(FULL);
        const [snapStageReady, setSnapStageReady] = useState(-1);    // 兩個集合都已到達的那一段（App 靠它判斷「這段真的不夠」）
        // 從某一段往下一段；休賽期各段起始日相同，直接跳整季，不重讀一樣的範圍。
        // 兩個集合可能同時要求往下，所以以「來源段＋1」為準、只升不降
        const nextStage = (from) => {
            const start = (i) => window.snapshotWindowStart(window.SNAPSHOT_STAGES[i]);
            let n = from + 1;
            while (n < FULL && start(n) === start(from)) n++;
            setSnapStage(cur => Math.max(cur, n));
        };
        const moreSnaps = () => nextStage(snapStage);
        const [snapFullReady, setSnapFullReady] = useState(false);   // 整季資料已從伺服器到達
        const lastSnapSeasonRef = useRef(null);

        // 歷史期末快照的唯一取得路徑（快取 → Firestore），回傳未 normalize 的原始 doc pair。
        // 刻意「往上拋」而非吞錯回 null：呼叫端需要區分「載入失敗」與「查無此球員」，否則斷網時會謊報成「無 NBA 生涯資料」
        const fetchHistoryPair = async (docId) => {
            const cached = window.readHistoryCache(docId);
            if (cached) return cached;
            if (!window.db || !window.firebaseModules) throw new Error('Firestore 未就緒');
            const { doc: docFn, getDoc } = window.firebaseModules;
            const [teamSnap, playerSnap] = await Promise.all([
                getDoc(docFn(window.db, 'wolves_team_history', docId)),
                getDoc(docFn(window.db, 'wolves_player_history', docId)),
            ]);
            const pair = {
                team: teamSnap.exists() ? teamSnap.data() : null,
                player: playerSnap.exists() ? playerSnap.data() : null,
            };
            if (pair.team || pair.player) window.writeHistoryCache(docId, pair);
            return pair;
        };

        useEffect(() => {
            if (!enabled || !window.db || !window.firebaseModules || !isCloud) return;
            const { collection, getDocs } = window.firebaseModules;
            // 往下一段讀（3 天 → 10 天 → 整季）時也會重跑本 effect：此時不可清日期、不可回到載入中，
            // 舊資料留在畫面上直到整季資料到達
            const seasonChanged = lastSnapSeasonRef.current !== selectedSeasonKey;
            lastSnapSeasonRef.current = selectedSeasonKey;
            if (seasonChanged) {
                setSelectedDate(pendingDateRef.current || '');
                pendingDateRef.current = null;
                setCurSnapReceived(false);
                setSnapStageReady(-1);   // 別季的資料還在畫面上，不可拿來判斷「這段不夠」
                setSnapError(null);
            }

            if (selectedSeasonKey === 'current') {
                setHistoryLoading(false);
                // 只讀當季快照（doc id 即日期字串），用 doc id 範圍查詢：orderBy(documentId,'desc')／limitToLast 需要
                // __name__ 降冪索引，已實測會被拒。加上界是因為非日期 id（'latest' 等）字典序大於數字，
                // 只有下界會一併撈進來、new Date(id) 變 NaN 污染排序。只讀近期時只是把下界往後移
                const { query, where, documentId } = window.firebaseModules;
                const partial = !snapFull;
                const since = partial ? window.snapshotWindowStart(window.SNAPSHOT_STAGES[snapStage]) : window.SNAPSHOT_SINCE;
                const recent = (name) => query(collection(window.db, name),
                    where(documentId(), '>=', since), where(documentId(), '<=', window.SNAPSHOT_UNTIL));
                // 錯誤一定要接住並顯示：被安全規則擋下或缺索引時，不處理畫面就永遠停在骨架
                const onErr = (which) => (err) => {
                    // 近期查詢因「缺索引」被拒（failed-precondition）→ 退回整季查詢；權限、網路錯誤改讀整季也不會好，照常顯示錯誤
                    if (partial && err && err.code === 'failed-precondition') { console.warn(`snapshot ${which} partial query failed, loading full season`, err); setSnapFull(); return; }
                    console.error(`snapshot ${which} failed`, err);
                    setSnapError(`${which}：${err.code || err.message || err}`);
                    setCurSnapReceived(true);
                };
                // lite 版沒有離線快取：斷網時 getDocs 直接丟錯（走 onErr）。cancelled：快速切換賽季／升級整季時，
                // 較晚回來的舊查詢不可覆寫新資料
                let cancelled = false;
                const arrived = new Set();
                const load = (name, setter) => getDocs(recent(name)).then((snapshot) => {
                    if (cancelled) return;
                    if (partial && snapshot.size < 2) { nextStage(snapStage); return; }
                    const data = snapshot.docs.map(d => ({ ...d.data(), date: d.id }));
                    data.sort((a, b) => new Date(b.date) - new Date(a.date));
                    setter(data);
                    setCurSnapReceived(true);
                    if (!partial) setSnapFullReady(true);
                    arrived.add(name);
                    if (arrived.size === 2) setSnapStageReady(snapStage);
                }).catch((err) => { if (!cancelled) onErr(name)(err); });
                load('wolves_team_stats', setTeamHistory);
                load('wolves_player_stats', setPlayerHistory);
                return () => { cancelled = true; };
            }

            // 歷史賽季：單一期末快照，date 欄放賽季標籤（L.loadedSeasonKey 靠它分辨名單屬於哪一季）
            const opt = SEASON_OPTIONS.find(o => o.key === selectedSeasonKey);
            if (!opt || !opt.season) return;
            const docId = `${opt.season}_${opt.type}`;
            const apply = (teamData, playerData) => {
                setTeamHistory(teamData ? [{ ...teamData, date: opt.label }] : []);
                setPlayerHistory(playerData ? [L.normalizeHistoryPlayer({ ...playerData, date: opt.label })] : []);
            };
            const cached = window.readHistoryCache(docId);   // 有快取就即時套用，不閃骨架
            if (cached) { apply(cached.team, cached.player); return; }
            // cancelled 不可省：快速切換賽季時，先前那次較晚 resolve 會用舊賽季的資料覆寫
            let cancelled = false;
            setHistoryLoading(true);
            (async () => {
                try {
                    const pair = await fetchHistoryPair(docId);
                    if (!cancelled) apply(pair.team, pair.player);
                } catch (e) {
                    if (cancelled) return;
                    console.error('Fetch history failed', e);
                    setSnapError(`歷史賽季 ${opt.label}：${e.message || e}`);
                } finally {
                    if (!cancelled) setHistoryLoading(false);
                }
            })();
            return () => { cancelled = true; };
        }, [selectedSeasonKey, isCloud, snapStage, enabled]);

        // 選了日期：近期快照沒有涵蓋就只讀那天附近（L.dateWindowStarts 依序放寬，兩個集合都湊到「同賽別兩份」為止）。
        // 沒選日期時絕不混入這些舊快照，否則「前一期」會變成很久以前那份
        const [dateWin, setDateWin] = useState({ key: '', team: [], player: [] });
        const isCurrent = selectedSeasonKey === 'current';
        const dateKey = isCurrent && selectedDate ? `${selectedDate}|${typeLabel}` : '';
        const dateCovered = !!dateKey && L.dateCovered(teamHistory, selectedDate, typeLabel) && L.dateCovered(playerHistory, selectedDate, typeLabel);
        const winOn = !!dateKey && dateWin.key === dateKey;
        const dateReady = !dateKey || snapFullReady || dateCovered || winOn;
        // 日期落在正在讀的這一段裡就等它到，確定不夠才另外讀；早於這一段則同時讀
        const wantWin = enabled && isCloud && !dateReady && !snapFull
            && (snapStageReady === snapStage || selectedDate < window.snapshotWindowStart(window.SNAPSHOT_STAGES[snapStage]));
        useEffect(() => {
            if (!wantWin) return;
            let cancelled = false;
            (async () => {
                let team = [], player = [];
                for (const since of L.dateWindowStarts(selectedDate, window.SNAPSHOT_SINCE)) {
                    [team, player] = await Promise.all([readSnaps('wolves_team_stats', since, selectedDate), readSnaps('wolves_player_stats', since, selectedDate)]);
                    if (cancelled) return;
                    if (L.dateCovered(team, selectedDate, typeLabel) && L.dateCovered(player, selectedDate, typeLabel)) break;
                }
                if (!cancelled) setDateWin({ key: dateKey, team, player });
            })().catch((e) => {   // 退回讀整季；真的連不上時由整季那條路徑顯示錯誤
                if (cancelled) return;
                console.warn('snapshot date window failed, loading full season', e);
                setSnapFull();
            });
            return () => { cancelled = true; };
        }, [wantWin, dateKey]);
        const teamDocs = useMemo(() => (winOn ? L.mergeSnaps(teamHistory, dateWin.team) : teamHistory), [teamHistory, winOn, dateWin]);
        const playerDocs = useMemo(() => (winOn ? L.mergeSnaps(playerHistory, dateWin.player) : playerHistory), [playerHistory, winOn, dateWin]);

        // 依 docId 載入並 normalize，結果存入 compareCache（記憶體層，單次瀏覽內不失效）
        const loadHistoryByDocId = async (docId) => {
            if (!docId) return null;
            if (compareCache[docId]) return compareCache[docId];
            const raw = await fetchHistoryPair(docId);
            const v = { team: raw.team, player: L.normalizeHistoryPlayer(raw.player) };
            setCompareCache(prev => ({ ...prev, [docId]: v }));
            return v;
        };
        // 雷達疊加用：SEASON_OPTIONS 的 key → docId
        const loadHistoryDoc = (k) => {
            const opt = SEASON_OPTIONS.find(o => o.key === k);
            if (!opt || !opt.season) return Promise.resolve(null);
            return loadHistoryByDocId(`${opt.season}_${opt.type}`);
        };
        // 跨季比較／球員比較的某一季：current_{regular|playoffs} 讀當季某賽別最新的每日快照（組成與歷史 doc 同形的
        // { team, player }），其餘讀歷史期末快照。正在看當季就直接用已載入的序列；看舊賽季時另讀近期快照（同樣 3 天 → 10 天 → 整季）
        const loadComparisonSeason = async (key) => {
            const m = /^current_(regular|playoffs)$/.exec(key || '');
            if (!m) return loadHistoryByDocId(key);
            if (compareCache[key]) return compareCache[key];
            const label = window.SEASON_TYPE_LABEL[m[1]];
            let team = null, player = null;
            if (selectedSeasonKey === 'current') { team = L.latestOfType(teamHistory, label); player = L.latestOfType(playerHistory, label); }
            // 兩邊都要有才用記憶體裡的序列：剛進頁時全隊快照先到、球員快照還沒到，只拿一邊會把「球員欄全 —」快取起來
            if (!team || !player) {
                if (!window.db || !window.firebaseModules) throw new Error('Firestore 未就緒');
                const read = async (name, since) => L.latestOfType(await readSnaps(name, since, window.SNAPSHOT_UNTIL), label);
                for (const since of [...new Set([...window.SNAPSHOT_STAGES.map(n => window.snapshotWindowStart(n)), window.SNAPSHOT_SINCE])]) {
                    [team, player] = await Promise.all([read('wolves_team_stats', since), read('wolves_player_stats', since)]);
                    if (team || player || since === window.SNAPSHOT_SINCE) break;
                }
            }
            // 每日快照沒有 meta：補空 meta 讓「疊加其他球員」的名單（取自 meta 的名字）也列得出當季球員
            if (player && !player.meta) {
                const names = [...new Set([...Object.keys(player.stats || {}), ...Object.keys(player.base || {})])];
                player = { ...player, meta: Object.fromEntries(names.map(n => [n, {}])) };
            }
            const v = { team, player };
            if (team && player) setCompareCache(prev => ({ ...prev, [key]: v }));
            return v;
        };

        return {
            teamHistory, playerHistory, teamDocs, playerDocs, dateReady, historyLoading, curSnapReceived, snapError, snapFull, setSnapFull, snapFullReady, snapStage, snapStageReady, moreSnaps,
            compareCache, loadHistoryByDocId, loadHistoryDoc, loadComparisonSeason,
        };
    };

    // scheduleSeason：單場頁跟著那場比賽的賽季、其餘跟著刊頭所選賽季（App 算好傳入）
    window.useScheduleData = function ({ isCloud, scheduleSeason, seasonTypeView, needGamesIndex = true }) {
        // 比賽索引（總覽單場面板的日期選單）：只在主畫面總覽需要，獨立整頁與其他章節不白讀
        const [gamesIndex, setGamesIndex] = useState([]);
        const [indexErr, setIndexErr] = useState(false), [indexTry, setIndexTry] = useState(0);
        useEffect(() => {
            if (!needGamesIndex || !window.db || !window.firebaseModules || !isCloud || !window.loadGamesIndex) return;
            let cancelled = false;
            setGamesIndex([]); setIndexErr(false);
            window.loadGamesIndex(window.CURRENT_SEASON, seasonTypeView)
                .then(games => { if (!cancelled) setGamesIndex(games); })
                .catch(e => { console.error('games index fetch fail', e); if (!cancelled) setIndexErr(true); });
            return () => { cancelled = true; };
        }, [isCloud, seasonTypeView, needGamesIndex, indexTry]);

        // 刊頭賽程月曆：整季（例行＋季後＋附加賽）
        const [schedule, setSchedule] = useState({ season: null, games: [] });
        const [scheduleErr, setScheduleErr] = useState(null), [scheduleTry, setScheduleTry] = useState(0);
        useEffect(() => {
            setScheduleErr(null);
            if (!window.db || !window.firebaseModules || !isCloud || !window.loadSeasonSchedule || !scheduleSeason) return;
            let cancelled = false;
            window.loadSeasonSchedule(scheduleSeason)
                .then(games => { if (!cancelled) setSchedule({ season: scheduleSeason, games }); })
                .catch(e => { console.error('schedule fetch fail', e); if (!cancelled) setScheduleErr(e); });
            return () => { cancelled = true; };
        }, [isCloud, scheduleSeason, scheduleTry]);
        // 畫面上任何一顆「重試」（UI.LoadFail）都順便補讀這裡失敗的
        const tick = window.useRetryTick();
        useEffect(() => { if (scheduleErr) setScheduleTry(n => n + 1); if (indexErr) setIndexTry(n => n + 1); }, [tick]);
        const scheduleGames = schedule.season === scheduleSeason ? schedule.games : [];

        // 未開打場次（賽前預覽文件，只有當季）：月曆虛框格、搜尋「下一場」；點進去是單場頁的預覽模式
        const [previewDoc, setPreviewDoc] = useState(null);
        useEffect(() => {
            if (!isCloud || !window.loadPreview || scheduleSeason !== window.CURRENT_SEASON) { setPreviewDoc(null); return; }
            let cancelled = false;
            window.loadPreview(scheduleSeason).then(v => { if (!cancelled) setPreviewDoc(v || null); });
            return () => { cancelled = true; };
        }, [isCloud, scheduleSeason, tick]);
        const futureGames = useMemo(() => window.AppLogic.futureGames(previewDoc, scheduleSeason, scheduleGames),
            [previewDoc, scheduleGames, scheduleSeason]);
        const calendarGames = useMemo(() => [...scheduleGames, ...futureGames], [scheduleGames, futureGames]);
        return { gamesIndex, scheduleGames, previewDoc, futureGames, calendarGames, scheduleErr, retrySchedule: () => setScheduleTry(n => n + 1) };
    };

    // season／type：目前檢視的賽季與賽別（當季＝CURRENT_SEASON＋刊頭賽別；歷史＝期末快照那季）。
    // 球員視角沒有 pid（名單還沒到）時給空陣列。needs＝Period.needs()：條件戰績要的全隊／其他球員逐場
    window.useSeasonGames = function ({ isCloud, season, type, viewMode, pid, needs, enabled = true, waitPid = false }) {
        const [seasonGames, setSeasonGames] = useState(null); // null＝載入中或讀取失敗（看 gamesErr）
        const [mainErr, setMainErr] = useState(null), [condErr, setCondErr] = useState(null);
        const [attempt, setAttempt] = useState(0);
        useEffect(() => {
            if (!enabled || !isCloud || !window.loadSeasonGames) return;
            let cancelled = false;
            setSeasonGames(null); setMainErr(null);
            if (!season) { setSeasonGames([]); return; }
            if (viewMode === 'PLAYER' && !pid) { if (!waitPid) setSeasonGames([]); return; }   // waitPid：名單還沒到，不是沒有比賽
            window.loadSeasonGames(season, type, viewMode, viewMode === 'PLAYER' ? pid : null)
                .then(({ games }) => { if (!cancelled) setSeasonGames(games); })
                .catch(e => { console.error('season bundle load fail', season, type, e); if (!cancelled) setMainErr(e); });
            return () => { cancelled = true; };
        }, [season, type, viewMode, pid, isCloud, enabled, !pid && waitPid, attempt]);

        // 期間＝條件時才讀需要的逐場（loadSeasonGames 有記憶體快取，切換不重讀）；換賽季先清掉別季的
        const [condTeam, setCondTeam] = useState(null);
        const [condPlayers, setCondPlayers] = useState({});   // { pid: games[] }
        useEffect(() => { setCondPlayers({}); setCondTeam(null); setCondErr(null); }, [season, type]);
        useEffect(() => {
            if (!needs.team || !isCloud || !season || !window.loadSeasonGames) return;
            let off = false;
            window.loadSeasonGames(season, type, 'TEAM')
                .then(r => { if (!off) setCondTeam(r.games || []); }).catch(e => { console.error('cond team games fail', e); if (!off) setCondErr(e); });
            return () => { off = true; };
        }, [needs.team, isCloud, season, type, attempt]);
        useEffect(() => {
            const todo = needs.pids.filter(p => !condPlayers[p]);
            if (!todo.length || !isCloud || !season || !window.loadSeasonGames) return;
            let off = false;
            Promise.all(todo.map(p => window.loadSeasonGames(season, type, 'PLAYER', p).then(r => [p, r.games || []])))
                .then(list => { if (!off) setCondPlayers(m => ({ ...m, ...Object.fromEntries(list) })); })
                .catch(e => { console.error('cond player games fail', e); if (!off) setCondErr(e); });
            return () => { off = true; };
        }, [needs.pids.join(','), isCloud, season, type, attempt]);
        // 條件的錯誤只在「還缺那份資料」時才算數（換條件或已補到就不再提示）
        const condMissing = (needs.team && !condTeam) || needs.pids.some(p => !condPlayers[p]);
        const retryGames = () => { setMainErr(null); setCondErr(null); setAttempt(n => n + 1); };
        return { seasonGames, condTeam, condPlayers, gamesErr: mainErr || (condMissing ? condErr : null), retryGames };
    };
})();
