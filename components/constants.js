// 全域常數
window.PlayTypesList = ["Transition", "Isolation", "PRBallHandler", "PRRollMan", "Postup", "Spotup", "Handoff", "Cut", "OffScreen", "OffRebound", "Misc"];
// Playtype 中文名（與 glossary.js 的 PT_* 定義同名）；畫面一律「中文 + 小字原文」，查不到退回原文
const PT_ZH = { Transition: '轉換進攻', Isolation: '單打', PRBallHandler: '擋拆持球者', PRRollMan: '擋拆掩護者', Postup: '背框單打',
    Spotup: '定點投籃', Handoff: '手遞手', Cut: '空切', OffScreen: '繞掩護', OffRebound: '進攻籃板補進', Misc: '其他' };
window.ptName = (t) => PT_ZH[t] || t;
// 小樣本提示：場數少於門檻（開季、季中轉入）時在 Playtype／季平均旁提醒數值波動大；沒有場數或夠多回 null
window.SMALL_SAMPLE_GAMES = 10;
window.smallSampleNote = (n, what = '數據') => (typeof n === 'number' && n > 0 && n < window.SMALL_SAMPLE_GAMES)
    ? `${what}只有 ${n} 場，樣本小、數值波動大（尤其百分位與命中率），看趨勢請等累積到 ${window.SMALL_SAMPLE_GAMES} 場以上` : null;
// 一位小數，-0.04 這類捨入後為 0 的負數不顯示成「-0.0」
window.fix1 = (v) => { const s = Number(v).toFixed(1); return s === '-0.0' ? '0.0' : s; };
// 帶正負號：四捨五入後是 0 就不帶符號（不出現「+0.0」「-0.0」）；dp＝小數位。正負值、淨效率、期間差距等一律用它
window.fixSigned = (v, dp = 1) => { const s = Number(v).toFixed(dp); return Number(s) === 0 ? (0).toFixed(dp) : (Number(s) > 0 ? '+' : '') + s; };
// 共用數學小工具（2026-11-19 前 compareData／matchupData／MatchupHome／MatchupPage／gameAggregates／Highlights 各寫一份）
window.Num = {
    isNum: (v) => typeof v === 'number' && isFinite(v),
    round1: (v) => Math.round(v * 10) / 10,
    // 樣本標準差（n − 1）；少於 2 筆回 0
    sd: (xs) => { if (xs.length < 2) return 0; const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); },
};

