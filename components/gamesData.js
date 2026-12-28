// games 資料載入層：讀「逐場打包」bundle（單一 getDoc），避免一次讀 90+ 份文件而卡死。
//   球隊：wolves_games_bundle/{season}_{type}
//   球員：wolves_pgames_bundle/{season}_{type}_{playerId}
// bundle 內每場統一為 { date, matchup, wl, stats }（球隊=球隊當場、球員=該員當場），
// 前端一律以 game.stats 為實體交給 GameAgg 算任意期間。記憶體快取一份。
window.__gamesBundle = window.__gamesBundle || {};

// 單場數值清理（bundle／單場文件讀進來時統一套用）：
//   1. NBA 單場 Tracking 還沒釋出時，CatchShoot／PullUpShot 會回「整組 0」而不是空的（同時 Touches 整個缺），
//      那不是真的 0 → 清成 null，畫面顯示「—」、季平均也不會被拉低（例：2023-04-08、2026-10-26 首抓）。
//      判定：缺 TOUCHES 且該前綴欄位全是 0；有上場的實體只要 Tracking 有資料就一定有 TOUCHES
//   2. 比率欄的分母是 0（0 出手的命中率）→ null，不顯示成 0%
const ZERO_FILL_PREFIXES = ['CATCH_SHOOT_', 'PULL_UP_'];
let _densCache = null;
const getDensMap = () => {
    if (_densCache) return _densCache;
    const GA = window.GameAgg;
    if (!GA) return {};
    _densCache = {
        ...Object.fromEntries(Object.entries(GA.RATIO_DEFS || {}).map(([k, v]) => [k, v[1]])),
        ...Object.fromEntries(Object.entries(GA.EFG_DEFS || {}).map(([k, v]) => [k, v[2]])),
        ...Object.fromEntries(Object.entries(GA.NORMAL_DEFS || {}).map(([k, v]) => [k, v[1]])),
    };
    return _densCache;
};
window.cleanGameStats = function (s) {
    if (!s || typeof s !== 'object') return s;
    let out = s;
    const blank = (k) => { if (out === s) out = { ...s }; out[k] = null; };
    if (s.TOUCHES == null) {
        ZERO_FILL_PREFIXES.forEach(pre => {
            const keys = Object.keys(s).filter(k => k.startsWith(pre));
            if (keys.length && keys.every(k => s[k] === 0)) keys.forEach(blank);
        });
    }
    const dens = getDensMap();
    for (const k in dens) { if (typeof out[k] === 'number' && out[dens[k]] === 0) blank(k); }
    return out;
};
// 整份單場文件：球隊 stats／opp、球員 players／oppPlayers（名字 → 數值）
window.cleanGameDoc = function (d) {
    if (!d || typeof d !== 'object') return d;
    const C = window.cleanGameStats;
    const each = (m) => m && Object.fromEntries(Object.entries(m).map(([k, v]) => [k, C(v)]));
    return { ...d,
        ...(d.stats ? { stats: C(d.stats) } : {}), ...(d.opp ? { opp: C(d.opp) } : {}),
        ...(d.players ? { players: each(d.players) } : {}), ...(d.oppPlayers ? { oppPlayers: each(d.oppPlayers) } : {}) };
};

