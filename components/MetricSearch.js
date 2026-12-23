// 搜尋面板的「指標」（按 / 打指標名稱 → 列出在哪一頁哪一塊，選了就切章節、捲過去、標出那一格 2 秒）
// 清單由各章節實際使用的指標定義產生（constants.js、OverviewTab.js 的 *Defs），新增指標自動找得到；只有別名 ALIAS 是手寫的。
// 定位靠畫面上的兩個屬性：data-sec（區塊：UI.Section 的 jump／sec、TrackingCardRow 的 category、Splits 的 splits）
//   ＋ data-m（指標鍵：UI.StatCell 的 gkey、SplitsTable 的列）。新的指標區塊要能被找到 → 給 data-sec，並加進 build()
(function () {
    // 常用但不在名稱裡的說法（只影響搜尋，不會顯示）
    const ALIAS = {
        USG_PCT: '球權 usage', TS_PCT: '真實投籃', EFG_PCT: '有效投籃', PLUS_MINUS: '+/- 淨勝分', D_RIM_PCT: '護框 籃下防守', D_FG_PCT: '對位防守',
        PTS_FB: '反擊', DEFLECTIONS: '撥球', SECONDARY_AST: '二次助攻 曲棍球助攻 hockey assist', CHARGES_DRAWN: '進攻犯規', PACE: '速度', TM_TOV_PCT: 'turnover',
        RA_FG_PCT: '籃下命中率', RA_OPP_FG_PCT: '籃下防守', TIME_OF_POSS: '持球時間',
    };
    const TAB_LABEL = { overview: '總覽', splits: 'Splits', shooting: '投籃', defense: '防守' };
    const title = (t) => String(t || '').replace(/\s*\(.*\)$/, '');

    // isTeam → [{ id, tab, sec, group（Splits 欄位組）, key, label, en, loc, find }]；同一章節同一區塊裡不重複
    const build = (isTeam) => {
        const out = [];
        const add = (tab, sec, secName, metrics, group) => (metrics || []).forEach(m => {
            if (m.playerOnly && isTeam) return;
            const label = m.longLabel || m.label, en = m.englishLabel || m.en || '';
            out.push({ id: `mt_${tab}_${sec}_${m.key}`, tab, sec, group, key: m.key, label, en, loc: `${TAB_LABEL[tab]} › ${secName}`,
                find: { label: window.nameKey(label), en: window.nameKey(en), more: window.nameKey(`${m.label} ${m.key} ${ALIAS[m.key] || ''}`), sec: window.nameKey(secName) } });
        });
        // 身分列已有的四項，總覽的季平均不重複列 → 帶去 Splits 的基本數據
        const inId = window.identityKeys(isTeam), summary = window.overviewSummaryDefs.filter(m => !inId.includes(m.key));
        const adv = isTeam ? window.teamAdvancedDefs : window.playerAdvancedDefs;
        const base = (window.SPLITS_BASE_DEF || { metrics: [] }).metrics;
        const shown = new Set([...summary.filter(m => !(m.playerOnly && isTeam)), ...adv].map(m => m.key));
        add('overview', '平均', '季平均', summary);
        add('overview', '效率', isTeam ? '全隊效率' : '個人效率', adv);
        add('splits', 'splits', '基本數據', base.filter(m => !shown.has(m.key)), 'base');
        add('splits', 'splits', '投籃分區', ((window.shootingDefs || []).find(d => d.id === 'ShotZones') || {}).metrics, 'zones');
        (window.trackingDefs || []).forEach(d => add('splits', 'splits', title(d.title), d.metrics.filter(m => !base.some(b => b.key === m.key)), 'tracking'));
        add('shooting', 'scoring', '得分組成', [...(window.scoringShareDefs || []), ...(window.scoringSituationDefs || [])]);
        add('shooting', 'assisted', '受助攻比例', window.assistedDefs);
        [...(window.defenseDefs || []), ...(isTeam ? window.oppZonesDefs || [] : [])].forEach(d => add('defense', d.id, title(d.title), d.metrics));
        add('overview', 'Clutch', 'Clutch', (window.clutchDefs[0] || {}).metrics);
        return out;
    };

    // 排序：名稱完全相同 → 名稱開頭 → 名稱或原文包含 → 別名、縮寫 → 區塊名稱；同分照章節順序
    const scoreOf = (f, k) => (f.label === k || f.en === k ? 0 : f.label.startsWith(k) ? 1 : f.label.includes(k) || f.en.includes(k) ? 2 : f.more.includes(k) ? 3 : f.sec.includes(k) ? 4 : 9);
    const look = (index, q) => {
        const k = window.nameKey(q);
        if (!k) return [];
        return index.map((x, i) => ({ x, i, s: scoreOf(x.find, k) })).filter(r => r.s < 9).sort((a, b) => a.s - b.s || a.i - b.i).map(r => r.x);
    };

    // 等那一格出現（切章節、讀資料都要時間）→ 捲到畫面中間、標 2 秒。onDone(找到沒有)；回傳取消函式
    // 標示用 Web Animations，不改元素的 class／style，資料更新重畫時不會被洗掉
    const locate = ({ tab, sec, key }, onDone, waitMs = 10000) => {
        const q = `[data-tab="${tab}"] [data-sec="${sec}"] [data-m="${key}"]`, t0 = Date.now();
        let timer = 0, moved = false;
        const stop = () => { clearTimeout(timer); ['wheel', 'touchmove', 'keydown'].forEach(e => window.removeEventListener(e, onMove)); };
        const onMove = () => { moved = true; };   // 使用者自己捲了就不再搶
        const settle = (n) => {
            const el = document.querySelector(q);
            if (el && !moved) { const r = el.getBoundingClientRect(); if (Math.abs(r.top + r.height / 2 - window.innerHeight / 2) > 60) el.scrollIntoView({ block: 'center' }); }
            if (n > 0) timer = setTimeout(() => settle(n - 1), 500); else stop();   // 上面的區塊晚到會把它推走 → 再對準幾次
        };
        const tick = () => {
            const el = document.querySelector(q);
            if (el) {
                ['wheel', 'touchmove', 'keydown'].forEach(e => window.addEventListener(e, onMove, { passive: true }));
                el.scrollIntoView({ block: 'center' });
                const on = { outline: '2px solid #12A150', outlineOffset: '-2px', backgroundColor: 'rgba(18,161,80,.18)' };
                if (el.animate) el.animate([on, { ...on, offset: 0.85 }, { outline: '2px solid transparent', outlineOffset: '-2px', backgroundColor: 'rgba(18,161,80,0)' }], { duration: 2400 });
                // 對照表的固定欄自己有不透明底色，會蓋住整列的標示 → 那一格另外標
                const th = el.tagName === 'TR' && el.querySelector('th');
                if (th && th.animate) {
                    const t = { backgroundColor: '#0B2F2E', boxShadow: 'inset 2px 0 #12A150, inset 0 2px #12A150, inset 0 -2px #12A150' };
                    th.animate([t, { ...t, offset: 0.85 }, { backgroundColor: '#0A1626', boxShadow: 'inset 2px 0 transparent, inset 0 2px transparent, inset 0 -2px transparent' }], { duration: 2400 });
                }
                timer = setTimeout(() => settle(2), 400);
                onDone(true);
            } else if (Date.now() - t0 > waitMs) { stop(); onDone(false); } else timer = setTimeout(tick, 80);
        };
        tick();
        return stop;
    };

    window.MetricSearch = { build, look, locate, ALIAS };
})();