// 名稱比對用 key：去句點/重音/多餘空白後小寫。
// 必要性：同一人的名字在不同季的 API 回傳不一致
// （2025-26 是 "Terrence Shannon Jr."，2026-27 是 "Terrence Shannon Jr"），
// 而球員資料以 playerName 為主鍵，不正規化就會對不上。
window.nameKey = (n) => String(n || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')   // 去重音: Jokic
    .replace(/[.\u2019']/g, '')                            // 去句點與彎/直撇號
    .replace(/\s+/g, ' ').trim().toLowerCase();
// 網址用的名字寫法：nameKey 後非英數字一律換 -（Monté Morris → monte-morris、T.J. Warren → tj-warren）。
// 只給人看（網址 p=ID-名字），對人一律用前面的 ID，見 urlState.js
window.nameSlug = (n) => window.nameKey(n).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// 美東日期（含夏令；2026-11-19 起與後端 nba_common.now_east() 同規則）→ { y, m, d }。Intl 不可用時退回 UTC−5
window.etParts = function (date) {
    const d = date || new Date();
    try {
        const p = {};
        new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
            .formatToParts(d).forEach(x => { p[x.type] = x.value; });
        return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
    } catch (e) {
        const t = new Date(d.getTime() - 5 * 3600 * 1000);
        return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
    }
};
// 賽季階段判斷（前端版本，用日期決定預設顯示例行／季後；後端 get_season_type() 改看賽程，這裡只管畫面預設）
window.getSeasonPhase = function (date) {
    const { m, d: day } = window.etParts(date);
    if ((m === 10 && day >= 20) || m === 11 || m === 12 || m === 1 || m === 2 || m === 3 || (m === 4 && day <= 15)) {
        return { type: 'regular', label: '例行賽', inSeason: true };
    } else if ((m === 4 && day >= 16) || m === 5 || (m === 6 && day <= 20)) {
        return { type: 'playoffs', label: '季後賽', inSeason: true };
    } else {
        return { type: null, label: '休賽期', inSeason: false };
    }
};
// 「當季」賽季字串：美東 10/20（例行賽起點，與 getSeasonPhase 同界）切換到新賽季，
// 休賽期仍指向剛打完的那季。必須與 scripts/nba_common.py 的 get_current_season() 同規則
// （每日快照、投籃熱圖 doc id、bundle id 都靠它對上），改界線要兩邊一起改。
window.seasonForDate = function (date) {
    const { y, m, d: day } = window.etParts(date);
    const start = (m > 10 || (m === 10 && day >= 20)) ? y : y - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};
window.CURRENT_SEASON = window.seasonForDate();
// 薪資賽季（聯盟年度）：美東 7/1 切換（休賽期就看下一季的合約與門檻）。
// 必須與 scripts/nba_common.py 的 get_roster_season() 同規則（sync_salary.py 用它判斷哪些賽季必須有門檻）
window.capSeasonForDate = function (date) {
    const { y, m } = window.etParts(date);
    const start = m >= 7 ? y : y - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};
// 賽季選擇器選項：current = 當季每日快照，其餘為歷史終點快照。
// 單一來源：跨季比較清單（COMPARISON_SEASON_OPTIONS）由 HISTORY_SEASON_OPTIONS 加上當季組成，勿另建第二份。
// 不變式：option.key === Firestore 的 history docId（`${season}_${type}`）
// short 用「例行／季後」兩字：單字「季」會被讀成「賽季」。刊頭選單只列年份（SEASON_YEAR_OPTIONS），賽別由例行/季後切換決定
window.HISTORY_SEASONS = ['2025-26', '2024-25', '2023-24', '2022-23'];
window.HISTORY_SEASON_OPTIONS = window.HISTORY_SEASONS.flatMap(s =>
    [['playoffs', '季後賽', '季後'], ['regular', '例行賽', '例行']].map(([t, l, sh]) => ({
        key: `${s}_${t}`, season: s, type: t,
        label: `${s} ${l}`, short: `${s.slice(2)}${sh}`,
        order: parseInt(s.slice(0, 4), 10) * 10 + (t === 'playoffs' ? 1 : 0),  // ComparisonTab 折線 X 軸排序用
    }))
);
// 跨季比較清單：當季（每日快照最新一份，key 'current_賽別'）＋歷史終點快照。
// 當季季後賽要等例行賽期結束才列；當季已進 HISTORY_SEASONS（已建終點快照）就只用歷史那份
window.COMPARISON_SEASON_OPTIONS = (() => {
    const cur = window.CURRENT_SEASON;
    if (window.HISTORY_SEASONS.includes(cur)) return window.HISTORY_SEASON_OPTIONS;
    const types = window.getSeasonPhase().type === 'regular' ? [['regular', '例行賽', '例行']]
        : [['playoffs', '季後賽', '季後'], ['regular', '例行賽', '例行']];
    return [...types.map(([t, l, sh]) => ({
        key: `current_${t}`, season: cur, type: t, isCurrent: true,
        label: `${cur} ${l}`, short: `${cur.slice(2)}${sh}`,
        order: parseInt(cur.slice(0, 4), 10) * 10 + (t === 'playoffs' ? 1 : 0),
    })), ...window.HISTORY_SEASON_OPTIONS];
})();
window.SEASON_OPTIONS = [
    // 休賽期時該季已經打完，寫「進行中」是錯的（getSeasonPhase 必須定義在本行之前）
    {
        key: 'current', isCurrent: true,
        label: `${window.CURRENT_SEASON} ${window.getSeasonPhase().inSeason ? '進行中' : '最終'}`,
    },
    ...window.HISTORY_SEASON_OPTIONS,
];
// 刊頭賽季選單：只列年份（賽別交給旁邊的例行/季後切換）。value 'current'＝當季每日快照，其餘＝HISTORY_SEASONS
window.SEASON_YEAR_OPTIONS = [
    { value: 'current', label: window.SEASON_OPTIONS[0].label },
    ...window.HISTORY_SEASONS.map(s => ({ value: s, label: s })),
];

// 新援探測順序：找該球員最近一個「真的有資料」的賽季。
// 只列這兩季，因為回補計畫只重跑 2025-26 / 2024-25；2023-24 與 2022-23 不重跑，
// 新援永遠不會出現在那兩季。（回補尚未執行前，這四個 doc 也還沒有新援）
window.HISTORY_PROBE_ORDER = ['2025-26_regular', '2025-26_playoffs', '2024-25_regular', '2024-25_playoffs'];

// 2026-27 名冊（來自 commonteamroster 實測）。一律寫無句點形式，比對走 nameKey。
// 用途只有一個：列出「在名冊上但當季快照還沒有數據」的球員（新援 / 尚未出賽者）。
// 刻意不拿來做排序權重——側欄排序改由快照的 MIN 決定（見 App.js availablePlayers），
// 這樣看哪一季就是那一季的輪換順序，交易後也不用改程式。
window.CURRENT_ROSTER_NAMES = [
    "Anthony Edwards", "LaMelo Ball", "Jaden McDaniels", "Jonathan Kuminga", "Rudy Gobert",
    "Donte DiVincenzo", "Terrence Shannon Jr", "Ayo Dosunmu", "Trey Lyles", "Cody Williams",
    "Bones Hyland", "Jaylen Clark", "Joan Beringer", "Enrique Freeman", "Isaiah Evans",
    "Trey Kaufman-Renn", "Zyon Pullin", "Rocco Zikarsky",
];

// 球隊標示：非灰狼才標。留隊球員回空字串 → 現有畫面完全不變
window.TEAM_ABBR = 'MIN';
window.teamTag = (abbr) => (!abbr || abbr === window.TEAM_ABBR) ? '' : `@${abbr}`;
window.NA_REASON = {
    CROSS_TEAM: '跨隊資料不適用：NBA API 的最近防守者（Defense Dashboard）/ On-Off 需綁定 TeamID，該季此球員不在灰狼，無法取得',
};
window.NA_BADGE = '跨隊不適用';

// teamAbbr 只有在 isNewcomer 時才可信。
// 理由：backfill_history.py 只對新援逐人查生涯分隊（Step 5b）；其餘球員的 teamAbbr
// 直接來自 leaguedashplayerstats 的 TEAM_ABBREVIATION，那個欄位只標「最後一隊」，
// 歷史賽季中途被交易走的灰狼球員會帶著別隊縮寫 → 無條件顯示會標錯人。
window.tagOfMeta = (meta) => (meta && meta.isNewcomer) ? window.teamTag(meta.teamAbbr) : '';

// normalizeHistoryPlayer 會把這些 metadata 注入每個類別 dict，
// 因此「這個類別有沒有真資料」不能用 Object.keys().length，必須排除掉它們
window.PLAYER_META_KEYS = ['playerId', 'isCurrentRoster', 'teamAbbr'];
window.hasRealData = (obj) => !!obj && Object.keys(obj).some(k => !window.PLAYER_META_KEYS.includes(k));

// 歷史快照的 localStorage 快取（window.Cache 命名空間 hist，24 小時；cache.js）。
// 後端重跑 backfill_history.py 或補欄位後，要把 cache.js 的 CACHE_NS.hist.ver +1，否則已開過的人 24 小時內讀到舊資料
window.readHistoryCache = (docId) => { const v = window.Cache.get('hist', docId); return v === undefined ? null : v; };
window.writeHistoryCache = (docId, d) => { window.Cache.set('hist', docId, d, window.Cache.DAY); };

// 每日快照的讀取起始日：doc id 就是日期字串，故以 doc id 範圍過濾出「當季」。
// 為什麼不用 orderBy(documentId(),'desc') + limit：那需要建 Firestore 複合索引，缺索引時查詢被拒、整個面板空掉。
// __name__ 升冪是 Firestore 預設索引，範圍查詢免建索引（已實測）。
// 以賽季起始年的 7/1 為界：完整涵蓋例行賽+季後賽（打到隔年 6 月），
// 又能永久擋住 collection 隨賽季累積而無限成長。
window.SNAPSHOT_SINCE = `${parseInt(window.CURRENT_SEASON.slice(0, 4), 10)}-07-01`;
// 上界＝隔年 6/30，涵蓋到總冠軍賽結束。除了鎖定單一賽季，也擋掉非日期的 doc id
// （'latest'、'meta' 之類字母 id 字典序都大於數字，只有下界會把它們一起撈進來，
//   之後 new Date(id) 變 NaN 污染排序）
window.SNAPSHOT_UNTIL = `${parseInt(window.CURRENT_SEASON.slice(0, 4), 10) + 1}-06-30`;
// 開站時只讀「最近幾天」的快照（當期＋前一期算增減就夠），其餘等需要時才補讀整季（見 App.js snapFull）。
// 賽季中分三段（window.SNAPSHOT_STAGES）：先讀 3 天（通常 3 份；每份球員快照未壓縮約 750 KB），湊不到「同賽別兩份」
//   （全明星週資料沒變會跳過寫入、季後賽剛開打）再讀 10 天，還不夠才讀整季。
// 休賽期（今天已過賽季上界 6/30）：從 6/30 往前 30 天——總冠軍賽結束日每年不同（約 6 月中），要留足夠緩衝。
// 窗口內湊不到時會自動往下一段讀，不會顯示成沒資料
window.SNAPSHOT_STAGES = [3, 10];   // 之後是整季
window.snapshotWindowStart = (days = 10) => {
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const off = today > window.SNAPSHOT_UNTIL;
    const d = new Date((off ? window.SNAPSHOT_UNTIL : today) + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - (off ? 30 : days));
    const start = d.toISOString().slice(0, 10);
    return start > window.SNAPSHOT_SINCE ? start : window.SNAPSHOT_SINCE;
};

// Tracking 卡片定義（每個 metric 含中英對照）
// longLabel（選填）：label 離開卡片標題就看不懂時補上（例：兩個「有效命中率」）。
// 平鋪清單（跨季疊圖下拉、跨季比較表）一律用 window.metricLabel(m)；卡片內維持短 label
window.trackingDefs = [
    {
        id: 'Drives', title: '切入次數 (Drives)', metrics: [
            { key: 'DRIVES', label: '切入次數', englishLabel: 'Drives', neutral: true },
            { key: 'DRIVE_FGM', label: '切入進球', englishLabel: 'Drive FGM' },
            { key: 'DRIVE_FG_PCT', label: '切入命中率', englishLabel: 'Drive FG%', unit: '%' },
            { key: 'DRIVE_TOV_PCT', label: '失誤率', longLabel: '切入失誤率', englishLabel: 'Drive TOV%', unit: '%', betterIsLarger: false },
            { key: 'DRIVE_AST_PCT', label: '助攻率', longLabel: '切入助攻率', englishLabel: 'Drive AST%', unit: '%' },
        ]
    },
    {
        id: 'CatchShoot', title: '接球跳投 (C&S)', metrics: [
            { key: 'CATCH_SHOOT_FGA', label: '出手次數', longLabel: '接球跳投出手', englishLabel: 'C&S FGA' },
            { key: 'CATCH_SHOOT_FG3_PCT', label: '三分命中率', longLabel: '接球跳投三分命中率', englishLabel: 'C&S 3P%', unit: '%' },
            { key: 'CATCH_SHOOT_EFG_PCT', label: '有效命中率', longLabel: '接球跳投有效命中率', englishLabel: 'C&S eFG%', unit: '%' },
            { key: 'CATCH_SHOOT_PTS', label: '得分', longLabel: '接球跳投得分', englishLabel: 'C&S PTS' },
        ]
    },
    {
        id: 'PullUpShot', title: '急停跳投 (Pull Up)', metrics: [
            { key: 'PULL_UP_FGA', label: '急停出手數', englishLabel: 'Pull Up FGA' },
            { key: 'PULL_UP_FG3_PCT', label: '急停三分命中率', englishLabel: 'Pull Up 3P%', unit: '%' },
            { key: 'PULL_UP_EFG_PCT', label: '有效命中率', longLabel: '急停跳投有效命中率', englishLabel: 'Pull Up eFG%', unit: '%' },
            { key: 'PULL_UP_PTS', label: '急停得分', longLabel: '急停跳投得分', englishLabel: 'Pull Up PTS' },
        ]
    },
    {
        id: 'Passing', title: '傳球與助攻 (Passing)', metrics: [
            { key: 'PASSES_MADE', label: '傳球次數', englishLabel: 'Passes Made' },
            { key: 'POTENTIAL_AST', label: '潛在助攻', englishLabel: 'Potential AST' },
            { key: 'SECONDARY_AST', label: '二次助攻', englishLabel: 'Secondary AST' },
            { key: 'AST_PTS_CREATED', label: '助攻創造得分', englishLabel: 'AST PTS Created' },
        ]
    },
    {
        id: 'Touches', title: '觸球數 (Touches)', metrics: [
            { key: 'TOUCHES', label: '觸球總數', englishLabel: 'Touches', neutral: true },
            { key: 'FRONT_CT_TOUCHES', label: '前場觸球', englishLabel: 'Front Ct Touches', neutral: true },
            { key: 'TIME_OF_POSS', label: '持球時間(分)', englishLabel: 'Time of Poss' },
            { key: 'PTS_PER_TOUCH', label: '每次觸球得分', englishLabel: 'PTS / Touch' },
        ]
    },
    {
        id: 'Rebounding', title: '籃板掌握 (Rebounding)', metrics: [
            { key: 'REB', label: '籃板數', englishLabel: 'REB' },
            { key: 'OREB', label: '進攻籃板', englishLabel: 'OREB' },
            { key: 'DREB', label: '防守籃板', englishLabel: 'DREB' },
            { key: 'REB_CHANCES', label: '籃板機會', englishLabel: 'REB Chances', neutral: true },
            { key: 'REB_COL_PCT', label: '籃板機會轉換率', englishLabel: 'REB Chance%', unit: '%' },
            { key: 'REB_CONTEST', label: '競爭籃板', englishLabel: 'Contested REB' },
            { key: 'REB_CONTEST_PCT', label: '競爭籃板率', englishLabel: 'Contested REB%', unit: '%' },
            { key: 'AVG_REB_DIST', label: '平均籃板距離(呎)', englishLabel: 'Avg REB Dist' },
        ]
    },
];

// 投籃數據卡片定義（資料來源為 doc.shooting，經由 leaguedash*shotlocations / *ptshot 抓取）
window.shootingDefs = [
    {
        id: 'ShotZones', title: '分區命中率 (Shot Zones)', metrics: [
            { key: 'RA_FG_PCT', label: '合理衝撞區命中率', englishLabel: 'Restricted Area FG%', unit: '%' },
            { key: 'PAINT_FG_PCT', label: '禁區（非 RA）命中率', englishLabel: 'In The Paint (Non-RA) FG%', unit: '%' },
            { key: 'MID_FG_PCT', label: '中距離命中率', englishLabel: 'Mid-Range FG%', unit: '%' },
            { key: 'C3_FG_PCT', label: '底角三分命中率', englishLabel: 'Corner 3 FG%', unit: '%' },
            { key: 'AB3_FG_PCT', label: '非底角三分命中率', englishLabel: 'Above the Break 3 FG%', unit: '%' },
        ]
    },
    {
        id: 'ShotProfile', title: '投籃拆分 (Shot Profile)', metrics: [
            { key: 'FGA', label: '出手次數', englishLabel: 'FGA' },
            { key: 'EFG_PCT', label: '有效命中率', englishLabel: 'eFG%', unit: '%' },
            { key: 'FG2A_FREQ', label: '兩分出手佔比', englishLabel: '2PA Freq', unit: '%' },
            { key: 'FG2_PCT', label: '兩分命中率', englishLabel: '2P%', unit: '%' },
            { key: 'FG3A_FREQ', label: '三分出手佔比', englishLabel: '3PA Freq', unit: '%' },
            { key: 'FG3_PCT', label: '三分命中率', englishLabel: '3P%', unit: '%' },
        ]
    },
];

// 傳統基本數據（逐場 bundle 的 base 欄位）：Splits「基本」組、單場頁、賽季軌跡疊圖共用
window.SPLITS_BASE_DEF = {
    id: 'Base', title: '基本數據 (Traditional)', metrics: [
        { key: 'PTS', label: '得分', englishLabel: 'PTS' },
        { key: 'REB', label: '籃板', englishLabel: 'REB' },
        { key: 'AST', label: '助攻', englishLabel: 'AST' },
        { key: 'FG_PCT', label: '命中率', englishLabel: 'FG%', unit: '%' },
        { key: 'FG3_PCT', label: '三分%', englishLabel: '3P%', unit: '%' },
        { key: 'FT_PCT', label: '罰球%', englishLabel: 'FT%', unit: '%' },
        // 2026-11-12 起：由逐場 PTS／FGA／FTA／FGM／FG3M 重算（GameAgg.TS_DEFS／EFG_DEFS），所有賽季都跟得上期間
        { key: 'TS_PCT', label: '真實命中率', englishLabel: 'TS%', unit: '%' },
        { key: 'EFG_PCT', label: '有效命中率', englishLabel: 'eFG%', unit: '%' },
        { key: 'FG3A_FREQ', label: '三分出手占比', englishLabel: '3PA Freq', unit: '%', neutral: true },
        { key: 'STL', label: '抄截', englishLabel: 'STL' },
        { key: 'BLK', label: '阻攻', englishLabel: 'BLK' },
        { key: 'TOV', label: '失誤', englishLabel: 'TOV', betterIsLarger: false },
        { key: 'PLUS_MINUS', label: '正負值', englishLabel: '+/-', signed: true },
    ]
};

// Clutch 卡片定義（資料來源為 doc.clutch；NBA 定義：第四節或延長賽最後 5 分鐘、分差 5 分內；PerMode=PerGame 為場均）
window.clutchDefs = [
    {
        id: 'Clutch', title: 'Clutch 場均 (Per Game)', metrics: [
            { key: 'PTS', label: '得分', englishLabel: 'PTS' },
            { key: 'FG_PCT', label: '命中率', englishLabel: 'FG%', unit: '%' },
            { key: 'FG3_PCT', label: '三分命中率', englishLabel: '3P%', unit: '%' },
            { key: 'FT_PCT', label: '罰球命中率', englishLabel: 'FT%', unit: '%' },
            { key: 'AST', label: '助攻', englishLabel: 'AST' },
            { key: 'TOV', label: '失誤', englishLabel: 'TOV', betterIsLarger: false },
            { key: 'REB', label: '籃板', englishLabel: 'REB' },
            { key: 'PLUS_MINUS', label: '正負值', englishLabel: '+/-', signed: true },
        ]
    },
];

// 防守數據卡片定義（資料來源為 doc.defense）— 顯示於「防守」側
// 最近防守者/防守box 多為「越小越好」，用 betterIsLarger:false 讓趨勢箭頭方向正確
// 順序＝重要性：最近防守者 → 防守 Box → 拼勁 → 掩護與卡位（球隊防守頁另把對手分區插在防守 Box 後，見 App）
window.defenseDefs = [
    {
        // 3 層 × 3 格（總體／兩分／三分 × 出手／命中率／vs 平常）；cols：手機也 3 欄，同一層排成一列
        // att：該格的出手數欄位（小樣本判斷用，見 DEF_SHOT_RULES）；signed：正值帶「+」
        id: 'MatchupDefense', title: '最近防守者 (Defense Dashboard)', cols: 3, metrics: [
            // 格子標籤要在手機 3 欄（約 66px）單行放得下；完整名稱放 longLabel（引用、平鋪清單用 window.metricLabel）
            { key: 'D_FGA', label: '防守出手數', englishLabel: 'DFGA', neutral: true },
            { key: 'D_FG_PCT', label: '對手命中率', englishLabel: 'DFG%', unit: '%', betterIsLarger: false, att: 'D_FGA' },
            { key: 'PCT_PLUSMINUS', label: '總體 vs 平常', longLabel: '對手命中率 vs 平常', englishLabel: 'DIFF%', unit: '%', betterIsLarger: false, att: 'D_FGA', signed: true },
            { key: 'D_FG2A', label: '兩分出手', longLabel: '兩分防守出手', englishLabel: 'DFGA · 2PT', neutral: true },
            { key: 'D_FG2_PCT', label: '兩分命中率', longLabel: '對手兩分命中率', englishLabel: 'DFG% · 2PT', unit: '%', betterIsLarger: false, att: 'D_FG2A' },
            { key: 'D_FG2_PLUSMINUS', label: '兩分 vs 平常', longLabel: '對手兩分命中率 vs 平常', englishLabel: 'DIFF% · 2PT', unit: '%', betterIsLarger: false, att: 'D_FG2A', signed: true },
            { key: 'D_FG3A', label: '三分出手', longLabel: '三分防守出手', englishLabel: 'DFGA · 3PT', neutral: true },
            { key: 'D_FG3_PCT', label: '三分命中率', longLabel: '對手三分命中率', englishLabel: 'DFG% · 3PT', unit: '%', betterIsLarger: false, att: 'D_FG3A' },
            { key: 'D_FG3_PLUSMINUS', label: '三分 vs 平常', longLabel: '對手三分命中率 vs 平常', englishLabel: 'DIFF% · 3PT', unit: '%', betterIsLarger: false, att: 'D_FG3A', signed: true },
        ]
    },
    {
        // 護框：籃框 6 呎內（NBA Defense Dashboard「Less Than 6Ft」），2026-11 起
        id: 'RimProtection', title: '護框 (Rim Protection · Less Than 6 Ft)', cols: 3, metrics: [
            { key: 'D_RIM_FGA', label: '籃下出手', longLabel: '籃下防守出手', englishLabel: 'DFGA · < 6 Ft', neutral: true },
            { key: 'D_RIM_PCT', label: '籃下命中率', longLabel: '籃下對手命中率', englishLabel: 'DFG% · < 6 Ft', unit: '%', betterIsLarger: false, att: 'D_RIM_FGA' },
            { key: 'D_RIM_PLUSMINUS', label: '籃下 vs 平常', longLabel: '籃下對手命中率 vs 平常', englishLabel: 'DIFF% · < 6 Ft', unit: '%', betterIsLarger: false, att: 'D_RIM_FGA', signed: true },
        ]
    },
    {
        id: 'DefenseBox', title: '防守 Box (Defense)', metrics: [
            { key: 'DEF_RATING', label: '防守效率', englishLabel: 'Def Rating', betterIsLarger: false },
            { key: 'STL', label: '抄截', englishLabel: 'Steals' },
            { key: 'BLK', label: '阻攻', englishLabel: 'Blocks' },
            { key: 'DREB_PCT', label: '防守籃板率', englishLabel: 'DREB%', unit: '%' },
            { key: 'OPP_PTS_PAINT', label: '對手禁區得分', englishLabel: 'Opp PTS in Paint', betterIsLarger: false },
            { key: 'OPP_PTS_FB', label: '對手快攻得分', englishLabel: 'Opp PTS Fast Break', betterIsLarger: false },
            { key: 'OPP_PTS_2ND', label: '對手二波得分', englishLabel: 'Opp 2nd Chance PTS', betterIsLarger: false },
        ]
    },
    {
        id: 'Hustle', title: '拼勁數據 (Hustle)', metrics: [
            { key: 'DEFLECTIONS', label: '干擾球', englishLabel: 'Deflections' },
            { key: 'CONTESTED_SHOTS', label: '干擾投籃', englishLabel: 'Contested Shots' },
            { key: 'CONTESTED_3PT', label: '干擾三分', englishLabel: 'Contested 3PT' },
            { key: 'CONTESTED_2PT', label: '干擾兩分', englishLabel: 'Contested 2PT' },
            { key: 'CHARGES_DRAWN', label: '製造進攻犯規', englishLabel: 'Charges Drawn' },
            { key: 'LOOSE_BALLS', label: '地板球', englishLabel: 'Loose Balls Recovered' },
            { key: 'DEF_LOOSE_BALLS', label: '防守端地板球', englishLabel: 'Def Loose Balls' },
            { key: 'OFF_LOOSE_BALLS', label: '進攻端地板球', englishLabel: 'Off Loose Balls' },
        ]
    },
    {
        // 掩護與卡位：資料同樣來自 Hustle endpoint（doc.defense），但偏進攻端／籃板，獨立一組
        // playerOnly：球隊版 endpoint 沒有這欄（舊資料存成 0），全隊畫面一律不顯示
        id: 'Screens', title: '掩護與卡位 (Screens & Box Outs)', metrics: [
            { key: 'SCREEN_AST_PTS', label: '掩護助攻得分', englishLabel: 'Screen AST PTS' },
            { key: 'SCREEN_ASSISTS', label: '掩護助攻', englishLabel: 'Screen AST' },
            { key: 'BOX_OUTS', label: '卡位', englishLabel: 'Box Outs' },
            { key: 'PCT_BOX_OUTS_REB', label: '卡位後自己搶下比例', englishLabel: 'Box Out REB%', unit: '%', playerOnly: true },
            { key: 'DEF_BOXOUTS', label: '防守卡位', englishLabel: 'Def Box Outs' },
            { key: 'OFF_BOXOUTS', label: '進攻卡位', englishLabel: 'Off Box Outs' },
            { key: 'BOX_OUT_REBS', label: '卡位後自己搶下籃板', englishLabel: 'Box Out Player REB', playerOnly: true },
        ]
    },
];

// 對手分區命中（僅球隊防守側，資料來源 doc.defense 的 *_OPP_* 欄位）
window.oppZonesDefs = [
    {
        id: 'OppZones', title: '對手分區命中 (Opponent Shooting by Zone)', metrics: [
            { key: 'RA_OPP_FG_PCT', label: '合理衝撞區命中率', englishLabel: 'Restricted Area', unit: '%', betterIsLarger: false },
            { key: 'PAINT_OPP_FG_PCT', label: '禁區（非 RA）命中率', englishLabel: 'In The Paint (Non-RA)', unit: '%', betterIsLarger: false },
            { key: 'MID_OPP_FG_PCT', label: '中距離命中率', englishLabel: 'Mid-Range', unit: '%', betterIsLarger: false },
            { key: 'C3_OPP_FG_PCT', label: '底角三分命中率', englishLabel: 'Corner 3', unit: '%', betterIsLarger: false },
            { key: 'AB3_OPP_FG_PCT', label: '非底角三分命中率', englishLabel: 'Above the Break 3', unit: '%', betterIsLarger: false },
        ]
    },
];

// 球員整季進階（總覽「個人效率」、跨季「效率」）：快照 advanced（nba_common.fetch_player_advanced），2026-11-12 起。
// 只有整季快照（沒有逐場）→ 期間篩選時停用。真實／有效命中率不在這裡：季平均由逐場重算（SPLITS_BASE_DEF）
window.playerAdvancedDefs = [
    { key: 'USG_PCT', label: '使用率', englishLabel: 'USG%', unit: '%', neutral: true },
    { key: 'AST_PCT', label: '助攻率', englishLabel: 'AST%', unit: '%' },
    { key: 'AST_TO', label: '助攻失誤比', englishLabel: 'AST/TO' },
    { key: 'TM_TOV_PCT', label: '失誤率', englishLabel: 'TOV%', unit: '%', betterIsLarger: false },
    { key: 'OREB_PCT', label: '進攻籃板率', englishLabel: 'OREB%', unit: '%' },
    { key: 'DREB_PCT', label: '防守籃板率', englishLabel: 'DREB%', unit: '%' },
    { key: 'REB_PCT', label: '籃板率', englishLabel: 'REB%', unit: '%' },
    { key: 'PIE', label: 'PIE', longLabel: '球員影響力 PIE', englishLabel: 'Player Impact Estimate' },
];
// 得分組成（投籃章節、跨季「得分組成」）：快照 scoring（nba_common.fetch_scoring），球員與全隊，2026-11-12 起，整季快照。
// 長條四段（禁區＋中距離＋三分＋罰球＝100%），顏色不用紅（紅＝防守／負值）
window.assistedDefs = [
    { key: 'PCT_AST_FGM', label: '整體受助攻', englishLabel: '%AST FGM' },
    { key: 'PCT_AST_2PM', label: '兩分受助攻', englishLabel: '%AST 2PM' },
    { key: 'PCT_AST_3PM', label: '三分受助攻', englishLabel: '%AST 3PM' },
];
window.scoringShareDefs = [
    { key: 'PCT_PTS_PAINT', label: '禁區', longLabel: '禁區得分占比', englishLabel: '%PTS Paint', unit: '%', color: '#12A150', neutral: true },
    { key: 'PCT_PTS_2PT_MR', label: '中距離', longLabel: '中距離得分占比', englishLabel: '%PTS Mid-Range', unit: '%', color: '#C4CED2', neutral: true },
    { key: 'PCT_PTS_3PT', label: '三分', longLabel: '三分得分占比', englishLabel: '%PTS 3PT', unit: '%', color: '#4A8BC2', neutral: true },
    { key: 'PCT_PTS_FT', label: '罰球', longLabel: '罰球得分占比', englishLabel: '%PTS FT', unit: '%', color: '#FBBF24', neutral: true },
];
// 情境得分（場均；彼此與上面四段重疊，不相加）。shareKey：格子下方補「占總得分 X%」；PFD 只有球員版
window.scoringSituationDefs = [
    { key: 'PTS_PAINT', label: '禁區得分', englishLabel: 'PTS in Paint' },
    { key: 'PTS_FB', label: '快攻得分', englishLabel: 'Fast Break PTS', shareKey: 'PCT_PTS_FB' },
    { key: 'PTS_2ND_CHANCE', label: '二波得分', englishLabel: '2nd Chance PTS' },
    { key: 'PTS_OFF_TOV', label: '失誤後得分', englishLabel: 'PTS off TOV', shareKey: 'PCT_PTS_OFF_TOV' },
    { key: 'PFD', label: '造成犯規', englishLabel: 'Fouls Drawn', playerOnly: true },
];

// 有逐場資料的防守群組（單場頁展開列、Splits、跨季疊圖用）；新增 Hustle 類群組要加進來
window.GAME_DEFENSE_IDS = ['MatchupDefense', 'RimProtection', 'Hustle', 'Screens'];
// 最近防守者（含護框）的小樣本門檻：整季／期間合計出手少於 seasonMin → 數值下方標「樣本小 · N 次」；
// 單場（單場頁展開列）少於 gameMin → 「vs 平常」顯示「—」（命中／出手照列）
window.DEF_SHOT_RULES = { seasonMin: 20, gameMin: 3 };
// 2026-11 加進防守章節的最近防守者格子：兩分、護框只有本季有逐場，對戰頁（近三季）不列，維持原本的 4 格
window.DEF_NEW_KEYS = ['D_FG2A', 'D_FG2_PCT', 'D_FG2_PLUSMINUS', 'D_FG3A', 'D_FG3_PLUSMINUS', 'D_RIM_FGA', 'D_RIM_PCT', 'D_RIM_PLUSMINUS'];

// ── 聯盟名次（全隊每日快照的 ranks 欄位，fetch_data.py 以 30 隊算好）──
// App 每次 render 設 window.RankCtx：當季每日快照有 ranks 時有值（歷史賽季、舊快照為 null，不顯示名次）
// 全隊：{ kind: 'team', ranks: {類別: {欄位: 名次, _n: 隊數}}, date, latest }
// 球員（2026-11-13 起）：{ kind: 'player', name, ranks: 球員文件的 ranks（{類別: {球員名: {欄位: 名次}}, _n, _meta, _ref, _rules}，
//   見 nba_common.player_league_ranks）, vals: 該員各類別快照值合併（說明「出手未達門檻」用）, date, latest }
window.LEAGUE_TEAMS = 30;
window.RankCtx = null;
// cats：類別字串或陣列（依序找第一個有名次的類別）→ { rank, n, date } 或 null
// 球員回傳另有 kind: 'player'、top（前 rules.top 名且不在 no_highlight → 綠字）、gate（該項的出手門檻文字）
window.leagueRank = (cats, key) => {
    const ctx = window.RankCtx;
    if (!ctx || !ctx.ranks || !cats) return null;
    if (ctx.kind === 'player') {
        const R = ctx.ranks, rules = R._rules || {};
        for (const c of [].concat(cats)) {
            const v = ((R[c] || {})[ctx.name] || {})[key];
            if (typeof v === 'number') return {
                rank: v, n: ((R._n || {})[c] || {})[key], date: ctx.date, kind: 'player',
                top: v <= (rules.top || 30) && !(rules.no_highlight || []).includes(key), gate: window.rankGateText(key, rules),
            };
        }
        return null;
    }
    for (const c of [].concat(cats)) {
        const m = ctx.ranks[c];
        if (m && typeof m[key] === 'number') return { rank: m[key], n: m._n || window.LEAGUE_TEAMS, date: ctx.date, kind: 'team' };
    }
    return null;
};
// 球員名次的出手門檻欄位中文名（「?」小卡用）
const RANK_ATT_LABELS = {
    FGA: '投籃出手', FG3A: '三分出手', FTA: '罰球出手', D_FGA: '被投', D_FG2A: '兩分被投', D_FG3A: '三分被投', D_RIM_FGA: '籃下被投',
    DRIVES: '切入', DRIVE_FGA: '切入出手', CATCH_SHOOT_FGA: '接球跳投出手', CATCH_SHOOT_FG3A: '接球跳投三分出手',
    PULL_UP_FGA: '急停出手', PULL_UP_FG3A: '急停三分出手', REB_CHANCES: '籃板機會', REB: '籃板', BOX_OUTS: '卡位',
    RA_FGA: '合理衝撞區出手', PAINT_FGA: '禁區出手', MID_FGA: '中距離出手', C3_FGA: '底角三分出手', AB3_FGA: '非底角三分出手',
};
const rankAttRule = (key, rules) => {
    const f = (rules.att_fixed || {})[key];
    if (f) return { att: f[0], thr: f[1], fixed: true };
    const a = (rules.att_pairs || {})[key];
    if (a && typeof (rules.att_thresholds || {})[a] === 'number') return { att: a, thr: rules.att_thresholds[a], fixed: false };
    return null;
};
window.rankGateText = (key, rules) => {
    const r = rankAttRule(key, rules || {});
    return r ? `${RANK_ATT_LABELS[r.att] || r.att}場均 ≥ ${+r.thr.toFixed(2)} 次${r.fixed ? '' : '（合格名單 P25）'}` : '';
};
// 參考名次 _ref：2026-12-22 起的快照存成 JSON 字串（nba_common.pack_rank_ref），之前是物件；用到才解析、同一份只解析一次
const _rankRefMemo = { raw: null, val: {} };
const rankRefOf = (R) => {
    const raw = (R || {})._ref;
    if (typeof raw !== 'string') return raw || {};
    if (_rankRefMemo.raw !== raw) {
        let val = {};
        try { val = JSON.parse(raw) || {}; } catch (e) { console.error('rank _ref parse fail', e); }
        _rankRefMemo.raw = raw; _rankRefMemo.val = val;
    }
    return _rankRefMemo.val;
};
// 球員格子沒有名次時的原因（「?」小卡用）：未達出賽門檻（附若列入名次）／這項出手未達門檻。沒有名次也沒有原因（如 Clutch）回 null
window.rankWhy = (cats, key) => {
    const ctx = window.RankCtx;
    if (!ctx || ctx.kind !== 'player' || !ctx.ranks || !cats || window.leagueRank(cats, key)) return null;
    const R = ctx.ranks, rules = R._rules || {}, meta = (R._meta || {})[ctx.name];
    const cs = [].concat(cats).filter(c => typeof ((R._n || {})[c] || {})[key] === 'number');
    if (!meta || !cs.length) return null;
    if (!meta.qualified) {
        const ref = cs.map(c => ((rankRefOf(R)[c] || {})[ctx.name] || {})[key]).find(v => typeof v === 'number');
        return `出賽 ${meta.gp}／${meta.teamGp} 場、每場 ${meta.mpg} 分鐘，未達排名門檻（出賽 ≥ ${Math.round(rules.gp_ratio * 100)}% 球隊場數、每場 ≥ ${rules.min_mpg} 分鐘），不列入排名`
            + (typeof ref === 'number' ? `；若列入約第 ${ref}（僅供參考）` : '');
    }
    const r = rankAttRule(key, rules), v = r ? (ctx.vals || {})[r.att] : null;
    return r ? `${RANK_ATT_LABELS[r.att] || r.att}場均 ${typeof v === 'number' ? +v.toFixed(2) : '—'} 次，未達 ${+r.thr.toFixed(2)} 次門檻${r.fixed ? '' : '（合格名單 P25）'}，這項不列入排名` : null;
};
// 球隊 Synergy 百分位 → 30 隊名次（NBA 以名次換算百分位：PR = (30 − 名次) / 29，2025-26 實測驗證）
// 只適用球隊；球員百分位是跟達門檻的球員比，人數不固定，不可換算
window.ptRank = (pr) => typeof pr === 'number'
    ? { rank: 1 + Math.round((1 - pr / 100) * (window.LEAGUE_TEAMS - 1)), n: window.LEAGUE_TEAMS } : null;

// 平鋪清單用的指標名稱：有 longLabel 用 longLabel（見 trackingDefs 註解）
window.metricLabel = (m) => (m && (m.longLabel || m.label)) || '';

// 對戰分析門檻（matchupData.js 讀）：調整標籤或對照規則只改這裡
//   minGames         三種標籤、排行榜的最少交手場數；未達的對手淡化顯示
//   rivalTopN        勁敵：「交手總場數＋季後賽場數」分數最高的前幾隊（季後賽交手等於算兩次）
//   topN / tagMinZ   順手／棘手各取場均分差 z 最高／最低的 topN 隊，且 |z| ≥ tagMinZ（勁敵不重複標）
//   factorTopN       勝負關鍵因子取前幾名
//   seasonBaseMin    某季有值場次不到這個數，該季不自成比較基準、改用整個範圍的平均
//   standOutZ        單隊頁「不一樣的地方」只列 |z| ≥ 這個值的指標
//   edgeRank         本季雙方對照：進攻與防守的聯盟名次差 ≥ 這麼多才標占優；edgeMinFga／edgeMinFreq＝分區場均出手、Playtype 占比太少的不標
//   rosterMin        雙方主力：本季場均上場 ≥ 這麼多分鐘才列
//   absMe / absOp    交手紀錄的缺陣主力：灰狼／對手球員該季場均上場 ≥ 這麼多分鐘才算
window.MATCHUP_RULES = {
    minGames: 4, rivalTopN: 3, topN: 3, tagMinZ: 1, factorTopN: 8,
    seasonBaseMin: 10, standOutZ: 2, edgeRank: 12, edgeMinFga: 5, edgeMinFreq: 5, rosterMin: 10, absMe: 12, absOp: 20,
};
// 標籤用中性字眼（描述灰狼打起來的感受，不評價對手）
window.MATCHUP_TAGS = { rival: '勁敵', favorable: '順手', tough: '棘手' };

// 歷史定位（單場頁 Box Score 展開列「?」小卡，GamePage 的 playerHistory 讀）：點開才讀該員各季逐場 bundle
//   since       比較範圍起點＝本站逐場資料起點（只算灰狼場次）
//   reportPct   前／後幾 % 才寫名次，其餘寫「中段（前 N%）」；百分位用中位名次（並列算一半）
//   minN        該員有效場次少於這個數只提示樣本少      ← 與 nba_common.INSIGHT_MARK_RULES.min_n 同值
//   minAtt      命中率類該場出手少於這個數不排名         ← 與 nba_common.INSIGHT_MARK_RULES.min_att 同值
//   sinceGap    「自 X 以來最高」只在相隔 ≥ 這麼多場時才寫（相隔 2 場的「以來最高」沒有意義）
// 「本場 vs 季平均」格子的標籤（前 3 名）由後端算好存在 insights.marks，門檻在 nba_common.INSIGHT_MARK_RULES
window.HISTORY_RULES = { since: '2022-23', reportPct: 20, minN: 20, minAtt: 5, sinceGap: 10 };

// 條件戰績（Splits「條件」，splitConditions.js 讀）
//   maxConds    最多幾個條件（且）
//   deadlineMD  交易截止日（月-日，取保守值）：「未出賽」的在隊期間＝第一次出賽 → 最後一次出賽，
//               但最後一次出賽在這天之後的視為待到季末（季末輪休、受傷才算得進缺陣）；截止日前就不再出賽＝離隊。
//               當季仍在名冊上的球員不看這條、一律算到最新一場（2026-11-12 起，否則季中傷停的人會被當成離隊）
//   minAtt      球員命中率類條件：該場出手少於這個數不算符合（0 投 1 中的 0% 不該算「命中率 ≤ 30%」）
window.CONDITION_RULES = { maxConds: 2, deadlineMD: '02-15', minAtt: 3 };

// NBA 30 隊三碼 → 中文隊名（台灣譯名）。對戰分析顯示用；box score 只有 2024-25 起才有隊名
window.NBA_TEAM_NAMES = {
    ATL: '老鷹', BOS: '塞爾提克', BKN: '籃網', CHA: '黃蜂', CHI: '公牛', CLE: '騎士', DAL: '獨行俠', DEN: '金塊',
    DET: '活塞', GSW: '勇士', HOU: '火箭', IND: '溜馬', LAC: '快艇', LAL: '湖人', MEM: '灰熊', MIA: '熱火',
    MIL: '公鹿', MIN: '灰狼', NOP: '鵜鶘', NYK: '尼克', OKC: '雷霆', ORL: '魔術', PHI: '七六人', PHX: '太陽',
    POR: '拓荒者', SAC: '國王', SAS: '馬刺', TOR: '暴龍', UTA: '爵士', WAS: '巫師',
};
window.teamName = (abbr) => window.NBA_TEAM_NAMES[abbr] || abbr || '';
// 城市名（台灣譯名）：引用籃「單場比分」標頭寫全名（例：@ 休士頓火箭 117:107 灰狼勝），照使用者賽後文寫法
window.NBA_TEAM_CITIES = {
    ATL: '亞特蘭大', BOS: '波士頓', BKN: '布魯克林', CHA: '夏洛特', CHI: '芝加哥', CLE: '克里夫蘭', DAL: '達拉斯', DEN: '丹佛',
    DET: '底特律', GSW: '金州', HOU: '休士頓', IND: '印第安納', LAC: '洛杉磯', LAL: '洛杉磯', MEM: '曼菲斯', MIA: '邁阿密',
    MIL: '密爾瓦基', MIN: '明尼蘇達', NOP: '紐奧良', NYK: '紐約', OKC: '奧克拉荷馬', ORL: '奧蘭多', PHI: '費城', PHX: '鳳凰城',
    POR: '波特蘭', SAC: '沙加緬度', SAS: '聖安東尼奧', TOR: '多倫多', UTA: '猶他', WAS: '華盛頓',
};
window.teamFullName = (abbr) => `${window.NBA_TEAM_CITIES[abbr] || ''}${window.teamName(abbr)}`;
// NBA 三碼 → TEAM_ID（隊徽 cdn.nba.com/logos/nba/{id}/... 用；預覽文件也有 oppId，這張表給沒有 id 的地方備用）
window.NBA_TEAM_IDS = {
    ATL: 1610612737, BOS: 1610612738, CLE: 1610612739, NOP: 1610612740, CHI: 1610612741, DAL: 1610612742, DEN: 1610612743,
    GSW: 1610612744, HOU: 1610612745, LAC: 1610612746, LAL: 1610612747, MIA: 1610612748, MIL: 1610612749, MIN: 1610612750,
    BKN: 1610612751, NYK: 1610612752, ORL: 1610612753, IND: 1610612754, PHI: 1610612755, PHX: 1610612756, POR: 1610612757,
    SAC: 1610612758, SAS: 1610612759, OKC: 1610612760, TOR: 1610612761, UTA: 1610612762, MEM: 1610612763, WAS: 1610612764,
    DET: 1610612765, CHA: 1610612766,
};
window.teamLogo = (idOrTri) => {
    const id = typeof idOrTri === 'number' ? idOrTri : window.NBA_TEAM_IDS[idOrTri];
    return id ? `https://cdn.nba.com/logos/nba/${id}/primary/L/logo.svg` : '';
};

// 名次：數字＋英文序數（1st、2nd、3rd、4th、11th–13th、21st）——賽前預覽雙方對照用
window.ordinal = (n) => {
    if (typeof n !== 'number') return '';
    const t = n % 100, u = n % 10;
    return n + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th');
};

// ── 開賽時間 ──
// 全站日期一律美東（資料、網址、月曆）；開賽時間寫台北。5 季 458 場灰狼比賽台北日期都是美東＋1 天，
// 但不寫死：依 utc 實算，剛好＋1 天才寫「台北隔日」，否則寫完整台北日期（海外賽等例外）
const zoned = (iso, tz) => {
    const parts = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(iso)).forEach(p => { parts[p.type] = p.value; });
    return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};
const addDay = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// g：{ date（美東）, utc }。回傳「台北隔日 09:30」或「台北 1/17 01:30」；沒有 utc 回空字串
window.kickoffTPE = (g) => {
    if (!g || !g.utc) return '';
    try {
        const t = zoned(g.utc, 'Asia/Taipei');
        return t.date === addDay(g.date, 1) ? `台北隔日 ${t.time}` : `台北 ${Number(t.date.slice(5, 7))}/${Number(t.date.slice(8))} ${t.time}`;
    } catch (e) { return ''; }
};
// 完整台北日期（球隊現況列用，不靠旁邊的美東日期就看得懂）：「台北 12/24 09:00」
window.kickoffTPEDate = (g) => {
    if (!g || !g.utc) return '';
    try { const t = zoned(g.utc, 'Asia/Taipei'); return `台北 ${Number(t.date.slice(5, 7))}/${Number(t.date.slice(8))} ${t.time}`; } catch (e) { return ''; }
};
// 美東當地開賽時間「20:30」（含夏令時間）
window.kickoffET = (g) => { if (!g || !g.utc) return ''; try { return zoned(g.utc, 'America/New_York').time; } catch (e) { return ''; } };
// 美東今天（含夏令，與 nba_common.get_today_str() 同規則；每日快照 id 也是這個）
window.etToday = () => { const { y, m, d } = window.etParts(); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
// 賽別（與 nba_common.SEASON_TYPES 同鍵）：gameId 前三碼 004＝季後賽、005＝附加賽，其餘例行賽。
// 附加賽只有單場（索引／bundle／投籃點 {season}_playin），不算進例行或季後的任何平均
window.SEASON_TYPE_LABEL = { regular: '例行賽', playoffs: '季後賽', playin: '附加賽' };
window.gameTypeOfId = (id) => (/^004/.test(id || '') ? 'playoffs' : /^005/.test(id || '') ? 'playin' : 'regular');
window.typeKeyOfLabel = (label) => ({ '季後賽': 'playoffs', '附加賽': 'playin' })[label] || 'regular';
// 賽前預覽「雙方對照」的列名（列順序與方向在預覽文件 fields，來自 nba_common.PREVIEW_TEAM_FIELDS；加欄位時這裡補名稱，沒補就顯示原文）
window.PREVIEW_LABELS = {
    PTS: ['得分', 'PTS'], OPP_PTS: ['失分', 'OPP PTS'], OFF_RATING: ['進攻效率', 'OffRtg'], DEF_RATING: ['防守效率', 'DefRtg'],
    NET_RATING: ['淨效率', 'NetRtg'], PACE: ['節奏', 'Pace'], FG3_PCT: ['三分%', '3P%'], REB: ['籃板', 'REB'], TOV: ['失誤', 'TOV'],
};
// 預覽文件 games[].label → 特殊賽事短標（沒對到不顯示；NBA 改名就在這裡加）
window.SPECIAL_GAME_TAGS = [[/Cup/i, '盃賽'], [/Rivals/i, '宿敵週']];
window.specialTag = (label) => { const hit = window.SPECIAL_GAME_TAGS.find(([re]) => re.test(label || '')); return hit ? hit[1] : ''; };