// viewMode='TEAM' 免 playerId；'PLAYER' 需傳 playerId。文件不存在回空陣列；讀取失敗往上拋（呼叫端顯示 UI.LoadFail）
// 已結束賽季的逐場 bundle 不會再變：走 localStorage 快取（Cache gb，30 天）；並發請求共用同一 Promise（in-flight 去重）
window.loadSeasonGames = function (season, type, viewMode, playerId) {
    if (!window.db || !window.firebaseModules) return Promise.resolve({ games: [] });
    const { doc, getDoc } = window.firebaseModules;
    const isTeam = viewMode === 'TEAM';
    const coll = isTeam ? 'wolves_games_bundle' : 'wolves_pgames_bundle';
    const bundleId = isTeam ? `${season}_${type}` : `${season}_${type}_${playerId}`;
    if (!isTeam && !playerId) return Promise.resolve({ games: [] });
    const cacheKey = `${coll}/${bundleId}`;
    if (window.__gamesBundle[cacheKey]) return Promise.resolve({ games: window.__gamesBundle[cacheKey] });
    const inflight = (window.__gamesBundleInflight = window.__gamesBundleInflight || {});
    if (inflight[cacheKey]) return inflight[cacheKey];
    const cleanList = (arr) => (arr || []).map(g => ({ ...g, stats: window.cleanGameStats(g.stats), ...(g.opp && typeof g.opp === 'object' ? { opp: window.cleanGameStats(g.opp) } : {}) }));
    const cacheable = season !== window.CURRENT_SEASON;
    const lsKey = `${isTeam ? 't' : 'p'}_${bundleId}`;
    if (cacheable && window.Cache) {
        const cached = window.Cache.get('gb', lsKey);
        if (cached && cached.length) {
            const games = cleanList(cached);
            window.__gamesBundle[cacheKey] = games;
            return Promise.resolve({ games });
        }
    }
    const p = getDoc(doc(window.db, coll, bundleId)).then(snap => {
        const raw = snap.exists() ? (snap.data().games || []) : [];
        const games = cleanList(raw);
        window.__gamesBundle[cacheKey] = games;
        if (cacheable && raw.length && window.Cache) window.Cache.set('gb', lsKey, raw, 30 * window.Cache.DAY);
        return { games };
    }).catch(e => {
        console.error('bundle load fail', cacheKey, e);
        throw e;   // 往上拋：吞成空陣列，畫面會把斷線說成「沒有資料」，跨季排名也會默默少一季
    }).finally(() => { if (inflight[cacheKey] === p) delete inflight[cacheKey]; });
    return (inflight[cacheKey] = p);
};

// 單場兩份文件 → { team: wolves_team_games/{date}, player: wolves_player_games/{date} }；兩份都沒有回 null，讀取失敗往上拋。
// 單場頁、對戰頁、總覽單場面板共用同一份快取：記憶體 window.__gameDocCache ＋ window.Cache 命名空間 gc（cache.js）。
//   未定稿（final=false）不寫 localStorage，免得鎖住半成品；persist=false 只讀不寫（對戰頁一次讀十幾場，避免塞爆儲存空間）
//   有效期限：insights 每天重算（「之後被超越」註記、歷史定位標籤的現在排名），永久快取會讓讀者一直看到舊的 →
//   本季場次 1 天、舊賽季 7 天後重讀（舊賽季的紀錄也可能被本季打破，但變得少）
//   v2：2026-10-23 清理 2022-23～2024-25 非當時隊員後換版；v3：2026-10-29 box 補進階＋單場 On/Off 後換版；v4：2026-11-04 單場文件加 insights（本場題材）後換版；
//   v5：2026-11-04 改存 { savedAt, v } 加有效期限；舊鍵載入時刪掉；v6：2026-11-12 灰狼球員加最近防守者兩分／護框欄位後換版；v7：同日重抓 10/21～10/26 四場（開季 Tracking 切入次數當時少抓）後換版
//   2026-11-19 起改走 window.Cache（gc），以前的版本歷程（v2～v7）見 git；換版改 cache.js 的 CACHE_NS.gc.ver
const GAME_DOC_TTL_DAYS = { current: 1, past: 7 };
window.loadGameDocs = function (date, persist = true) {
    const mem = (window.__gameDocCache = window.__gameDocCache || {});
    if (mem[date]) return Promise.resolve(mem[date]);
    const clean = (c) => ({ team: window.cleanGameDoc(c.team), player: window.cleanGameDoc(c.player) });
    const c = window.Cache.get('gc', date);
    if (c) { mem[date] = clean(c); return Promise.resolve(mem[date]); }
    const inflight = (window.__gameDocInflight = window.__gameDocInflight || {});
    if (inflight[date]) return inflight[date];
    // seasonForDate 吃 Date 物件（與 GamePage 同寫法）
    const ttlDays = window.seasonForDate(new Date(date + 'T12:00:00Z')) === window.CURRENT_SEASON ? GAME_DOC_TTL_DAYS.current : GAME_DOC_TTL_DAYS.past;
    const { doc, getDoc } = window.firebaseModules;
    const p = Promise.all([
        getDoc(doc(window.db, 'wolves_team_games', date)),
        getDoc(doc(window.db, 'wolves_player_games', date)),
    ]).then(([t, pSnap]) => {
        const v = (t.exists() || pSnap.exists()) ? { team: t.exists() ? t.data() : null, player: pSnap.exists() ? pSnap.data() : null } : null;
        if (v) {
            mem[date] = clean(v);
            const final = (v.team || v.player || {}).final !== false;
            if (final && persist) window.Cache.set('gc', date, v, ttlDays * window.Cache.DAY);
        }
        return v ? mem[date] : v;
    }).finally(() => { if (inflight[date] === p) delete inflight[date]; });
    return (inflight[date] = p);
};

