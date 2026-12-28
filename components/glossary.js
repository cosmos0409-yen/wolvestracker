// 指標定義（點指標旁的「?」顯示；複製引用時附資料來源）
// 結構：key → { def: 定義, calc: 計算方式（可省略）, src: 資料來源, verify: true＝定義細節待使用者確認 }
// 名稱一律沿用 constants.js 的 label / englishLabel（名稱的單一來源），這裡只寫「意思」，避免兩處名稱不同步。
// 新增指標：資料照舊加 nba_common.py 的 *_FIELDS → constants.js 加 label → 這裡補一筆定義
window.GLOSSARY = (function () {
    const BASE = 'NBA.com Stats 傳統數據（leaguedash*stats，Base）';
    const TRK = 'NBA.com Tracking（leaguedashptstats）';
    const LOC = 'NBA.com 投籃分區（leaguedash*shotlocations）';
    const PTSHOT = 'NBA.com 投籃拆分（leaguedash*ptshot）';
    const DD = 'NBA.com Defense Dashboard（leaguedashptdefend，最近防守者）';
    const HUSTLE = 'NBA.com Hustle（leaguehustlestats*）';
    const DBOX = 'NBA.com 防守數據（leaguedash*stats，Defense）';
    const ADV = 'NBA.com 進階數據（Advanced）';
    const SYN = 'Synergy Playtype（NBA.com synergyplaytypes）';
    const SCOR = 'NBA.com 得分組成（leaguedash*stats，Scoring）';
    const MISC = 'NBA.com 情境得分（leaguedash*stats，Misc）';
    const ITG = 'NBA Inside the Game';
    const CAP = 'Spotrac、Hoops Rumors 等公開資料';
    const GAMES = '本站以 NBA.com 單場數據計算';

    const G = {
        // ── 傳統數據 ──
        PTS: { def: '場均得分。', src: BASE },
        REB: { def: '場均籃板（進攻＋防守）。', src: BASE },
        OREB: { def: '場均進攻籃板。', src: BASE },
        DREB: { def: '場均防守籃板。', src: BASE },
        AST: { def: '場均助攻。', src: BASE },
        STL: { def: '場均抄截。', src: BASE },
        BLK: { def: '場均阻攻。', src: BASE },
        TOV: { def: '場均失誤，越少越好。', src: BASE },
        FG_PCT: { def: '投籃命中率。', calc: 'Σ命中 ÷ Σ出手', src: BASE },
        FG3_PCT: { def: '三分球命中率。', calc: 'Σ三分命中 ÷ Σ三分出手', src: BASE },
        FT_PCT: { def: '罰球命中率。', calc: 'Σ罰球命中 ÷ Σ罰球出手', src: BASE },
        PLUS_MINUS: { def: '在場時球隊得分減失分（場均）。受隊友與對手影響很大，單看不代表個人貢獻。', src: BASE },
        FGA: { def: '場均投籃出手數。', src: PTSHOT },

        // ── 投籃分區與拆分 ──
        RA_FG_PCT: { def: '合理衝撞區（籃框下方半徑 4 呎的半圓弧內）的命中率。', src: LOC },
        PAINT_FG_PCT: { def: '禁區內、但不含合理衝撞區的命中率。', src: LOC },
        MID_FG_PCT: { def: '禁區以外、三分線以內的中距離命中率。', src: LOC },
        C3_FG_PCT: { def: '左右兩側底角三分的命中率（底角三分距離較短，約 22 呎）。', src: LOC },
        AB3_FG_PCT: { def: '底角以外所有三分（弧頂與兩翼）的命中率。', src: LOC },
        EFG_PCT: { def: '有效命中率：把三分球多出的 1 分算進命中率。', calc: '(命中 + 0.5 × 三分命中) ÷ 出手', src: PTSHOT },
        FG2A_FREQ: { def: '兩分出手占全部出手的比例。', calc: '兩分出手 ÷ 總出手', src: PTSHOT },
        FG2_PCT: { def: '兩分球命中率。', src: PTSHOT },
        FG3A_FREQ: { def: '三分出手占全部出手的比例（由逐場傳統數據重算，可跟著期間）。', calc: '三分出手 ÷ 總出手', src: BASE },
        CATCH_SHOOT_PTS: { def: '接球跳投得分（場均）：接球後沒有運球就出手的跳投所得的分數。', src: TRK },
        PULL_UP_PTS: { def: '急停跳投得分（場均）：運球後急停出手的跳投所得的分數。', src: TRK },
        DRIVE_AST_PCT: { def: '切入助攻率：切入次數中，以助攻結束的比例。期間值依切入次數加權。', calc: '切入後助攻 ÷ 切入次數', src: TRK },
        OPP_PTS_2ND: { def: '對手二波得分：對手搶下進攻籃板後同一回合的得分（場均；球員為他在場時），越低越好。', src: DBOX },
        PCT_AST_FGM: { def: '所有命中球中，由隊友助攻完成的比例。越高代表越依賴隊友創造。', src: SCOR },
        PCT_AST_2PM: { def: '兩分命中中由隊友助攻的比例。', src: SCOR },
        PCT_AST_3PM: { def: '三分命中中由隊友助攻的比例。', src: SCOR },

        // ── Tracking ──
        DRIVES: { def: '切入次數：從距籃框 20 呎以外開始持球、運球推進到 10 呎以內的觸球，不含快攻。', src: TRK },
        DRIVE_FGM: { def: '切入後自己出手並命中的次數（場均）。', src: TRK },
        DRIVE_FG_PCT: { def: '切入後自己出手的命中率。', src: TRK },
        DRIVE_TOV_PCT: { def: '切入過程中發生失誤的比例，越低越好。', calc: '切入失誤 ÷ 切入次數', src: TRK },
        DRIVE_PTS_PCT: { def: '每 100 次切入的得分（含切入被犯規的罰球得分）。例如 78.8 ＝ 平均每次切入得 0.79 分。不是「切入得分占總得分的比例」。', calc: '切入得分 ÷ 切入次數 × 100', src: TRK },
        CATCH_SHOOT_FGA: { def: '接球跳投出手數：距籃 10 呎以外、接球後沒有運球、持球 2 秒內出手的跳投（場均）。', src: TRK },
        CATCH_SHOOT_FG3_PCT: { def: '接球跳投中三分球的命中率。', src: TRK },
        CATCH_SHOOT_EFG_PCT: { def: '接球跳投的有效命中率。', calc: '(命中 + 0.5 × 三分命中) ÷ 出手', src: TRK },
        PULL_UP_FGA: { def: '急停跳投出手數：距籃 10 呎以外、出手前有運球的跳投（場均）。', src: TRK },
        PULL_UP_FG3_PCT: { def: '急停跳投中三分球的命中率。', src: TRK },
        PULL_UP_EFG_PCT: { def: '急停跳投的有效命中率。', calc: '(命中 + 0.5 × 三分命中) ÷ 出手', src: TRK },
        PASSES_MADE: { def: '傳球次數（場均）。', src: TRK },
        POTENTIAL_AST: { def: '潛在助攻：傳給隊友後，隊友在一次運球內出手的傳球；若投進就會是助攻（場均）。', src: TRK },
        SECONDARY_AST: { def: '二次助攻（hockey assist）：把球傳給隊友，該隊友接球後 1 秒內、未運球就傳出助攻，原傳球者記一次（場均；NBA.com 官方定義）。', src: TRK },
        AST_PTS_CREATED: { def: '助攻創造的得分：助攻所促成進球的分數總和（兩分助攻算 2 分、三分助攻算 3 分，場均）。', src: TRK },
        TOUCHES: { def: '觸球數：在進攻端持球的次數（場均）。', src: TRK },
        FRONT_CT_TOUCHES: { def: '前場觸球：在前場持球的次數（場均）。', src: TRK },
        TIME_OF_POSS: { def: '持球時間（分鐘，場均）。', src: TRK },
        PTS_PER_TOUCH: { def: '每次觸球的得分。', calc: '得分 ÷ 觸球數', src: TRK },
        REB_CHANCES: { def: '籃板機會：球落下時球員位於籃板落點 3.5 呎內的次數（場均）。', src: TRK },
        REB_COL_PCT: { def: '籃板機會轉換率：有籃板機會時實際搶下的比例。', calc: '籃板 ÷ 籃板機會（API 欄位 REB_CHANCE_PCT）', src: TRK },
        REB_CONTEST: { def: '競爭籃板：搶下時對手也在 3.5 呎內的籃板（場均）。', src: TRK },
        REB_CONTEST_PCT: { def: '競爭籃板占總籃板的比例。', calc: '競爭籃板 ÷ 籃板', src: TRK },
        AVG_REB_DIST: { def: '搶下籃板的位置與籃框的平均距離（呎）。', src: TRK },

        // ── 防守 ──
        D_FGA: { def: '該球員是「最近防守者」時，對手的出手數（場均）。是最近防守者，不等於一對一主防。', src: DD },
        D_FG_PCT: { def: '該球員是最近防守者時，對手的命中率，越低越好。', src: DD },
        PCT_PLUSMINUS: { def: '對手面對他時的命中率，與這些射手平常命中率的差距；負值＝讓對手投得比平常差，越負越好。期間值依出手數加權，開季初的場次偏差較大。', calc: '對手命中率（DFG%）− 射手平常命中率', src: DD },
        D_FG3_PCT: { def: '該球員是最近防守者時，對手的三分命中率，越低越好。', src: DD },
        D_FG3A: { def: '該球員是最近防守者時，對手的三分出手數（場均）。', src: DD },
        D_FG3_PLUSMINUS: { def: '對手面對他時的三分命中率，與這些射手平常三分命中率的差距；負值＝守得好。期間值依出手數加權，開季初的場次偏差較大。', calc: '對手三分命中率 − 射手平常三分命中率', src: DD },
        D_FG2A: { def: '該球員是最近防守者時，對手的兩分出手數（場均）。', src: DD },
        D_FG2_PCT: { def: '該球員是最近防守者時，對手的兩分命中率，越低越好。', src: DD },
        D_FG2_PLUSMINUS: { def: '對手面對他時的兩分命中率，與這些射手平常兩分命中率的差距；負值＝守得好。期間值依出手數加權，開季初的場次偏差較大。', calc: '對手兩分命中率 − 射手平常兩分命中率', src: DD },
        D_RIM_FGA: { def: '護框：籃框 6 呎（約 1.8 公尺）內的出手，該球員是最近防守者的次數（場均）。', src: DD },
        D_RIM_PCT: { def: '護框：籃框 6 呎內、該球員是最近防守者時，對手的命中率，越低越好。', src: DD },
        D_RIM_PLUSMINUS: { def: '護框：籃框 6 呎內對手面對他時的命中率，與這些射手平常在籃下的命中率差距；負值＝護框有效。期間值依出手數加權，開季初的場次偏差較大；單場出手少於 3 次不計。', calc: '籃下對手命中率 − 射手平常籃下命中率', src: DD },
        CONTESTED_SHOTS: { def: '干擾投籃：在對手出手時伸手干擾的次數（場均）。', src: HUSTLE },
        CONTESTED_3PT: { def: '干擾三分：干擾對手三分出手的次數（場均）。', src: HUSTLE },
        CONTESTED_2PT: { def: '干擾兩分：干擾對手兩分出手的次數（場均）。', src: HUSTLE },
        DEFLECTIONS: { def: '干擾球：碰觸到對手的傳球或運球、改變球路的次數（場均）。不是抄截，但常導致抄截。', src: HUSTLE },
        CHARGES_DRAWN: { def: '製造對手進攻犯規的次數（場均）。', src: HUSTLE },
        SCREEN_ASSISTS: { def: '掩護助攻：掩護直接讓隊友投籃得分的次數（場均）。', src: HUSTLE },
        SCREEN_AST_PTS: { def: '掩護助攻得分：掩護直接幫隊友投進所得的分數（場均）。衡量長人無球價值的主要指標。', src: HUSTLE },
        LOOSE_BALLS: { def: '地板球（Loose Ball）：搶到雙方都未控制的球的次數（場均）。', src: HUSTLE },
        BOX_OUTS: { def: '卡位次數（場均）。NBA 只在卡位後球隊搶到籃板時才記一次。', src: HUSTLE },
        OFF_LOOSE_BALLS: { def: '在進攻端搶到地板球的次數（場均）。', src: HUSTLE },
        DEF_LOOSE_BALLS: { def: '在防守端搶到地板球的次數（場均）。', src: HUSTLE },
        OFF_BOXOUTS: { def: '進攻端卡位次數（場均）。', src: HUSTLE },
        DEF_BOXOUTS: { def: '防守端卡位次數（場均）。', src: HUSTLE },
        BOX_OUT_REBS: { def: '卡位後由自己搶下的籃板數（場均）。', src: HUSTLE },
        PCT_BOX_OUTS_REB: { def: '卡位後由自己搶下籃板的比例；低不代表卡位沒用（可能是幫隊友卡）。', calc: '卡位後自己搶下籃板 ÷ 卡位', src: HUSTLE },
        DEF_RATING: { def: '防守效率：在場時球隊每 100 回合的失分，越低越好。', src: DBOX },
        DREB_PCT: { def: '防守籃板率：在場時可搶的防守籃板中搶下的比例。', src: DBOX },
        OPP_PTS_PAINT: { def: '對手在禁區（油漆區，含合理衝撞區）的得分（場均）。', src: DBOX },
        OPP_PTS_FB: { def: '對手快攻得分（場均）。', src: DBOX },
        RA_OPP_FG_PCT: { def: '對手在合理衝撞區的命中率（全隊防守），越低越好。', src: LOC },
        PAINT_OPP_FG_PCT: { def: '對手在禁區（非合理衝撞區）的命中率，越低越好。', src: LOC },
        MID_OPP_FG_PCT: { def: '對手中距離命中率，越低越好。', src: LOC },
        C3_OPP_FG_PCT: { def: '對手底角三分命中率，越低越好。', src: LOC },
        AB3_OPP_FG_PCT: { def: '對手非底角三分命中率，越低越好。', src: LOC },

        // ── 進階 / 陣容 / On-Off ──
        OFF_RATING: { def: '進攻效率：每 100 回合得分。', src: ADV },
        NET_RATING: { def: '淨效率：進攻效率 − 防守效率，正值代表每 100 回合淨贏。', src: ADV },
        TS_PCT: { def: '真實命中率：把三分與罰球都算進去的得分效率。', calc: '得分 ÷ (2 × (出手 + 0.44 × 罰球出手))', src: ADV },
        PACE: { def: '節奏：每 48 分鐘的回合數，數字越大打得越快。', src: ADV },
        AST_PCT: { def: '助攻率。全隊：投進的球中有助攻的比例；球員：他在場時隊友投進的球中，由他助攻的比例。', calc: '全隊＝助攻 ÷ 投籃命中', src: ADV },
        USG_PCT: { def: '使用率：他在場時，球隊的回合有多少比例由他結束（出手、罰球或失誤）。越高代表球越常在他手上終結，不分好壞。', src: ADV },
        AST_TO: { def: '助攻失誤比：每 1 次失誤對應幾次助攻。', calc: '助攻 ÷ 失誤', src: ADV },
        REB_PCT: { def: '籃板率：在場時所有可搶的籃板（攻守合計）中，他搶下的比例。', src: ADV },
        PIE: { def: '球員影響力（Player Impact Estimate）：他的各項數據（得分、籃板、助攻、抄截等，扣掉投失、失誤、犯規）占他出賽場次兩隊合計總量的比例；聯盟平均約 10。', src: ADV, verify: true },
        PCT_PTS_PAINT: { def: '得分組成：禁區（含合理衝撞區）兩分得分占總得分的比例。', src: SCOR },
        PCT_PTS_2PT_MR: { def: '得分組成：中距離兩分得分占總得分的比例。', src: SCOR },
        PCT_PTS_3PT: { def: '得分組成：三分得分占總得分的比例。', src: SCOR },
        PCT_PTS_FT: { def: '得分組成：罰球得分占總得分的比例。禁區＋中距離＋三分＋罰球＝100%。', src: SCOR },
        PCT_PTS_FB: { def: '快攻得分占總得分的比例（和禁區、三分等重疊）。', src: SCOR },
        PCT_PTS_OFF_TOV: { def: '對手失誤後得分占總得分的比例（和禁區、三分等重疊）。', src: SCOR },
        PTS_PAINT: { def: '禁區得分（場均）。', src: MISC },
        PTS_FB: { def: '快攻得分（場均）。', src: MISC },
        PTS_2ND_CHANCE: { def: '二波得分：搶下進攻籃板後同一回合的得分（場均）。', src: MISC },
        PTS_OFF_TOV: { def: '失誤後得分：對手失誤後由自己取得的回合中的得分（場均）。', src: MISC },
        PFD: { def: '造成犯規：被對手犯規的次數（場均），只有球員資料。', src: MISC },
        TM_TOV_PCT: { def: '失誤率：每 100 回合（球員為每 100 次由他結束的回合）發生的失誤次數，越低越好。', calc: '失誤 ÷ 回合數 × 100', src: ADV },
        OREB_PCT: { def: '進攻籃板率：自己投失的球中，搶回進攻籃板的比例。', src: ADV },
        FT_RATE: { def: '罰球率（四因素之一）：每次投籃出手換到幾次罰進，衡量製造犯規、站上罰球線的能力。', calc: '罰球命中 ÷ 投籃出手', src: BASE },
        MIN: { def: '這五人一起在場的總分鐘數。', src: ADV },
        PLAYER_MIN: { def: '場均上場時間（分鐘）。', src: BASE },
        GP: { def: '出賽場次。', src: BASE },

        // ── Synergy Playtype 欄位 ──
        PPP: { def: '每回合得分：以這種打法結束的回合，平均得幾分。防守面是對手每回合得分，越低越好。', calc: '得分 ÷ 回合數', src: SYN },
        PERCENTILE: { def: '聯盟百分位：每回合得分在全聯盟同類型中的排名百分位（0–100），攻守兩面都是越高越好。回合數太少時會很極端。', src: SYN },
        FREQ: { def: '使用率：這種打法占全部回合的比例。', calc: '該類型回合數 ÷ 總回合數', src: SYN },
        POSS: { def: '每場以這種打法結束的回合數。', src: SYN },

        // ── Synergy Playtype 類型（key 加 PT_ 前綴） ──
        PT_Transition: { def: '轉換進攻：搶下籃板、抄截或對手得分後，在對方防守站定前發動的快攻或早期進攻。', src: SYN },
        PT_Isolation: { def: '單打：持球者在半場一對一，隊友拉開空間。', src: SYN },
        PT_PRBallHandler: { def: '擋拆持球者：擋拆中由持球者結束這一回合（自己出手、造犯規或失誤）。', src: SYN },
        PT_PRRollMan: { def: '擋拆掩護者：擋拆中由掩護者順下或外彈後結束這一回合。', src: SYN },
        PT_Postup: { def: '背框單打：在低位或中位背對籃框接球進攻。', src: SYN },
        PT_Spotup: { def: '定點投籃：接球後直接出手，或接球後少量運球出手（無掩護、非手遞手）。', src: SYN },
        PT_Handoff: { def: '手遞手：從隊友手上直接接過球後結束這一回合。', src: SYN },
        PT_Cut: { def: '空切：無球跑動切向籃下接球得分機會。', src: SYN },
        PT_OffScreen: { def: '繞掩護：無球繞過隊友掩護後接球出手。', src: SYN },
        PT_OffRebound: { def: '進攻籃板補進（Putbacks）：搶到進攻籃板後直接出手。', src: SYN },
        PT_Misc: { def: '其他：不屬於以上類型的回合（例如殘局、特殊狀況），分析時通常排除。', src: SYN },
        // ── 薪資頁（Cap Sheet） ──
        CAP_TAX_PAYROLL: { def: '計算薪資帽與奢侈稅用的球隊薪資。', calc: 'Σ 標準合約 cap hit（含 likely incentives）＋ 死錢；不含雙向合約', src: CAP },
        CAP_APRON_PAYROLL: { def: '判定第一／第二 apron 用的球隊薪資，比奢侈稅薪資多算 unlikely incentives。', calc: '奢侈稅薪資 ＋ Σ unlikely incentives', src: CAP },
        CAP_SPACE: { def: '薪資帽減奢侈稅薪資；負數代表超過薪資帽。不含 cap hold，所以可能和 Spotrac 顯示的不同。', calc: '薪資帽 − 奢侈稅薪資', src: CAP },
        CAP_TAX_SPACE: { def: '奢侈稅線減奢侈稅薪資；負數代表要繳奢侈稅。', calc: '奢侈稅線 − 奢侈稅薪資', src: CAP },
        CAP_APRON1_SPACE: { def: '第一 apron 減 apron 薪資；負數代表已超過第一 apron，受相應限制。', calc: '第一 apron − apron 薪資', src: CAP },
        CAP_APRON2_SPACE: { def: '第二 apron 減 apron 薪資；負數代表已超過第二 apron，受相應限制。', calc: '第二 apron − apron 薪資', src: CAP },
        CAP_TAX_EST: { def: '依目前名單估算的奢侈稅。實際以例行賽最後一天的薪資計算，季中交易、獎金與按比例分攤都會改變結果，cap hold 沒有計入。表列級距之後，每多一級稅率加 0.50。', calc: '超出奢侈稅線的金額分級，各級 × 該級稅率後加總', src: CAP },
        CAP_ROSTER: { def: '本季列入薪資表的標準合約人數；雙向合約另計，不算入薪資。', src: CAP },
        // ── 對戰分析（MatchupHome / MatchupPage；門檻見 constants.js MATCHUP_RULES） ──
        OPP_PTS: { def: '場均失分（對手得分）。舊賽季沒有對手的完整數據，失分由灰狼得分與正負值推得，所有賽季都有。', calc: '得分 − 正負值', src: GAMES },
        MU_RANGE: { def: '近三季＝本季＋前兩季。可改成只看本季或指定賽季。', src: GAMES },
        MU_Z: { def: '偏離程度：打這隊時和當季平均差多少（跨季依交手場數加權），再除以這個場數該有的波動。同樣的差距，交手越少分數越低。|z| ≥ 1.96 大致可視為不只是手感起伏，單一指標排行的彩色點用這個門檻。熱圖依 z 上色，只交手 1 場不上色。', calc: '（對此隊 − 各季平均）÷（逐場標準差 ÷ √場數）', src: GAMES },
        MU_TAGS: { def: '只標交手至少 4 場的對手。勁敵：交手總場數＋季後賽場數最多的前 3 隊（季後賽等於算兩次）。順手／棘手：其餘對手中，場均分差偏離程度最高／最低的各 3 隊。標籤只描述灰狼打起來的結果，不評價對手。', src: GAMES },
        MU_FACTOR: { def: '範圍內所有比賽的勝場和敗場相比，差異最大的指標（不分對手，所以不受單一對手場數少的影響）。分差、得分、失分本身就是比賽結果，不列入。右側只列交手至少 4 場、|z| ≥ 1 的隊伍。', calc: '標準化差 d ＝（勝場平均 − 敗場平均）÷ 合併標準差', src: GAMES },
        // ── 條件戰績（Splits「條件」；規則見 constants.js CONDITION_RULES） ──
        // ── 區塊說明（副標旁的「?」；副標只留必要的一句，定義與算法放這裡） ──
        NOTE_FF: { def: '勝負關鍵：把 Four Factors 各項的兩隊差距依權重換算（有效命中率 40、失誤率 25、進攻籃板率 20、罰球率 15），對這場勝負影響最大的一項。', src: GAMES },
        NOTE_STORY: { def: '名次只和這場之前的比賽比，球員只算灰狼場次。灰框＝次數類（不分好壞），或之後已被超越。', src: GAMES },
        NOTE_ONOFF: { def: '在場＝他上場時的球隊表現，不在場（離場）＝他沒上場時。全季用 NBA 官方整季數值，季中轉隊的球員含轉隊前；篩選期間時依全隊場次計算，離場包含他沒出賽的場次，離場效率由單場官方值加權，所以標 ≈。單場頁的季均＝這場之前各場依回合數加權。', src: ADV },
        NOTE_XFG: { def: '預期命中率（xFG%）：聯盟一般球員投同樣的球會進幾成。同樣的球＝同樣的距離、姿勢與防守者位置。', src: ITG },
        NOTE_HANDLE: { def: '持球分數：NBA 依運球節奏、招式（胯下、背後、轉身等）與甩開防守者的程度，替一段運球打 0～100 分。只收 60 分以上的片段。', src: ITG },
        NOTE_GRAVITY: { def: '引力：比預期多吸引多少防守壓迫。只在 10 人都在前場時計算，搶籃板時不算。', src: ITG },
        NOTE_LEVERAGE: { def: '勝負影響值：每一球和相反的結果比，勝率差多少（例如投進，對比沒進又被搶下籃板），功勞分給場上攻守雙方。', src: ITG },
        NOTE_HIGHLIGHT: { def: '依「變化量相對於逐場波動」排序，跟著「期間」篩選。命中率要達到最低出手數才列入。', src: GAMES },
        NOTE_SPLITCOLOR: { def: '兩邊的差距超過半個逐場標準差才標色。', src: GAMES },
        NOTE_LGAVG: { def: '聯盟平均：各隊依出手數加權的整季數值。', src: LOC },
        NOTE_CI: { def: '橫線＝約 95% 的波動範圍；只打 1 場沒有橫線。', src: GAMES },
        NOTE_GAP: { def: '依「差距 ÷ 兩人逐場波動」排序，不是看絕對差多少。觸球、切入次數等次數類不列入。', src: GAMES },
        SPLIT_COND: { def: '所選賽季（與賽別）中符合條件的比賽的戰績；「其他」是同一季其餘比賽。球員數據條件要他有上場才算；命中率類該場至少出手 3 次。「未出賽」只算他在隊期間，從第一次出賽算起：當季算到最新一場，歷史賽季算到最後一次出賽（2/15 之後還有出賽就算到季末）。缺陣也算。', calc: '場均分差＝全隊正負值的平均', src: GAMES },
    };
    return G;
})();