// 比賽索引 wolves_games_index/{season}_{type}（一份 doc：[{date,matchup,wl,gameId}]，由舊到新）。
// App 的單場面板日期選單、單場頁賽程條共用。
// 只有已結束的賽季走 localStorage 快取（索引不會再變）；當季每次都讀最新，
// 否則新比賽寫入後要等快取過期才看得到（開季曾把空清單快取 6 小時，入口整個消失）。空清單一律不快取
window.loadGamesIndex = async function (season, type) {
    if (!window.db || !window.firebaseModules) return [];
    const indexId = `${season}_${type}`;
    const cacheable = season !== window.CURRENT_SEASON;
    if (cacheable) {
        const c = window.Cache.get('idx', indexId);
        if (c && c.length) return c;
    }
    // 當季索引：同一頁面 5 分鐘內共用同一次讀取（開站時刊頭賽程、首頁最新一場、單場面板、單場頁賽程條會同時要同一份）
    const mem = (window.__gamesIndexMem = window.__gamesIndexMem || {});
    const hit = mem[indexId];
    if (hit && Date.now() - hit.t < 5 * 60 * 1000) return hit.p;
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_games_index', indexId)).then(snap => {   // 失敗往上拋，呼叫端決定怎麼顯示
        const games = snap.exists() ? (snap.data().games || []) : [];
        if (cacheable && games.length) window.Cache.set('idx', indexId, games, 30 * window.Cache.DAY);
        return games;
    });
    mem[indexId] = { t: Date.now(), p };
    p.catch(() => { if (mem[indexId] && mem[indexId].p === p) delete mem[indexId]; });   // 失敗不留，下次重讀
    return p;
};

// 整季賽程（例行賽＋季後賽合併、由舊到新，每場帶 type）：刊頭賽程月曆、搜尋「最近比賽」用。
// 季後賽索引不存在（沒打進／還沒開打）時只回例行賽
window.loadSeasonSchedule = async function (season) {
    // 例行＋季後＋附加賽（2026-11-19 起）；不存在的索引回空陣列
    const lists = await Promise.all(['regular', 'playoffs', 'playin'].map(t =>
        window.loadGamesIndex(season, t).then(gs => gs.map(g => ({ ...g, type: t })))));
    return [].concat(...lists).sort((a, b) => a.date.localeCompare(b.date));
};

// 賽前預覽 wolves_games_index/{season}_preview（build_preview.py 每日覆寫）：灰狼本季全部賽程（含未開打、開賽時間、oppId）、
// 30 隊數據與名次、30 隊近 5 場。只有當季有這份 → 其他賽季直接回 null 不讀。
// 快取：同頁面共用一次讀取＋window.Cache 命名空間 pv（3 小時過期；文件一天只更新一次）。
// 讀取失敗或文件不存在回 null，呼叫端把入口藏起來即可，不擋畫面
const PREVIEW_TTL_MS = 3 * 3600 * 1000;
window.loadPreview = function (season) {
    if (!window.db || !window.firebaseModules || season !== window.CURRENT_SEASON) return Promise.resolve(null);
    const mem = (window.__previewMem = window.__previewMem || {});
    if (mem[season]) return mem[season];
    const c = window.Cache.get('pv', season);
    if (c) return (mem[season] = Promise.resolve(c));
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_games_index', `${season}_preview`)).then(snap => {
        const v = snap.exists() ? snap.data() : null;
        if (v) window.Cache.set('pv', season, v, PREVIEW_TTL_MS);
        return v;
    }).catch(e => { console.warn('preview load fail', e); delete mem[season]; return null; });
    return (mem[season] = p);
};

// 對戰頁用的兩份文件（build_matchup.py，每天覆寫當季）：讀取失敗或文件不存在都回 null，畫面少一塊、不擋整頁
//   loadMatchupTeams(season)  {season}_teams：30 隊本季檔案（只有當季有）
//   loadPlayerAvg(season)     {season}_pavg：全聯盟球員例行賽場均（2022-23 起）
const readMatchupDoc = (ns, id, ttl) => {
    if (!window.db || !window.firebaseModules) return Promise.resolve(null);
    const mem = (window.__matchupDocMem = window.__matchupDocMem || {});
    if (mem[id]) return mem[id];
    const c = window.Cache.get(ns, id);
    if (c) return (mem[id] = Promise.resolve(c));
    const { doc, getDoc } = window.firebaseModules;
    return (mem[id] = getDoc(doc(window.db, 'wolves_games_index', id)).then(snap => {
        const v = snap.exists() ? snap.data() : null;
        if (v) window.Cache.set(ns, id, v, ttl);
        return v;
    }).catch(e => { console.warn('matchup doc load fail', id, e); delete mem[id]; return null; }));
};
window.loadMatchupTeams = (season) => readMatchupDoc('mt', `${season}_teams`, PREVIEW_TTL_MS);
window.loadPlayerAvg = (season) => readMatchupDoc('pa', `${season}_pavg`, season === window.CURRENT_SEASON ? PREVIEW_TTL_MS : 30 * window.Cache.DAY);

// 組合數據 wolves_games_index/{season}_{type}_lineups（fetch_data.py 每日覆寫當季；歷史賽季由 backfill_history.py --only-lineups 寫入）：
// { season, seasonType, asOf（當季＝快照日、歷史＝'final'）, gp, players: {PlayerID: 縮寫名}, groups: {'2'|'3'|'5': [{ids, gp, min, off, def, net, ts, poss}]}, trimmed }
// 快取：同頁面共用一次讀取；已結束賽季另存 window.Cache 命名空間 lu（7 天），當季不存（每天會變）。
// 文件不存在回 null；讀取失敗往上拋（頁面顯示「重試」）
const LINEUPS_TTL_MS = 7 * 24 * 3600 * 1000;
// Inside the Game 文件 wolves_games_index/{season}_{type}_itg（擋拆組合、30 隊擋拆／區域聯防表、持球分數；每天覆寫）。
// 已結束賽季走 window.Cache（命名空間 itg）；計算在 itgData.js（window.ITG）
const readItgDoc = (id, season) => {
    if (!window.db || !window.firebaseModules) return Promise.resolve(null);
    const mem = (window.__itgMem = window.__itgMem || {});
    if (mem[id]) return mem[id];
    const cacheable = season !== window.CURRENT_SEASON;
    if (cacheable) {
        const c = window.Cache.get('itg', id);
        if (c) return (mem[id] = Promise.resolve(c));
    }
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_games_index', id)).then(snap => {
        const v = snap.exists() ? snap.data() : null;
        if (v && cacheable) window.Cache.set('itg', id, v, LINEUPS_TTL_MS);
        return v;
    });
    p.catch(() => { if (mem[id] === p) delete mem[id]; });
    return (mem[id] = p);
};
window.loadItg = (season, type) => readItgDoc(`${season}_${type}_itg`, season);
// 小文件 …_itglite（2026-12-22 起，nba_common.itg_lite_doc）：只有 handle（灰狼片段）、seasonVals、shotqLeague。
// 單場頁是首頁，只讀這份（完整文件七成是擋拆，讀者端要多解析約 2 MB）；小文件不存在時退回完整文件
window.loadItgLite = (season, type) => readItgDoc(`${season}_${type}_itglite`, season).then(v => v || window.loadItg(season, type));

// 賽後 Blueprint（NBA Inside the Game 單場報告的數值）wolves_blueprints/{比賽日}（2026-12-19 起，BlueprintGame.js 用）。
// 報告寫入後就不再變 → 讀到就存 window.Cache 30 天；還沒有（隔天才產出）回 null、不快取
const BLUEPRINT_TTL_MS = 30 * 24 * 3600 * 1000;
window.loadBlueprint = function (date) {
    if (!window.db || !window.firebaseModules || !date) return Promise.resolve(null);
    const mem = (window.__bpMem = window.__bpMem || {});
    if (mem[date]) return mem[date];
    const c = window.Cache.get('bp', date);
    if (c) return (mem[date] = Promise.resolve(c));
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_blueprints', date)).then(snap => {
        const v = snap.exists() ? snap.data() : null;
        if (v) window.Cache.set('bp', date, v, BLUEPRINT_TTL_MS);
        return v;
    });
    p.catch(() => { if (mem[date] === p) delete mem[date]; });
    return (mem[date] = p);
};

// 出賽與缺陣名單 wolves_games_index/{season}_{type}_avail（build_availability.py；Availability.js 用）。
// 2024-25 起才有（要有 box score），沒有這份文件回 null。已結束的賽季存 window.Cache，當季每次讀最新
window.loadAvail = function (season, type) {
    if (!window.db || !window.firebaseModules) return Promise.resolve(null);
    const key = `${season}_${type}`;
    const mem = (window.__availMem = window.__availMem || {});
    if (mem[key]) return mem[key];
    const cacheable = season !== window.CURRENT_SEASON;
    const c = cacheable ? window.Cache.get('av', key) : null;
    if (c) return (mem[key] = Promise.resolve(c));
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_games_index', `${key}_avail`)).then(snap => {
        const v = snap.exists() ? snap.data() : null;
        if (v && cacheable) window.Cache.set('av', key, v, 30 * window.Cache.DAY);
        return v;
    });
    p.catch(() => { if (mem[key] === p) delete mem[key]; });
    return (mem[key] = p);
};

// 期間用的全隊 Playtype 場次組 wolves_games_index/{season}_{type}_pt（nba_common.playtype_blocks；PlaytypePeriod.js 用）→ blocks 陣列。
// 2026-27 起才有，沒有這份文件回 null。同一次開站只讀一次；已結束的賽季存 window.Cache
window.loadPtBlocks = function (season, type) {
    if (!window.db || !window.firebaseModules) return Promise.resolve(null);
    const key = `${season}_${type}`;
    const mem = (window.__ptMem = window.__ptMem || {});
    if (mem[key]) return mem[key];
    const cacheable = season !== window.CURRENT_SEASON;
    const c = cacheable ? window.Cache.get('pt', key) : null;
    if (c) return (mem[key] = Promise.resolve(c));
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_games_index', `${key}_pt`)).then(snap => {
        const v = snap.exists() ? (snap.data().blocks || null) : null;
        if (v && cacheable) window.Cache.set('pt', key, v, 30 * window.Cache.DAY);
        return v;
    });
    p.catch(() => { if (mem[key] === p) delete mem[key]; });
    return (mem[key] = p);
};

window.loadLineups = function (season, type) {
    if (!window.db || !window.firebaseModules) return Promise.resolve(null);
    const id = `${season}_${type}_lineups`;
    const mem = (window.__lineupsMem = window.__lineupsMem || {});
    if (mem[id]) return mem[id];
    const cacheable = season !== window.CURRENT_SEASON;
    if (cacheable) {
        const c = window.Cache.get('lu', `${season}_${type}`);
        if (c) return (mem[id] = Promise.resolve(c));
    }
    const { doc, getDoc } = window.firebaseModules;
    const p = getDoc(doc(window.db, 'wolves_games_index', id)).then(snap => {
        const v = snap.exists() ? snap.data() : null;
        if (v && cacheable) window.Cache.set('lu', `${season}_${type}`, v, LINEUPS_TTL_MS);
        return v;
    });
    p.catch(() => { if (mem[id] === p) delete mem[id]; });   // 失敗不留，重試時重讀
    return (mem[id] = p);
};
