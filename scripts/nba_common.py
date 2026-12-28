# -*- coding: utf-8 -*-
"""
Wolves Tracker - NBA API 共用模組

fetch_data.py（每日）與 backfill_history.py（歷史回補）共用的
連線設定、欄位設定表與抓取函式。

新增數據的三種情境：
1. 既有 API 的新欄位  → 在對應的 *_FIELDS 設定表加一行 (輸出欄名, API 欄名, 是否百分比)
2. leaguedashptstats 的新類型 → TRACKING_TYPES 加名稱 + TRACKING_FIELDS 加對應欄位列表
3. 全新 endpoint      → 仿照 fetch_clutch() 寫一支新函式（fetch_with_retry 處理重試）
"""

from curl_cffi import requests
import json
import os
import random
import re
import time
from datetime import datetime, timedelta, timezone

try:  # Windows 沒有系統時區資料庫，要裝 tzdata 套件（requirements.txt）
    from zoneinfo import ZoneInfo
    _ET_ZONE = ZoneInfo("America/New_York")
except Exception:  # 新電腦忘了裝 tzdata：退回下面手寫的美國夏令規則，排程照跑
    _ET_ZONE = None

# ==========================================
# 常數
# ==========================================
TEAM_ID = 1610612750  # 灰狼

# 薪資資料來源：Google Sheet「Wolves Tracker 薪資資料」發佈到網路的 CSV（公開唯讀，非機密）
# 每個分頁用 gid 取：{SALARY_SHEET_PUB}?gid=<gid>&single=true&output=csv；sync_salary.py 讀取
SALARY_SHEET_PUB = ("https://docs.google.com/spreadsheets/d/e/"
                    "2PACX-1vSvujkKyJ0bqE9wU8_Wnj02hQOuW0MXkZAxouQ20CQpJLCwL2BdfMUT3SpEEJbHhsh7AXewedGDSa-8/pub")
SALARY_SHEET_GIDS = {
    "contracts": 718360859, "dead": 4688222, "thresholds": 50931558, "tax_rates": 1979221895,
    "rules": 732556980, "picks": 631729626, "settings": 1385596547, "tax_history": 854944861,
}

PLAY_TYPES = [
    "Transition", "Isolation", "PRBallHandler", "PRRollMan",
    "Postup", "Spotup", "Handoff", "Cut", "OffScreen", "OffRebound", "Misc"
]

TRACKING_TYPES = [
    "Drives", "CatchShoot", "PullUpShot", "Passing", "Possessions", "Rebounding"
]

# leaguedashptstats 欄位設定表：(輸出欄名, API 欄名, 是否百分比)
# 百分比欄位會 *100 並四捨五入到小數 1 位
TRACKING_FIELDS = {
    "Drives": [
        ("DRIVES", "DRIVES", False),
        ("DRIVE_FGM", "DRIVE_FGM", False),
        ("DRIVE_FGA", "DRIVE_FGA", False),        # 分母（供區間加權重算 DRIVE_FG_PCT）
        ("DRIVE_FG_PCT", "DRIVE_FG_PCT", True),
        ("DRIVE_PTS", "DRIVE_PTS", False),        # 分子（供區間加權）
        ("DRIVE_PTS_PCT", "DRIVE_PTS_PCT", True),
        ("DRIVE_AST_PCT", "DRIVE_AST_PCT", True),
        ("DRIVE_TOV", "DRIVE_TOV", False),        # 分子（供區間加權）
        ("DRIVE_TOV_PCT", "DRIVE_TOV_PCT", True),
    ],
    "CatchShoot": [
        ("CATCH_SHOOT_FGM", "CATCH_SHOOT_FGM", False),      # 分子（eFG 加權）
        ("CATCH_SHOOT_FGA", "CATCH_SHOOT_FGA", False),
        ("CATCH_SHOOT_FG3M", "CATCH_SHOOT_FG3M", False),    # 分子（eFG 加權）
        ("CATCH_SHOOT_FG3A", "CATCH_SHOOT_FG3A", False),
        ("CATCH_SHOOT_PTS", "CATCH_SHOOT_PTS", False),
        ("CATCH_SHOOT_FG3_PCT", "CATCH_SHOOT_FG3_PCT", True),
        ("CATCH_SHOOT_EFG_PCT", "CATCH_SHOOT_EFG_PCT", True),
    ],
    "PullUpShot": [
        ("PULL_UP_FGM", "PULL_UP_FGM", False),      # 分子（eFG 加權）
        ("PULL_UP_FGA", "PULL_UP_FGA", False),
        ("PULL_UP_FG3M", "PULL_UP_FG3M", False),    # 分子（eFG 加權）
        ("PULL_UP_FG3A", "PULL_UP_FG3A", False),
        ("PULL_UP_PTS", "PULL_UP_PTS", False),
        ("PULL_UP_FG3_PCT", "PULL_UP_FG3_PCT", True),
        ("PULL_UP_EFG_PCT", "PULL_UP_EFG_PCT", True),
    ],
    "Passing": [
        ("PASSES_MADE", "PASSES_MADE", False),
        ("AST", "AST", False),
        ("POTENTIAL_AST", "POTENTIAL_AST", False),
        ("AST_PTS_CREATED", "AST_POINTS_CREATED", False),
        ("SECONDARY_AST", "SECONDARY_AST", False),
    ],
    "Possessions": [
        ("TOUCHES", "TOUCHES", False),
        ("FRONT_CT_TOUCHES", "FRONT_CT_TOUCHES", False),
        ("TIME_OF_POSS", "TIME_OF_POSS", False),
        ("PTS_PER_TOUCH", "PTS_PER_TOUCH", False),
    ],
    "Rebounding": [
        ("REB", "REB", False),
        ("OREB", "OREB", False),
        ("DREB", "DREB", False),
        ("REB_CONTEST", "REB_CONTEST", False),
        ("REB_UNCONTEST", "REB_UNCONTEST", False),
        ("REB_CONTEST_PCT", "REB_CONTEST_PCT", True),
        ("REB_CHANCES", "REB_CHANCES", False),
        # 舊欄名 REB_COLLECT_PCT 已不存在於 API，正確來源為 REB_CHANCE_PCT；
        # 輸出欄名沿用 REB_COL_PCT 以相容既有前端與歷史資料
        ("REB_COL_PCT", "REB_CHANCE_PCT", True),
        ("AVG_REB_DIST", "AVG_REB_DIST", False),
    ],
}

# leaguedash{player|team}stats?MeasureType=Base 傳統基本數據（單場/區間加總的主體）
# 皆為每場計數（PerMode=PerGame），百分比欄位 *100
BASE_FIELDS = [
    ("GP", "GP", False),
    ("W", "W", False),
    ("L", "L", False),
    ("MIN", "MIN", False),
    ("PTS", "PTS", False),
    ("FGM", "FGM", False),
    ("FGA", "FGA", False),
    ("FG_PCT", "FG_PCT", True),
    ("FG3M", "FG3M", False),
    ("FG3A", "FG3A", False),
    ("FG3_PCT", "FG3_PCT", True),
    ("FTM", "FTM", False),
    ("FTA", "FTA", False),
    ("FT_PCT", "FT_PCT", True),
    ("OREB", "OREB", False),
    ("DREB", "DREB", False),
    ("REB", "REB", False),
    ("AST", "AST", False),
    ("STL", "STL", False),
    ("BLK", "BLK", False),
    ("TOV", "TOV", False),
    ("PF", "PF", False),
    ("PLUS_MINUS", "PLUS_MINUS", False),
]

# leaguedash{player|team}stats?MeasureType=Scoring 受助攻比例（投籃分頁用；皆為比例 *100）
ASSISTED_FIELDS = [
    ("PCT_AST_2PM", "PCT_AST_2PM", True),
    ("PCT_UAST_2PM", "PCT_UAST_2PM", True),
    ("PCT_AST_3PM", "PCT_AST_3PM", True),
    ("PCT_UAST_3PM", "PCT_UAST_3PM", True),
    ("PCT_AST_FGM", "PCT_AST_FGM", True),
    ("PCT_UAST_FGM", "PCT_UAST_FGM", True),
]

# leaguedashplayerstats?MeasureType=Advanced 球員整季進階（2026-11-12 起，總覽「個人效率」）
# 比例欄 API 為 0～1 → ×100；**TM_TOV_PCT 例外，API 已是百分比（9.9）**，AST_TO 是比值。
# 不抓 OFF/DEF/NET_RATING（＝在場效率，與 On/Off 重複）、PACE、POSS、E_* 估計值
PLAYER_ADVANCED_FIELDS = [
    ("USG_PCT", "USG_PCT", True),
    ("TS_PCT", "TS_PCT", True),
    ("EFG_PCT", "EFG_PCT", True),
    ("AST_PCT", "AST_PCT", True),
    ("AST_TO", "AST_TO", False),
    ("TM_TOV_PCT", "TM_TOV_PCT", False),
    ("OREB_PCT", "OREB_PCT", True),
    ("DREB_PCT", "DREB_PCT", True),
    ("REB_PCT", "REB_PCT", True),
    ("PIE", "PIE", True),
]
# leaguedash{player|team}stats?MeasureType=Scoring 得分組成占比（2026-11-12 起，投籃「得分組成」；×100）。
# 禁區＋中距離＋三分＋罰球＝100%；快攻、失誤後是另一個維度（和前四者重疊）。受助攻比例同一個回應，仍由每週 fetch_assisted_pct 抓
SCORING_FIELDS = [
    ("PCT_PTS_PAINT", "PCT_PTS_PAINT", True),
    ("PCT_PTS_2PT_MR", "PCT_PTS_2PT_MR", True),
    ("PCT_PTS_3PT", "PCT_PTS_3PT", True),
    ("PCT_PTS_FT", "PCT_PTS_FT", True),
    ("PCT_PTS_FB", "PCT_PTS_FB", True),
    ("PCT_PTS_OFF_TOV", "PCT_PTS_OFF_TOV", True),
]
# leaguedash{player|team}stats?MeasureType=Misc 情境得分（場均）。PFD（造成犯規）只有球員版，全隊回應沒有這欄 → 不寫（不補 0）
MISC_FIELDS = [
    ("PTS_PAINT", "PTS_PAINT", False),
    ("PTS_FB", "PTS_FB", False),
    ("PTS_2ND_CHANCE", "PTS_2ND_CHANCE", False),
    ("PTS_OFF_TOV", "PTS_OFF_TOV", False),
    ("PFD", "PFD", False),
]

# teamplayeronoffdetails?MeasureType=Advanced 在場/不在場（球員專屬；非百分比，效率值原樣）
# fetch_onoff 會為 On/Off 兩態各加前綴 ON_ / OFF_
ONOFF_FIELDS = [
    ("OFF_RATING", "OFF_RATING", False),
    ("DEF_RATING", "DEF_RATING", False),
    ("NET_RATING", "NET_RATING", False),
    ("PACE", "PACE", False),
    ("MIN", "MIN", False),
]

# leaguedash{player|team}ptshot（投籃拆分）欄位
PT_SHOT_FIELDS = [
    ("FGA", "FGA", False),
    ("FG_PCT", "FG_PCT", True),
    ("EFG_PCT", "EFG_PCT", True),
    ("FG2A_FREQ", "FG2A_FREQUENCY", True),
    ("FG2_PCT", "FG2_PCT", True),
    ("FG3A_FREQ", "FG3A_FREQUENCY", True),
    ("FG3_PCT", "FG3_PCT", True),
]

# leaguedash{player|team}shotlocations 分區 →（輸出欄位前綴, API 區域名）
# API 另有 Left/Right Corner 3 與 Backcourt，前者已由合併的 Corner 3 涵蓋
SHOT_ZONES = [
    ("RA", "Restricted Area"),
    ("PAINT", "In The Paint (Non-RA)"),
    ("MID", "Mid-Range"),
    ("C3", "Corner 3"),
    ("AB3", "Above the Break 3"),
]

# leaguedash{player|team}clutch（最後 5 分鐘分差 5 分內）欄位
CLUTCH_FIELDS = [
    ("GP", "GP", False),
    ("MIN", "MIN", False),
    ("PTS", "PTS", False),
    ("FG_PCT", "FG_PCT", True),
    ("FG3_PCT", "FG3_PCT", True),
    ("FT_PCT", "FT_PCT", True),
    ("AST", "AST", False),
    ("TOV", "TOV", False),
    ("REB", "REB", False),
    ("PLUS_MINUS", "PLUS_MINUS", False),
]

# leaguedashlineups（MeasureType=Advanced）欄位——每日快照 lineups（五人前 10 組，總覽用）
# 注意：此 endpoint 的 MIN 一律是「總分鐘」——實測 PerMode=PerGame 與 Totals 回傳相同（2026-10 驗證），前端標示為總分鐘
LINEUP_FIELDS = [
    ("GP", "GP", False),
    ("MIN", "MIN", False),
    ("OFF_RATING", "OFF_RATING", False),
    ("DEF_RATING", "DEF_RATING", False),
    ("NET_RATING", "NET_RATING", False),
    ("TS_PCT", "TS_PCT", True),
]
# ── 組合數據頁（wolves_games_index/{season}_{type}_lineups，每天覆寫、不留逐日歷史）──
# 抓哪幾種人數：每種 1 個 request（五人那次與快照共用）。想加四人就加 4（前端分頁列也要加）
LINEUP_GROUPS = (2, 3, 5)
# 組合文件每列的欄位（短欄名省空間，季末一份約 200～300 KB）：(輸出欄名, API 欄名, 是否百分比)
LINEUP_DOC_FIELDS = [
    ("gp", "GP", False),
    ("min", "MIN", False),
    ("off", "OFF_RATING", False),
    ("def", "DEF_RATING", False),
    ("net", "NET_RATING", False),
    ("ts", "TS_PCT", True),
    ("poss", "POSS", False),
]
LINEUP_DOC_MAX_BYTES = 900 * 1024   # Firestore 單文件上限 1 MiB，超過就從分鐘最少的列開始砍
# 完整性檢查：每分鐘場上 5 人，二人／三人組合分鐘加總都應是比賽分鐘的 10 倍、五人是 1 倍。
# 各列 MIN 四捨五入到整數，短時間組合會被捨成 0，五人組合加總實測約少 1%（2026-11-12：二人 5,329、三人 5,331、五人 527）
LINEUP_MIN_TOLERANCE = 0.03

# ── 防守數據欄位設定表 ──
# leaguedashptdefend 最近防守者（NBA.com Defense Dashboard，非 leagueseasonmatchups 的對位資料）：Overall（D_FG_PCT = 被此人防守時對手命中率；PCT_PLUSMINUS 負=守得好）
MATCHUP_OVERALL_FIELDS = [
    # 最近防守者自己的出賽場數（4 類都相同，2026-11-13 驗證）：場均的分母只算有防守到出手的場次，可能少於 base GP
    # （Cody Williams 出賽 6 場、這裡 2 場）→ 前端「樣本小 · N 次」用場均 × D_GP 才對。單場文件此值恆為 1，無用但無害
    ("D_GP", "GP", False),
    ("D_FGM", "D_FGM", False),        # 分子（供區間加權重算 D_FG_PCT）
    ("D_FGA", "D_FGA", False),
    ("D_FG_PCT", "D_FG_PCT", True),
    ("NORMAL_FG_PCT", "NORMAL_FG_PCT", True),
    ("PCT_PLUSMINUS", "PCT_PLUSMINUS", True),
]
# leaguedashptdefend 對位防守：3 Pointers（NS_FG3_PCT = 對手平常三分命中率）
MATCHUP_3PT_FIELDS = [
    ("D_FG3M", "FG3M", False),        # 分子（供區間加權重算 D_FG3_PCT）
    ("D_FG3A", "FG3A", False),
    ("D_FG3_PCT", "FG3_PCT", True),
    ("NORMAL_FG3_PCT", "NS_FG3_PCT", True),
    ("D_FG3_PLUSMINUS", "PLUSMINUS", True),
]
# leaguedashptdefend 對位防守：2 Pointers（NS_FG2_PCT = 對手平常兩分命中率；不能由總體減三分推，實測差到 21 個百分點）
MATCHUP_2PT_FIELDS = [
    ("D_FG2M", "FG2M", False),        # 分子（供區間加權重算 D_FG2_PCT）
    ("D_FG2A", "FG2A", False),
    ("D_FG2_PCT", "FG2_PCT", True),
    ("NORMAL_FG2_PCT", "NS_FG2_PCT", True),
    ("D_FG2_PLUSMINUS", "PLUSMINUS", True),
]
# leaguedashptdefend 護框：Less Than 6Ft（籃框 6 呎內的出手；NS_LT_06_PCT = 對手平常在這區的命中率）
MATCHUP_RIM_FIELDS = [
    ("D_RIM_FGM", "FGM_LT_06", False),
    ("D_RIM_FGA", "FGA_LT_06", False),
    ("D_RIM_PCT", "LT_06_PCT", True),
    ("NORMAL_RIM_PCT", "NS_LT_06_PCT", True),
    ("D_RIM_PLUSMINUS", "PLUSMINUS", True),
]
# 最近防守者要抓的類別（球員、全隊、單場共用）：(DefenseCategory, 欄位表, log 標籤)，每類 1 request。
# 想多一類（如 Less+Than+10Ft、Greater+Than+15Ft）：加欄位表＋這裡加一列＋RANK_* 方向＋前端 defenseDefs
MATCHUP_CATEGORIES = [
    ("Overall", MATCHUP_OVERALL_FIELDS, "Overall"),
    ("3+Pointers", MATCHUP_3PT_FIELDS, "3PT"),
    ("2+Pointers", MATCHUP_2PT_FIELDS, "2PT"),
    ("Less+Than+6Ft", MATCHUP_RIM_FIELDS, "Rim"),
]
# 單場擷取「對手球員」只抓這兩類（對手不看兩分／護框，省每場 2 requests）
MATCHUP_OPP_CATEGORIES = MATCHUP_CATEGORIES[:2]
# leaguehustlestats{player|team} 拼勁數據：計數為每場平均，PCT_* 為比例（×100）
# 2026-10-23 補欄位。endpoint 另有 6 欄刻意不抓（已與使用者確認）：
#   BOX_OUT_PLAYER_TEAM_REBS、PCT_BOX_OUTS_TEAM_REB——實測恆等於 BOX_OUTS／100%（NBA 只在球隊搶到籃板時記卡位）
#   PCT_BOX_OUTS_OFF/DEF、PCT_LOOSE_BALLS_RECOVERED_OFF/DEF——可由進攻／防守次數推得
HUSTLE_FIELDS = [
    ("CONTESTED_SHOTS", "CONTESTED_SHOTS", False),
    ("CONTESTED_2PT", "CONTESTED_SHOTS_2PT", False),
    ("CONTESTED_3PT", "CONTESTED_SHOTS_3PT", False),
    ("DEFLECTIONS", "DEFLECTIONS", False),
    ("CHARGES_DRAWN", "CHARGES_DRAWN", False),
    ("SCREEN_ASSISTS", "SCREEN_ASSISTS", False),
    ("SCREEN_AST_PTS", "SCREEN_AST_PTS", False),
    ("LOOSE_BALLS", "LOOSE_BALLS_RECOVERED", False),
    ("OFF_LOOSE_BALLS", "OFF_LOOSE_BALLS_RECOVERED", False),
    ("DEF_LOOSE_BALLS", "DEF_LOOSE_BALLS_RECOVERED", False),
    ("BOX_OUTS", "BOX_OUTS", False),
    ("OFF_BOXOUTS", "OFF_BOXOUTS", False),
    ("DEF_BOXOUTS", "DEF_BOXOUTS", False),
    ("BOX_OUT_REBS", "BOX_OUT_PLAYER_REBS", False),
    ("PCT_BOX_OUTS_REB", "PCT_BOX_OUTS_REB", True),
]
# leaguedash{player|team}stats?MeasureType=Defense 防守 box
DEFENSE_BOX_FIELDS = [
    ("DEF_RATING", "DEF_RATING", False),
    ("STL", "STL", False),
    ("BLK", "BLK", False),
    ("DREB", "DREB", False),
    ("DREB_PCT", "DREB_PCT", True),
    ("OPP_PTS_PAINT", "OPP_PTS_PAINT", False),
    ("OPP_PTS_FB", "OPP_PTS_FB", False),
    ("OPP_PTS_2ND", "OPP_PTS_2ND_CHANCE", False),
]
# leaguedashteamstats?MeasureType=Advanced 全隊進階（僅球隊；API 的比例欄皆為 0～1，*100）
ADVANCED_FIELDS = [
    ("OFF_RATING", "OFF_RATING", False),
    ("DEF_RATING", "DEF_RATING", False),
    ("NET_RATING", "NET_RATING", False),
    ("PACE", "PACE", False),
    ("TS_PCT", "TS_PCT", True),
    ("EFG_PCT", "EFG_PCT", True),
    ("AST_PCT", "AST_PCT", True),
    ("TM_TOV_PCT", "TM_TOV_PCT", True),
    ("OREB_PCT", "OREB_PCT", True),
    ("DREB_PCT", "DREB_PCT", True),
]

# ── 聯盟名次（每日快照 ranks 欄位，見 league_ranks）──
# 預設「數值大＝第 1」（次數類也照數量排，對應「出手數聯盟第 4」的寫法）。
# 新增全隊欄位時判斷方向：越低越好 → 加進 RANK_LOWER_BETTER；排名沒有意義 → 加進 RANK_SKIP。
# 兩表的項目以 * 開頭代表「欄名結尾符合」（例 *_OPP_FG_PCT 涵蓋各分區）
RANK_LOWER_BETTER = {
    "L", "TOV", "PF", "DEF_RATING", "TM_TOV_PCT", "DRIVE_TOV", "DRIVE_TOV_PCT",
    "OPP_PTS_PAINT", "OPP_PTS_FB", "OPP_PTS_2ND", "*_OPP_FG_PCT",
    # 全隊最近防守者：對手命中率與「比平常」越低越好
    "D_FG_PCT", "PCT_PLUSMINUS", "D_FG3_PCT", "D_FG3_PLUSMINUS",
    "D_FG2_PCT", "D_FG2_PLUSMINUS", "D_RIM_PCT", "D_RIM_PLUSMINUS",
}
# 全隊最近防守者的出手／命中次數（量，非好壞）與對手平常命中率（對手強弱，非防守表現）不排
RANK_SKIP = {"GP", "MIN", "AVG_REB_DIST", "*_OPP_FGA",
             "D_FGM", "D_FGA", "D_FG3M", "D_FG3A", "NORMAL_FG_PCT", "NORMAL_FG3_PCT",
             "D_FG2M", "D_FG2A", "NORMAL_FG2_PCT", "D_RIM_FGM", "D_RIM_FGA", "NORMAL_RIM_PCT", "D_GP"}

# ── 逐場對帳（看門狗 15:00 最後一步，0 NBA request；2026-11-13 起）──
# 單場 Tracking 是賽後 12 小時內擷取，NBA 之後可能補正，而單場文件定稿後不再重抓（2026-11-12 發現開季頭 4 場切入少一半）。
# 每天拿全隊逐場 bundle 加總，和整季快照「場均 × 場數」比；只比全隊（球員有季中轉隊、場數定義不同等雜訊）。
# rel／abs：落差比例與總數差同時超過才算異常（快照場均四捨五入，總數差至少 abs 才不誤報）
# suspect_ratio：異常欄位裡低於本季中位數這個比例的場次列為可疑；min_games：本季少於幾場不比（中位數不穩）
# suspect_min_median：本季中位數低於這個值的欄位不找可疑場次（一場 1～2 次的欄位，0 和 1 分不出是少抓還是真的沒有）
# 2026-11-26 起只有「有可疑場次」才通知；逐場少但找不到偏低場次的放 info.drift 只記 log
# （11/25～26 前場地板球 −11.8%、干擾兩分 −3.5%：偏低的不是列出來的可疑日期，而是 NBA 事後修正了別場；
# 拚搶數據現在由 refresh_hustle.py 每週重查補上，見 merge_hustle）
CONSISTENCY_RULES = {"rel": 0.03, "abs": 3, "suspect_ratio": 0.7, "suspect_min_median": 5, "min_games": 5}
# 不能加總比對的欄位（平均型、場數、勝負；TIME_OF_POSS 在 NBA 單日 DateFrom=DateTo 與整季快照口徑固定差 ~31%，如 21.6 vs 16.4 分鐘）
CONSISTENCY_SKIP = {"GP", "W", "L", "MIN", "AVG_REB_DIST", "PTS_PER_TOUCH", "D_GP", "TIME_OF_POSS"}
# 通知用的中文名（沒列的直接用欄名）
CONSISTENCY_LABELS = {
    "DRIVES": "切入次數", "DRIVE_FGA": "切入出手", "DRIVE_PTS": "切入得分", "TOUCHES": "觸球",
    "PASSES_MADE": "傳球", "PULL_UP_FGA": "急停出手", "CATCH_SHOOT_FGA": "接球跳投出手",
    "REB_CHANCES": "籃板機會", "CONTESTED_SHOTS": "干擾投籃", "DEFLECTIONS": "干擾球", "PTS": "得分",
}


def consistency_fields():
    """要比對的 (快照類別, 欄位)：各設定表中不是百分比、也不在 CONSISTENCY_SKIP 的欄位（加欄位自動納入）"""
    out = []
    tables = [("base", BASE_FIELDS)] + [("tracking", f) for f in TRACKING_FIELDS.values()] + [("defense", HUSTLE_FIELDS)] \
        + [("defense", fields) for _, fields, _ in MATCHUP_CATEGORIES]
    for cat, fields in tables:
        for name, _api, is_pct in fields:
            if not is_pct and name not in CONSISTENCY_SKIP and (cat, name) not in out:
                out.append((cat, name))
    return out


def consistency_issues(team_snapshot, bundle_games, rules=None):
    """全隊逐場加總 vs 整季快照（純函式，0 request）。
    team_snapshot：每日全隊快照文件（含 base／tracking／defense）；bundle_games：wolves_games_bundle 的 games[]。
    只比快照已涵蓋的場次＝依日期排序的前 base.GP 場（昨晚剛抓、快照還沒算進去的場次不比）。
    **只把「逐場比快照少、而且找得到偏低場次」（少抓）當異常**：逐場比快照多的放 info.over——2026-11-15～16 卡位逐場多 3 次（+4.8%）
    連報兩天，那是 NBA 整季與單場兜不攏；逐場少但沒有偏低場次的放 info.drift——2026-11-25～26 前場地板球、干擾兩分誤報，
    多半是 NBA 賽後修正，拚搶數據由每週的 refresh_hustle.py 補上。兩者都只記 log、不通知。
    回傳 (issues, info)：issues＝[{cat, key, label, bundle_sum, snap_total, pct, suspects[(date, value)]}]（落差大的在前，suspects 一定非空）；
    info＝{n_games, n_fields, skipped（逐場沒有這欄或缺場）, over／drift（格式同 issues、沒有 suspects）, reason（沒比的原因）}"""
    r = dict(CONSISTENCY_RULES, **(rules or {}))
    base = (team_snapshot or {}).get("base") or {}
    n = int(base.get("GP") or 0)
    games = sorted(bundle_games or [], key=lambda g: g.get("date", ""))
    info = {"n_games": n, "n_fields": 0, "skipped": [], "over": [], "drift": [], "reason": ""}
    if n < r["min_games"]:
        info["reason"] = f"本季只有 {n} 場，少於 {r['min_games']} 場不比"
        return [], info
    if len(games) < n:
        info["reason"] = f"逐場只有 {len(games)} 場，比快照的 {n} 場少（bundle 還沒更新？）"
        return [], info
    games = games[:n]
    issues = []
    for cat, key in consistency_fields():
        snap = ((team_snapshot.get(cat) or {}).get(key))
        vals = [((g.get("stats") or {}).get(key)) for g in games]
        if not isinstance(snap, (int, float)):
            continue
        if any(not isinstance(v, (int, float)) for v in vals):
            info["skipped"].append(key)   # 逐場沒有這欄（全隊最近防守者、防守 box 等只有快照）或有缺場
            continue
        info["n_fields"] += 1
        total, expect = sum(vals), snap * n
        diff = total - expect
        if abs(diff) < r["abs"] or not expect or abs(diff) / abs(expect) < r["rel"]:
            continue
        item = {"cat": cat, "key": key, "label": CONSISTENCY_LABELS.get(key, key),
                "bundle_sum": round(total, 1), "snap_total": round(expect, 1), "pct": round(100 * diff / expect, 1)}
        if diff > 0:   # 逐場比快照多：不是少抓，只記下來
            info["over"].append(item)
            continue
        med = sorted(vals)[len(vals) // 2]
        suspects = [(g["date"], v) for g, v in zip(games, vals) if v < med * r["suspect_ratio"]] \
            if med >= r["suspect_min_median"] else []
        if not suspects:   # 逐場少但沒有偏低場次：NBA 賽後修正等小落差，只記下來
            info["drift"].append(item)
            continue
        issues.append(dict(item, suspects=suspects))
    issues.sort(key=lambda x: -abs(x["pct"]))
    return issues, info


# ── 單場題材（build_insights.py → wolves_team_games/{date}.insights，前端單場頁「本場題材」）──
# 只讀既有逐場 bundle 與單場 box，0 個 NBA request。改這裡之後：
#   python scripts/build_insights.py --all --dry-run 看差異 → 拿掉 --dry-run 寫入 → 前端單場快取鍵換版
# 名次一律「截至當場」（只和之前的場次比），之後被超越另記在 tag.after（每日重算）
INSIGHT_RULES = {
    "first_season": "2022-23",   # 比較範圍起點＝本站逐場資料起點（前端寫「2022-23 起」）
    "team_top": 3,               # 全隊：本站資料內前幾名才列
    "team_min_n": 100,           # 全隊排名至少要有幾場可比
    "player_top": 3,             # 個人：灰狼生涯前幾名才列
    "player_min_n": 20,          # 個人生涯排名至少要有幾場可比
    "season_min_prior": 3,       # 「本季新高／最低」至少要有幾場賽前比賽
    "min_minutes": 15,           # 個人：上場分鐘門檻
    "max_per_player": 2,
    "max_cards": 5,
    # 勝負關鍵：Four Factors 權重（Dean Oliver）；勝場取加權貢獻最大、敗場取最小（最負）的一項
    "ff_weights": {"efg": 0.40, "tov": 0.25, "orb": 0.20, "ftr": 0.15},
}
# 全隊指標：(欄名, 中文, 方向, 最低出手(分母欄, 門檻) 或 None)
#   方向 high＝越多越好（另看反向「最低」）、low＝越少越好（失分、失誤）、neutral＝次數類（只看「最多」，前端灰框）
#   OPP_PTS 是衍生欄（PTS − PLUS_MINUS）
INSIGHT_TEAM_METRICS = [
    ("PTS", "得分", "high", None), ("OPP_PTS", "失分", "low", None),
    ("REB", "籃板", "high", None), ("OREB", "進攻籃板", "high", None),
    ("AST", "助攻", "high", None), ("STL", "抄截", "high", None), ("BLK", "阻攻", "high", None),
    ("TOV", "失誤", "low", None), ("FG3M", "三分命中數", "high", None),
    ("FG3_PCT", "三分命中率", "high", ("FG3A", 20)), ("FG_PCT", "命中率", "high", ("FGA", 60)),
    ("FT_PCT", "罰球命中率", "high", ("FTA", 15)),
    ("DRIVES", "切入次數", "neutral", None), ("PASSES_MADE", "傳球次數", "neutral", None),
    ("DEFLECTIONS", "干擾球", "high", None),
]
# 個人指標：(欄名, 中文, 本場最低量門檻)——只看「高」，低於門檻的小數字不列（避免「2 助攻生涯第 2 高」）
INSIGHT_PLAYER_METRICS = [
    ("PTS", "得分", 15), ("REB", "籃板", 8), ("AST", "助攻", 6), ("FG3M", "三分命中", 4),
    ("STL", "抄截", 3), ("BLK", "阻攻", 3),
]
# ── 歷史定位標籤（insights.marks → 前端「本場 vs 季平均」格子的「灰狼第 N 高」）──
# 名次＝「現在」排名：2022-23 起該員所有灰狼場次（含之後的比賽）。只標例外，2026-11-04 用兩季實測選定：
#   前 3 名＋上場 ≥ 15 分鐘，每 6 個球員場次約亮 1 次；「前後 5%」約一半場次都會亮、且把受傷提早退場標成最低
# 前端「?」小卡的完整定位另有門檻（constants.js HISTORY_RULES）；共用的「命中率最少出手」「最少場數」兩邊要一致
INSIGHT_MARK_RULES = {
    "top": 3,          # 前幾名才標
    "max_ties": 2,     # 並列超過幾場就不標（0 失誤這種很多場並列的不算特別）
    "min_n": 20,       # 該員灰狼場次（該指標有效）至少幾場
    "min_att": 5,      # 命中率類：該場出手至少幾次才排名（HISTORY_RULES.minAtt 同值）
}
# (欄名, 命中率類的分母欄 或 None)：對應前端 GamePage 的 VS_KEYS（「本場 vs 季平均」12 格）
# 高的一側每項都看；低的一側只看命中率類（得分、觸球的最低多半是受傷、犯規麻煩或垃圾時間，不是表現）
INSIGHT_MARK_METRICS = [
    ("PTS", None), ("REB", None), ("AST", None), ("FG_PCT", "FGA"), ("FG3_PCT", "FG3A"), ("TOV", None),
    ("PLUS_MINUS", None), ("DRIVES", None), ("TOUCHES", None), ("D_FG_PCT", "D_FGA"),
    ("CONTESTED_SHOTS", None), ("DEFLECTIONS", None),
]

# ── 賽前預覽（build_preview.py → wolves_games_index/{season}_preview，前端單場頁預覽模式）──
# 賽程：cdn.nba.com 的全聯盟賽程檔（每日 1 個 request，非 stats.nba.com；curl 會被擋，要用 nba_get 的瀏覽器指紋）
SCHEDULE_URL = "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json"
# 只留正式比賽：gameId 前三碼 002 例行賽（含 NBA Cup 小組賽）、004 季後賽、005 附加賽、006 NBA Cup 冠軍戰；001 季前賽不要
SCHEDULE_GAME_PREFIXES = ("002", "004", "005", "006")
# 雙方對照的欄位：(欄名, 來源, 方向)。來源 base／advanced＝每日抓取本來就拿到的 30 隊資料（0 額外 request），
# derived＝由其他欄算（OPP_PTS＝PTS − PLUS_MINUS）。方向 high／low 決定名次（low＝越少越好），neutral 照數值大排（節奏），
# none＝不排名（戰績）。想多一項：加一列，前端照順序顯示（label 在前端）
PREVIEW_TEAM_FIELDS = [
    ("W", "base", "none"), ("L", "base", "none"),
    ("PTS", "base", "high"), ("OPP_PTS", "derived", "low"),
    ("OFF_RATING", "advanced", "high"), ("DEF_RATING", "advanced", "low"), ("NET_RATING", "advanced", "high"),
    ("PACE", "advanced", "neutral"), ("FG3_PCT", "base", "high"), ("REB", "base", "high"), ("TOV", "base", "low"),
]
PREVIEW_FORM_N = 5   # 近況：最近幾場

# 瀏覽器指紋（curl_cffi impersonate）：stats.nba.com 前面的 Akamai 會擋特定 TLS 指紋，被擋時不回 403、
# 直接讓請求逾時（2026-10-29 chrome110 全部逾時、safari15_5 正常）。這次執行第一項就失敗時依序換下一個各試 1 次，
# 成功的記在 FINGERPRINT_PATH（本機產物、不進版控），下次從它開始；刪掉該檔就從清單第一個重來。
# 可用名稱依 curl_cffi 版本而定（0.6.2 與 0.17.1 都有這五個，2026-12-28 各實抓成功；升級後要重試一次）；挑跨瀏覽器家族，避免一次全被擋
FINGERPRINTS = ["safari15_5", "safari17_0", "chrome120", "edge101", "chrome110"]
FINGERPRINT_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "nba_fingerprint.json")


def _load_fingerprint():
    try:
        with open(FINGERPRINT_PATH, encoding="utf-8") as f:
            fp = json.load(f).get("current")
        if fp in FINGERPRINTS:
            return fp
    except (OSError, ValueError):
        pass
    return FINGERPRINTS[0]


_fp = {"current": _load_fingerprint(), "tried_all": False}
_fp["start"] = _fp["current"]


def fingerprint_info():
    """這次執行用的指紋、有沒有中途換過、是不是全部換過都沒回應：
    {'fingerprint': 'safari15_5', 'switchedFrom': 'chrome110' 或 '', 'triedAll': bool}"""
    switched = _fp["current"] != _fp["start"]
    return {"fingerprint": _fp["current"], "switchedFrom": _fp["start"] if switched else "",
            "triedAll": _fp["tried_all"] and not switched}


def _save_fingerprint(prev):
    try:
        with open(FINGERPRINT_PATH, "w", encoding="utf-8") as f:
            json.dump({"current": _fp["current"], "switchedFrom": prev,
                       "updatedAt": datetime.now().isoformat(timespec="seconds")}, f, ensure_ascii=False, indent=2)
    except OSError as e:
        print(f"⚠️ 指紋紀錄寫入失敗：{e}")


# User-Agent 不另外設：由 impersonate 帶出與 TLS 指紋相符的 UA（舊版每次隨機換 UA，常與指紋對不上，反而像機器人）
SESSION = requests.Session()
SESSION.headers.update({
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br, zstd',
    'x-nba-stats-origin': 'stats',
    'x-nba-stats-token': 'true',
    'Referer': 'https://www.nba.com/',
    'Origin': 'https://www.nba.com',
    'Connection': 'keep-alive',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-site',
})

# leaguedash* 系列共用的過濾參數（全部留空 = 不過濾）
LEAGUE_DASH_COMMON = (
    "College=&Conference=&Country=&DateFrom=&DateTo=&Division=&DraftPick=&DraftYear="
    "&GameScope=&Height=&LastNGames=0&LeagueID=00&Location=&Month=0&OpponentTeamID=0"
    "&Outcome=&PORound=0&PerMode=PerGame&PlayerExperience=&PlayerPosition="
    "&SeasonSegment=&StarterBench=&VsConference=&VsDivision=&Weight="
)


def _team_key(team_id):
    """球隊模式結果的 key：灰狼固定 'MIN'（既有文件格式），其他隊用 TEAM_ID 字串（單場抓對手用）"""
    return "MIN" if int(team_id) == TEAM_ID else str(team_id)


def _with_date(url, game_date):
    """把 leaguedash URL 的空 DateFrom/DateTo 換成指定單日（MM/DD/YYYY）以抓單場；
    game_date=None 時原樣回傳（不過濾）。Synergy 不吃日期，不適用此函式。"""
    if not game_date:
        return url
    return url.replace("DateFrom=&DateTo=", f"DateFrom={game_date}&DateTo={game_date}")


def nba_get(url, timeout=30, impersonate=None):
    """以目前的瀏覽器指紋（或指定的 impersonate）發送 GET 請求"""
    return SESSION.get(url, timeout=timeout, impersonate=impersonate or _fp["current"])


def _try_other_fingerprints(url, label):
    """這次執行還沒成功過、第一項重試耗盡 → 依序換其他指紋各試 1 次；成功就記住並回傳資料，全失敗回 None
    （每次執行只試一輪；全失敗多半是 IP 被擋或伺服器問題，交給 block guard 收手）"""
    _fp["tried_all"] = True
    prev = _fp["current"]
    for fp in FINGERPRINTS:
        if fp == prev:
            continue
        print(f"🔁 指紋 {prev} 沒回應，改試 {fp}：{label}")
        try:
            res = nba_get(url, impersonate=fp)
            res.raise_for_status()
            data = res.json()
        except Exception as e:
            print(f"Error fetching {label} [{fp}]: {e}")
            time.sleep(2)
            continue
        _fp["current"] = fp
        _save_fingerprint(prev)
        print(f"🔁 指紋 {prev} 沒回應，改用 {fp}（已記住）")
        return data
    print(f"🔁 {len(FINGERPRINTS)} 個指紋都沒回應（多半是 IP 被擋或伺服器問題，不是指紋）")
    return None


class NBABlockedError(Exception):
    """連續失敗達熔斷門檻（開頭 BLOCK_ABORT_AFTER 或中途 MID_RUN_ABORT_AFTER）→ 疑似被 NBA 擋"""


BLOCK_ABORT_AFTER = 3     # 開頭連續失敗（0 成功）直接收手
MID_RUN_ABORT_AFTER = 8   # 中途（已有成功）連續失敗也熔斷，避免 Akamai 中途限流後拖 2+ 小時
_block_guard = {"on": False, "ok": 0, "fails": 0}


def enable_block_guard():
    """開啟後 fetch_with_retry 在開頭或中途連續失敗達門檻時丟 NBABlockedError 提早結束；
    零星失敗只要有成功就會歸零計數，不影響。目前只有 fetch_data.py 開啟"""
    _block_guard.update(on=True, ok=0, fails=0)


def _block_guard_update(ok):
    g = _block_guard
    if ok:
        g["ok"] += 1
        g["fails"] = 0
        return
    g["fails"] += 1
    if g["on"] and g["ok"] == 0 and g["fails"] >= BLOCK_ABORT_AFTER:
        raise NBABlockedError(f"開頭連續 {g['fails']} 項都失敗")
    if g["on"] and g["ok"] > 0 and g["fails"] >= MID_RUN_ABORT_AFTER:
        raise NBABlockedError(f"中途連續 {g['fails']} 項都失敗（先前已成功 {g['ok']} 項）")


def fetch_with_retry(url, label, max_retries=3):
    """
    帶重試的抓取，回傳解析後的 JSON dict；重試耗盡回傳 None 並印出 [FAILED] 標記。
    每次呼叫（無論成敗）尾端隨機休息 1.6~2.6 秒防擋。開了 enable_block_guard() 時，
    開頭或中途連續失敗會丟 NBABlockedError
    """
    data = None
    for attempt in range(max_retries):
        try:
            print(f"Fetching {label} (Attempt {attempt+1}/{max_retries})")
            res = nba_get(url)
            res.raise_for_status()
            data = res.json()
            break
        except Exception as e:
            print(f"Error fetching {label}: {e}")
            status = getattr(getattr(e, "response", None), "status_code", None)
            if hasattr(e, 'response') and e.response is not None:
                print(f"Response Body: {e.response.text[:300]}")
            # 403/429 多半是 Akamai 限流，拉長退避避免越打越緊
            base_wait = 5 if status in (403, 429) else 3
            time.sleep(base_wait * (attempt + 1))  # 遞增等待，提高連續 500 時的成功率
    # 開頭失敗或中途連續失敗達 2 次且本輪還沒試過其他指紋 → 換指紋一輪
    if data is None and not _fp["tried_all"] and (_block_guard["ok"] == 0 or _block_guard["fails"] >= 2):
        data = _try_other_fingerprints(url, label)
    if data is None:
        print(f"[FAILED] {label}: {max_retries} 次重試皆失敗，本項資料將缺漏")
    _block_guard_update(data is not None)
    time.sleep(random.uniform(1.6, 2.6))
    return data


def safe_col(row, headers_list, col_name, default=0, pct=False):
    """安全取得欄位值，若欄位不存在或為 None 則回傳 default"""
    if col_name not in headers_list:
        return default
    val = row[headers_list.index(col_name)]
    if val is None:
        return default
    if pct:
        return round(val * 100, 1)
    return val


def apply_fields(target, row, headers_list, fields):
    """依設定表 (輸出欄名, API 欄名, 是否百分比) 將欄位寫入 target dict"""
    for out_name, api_name, is_pct in fields:
        target[out_name] = safe_col(row, headers_list, api_name, pct=is_pct)


# ==========================================
# 日期與賽別（以 UTC-5 美東時間為基準）
# ==========================================
def _us_eastern_offset_hours(utc_naive):
    """tzdata 不在時的後備：美國夏令（3 月第二個週日 02:00 ～ 11 月第一個週日 02:00，當地時間）為 −4，其餘 −5"""
    y = utc_naive.year
    mar1, nov1 = datetime(y, 3, 1), datetime(y, 11, 1)
    dst_start = mar1 + timedelta(days=(6 - mar1.weekday()) % 7 + 7, hours=7)   # 02:00 EST ＝ 07:00 UTC
    dst_end = nov1 + timedelta(days=(6 - nov1.weekday()) % 7, hours=6)          # 02:00 EDT ＝ 06:00 UTC
    return -4 if dst_start <= utc_naive < dst_end else -5


def now_east(utc=None):
    """美東現在時間（不帶 tzinfo 的牆上時鐘，含夏令）。資料日期、賽季界線、定稿門檻一律用它，
    與前端 window.etToday()（Intl America/New_York）同規則。utc：測試用，給 aware UTC datetime"""
    utc = utc or datetime.now(timezone.utc)
    if _ET_ZONE is not None:
        return utc.astimezone(_ET_ZONE).replace(tzinfo=None)
    u = utc.astimezone(timezone.utc).replace(tzinfo=None)
    return u + timedelta(hours=_us_eastern_offset_hours(u))


def get_today_str():
    east_time = now_east()
    return east_time.strftime('%Y-%m-%d')


# 賽別鍵 → (NBA API 的 SeasonType, 中文標籤)；各腳本的 --type／--force-type 一律經 season_type() 轉換。
# playin（附加賽，2026-11-19 起）：只有單場（索引／bundle／投籃點 {season}_playin），不寫累積快照、不進例行／季後平均
SEASON_TYPES = {"regular": ("Regular+Season", "例行賽"), "playoffs": ("Playoffs", "季後賽"),
                "playin": ("PlayIn", "附加賽")}
SNAPSHOT_TYPE_KEYS = ("regular", "playoffs")   # 有累積快照（每日／歷史）的賽別


def season_type(type_key):
    """'regular'／'playoffs'／'playin' → (API SeasonType, 中文標籤)"""
    return SEASON_TYPES[type_key]


def type_key_of(season_type_api):
    """API SeasonType → 賽別鍵（文件 id 的 {season}_{type} 用）"""
    return next(k for k, (api, _) in SEASON_TYPES.items() if api == season_type_api)


# 賽別判斷（2026-11-19 起）：先看全聯盟賽程檔，抓不到才退回日期規則。
# 最後一場的隔天仍算該賽別：正式排程台北 03:00 ≈ 美東前一天下午，要抓最後一晚比賽的定稿快照
SEASON_TYPE_GRACE_DAYS = 1


def season_type_from_schedule(sched, today, current_season=None):
    """全聯盟賽程（fetch_league_schedule）→ ((SeasonType, 標籤) 或休賽期 (None, None), 說明)；
    賽程沒有例行賽場次（判斷不了）回 None，呼叫端退回日期規則。
    - 例行賽：第一場 ～ 最後一場＋寬限
    - 季後賽：第一場起，直到總冠軍賽（gameId 第 8 碼＝4）有一隊拿到 4 勝、且過了那場＋寬限。
      輪與輪之間賽程還沒排出下一輪也算季後賽
    - 附加賽：賽程上有灰狼的附加賽（gameId 005、對手確定後才有球隊 ID）→ 第一場 ～ 最後一場＋寬限（只擷取單場）
    - 其餘（開季前、灰狼沒打的附加賽空檔、季後賽結束）＝休賽期，不抓（避免抓還沒開始的賽別而誤判被擋）
    current_season：資料賽季（get_current_season）；賽程檔是別季（休賽期 NBA 換成下一季賽程）就當休賽期"""
    reg = sorted(g["date"] for g in sched if str(g.get("id", "")).startswith("002") and g.get("date"))
    if not reg:
        return None
    sched_season = _season_str(int(reg[0][:4]))
    if current_season and sched_season != current_season:
        return (None, None), f"賽程檔是 {sched_season}、資料賽季是 {current_season}"
    day = lambda x: datetime.strptime(x, "%Y-%m-%d")
    t, grace = day(today), timedelta(days=SEASON_TYPE_GRACE_DAYS)
    if day(reg[0]) <= t <= day(reg[-1]) + grace:
        return SEASON_TYPES["regular"], f"例行賽 {reg[0]}～{reg[-1]}"
    po = [g for g in sched if str(g.get("id", "")).startswith("004") and g.get("date")]
    if po:
        po_first = min(g["date"] for g in po)
        finals = [g for g in po if str(g["id"])[7:8] == "4" and g.get("status") == 3]
        wins = {}
        for g in finals:
            hs, vs = g["home"].get("score"), g["away"].get("score")
            if isinstance(hs, (int, float)) and isinstance(vs, (int, float)) and hs != vs:
                w = g["home"]["id"] if hs > vs else g["away"]["id"]
                wins[w] = wins.get(w, 0) + 1
        finals_last = max((g["date"] for g in finals), default=None)
        done = max(wins.values(), default=0) >= 4
        if day(po_first) <= t and not (done and t > day(finals_last) + grace):
            return SEASON_TYPES["playoffs"], f"季後賽 {po_first} 起" + (f"，總冠軍賽 {finals_last} 結束" if done else "")
    pi = wolves_playin_dates(sched)
    if pi and day(pi[0]) <= t <= day(pi[-1]) + grace:
        return SEASON_TYPES["playin"], f"灰狼附加賽 {'、'.join(pi)}"
    if po:
        if done:
            return (None, None), f"季後賽已結束（總冠軍賽 {finals_last}）"
        return (None, None), f"例行賽已結束（{reg[-1]}），季後賽 {po_first} 開打"
    if t < day(reg[0]):
        return (None, None), f"例行賽 {reg[0]} 才開打"
    return (None, None), f"例行賽已結束（{reg[-1]}），賽程上還沒有季後賽"


def wolves_playin_dates(sched):
    """賽程上灰狼的附加賽日期（gameId 005；對手還沒確定的場次沒有球隊 ID，不會列入）"""
    return sorted(g["date"] for g in sched if str(g.get("id", "")).startswith("005") and g.get("date")
                  and TEAM_ID in ((g.get("home") or {}).get("id"), (g.get("away") or {}).get("id")))


def pending_playin(sched=None, today=None):
    """灰狼附加賽剛打完、還在寬限內（主賽別已切成季後賽時，仍要補定稿那場附加賽）→ True。
    賽程檔抓不到回 False（附加賽擷取就交給下一次）"""
    sched = fetch_league_schedule() if sched is None else sched
    if not sched:
        return False
    t = datetime.strptime(today or get_today_str(), "%Y-%m-%d")
    return any(t - timedelta(days=SEASON_TYPE_GRACE_DAYS) <= datetime.strptime(d, "%Y-%m-%d") <= t
               for d in wolves_playin_dates(sched))


def get_season_type(sched=None, today=None):
    """今天（美東）的賽別 → (SeasonType, 中文標籤)；休賽期回 (None, None)。
    先看全聯盟賽程（cdn.nba.com 靜態檔，同一次執行與賽前預覽共用快取），抓不到才退回日期規則"""
    today = today or get_today_str()
    if sched is None:
        sched = fetch_league_schedule()
    if sched:
        r = season_type_from_schedule(sched, today, get_current_season())
        if r is not None:
            (api, label), why = r
            print(f"📅 賽別（依賽程）：{label or '休賽期'}｜{why}")
            return api, label
    api, label = _season_type_by_date(datetime.strptime(today, "%Y-%m-%d"))
    print(f"📅 賽別（賽程檔抓不到，依日期規則）：{label or '休賽期'}")
    return api, label


# 後備日期規則（賽程檔抓不到時）：例行賽 10/20 ~ 4/15，季後賽 4/16 ~ 6/20
def _season_type_by_date(east_time):
    m, d = east_time.month, east_time.day
    if (m == 10 and d >= 20) or m in [11, 12, 1, 2, 3] or (m == 4 and d <= 15):
        return "Regular+Season", "例行賽"
    elif (m == 4 and d >= 16) or m == 5 or (m == 6 and d <= 20):
        return "Playoffs", "季後賽"
    else:
        return None, None  # 休賽期


def _season_str(start_year):
    return f"{start_year}-{(start_year + 1) % 100:02d}"


def get_current_season():
    """資料賽季（每日快照/投籃熱圖/前端「當季」）：10/20 例行賽起點切換，與 get_season_type 同界。
    休賽期仍指向剛打完的那季（前端顯示「最終」）。前端 constants.js 的 seasonForDate 為同一規則，改界線要兩邊一起改。"""
    east_time = now_east()
    y, m, d = east_time.year, east_time.month, east_time.day
    return _season_str(y if (m, d) >= (10, 20) else y - 1)


def get_roster_season():
    """名冊賽季（新援判定/isCurrentRoster、薪資當季）：7/1 切換，休賽期即看下一季的新名冊。
    前端 constants.js 的 capSeasonForDate 為同一規則，改界線要兩邊一起改。"""
    east_time = now_east()
    return _season_str(east_time.year if east_time.month >= 7 else east_time.year - 1)


# ==========================================
# Firebase 初始化
# ==========================================
def init_firebase():
    """使用環境變數 FIREBASE_SERVICE_ACCOUNT 或本地 firebase-key.json 初始化"""
    # 用到才載入：這包很大（約 1 秒、一堆 DLL），測試與只算數字的腳本用不到
    import firebase_admin
    from firebase_admin import credentials, firestore
    firebase_cred_json = os.environ.get("FIREBASE_SERVICE_ACCOUNT")
    if firebase_cred_json:
        cred = credentials.Certificate(json.loads(firebase_cred_json))
    elif os.path.exists("firebase-key.json"):
        cred = credentials.Certificate("firebase-key.json")
        print("🔑 使用本地 firebase-key.json 進行 Firebase 驗證")
    else:
        print("找不到 FIREBASE_SERVICE_ACCOUNT 環境變數或本地 firebase-key.json，將跳過 Firebase 寫入。")
        return None
    if not firebase_admin._apps:
        firebase_admin.initialize_app(cred)
    return firestore.client()


# ==========================================
# 球隊名單
# ==========================================
def fetch_roster_with_ids(season):
    """抓取指定賽季的灰狼名單，回傳 [{'id': int, 'name': str}, ...]"""
    url = f"https://stats.nba.com/stats/commonteamroster?LeagueID=00&Season={season}&TeamID={TEAM_ID}"
    # 走 fetch_with_retry：--games-only 時名冊是第一個請求，要能觸發換指紋與 block guard
    data = fetch_with_retry(url, f"{season} 灰狼名單")
    if data is None:
        return []
    headers_list = data['resultSets'][0]['headers']
    rows = data['resultSets'][0]['rowSet']
    roster = [
        {'id': row[headers_list.index("PLAYER_ID")], 'name': row[headers_list.index("PLAYER")]}
        for row in rows
    ]
    print(f"✅ {season} 共 {len(roster)} 位球員: {', '.join(p['name'] for p in roster)}")
    return roster


def fetch_team_game_log(season, season_type_api):
    """灰狼賽程（teamgamelog），回傳 [(doc_date 'YYYY-MM-DD', api_date 'MM/DD/YYYY', matchup, wl, game_id), ...]，由舊到新。
    供單場回補（每場日期）與每日單場擷取（找當天 matchup/wl + 寫比賽索引）共用。"""
    url = (f"https://stats.nba.com/stats/teamgamelog?LeagueID=00&Season={season}"
           f"&SeasonType={season_type_api}&TeamID={TEAM_ID}")
    data = fetch_with_retry(url, "TeamGameLog")
    if data is None:
        return []
    h = data['resultSets'][0]['headers']
    rows = data['resultSets'][0]['rowSet']
    out = []
    for r in rows:
        gd = datetime.strptime(r[h.index("GAME_DATE")], "%b %d, %Y")
        out.append((gd.strftime("%Y-%m-%d"), gd.strftime("%m/%d/%Y"),
                    r[h.index("MATCHUP")], r[h.index("WL")], r[h.index("Game_ID")]))
    out.reverse()  # 由舊到新
    return out


# ==========================================
# Synergy PlayType（攻守戰術數據）
# ==========================================
def fetch_synergy_data(season, season_type_api, player_or_team="T", league_out=None):
    """
    抓取 Synergy 戰術數據（進攻與防守）
    player_or_team: 'T' 查球隊（過濾出灰狼）, 'P' 查球員（保留全聯盟，由呼叫端以名單過濾）
    回傳 list，球員項目含 playerId / playerName

    使用 PerMode=Totals 抓整數總量（gp/possTotal/ptsTotal/fgmTotal/fgaTotal），
    供未來單場 PlayType 相減還原；顯示用的 poss（每場）由總量 / GP 推導，
    比率（freq/ppp/fgPct/percentile）與 PerGame 模式相同。Synergy 不支援日期篩選。
    league_out：給 dict 時（球隊模式）另外填 {(side, playType): [{teamId, ppp, freq, pct（百分位 0～1）}]} 全部 30 隊（對戰頁用，0 額外 request）
    """
    results = []
    for side in ["offensive", "defensive"]:
        for ptype in PLAY_TYPES:
            if side == "defensive" and (ptype == "Cut" or ptype == "Misc"):
                continue  # 防守沒有這兩項
            url = (f"https://stats.nba.com/stats/synergyplaytypes"
                   f"?LeagueID=00&PerMode=Totals&PlayType={ptype}"
                   f"&PlayerOrTeam={player_or_team}&SeasonType={season_type_api}"
                   f"&SeasonYear={season}&TypeGrouping={side}")
            data = fetch_with_retry(url, f"Synergy {ptype} ({side}) [{player_or_team}]")
            if data is None:
                continue
            headers_list = data['resultSets'][0]['headers']
            rows = data['resultSets'][0]['rowSet']
            if player_or_team == "T":
                if league_out is not None:
                    col = {c: headers_list.index(c) for c in ("TEAM_ID", "PPP", "POSS_PCT", "POSS", "PERCENTILE")}
                    league_out[(side, ptype)] = [{"teamId": r[col["TEAM_ID"]], "ppp": r[col["PPP"]], "freq": round(r[col["POSS_PCT"]] * 100, 1),
                                                  "pct": r[col["PERCENTILE"]]}
                                                 for r in rows if r[col["POSS"]] > 0]
                rows = [r for r in rows if r[headers_list.index("TEAM_ID")] == TEAM_ID]
            for row in rows:
                # 門檻過濾：只要有任何球權（POSS 總量 > 0）就算達到門檻
                poss_total = row[headers_list.index("POSS")]
                if poss_total <= 0:
                    continue
                gp = safe_col(row, headers_list, "GP")
                item = {
                    "playType": ptype,
                    "side": side,
                    "poss": round(poss_total / gp, 1) if gp else 0,  # 顯示用每場球權
                    "freq": round(row[headers_list.index("POSS_PCT")] * 100, 1),
                    "ppp": round(row[headers_list.index("PPP")], 2),
                    "fgPct": safe_col(row, headers_list, "FG_PCT", pct=True),
                    "percentile": safe_col(row, headers_list, "PERCENTILE", pct=True),
                    # 單場相減還原用整數總量
                    "gp": gp,
                    "possTotal": poss_total,
                    "ptsTotal": safe_col(row, headers_list, "PTS"),
                    "fgmTotal": safe_col(row, headers_list, "FGM"),
                    "fgaTotal": safe_col(row, headers_list, "FGA"),
                }
                if player_or_team == "P":
                    item["playerId"] = row[headers_list.index("PLAYER_ID")]
                    item["playerName"] = row[headers_list.index("PLAYER_NAME")]
                results.append(item)
    return results


# ==========================================
# 單場 Playtype（每日快照相減還原，0 request）
# ==========================================
# Synergy 不吃日期 → 單場只能拿「賽前最後一份、賽後第一份」每日快照的整數總量相減（fetch_synergy_data 存的 *Total）。
# 寫進 wolves_team_games/{date}.playtype；前端單場頁 Playtype 分頁讀（GamePlaytype.js 的 GamePT.derive，欄位名兩邊一起改）。
PT_TOTAL_FIELDS = (("poss", "possTotal"), ("pts", "ptsTotal"), ("fgm", "fgmTotal"), ("fga", "fgaTotal"))


def _pt_gp(stats):
    return max((s.get("gp") or 0) for s in stats) if stats else 0


def split_game_playtypes(snaps, game_dates):
    """snaps：同一季同一賽別的全隊快照 [(doc_id, stats), …]（依 doc id 排序）；game_dates：該賽別場次日期（由舊到新）。
    第 n 場＝第一份 gp ≥ n 的快照 − 最後一份 gp == n-1 的快照（n=1 以 0 為基底）。回傳 {date: playtype}：
      可拆：{ok: True, n, preGP, snaps: [賽前 doc id|None, 賽後 doc id], off: [列], def: [列]}，
            列 {t, poss, pts, fgm, fga, prePoss, prePts}（全為整數；比率由前端算）。NBA 事後修正造成的負差照實保留
      拆不開（賽後快照一次多了兩場以上，或缺 gp == n-1 的快照）：{ok: False}
      還沒有賽後快照：不輸出（下次執行再補）
    只用含整數總量（possTotal）的快照：2025-26 以前的舊結構沒有，自然不輸出。"""
    usable = [(d, st) for d, st in snaps if st and all("possTotal" in s for s in st)]
    out = {}
    for n, date in enumerate(game_dates, 1):
        after = next(((d, st) for d, st in usable if _pt_gp(st) >= n), None)
        if after is None:
            continue
        before = None
        if n > 1:
            before = next(((d, st) for d, st in reversed(usable) if _pt_gp(st) == n - 1 and d < after[0]), None)
        if _pt_gp(after[1]) != n or (n > 1 and before is None):
            out[date] = {"ok": False}
            continue
        ka = {(s["side"], s["playType"]): s for s in (before[1] if before else [])}
        doc = {"ok": True, "n": n, "preGP": n - 1, "snaps": [before[0] if before else None, after[0]]}
        for side, key in (("offensive", "off"), ("defensive", "def")):
            rows = []
            for s in after[1]:
                if s["side"] != side:
                    continue
                p = ka.get((side, s["playType"]), {})
                row = {"t": s["playType"]}
                for k, f in PT_TOTAL_FIELDS:
                    row[k] = int(s.get(f) or 0) - int(p.get(f) or 0)
                row["prePoss"] = int(p.get("possTotal") or 0)
                row["prePts"] = int(p.get("ptsTotal") or 0)
                rows.append(row)
            rows.sort(key=lambda r: (-r["poss"], r["t"]))
            doc[key] = rows
        out[date] = doc
    return out


def playtype_blocks(snaps, game_dates):
    """期間 Playtype 用：把整季切成「能拆開的最小場次組」（前端 PtPeriod 把整組都在期間內的加總；參數同 split_game_playtypes）。
    已知累計點＝0（開季）與「第一份 gp ≥ n 的快照剛好 gp == n」的每個 n；相鄰兩點 a、b 之間（第 a+1～b 場）是一組：
      {d: [日期…], off: {類型: [poss, pts, fgm, fga]}, def: {…}}＝第一份 gp == b 的快照 − 最後一份 gp == a 的快照（整數，負差照實保留）
    只有一場的組和 split_game_playtypes 的那場相同；兩場以上的組是單場拆不開、但合計知道的（整組都在期間內才能用）。
    最後一個已知點之後的比賽（還沒有賽後快照）不輸出"""
    usable = [(d, st) for d, st in snaps if st and all("possTotal" in s for s in st)]
    firsts = {}
    for n in range(1, len(game_dates) + 1):
        after = next(((d, st) for d, st in usable if _pt_gp(st) >= n), None)
        if after and _pt_gp(after[1]) == n:
            firsts[n] = after
    out, a = [], 0
    for b, after in sorted(firsts.items()):
        before = next(((d, st) for d, st in reversed(usable) if _pt_gp(st) == a and d < after[0]), None) if a else None
        ka = {(s["side"], s["playType"]): s for s in (before[1] if before else [])}
        block = {"d": list(game_dates[a:b]), "off": {}, "def": {}}
        for s in after[1]:
            p = ka.get((s["side"], s["playType"]), {})
            v = [int(s.get(f) or 0) - int(p.get(f) or 0) for _k, f in PT_TOTAL_FIELDS]
            if any(v):
                block["off" if s["side"] == "offensive" else "def"][s["playType"]] = v
        out.append(block)
        a = b
    return out


def write_game_playtypes(db, season, type_key, dry_run=False):
    """讀當季該賽別的全隊每日快照與比賽索引，把 split_game_playtypes 的結果寫進 wolves_team_games/{date}.playtype。
    另把 playtype_blocks 寫成一份小文件 wolves_games_index/{season}_{type}_pt（全隊 Playtype 章節的期間篩選用；內容沒變不寫）。
    只在單場文件存在、且內容不同時 update（冪等，可天天跑）。單場重抓是 .set() 整份覆寫會洗掉 playtype，
    所以每日抓取在擷取單場之後呼叫（同一輪補回）。附加賽沒有快照，跳過。回傳統計 dict。"""
    stat = {"ok": 0, "na": 0, "written": 0, "same": 0, "noDoc": 0}
    if type_key == "playin" or not db:
        return stat
    from google.cloud.firestore_v1.base_query import FieldFilter
    _api, label = season_type(type_key)
    idx = db.collection("wolves_games_index").document(f"{season}_{type_key}").get()
    dates = [g["date"] for g in (idx.to_dict() or {}).get("games", [])] if idx.exists else []
    if not dates:
        return stat
    y = int(season[:4])
    coll = db.collection("wolves_team_stats")
    q = (coll.where(filter=FieldFilter("__name__", ">=", coll.document(f"{y}-09-01")))
             .where(filter=FieldFilter("__name__", "<=", coll.document(f"{y + 1}-08-31")))
             .select(["stats", "seasonType"]))
    snaps = sorted((d.id, (d.to_dict() or {}).get("stats") or []) for d in q.stream()
                   if (d.to_dict() or {}).get("seasonType") == label)
    result = split_game_playtypes(snaps, dates)
    for date in dates:
        if date not in result:
            continue
        pt = result[date]
        stat["ok" if pt["ok"] else "na"] += 1
        ref = db.collection("wolves_team_games").document(date)
        cur = ref.get(field_paths=["playtype"])
        if not cur.exists:
            stat["noDoc"] += 1
            continue
        if (cur.to_dict() or {}).get("playtype") == pt:
            stat["same"] += 1
            continue
        if dry_run:
            off = sum(r["pts"] for r in pt.get("off", []))
            print(f"  [dry-run] {date} 第 {pt.get('n', '?')} 場：{'可拆，進攻得分合計 ' + str(off) if pt['ok'] else '拆不開（ok=False）'}")
        else:
            ref.update({"playtype": pt})
        stat["written"] += 1
    blocks = playtype_blocks(snaps, dates)
    if blocks:   # 舊結構的快照（2025-26 以前，沒有整數總量）算不出來 → 不寫，前端維持整季
        ref = db.collection("wolves_games_index").document(f"{season}_{type_key}_pt")
        cur = ref.get()
        if not cur.exists or (cur.to_dict() or {}).get("blocks") != blocks:
            stat["blocks"] = len(blocks)
            if dry_run:
                print(f"  [dry-run] 會寫入 wolves_games_index/{season}_{type_key}_pt（{len(blocks)} 組、{sum(len(b['d']) for b in blocks)} 場）")
            else:
                ref.set({"season": season, "seasonType": label, "updatedAt": datetime.now().isoformat(timespec="seconds"), "blocks": blocks})
    print(f"🧩 單場 Playtype {season} {label}：可拆 {stat['ok']}、拆不開 {stat['na']}、"
          f"{'待寫入' if dry_run else '寫入'} {stat['written']}、未變 {stat['same']}、無單場文件 {stat['noDoc']}"
          f"（快照 {len(snaps)} 份、{len(dates)} 場）")
    return stat


# ==========================================
# Tracking（leaguedashptstats 進階數據）
# ==========================================
def fetch_tracking_data(season, season_type_api, player_or_team="Team", game_date=None, team_id=TEAM_ID):
    """
    抓取 Tracking 進階數據（欄位由 TRACKING_FIELDS 設定表決定）
    球員模式回傳 dict，key 為 PlayerID 字串，值含 playerName（抓全聯盟，由呼叫端過濾）
    球隊模式回傳 dict，key 為 'MIN'（team_id=0 時含當天所有球隊，其他隊 key 為 TEAM_ID 字串）
    game_date（MM/DD/YYYY）指定時抓該單場（單場回補用）
    """
    results = {}
    for measure_type in TRACKING_TYPES:
        # 球員模式抓全聯盟（TeamID=0），解決季中轉隊數據歸屬未更新的問題
        team_id_param = team_id if player_or_team == "Team" else 0
        url = _with_date((f"https://stats.nba.com/stats/leaguedashptstats?{LEAGUE_DASH_COMMON}"
               f"&PlayerOrTeam={player_or_team}&PtMeasureType={measure_type}"
               f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}"), game_date)
        data = fetch_with_retry(url, f"Tracking {measure_type} [{player_or_team}]")
        if data is None:
            continue
        headers_list = data['resultSets'][0]['headers']
        for row in data['resultSets'][0]['rowSet']:
            if player_or_team == "Player":
                ident = str(row[headers_list.index("PLAYER_ID")])
                if ident not in results:
                    results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
            else:
                ident = _team_key(row[headers_list.index("TEAM_ID")])
                if ident not in results:
                    results[ident] = {}
            apply_fields(results[ident], row, headers_list, TRACKING_FIELDS[measure_type])
    return results


# ==========================================
# 投籃數據：分區命中率 + 投籃拆分
# ==========================================
def fetch_shot_locations(season, season_type_api, player_or_team="Player", game_date=None, team_id=TEAM_ID):
    """
    抓取分區投籃數據（leaguedash{player|team}shotlocations, DistanceRange=By Zone）
    此 endpoint 的 resultSets 為 dict 且 headers 為雙層（區域層 + 欄位層），需獨立解析。
    回傳結構同 fetch_tracking_data：球員以 PlayerID 字串為 key，球隊為 'MIN'。
    輸出欄位：{區域前綴}_FGM / _FGA / _FG_PCT（見 SHOT_ZONES）
    game_date（MM/DD/YYYY）指定時抓該單場
    """
    endpoint = "leaguedashplayershotlocations" if player_or_team == "Player" else "leaguedashteamshotlocations"
    team_id_param = team_id if player_or_team == "Team" else 0
    url = _with_date((f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&DistanceRange=By+Zone&MeasureType=Base&PaceAdjust=N&PlusMinus=N&Rank=N"
           f"&Period=0&ShotClockRange=&GameSegment="
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}"), game_date)
    results = {}
    data = fetch_with_retry(url, f"ShotLocations [{player_or_team}]")
    if data is None:
        return results
    rs = data['resultSets']  # dict 格式
    zone_header = rs['headers'][0]   # 區域層：columnsToSkip + columnSpan + columnNames
    flat_columns = rs['headers'][1]['columnNames']
    skip = zone_header['columnsToSkip']
    span = zone_header['columnSpan']
    zone_names = zone_header['columnNames']
    for row in rs['rowSet']:
        if player_or_team == "Player":
            ident = str(row[flat_columns.index("PLAYER_ID")])
            results[ident] = {"playerName": row[flat_columns.index("PLAYER_NAME")]}
        else:
            ident = _team_key(row[flat_columns.index("TEAM_ID")])
            results[ident] = {}
        for prefix, zone_name in SHOT_ZONES:
            if zone_name not in zone_names:
                continue
            offset = skip + zone_names.index(zone_name) * span
            fgm, fga, fg_pct = row[offset], row[offset + 1], row[offset + 2]
            results[ident][f"{prefix}_FGM"] = fgm if fgm is not None else 0
            results[ident][f"{prefix}_FGA"] = fga if fga is not None else 0
            results[ident][f"{prefix}_FG_PCT"] = round(fg_pct * 100, 1) if fg_pct is not None else 0
    return results


def fetch_pt_shots(season, season_type_api, player_or_team="Player", team_id=TEAM_ID):
    """
    ※ 2026-11-12 起每日與歷史回補都不再呼叫（省每日 2 requests）：欄位全可由逐場 base 算出
      （出手占比＝FG3A／FGA、兩分命中率＝(FGM−FG3M)／(FGA−FG3A)、eFG%），前端也沒有讀快照值。函式留著備用。
    抓取投籃拆分（leaguedash{player|team}ptshot, GeneralRange=Overall）：
    eFG%、2 分/3 分出手佔比與命中率。回傳結構同 fetch_shot_locations。
    球隊模式 team_id=0 時回傳全聯盟（排名用）。
    """
    endpoint = "leaguedashplayerptshot" if player_or_team == "Player" else "leaguedashteamptshot"
    team_id_param = team_id if player_or_team == "Team" else 0
    url = (f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&CloseDefDistRange=&DribbleRange=&GeneralRange=Overall&Period=0"
           f"&ShotClockRange=&ShotDistRange=&TouchTimeRange="
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}")
    results = {}
    data = fetch_with_retry(url, f"PtShots [{player_or_team}]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        if player_or_team == "Player":
            ident = str(row[headers_list.index("PLAYER_ID")])
            results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
        else:
            ident = _team_key(row[headers_list.index("TEAM_ID")])
            results[ident] = {}
        apply_fields(results[ident], row, headers_list, PT_SHOT_FIELDS)
    return results


# ==========================================
# Clutch（最後 5 分鐘分差 5 分內）
# ==========================================
def fetch_clutch(season, season_type_api, player_or_team="Player", team_id=TEAM_ID):
    """抓取關鍵時刻數據（leaguedash{player|team}clutch）。回傳結構同 fetch_pt_shots。"""
    endpoint = "leaguedashplayerclutch" if player_or_team == "Player" else "leaguedashteamclutch"
    team_id_param = team_id if player_or_team == "Team" else 0
    url = (f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&AheadBehind=Ahead+or+Behind&ClutchTime=Last+5+Minutes&PointDiff=5"
           f"&MeasureType=Base&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment="
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}")
    results = {}
    data = fetch_with_retry(url, f"Clutch [{player_or_team}]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        if player_or_team == "Player":
            ident = str(row[headers_list.index("PLAYER_ID")])
            results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
        else:
            ident = _team_key(row[headers_list.index("TEAM_ID")])
            results[ident] = {}
        apply_fields(results[ident], row, headers_list, CLUTCH_FIELDS)
    return results


# ==========================================
# 陣容（五人組合）
# ==========================================
def fetch_lineup_rows(season, season_type_api, group_quantity=5):
    """
    抓取灰狼某一種人數的全部組合（leaguedashlineups, MeasureType=Advanced, GroupQuantity=2/3/5）。
    回傳 list（依上場分鐘由多到少）；抓取失敗回傳 None（和「真的沒有組合」的 [] 分開，呼叫端據此決定要不要覆寫）。
    每列：{"players": GROUP_NAME, "ids": [PlayerID...], "names": [縮寫...], LINEUP_FIELDS..., "_doc": {LINEUP_DOC_FIELDS}}
    TeamID：2026-11-12 實測帶灰狼 TeamID 只回灰狼的組合（舊註解說「無效、回全聯盟」已過時）；程式端過濾保留當保險。
    """
    url = (f"https://stats.nba.com/stats/leaguedashlineups?{LEAGUE_DASH_COMMON}"
           f"&GroupQuantity={group_quantity}&MeasureType=Advanced&PaceAdjust=N&PlusMinus=N&Rank=N"
           f"&Period=0&ShotClockRange=&GameSegment="
           f"&Season={season}&SeasonType={season_type_api}&TeamID={TEAM_ID}")
    data = fetch_with_retry(url, f"Lineups {group_quantity}-man [Team]")
    if data is None:
        return None
    headers_list = data['resultSets'][0]['headers']
    results = []
    for row in data['resultSets'][0]['rowSet']:
        if row[headers_list.index("TEAM_ID")] != TEAM_ID:
            continue
        name = row[headers_list.index("GROUP_NAME")] or ""
        ids = [int(x) for x in str(row[headers_list.index("GROUP_ID")] or "").strip("-").split("-") if x]
        names = [n.strip() for n in name.split(" - ")]
        item = {"players": name, "ids": ids, "names": names if len(names) == len(ids) else []}
        apply_fields(item, row, headers_list, LINEUP_FIELDS)
        item["_doc"] = {}
        apply_fields(item["_doc"], row, headers_list, LINEUP_DOC_FIELDS)
        results.append(item)
    results.sort(key=lambda x: x.get("MIN", 0), reverse=True)
    return results


def top_lineups(rows, top_n=10):
    """每日快照的 lineups：五人組合依分鐘前 top_n，欄位維持原本形狀（players＋LINEUP_FIELDS），
    總覽的五人陣容表與快照去重都不受組合頁影響"""
    keep = ["players"] + [f[0] for f in LINEUP_FIELDS]
    return [{k: r[k] for k in keep} for r in (rows or [])[:top_n]]


def fetch_lineups(season, season_type_api, top_n=10):
    """灰狼五人陣容前 top_n 組（舊介面，backfill_history.py 完整回補用）"""
    return top_lineups(fetch_lineup_rows(season, season_type_api, 5), top_n)


def lineups_consistent(groups):
    """組合完整性檢查（0 request）：各人數的分鐘加總換算成「比賽分鐘」後應互相吻合。
    groups＝{人數: fetch_lineup_rows 結果}。回傳 (ok, 說明)。
    抓到一半被截斷（例：只回前 N 組）會讓該人數的加總明顯偏少，就不覆寫舊文件"""
    from math import comb
    game_min = {}
    for k, rows in groups.items():
        total = sum(r.get("MIN", 0) or 0 for r in rows)
        game_min[k] = total / comb(5, k)
    ref = max(game_min.values()) if game_min else 0
    detail = "、".join(f"{k} 人 {sum(r.get('MIN', 0) or 0 for r in groups[k]):,.0f} 分（折合 {v:,.0f}）"
                      for k, v in sorted(game_min.items()))
    if ref <= 0:
        return False, "沒有任何組合分鐘"
    bad = [k for k, v in game_min.items() if v < ref * (1 - LINEUP_MIN_TOLERANCE)]
    if bad:
        return False, f"{'、'.join(f'{k} 人' for k in sorted(bad))}的分鐘加總偏少，疑似被截斷：{detail}"
    return True, detail


def lineups_doc(season, season_type_label, groups, as_of, gp):
    """組 wolves_games_index/{season}_{type}_lineups 文件。groups＝{人數: fetch_lineup_rows 結果}。
    players 對照表 {PlayerID: 縮寫名}；每列 {ids, gp, min, off, def, net, ts, poss}。
    超過 LINEUP_DOC_MAX_BYTES 從分鐘最少的列開始砍、記 trimmed=True"""
    players = {}
    out = {}
    for k, rows in groups.items():
        for r in rows:
            for pid, nm in zip(r["ids"], r["names"]):
                players.setdefault(str(pid), nm)
        out[str(k)] = [{"ids": r["ids"], **r["_doc"]} for r in rows]
    doc = {
        "season": season, "seasonType": season_type_label, "asOf": as_of, "gp": gp,
        "updatedAt": int(datetime.now().timestamp() * 1000),
        "players": players, "groups": out, "trimmed": False,
    }

    def size():
        return len(json.dumps(doc, ensure_ascii=False).encode("utf-8"))
    while size() > LINEUP_DOC_MAX_BYTES:
        # 從列數最多的那種人數砍分鐘最少的一列（rows 已依分鐘由多到少）
        k = max(out, key=lambda x: len(out[x]))
        out[k].pop()
        doc["trimmed"] = True
    return doc


def save_lineups_doc(db, doc_id, doc):
    """寫入組合文件；組合內容（groups／players／gp）與現有文件完全相同就略過（沒比賽的日子不重寫）。
    回傳 'written'／'same'"""
    ref = db.collection("wolves_games_index").document(doc_id)
    snap = ref.get()
    if snap.exists:
        old = snap.to_dict() or {}
        if all(old.get(k) == doc.get(k) for k in ("groups", "players", "gp", "trimmed")):
            return "same"
    ref.set(doc)
    return "written"


def write_lineups(db, season, season_type_api, season_type_label, groups, as_of, gp):
    """組合頁文件 wolves_games_index/{season}_{type}_lineups（每天覆寫）。
    任一人數沒抓到、全部都沒有組合（開季前）或完整性檢查沒過 → 不覆寫，舊文件保留、隔天再試。
    backfill_history.py --only-lineups 也走這裡"""
    type_key = type_key_of(season_type_api)
    doc_id = f"{season}_{type_key}_lineups"
    missing = [k for k, rows in groups.items() if rows is None]
    if missing:
        print(f"⚠️ 組合 {'、'.join(f'{k} 人' for k in missing)}沒抓到，{doc_id} 不更新")
        return False
    if not any(groups.values()):
        print(f"（還沒有組合資料，{doc_id} 不建立）")
        return False
    ok, detail = lineups_consistent(groups)
    if not ok:
        print(f"⚠️ 組合完整性檢查沒過，{doc_id} 不更新：{detail}")
        return False
    doc = lineups_doc(season, season_type_label, groups, as_of, gp)
    counts = "／".join(f"{k} 人 {len(doc['groups'][str(k)])} 組" for k in groups)
    trimmed = "（⚠️ 超過大小上限，已砍掉分鐘最少的組合）" if doc["trimmed"] else ""
    if db is None:
        print(f"🔍 組合（未寫入）：{counts}；{detail}{trimmed}")
        return True
    result = save_lineups_doc(db, doc_id, doc)
    if result == "same":
        print(f"⏭️  組合與現有 {doc_id} 相同，略過寫入（{counts}）")
    else:
        print(f"✅ 組合已寫入 wolves_games_index/{doc_id}：{counts}；{detail}{trimmed}")
    return True


# ==========================================
# NBA Inside the Game（AWS 追蹤模型，2026-12-19 起；API 調查、欄位定義、參數測試見 doc/itg-research.md）
# ==========================================
# ⚠️ 只有整季數字：DateFrom／LastNGames／GameID／OpponentTeamID／Location／Period 等參數不會報錯，
#    但會被「默默忽略」、照樣回整季 → 絕對不可套 _with_date()，也不能拿來抓單場或期間。
# ⚠️ 各支都有 NBA 自己的出賽門檻：沒達門檻的球員不會出現（指定 PlayerID 也一樣是 0 筆）。
# 沒資料（該賽別還沒開打、或 2024-25 以前）時回 HTTP 500＋空內容；附加賽不抓（照現行規則不寫快照）。
# 存放：球員 gravity／leverage／shotq、全隊 bs_off／bs_def／zone_off／zone_def 進每日快照（有逐日歷史，日後可相減拆單場）；
#       擋拆組合、30 隊全隊表、持球分數片段進 wolves_games_index/{season}_{type}_itg（每天覆寫，見 write_itg_doc）
# 新增一支：ITG_PARTS 加一列＋要留的欄位＋名次方向（ITG_*_RANKS）＋tests/py/fake_nba.py 的假回應
ITG_URL = "https://stats.nba.com/stats/{ep}?LeagueID=00&Season={season}&SeasonType={st}{extra}"
# part → (endpoint, 額外參數, 回應裡的陣列 key)；{tid} 換成灰狼 TeamID
ITG_PARTS = {
    "gravity": ("gravityleaders", "", "leaders"),
    "leverage": ("leverageleaders", "", "leaders"),
    "shotq": ("shotqualityleaders", "&TeamID=0", "shots"),     # 帶球隊 TeamID 會少掉出手數欄位 → 一律抓全聯盟
    "handle": ("handlescore", "", "handleScores"),            # TeamID／PlayerID 都被忽略，只能整季整包
    "zone_off": ("zonedefenseteamleaders", "&type=offense", "teamZoneDefense"),
    "zone_def": ("zonedefenseteamleaders", "&type=defense", "teamZoneDefense"),
    "bs_team_off": ("ballscreensteam", "&PerMode=Totals&TypeGrouping=offense&minBallScreens=25", "teamBallScreens"),
    "bs_team_def": ("ballscreensteam", "&PerMode=Totals&TypeGrouping=defense&minBallScreens=25", "teamBallScreens"),
    # minBallScreens=N＝全部組合（Y 只留約 25 次以上）；一列＝持球者 × 掩護者 × 防守策略（All＋7 種）
    "bs_pairs_off": ("ballscreensplayer", "&PerMode=Totals&TypeGrouping=offense&minBallScreens=N&TeamID={tid}", "playerBallScreenPairs"),
    "bs_pairs_def": ("ballscreensplayer", "&PerMode=Totals&TypeGrouping=defense&minBallScreens=N&TeamID={tid}", "playerBallScreenPairs"),
}
# 最早有資料的賽季：更早的不發 request（空打 500 會觸發重試、換指紋與 block guard）
ITG_FIRST_SEASON = {"bs_team_off": "2024-25", "bs_team_def": "2024-25", "bs_pairs_off": "2024-25", "bs_pairs_def": "2024-25"}
ITG_DEFAULT_FIRST_SEASON = "2025-26"

_GRAVITY_SITUATIONS = ("ONBALLPERIMETER", "OFFBALLPERIMETER", "ONBALLINTERIOR", "OFFBALLINTERIOR")
# 球員快照要留的欄位（原值不四捨五入：GRAVITYSCORE × GP 是逐場加總，日後相減拆單場要精確）
ITG_PLAYER_FIELDS = {
    # GRAVITYSCORE＝逐場簡單平均；AVG…＝依影格數加權（網頁顯示這個）；FRAMES ÷ 600＝有計算引力的分鐘
    "gravity": ["GAMESPLAYED", "MINUTES", "FRAMES", "GRAVITYSCORE", "AVGGRAVITYSCORE"]
               + [x for s in _GRAVITY_SITUATIONS for x in (f"{s}FRAMES", f"{s}GRAVITYSCORE", f"AVG{s}GRAVITYSCORE")],
    # 場均；API 值是勝率變化（0.1＝10 個百分點），NBA 網頁顯示 ×10；FULL＝OFFENSE＋DEFENSE
    "leverage": ["GAMESPLAYED", "MINUTES", "FULL", "OFFENSE", "DEFENSE", "SHOOTING", "CREATION", "REBOUNDS", "TURNOVERS", "ONBALLDEF"],
    # AVGROTATIONDEGREES 全部是 0（欄位沒填）不留；距離、手高推定英吋；射手速度單位未確認
    "shotq": ["AVGSHOTQUALITY", "AVGMADESHOTQUALITY", "AVGMISSEDSHOTQUALITY", "MINSHOTQUALITYONMAKE",
              "AVGSHOTQUALITY2PT", "AVGMADESHOTQUALITY2PT", "AVGMISSEDSHOTQUALITY2PT",
              "AVGSHOTQUALITY3PT", "AVGMADESHOTQUALITY3PT", "AVGMISSEDSHOTQUALITY3PT",
              "FGM", "FGA", "FG2M", "FG2A", "FG3M", "FG3A", "FGPCT", "FGPCTABOVEEXPECTED", "FG3PCT", "FG3PCTABOVEEXPECTED",
              "AVGDEFENSIVEHANDHEIGHT", "AVGDEFENDERBALLDISTANCE", "AVGSHOOTERSPEED", "AVGDEFENDERPRESSURESCORE"],
}
# 名次：在 NBA 回傳的合格名單內排（另記 _n）。higher＝數字大排第 1；lower＝數字小排第 1；沒列的不排
ITG_PLAYER_RANKS = {
    "gravity": {"higher": ["AVGGRAVITYSCORE"] + [f"AVG{s}GRAVITYSCORE" for s in _GRAVITY_SITUATIONS]},
    "leverage": {"higher": ["FULL", "OFFENSE", "DEFENSE", "SHOOTING", "CREATION", "REBOUNDS", "TURNOVERS", "ONBALLDEF"]},
    # 出手難度：預期命中率越低＝越難，排在前面（第 1＝出手最難）
    "shotq": {"lower": ["AVGSHOTQUALITY", "AVGSHOTQUALITY2PT", "AVGSHOTQUALITY3PT", "MINSHOTQUALITYONMAKE", "AVGDEFENDERBALLDISTANCE"],
              "higher": ["FGPCTABOVEEXPECTED", "FG3PCTABOVEEXPECTED", "AVGDEFENDERPRESSURESCORE"]},
}
# 擋拆的次數欄（PerMode=Totals 是整數）；比率由次數 ÷ BALL_SCREENS 推得，不另存 PCT_
ITG_BS_ACTIONS = ["SCREENS_USED", "SCREENS_REJECTED", "BH_ACTION_OTHER", "BH_RESCREEN", "BH_SNAKE", "BH_REJECT_SNAKE",
                  "DRAG_SCREENS", "DOUBLE_SCREENS", "SC_ROLL", "SC_POP", "SC_SLIP", "SC_GHOST", "SC_OTHER",
                  "BH_DEF_OVER", "BH_DEF_UNDER", "BH_DEF_SWITCH", "BH_DEF_BLITZ", "BH_DEF_OTHER",
                  "SC_DEF_UP_TO_TOUCH", "SC_DEF_DROP", "SC_DEF_SHOW", "SC_DEF_CONTAIN", "SC_DEF_SWITCH", "SC_DEF_BLITZ", "SC_DEF_OTHER"]
ITG_BS_COUNTS = ["GP", "TEAM_POSS", "POSS", "PTS", "BALL_SCREENS"] + ITG_BS_ACTIONS
# 全隊名次：進攻端每回合得分越高越好、防守端越低越好；次數／占比照多寡排（「第 n 多」，不分好壞）
_BS_FREQ = ["BS_PG", "PCT_POSS"] + [f"PCT_{a}" for a in ITG_BS_ACTIONS]
_ZONE_RATES = ["PTS_PER_POSS_ZONE", "PTS_PER_POSS_NO_ZONE", "FG_PCT_ZONE", "FG3_PCT_ZONE"]
ITG_TEAM_RANKS = {
    "bs_off": {"higher": _BS_FREQ + ["PTS_PER_POSS"]},
    "bs_def": {"higher": _BS_FREQ, "lower": ["PTS_PER_POSS"]},
    "zone_off": {"higher": ["PCT_POSS_ZONE"] + _ZONE_RATES, "lower": ["PCT_TOV_ZONE"]},
    "zone_def": {"higher": ["PCT_POSS_ZONE", "PCT_TOV_ZONE"], "lower": _ZONE_RATES},
}
ITG_TEAM_CATS = (("bs_off", "bs_team_off"), ("bs_def", "bs_team_def"), ("zone_off", "zone_off"), ("zone_def", "zone_def"))
# 組合列的兩個人：進攻端＝持球者、掩護者；防守端＝防守持球者、防守掩護者
ITG_PAIR_IDS = {"off": ("BALL_HANDLER_PLAYER", "SCREENER_PLAYER"), "def": ("BALL_HANDLER_DEFENDER_PLAYER", "SCREENER_DEFENDER_PLAYER")}
ITG_HANDLE_FIELDS = ["GAME_ID", "PERIOD", "POSSESSION", "START_GAME_CLOCK", "END_GAME_CLOCK", "PLAYER_ID", "HANDLE_SCORE",
                     "DRIBBLES", "THROUGH_LEGS_COUNT", "BEHIND_BACK_COUNT", "HAND_SWITCH_COUNT", "TOTAL_MANEUVERS", "SPIN_COUNT",
                     "TOTAL_DISTANCE", "MAX_SPEED", "START_DISTANCE_TO_BASKET", "END_DISTANCE_TO_BASKET", "NET_DISTANCE_CHANGE",
                     "AVG_PRIMARY_DEFENDER_DISTANCE", "DEFENDER_ON_GROUND"]
ITG_HANDLE_TOP_N = 25          # 另留全聯盟最高分的幾段（給「聯盟第幾」對照）
ITG_DOC_MAX_BYTES = 900 * 1024  # 同組合文件：超過就從擋拆組合次數最少的列開始砍


def _num_or_none(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def fetch_itg_table(part, season, season_type_api):
    """抓一支 Inside the Game API → 列清單；沒抓到（含該季沒資料的 500）回 None。參數一律整季，不可加日期"""
    ep, extra, key = ITG_PARTS[part]
    url = ITG_URL.format(ep=ep, season=season, st=season_type_api, extra=extra.replace("{tid}", str(TEAM_ID)))
    data = fetch_with_retry(url, f"ITG {part}")
    rows = (data or {}).get(key)
    return rows if isinstance(rows, list) else None


def fetch_itg(season, season_type_api, parts=None):
    """抓 Inside the Game 各支（預設全部，當季 10 個 request）→ {part: 列清單或 None}。
    附加賽回 {}（不抓）；比 ITG_FIRST_SEASON 早的賽季不發 request、也不出現在結果裡"""
    if type_key_of(season_type_api) not in SNAPSHOT_TYPE_KEYS:
        return {}
    out = {}
    for part in (parts or ITG_PARTS):
        if season < ITG_FIRST_SEASON.get(part, ITG_DEFAULT_FIRST_SEASON):
            continue
        out[part] = fetch_itg_table(part, season, season_type_api)
    return out


def _itg_rank(rows, key_of, spec):
    """rows：NBA 回的合格名單；key_of(列)→鍵；spec {"higher": [...], "lower": [...]}。
    回傳 ({鍵: {欄位: 名次}}, {欄位: 參與數})；同分取最小名次（同 rank_all）"""
    ranks, n = {}, {}
    for field, lower in [(f, False) for f in spec.get("higher", [])] + [(f, True) for f in spec.get("lower", [])]:
        rk = rank_all({key_of(r): r.get(field) for r in rows}, lower=lower)
        if not rk:
            continue
        n[field] = len(rk)
        for k, v in rk.items():
            ranks.setdefault(k, {})[field] = v
    return ranks, n


def itg_player_cats(itg, name_of=None, keep_ids=None, key="name"):
    """球員三類（gravity／leverage／shotq）→ (類別 {鍵: 欄位}, 名次)。
    key="name"：每日快照格式（playerName 為 key，name_of＝{PlayerID字串: 數據 API 的名字}，沒有時退回 ITG 的名＋姓），
                 名次 {類別: {名字: {欄位: 名次}}, "_n": {類別: {欄位: 參與數}}}（前端 window.leagueRank 直接讀）。
    key="pid"：歷史快照格式（PlayerID 字串為 key、不含 playerId 欄），名次一樣回傳但歷史文件不寫。
    keep_ids：只留這些 PlayerID（名次照樣用全聯盟名單排）"""
    name_of = name_of or {}
    cats, ranks, n_all = {}, {}, {}
    for cat, fields in ITG_PLAYER_FIELDS.items():
        rows = [r for r in (itg.get(cat) or []) if r.get("PLAYERID") is not None]
        if not rows:
            continue
        pid_rank, n = _itg_rank(rows, lambda r: str(r["PLAYERID"]), ITG_PLAYER_RANKS.get(cat, {}))
        out, rk = {}, {}
        for r in rows:
            pid = str(r["PLAYERID"])
            if keep_ids and pid not in keep_ids:
                continue
            vals = {f: r[f] for f in fields if _num_or_none(r.get(f)) is not None}
            if key == "pid":
                k = pid
                out[k] = vals
            else:
                k = (name_of.get(pid) or f"{r.get('FIRSTNAME', '')} {r.get('LASTNAME', '')}").strip()
                out[k] = {"playerId": int(pid), **vals}
            if pid in pid_rank:
                rk[k] = pid_rank[pid]
        cats[cat] = out
        ranks[cat] = rk
        n_all[cat] = n
    return cats, {**ranks, "_n": n_all}


def _bs_team_row(r):
    """擋拆全隊一列 → 次數欄＋推得的比率（名次與前端用）"""
    row = {f: r[f] for f in ITG_BS_COUNTS if _num_or_none(r.get(f)) is not None}
    bs, poss, gp, tp = row.get("BALL_SCREENS") or 0, row.get("POSS") or 0, row.get("GP") or 0, row.get("TEAM_POSS") or 0
    if poss:
        row["PTS_PER_POSS"] = round((row.get("PTS") or 0) / poss, 4)
    if gp:
        row["BS_PG"] = round(bs / gp, 2)
    if tp:
        row["PCT_POSS"] = round(poss / tp, 4)
    if bs:
        for a in ITG_BS_ACTIONS:
            row[f"PCT_{a}"] = round((row.get(a) or 0) / bs, 4)
    return row


def _zone_row(r):
    """區域聯防一列 → 所有數值欄（不留 _RANK 與球隊字串）。進攻端＝該隊碰到 zone；防守端＝該隊自己用 zone。
    每回合得分只算半場、推定不含罰球，口徑和站內效率不同，不可並列比較（見 doc/itg-research.md 第十節）"""
    return {k: v for k, v in r.items() if not k.endswith("_RANK") and not k.startswith("TEAM_") and _num_or_none(v) is not None}


def itg_team_cats(itg):
    """全隊四類 → (灰狼那列 {類別: 欄位}, 名次 {類別: {欄位: 名次, "_n": 隊數}}, 30 隊表 {類別: {三碼: 欄位}})。
    名次格式同 league_ranks（前端 window.leagueRank 直接讀）"""
    cats, ranks, tables = {}, {}, {}
    for cat, part in ITG_TEAM_CATS:
        rows = itg.get(part)
        if not rows:
            continue
        shape = _bs_team_row if cat.startswith("bs") else _zone_row
        table = {r["TEAM_ABBREVIATION"]: shape(r) for r in rows if r.get("TEAM_ABBREVIATION")}
        tables[cat] = table
        if "MIN" not in table:
            continue
        cats[cat] = table["MIN"]
        rk, _ = _itg_rank([{"_k": k, **v} for k, v in table.items()], lambda r: r["_k"], ITG_TEAM_RANKS[cat])
        ranks[cat] = {**rk.get("MIN", {}), "_n": len(table)}
    return cats, ranks, tables


def _abbr_name(name):
    """'LaMelo Ball' → 'L. Ball'（組合頁的縮寫格式）"""
    parts = (name or "").split()
    return f"{parts[0][0]}. {' '.join(parts[1:])}" if len(parts) > 1 else (name or "")


def itg_pairs(rows, side, players):
    """擋拆組合 → [{a, b, cov, 次數欄…}]（a／b 為兩人 PlayerID，見 ITG_PAIR_IDS；cov＝All 或策略名）。
    0 次的策略列與值為 0 的欄位不存（前端缺值當 0）；players 會補上 {PlayerID字串: 縮寫名}"""
    ka, kb = ITG_PAIR_IDS[side]
    out = []
    for r in rows or []:
        ia, ib = r.get(f"{ka}_ID"), r.get(f"{kb}_ID")
        if not r.get("BALL_SCREENS") or ia is None or ib is None:
            continue
        players.setdefault(str(ia), _abbr_name(r.get(f"{ka}_NAME")) or str(ia))
        players.setdefault(str(ib), _abbr_name(r.get(f"{kb}_NAME")) or str(ib))
        out.append({"a": ia, "b": ib, "cov": r.get("SC_DEF_COVERAGE") or "All",
                    **{f: r[f] for f in ITG_BS_COUNTS if _num_or_none(r.get(f))}})
    out.sort(key=lambda x: -x.get("BALL_SCREENS", 0))
    return out


def _handle_row(r):
    o = {f: r[f] for f in ITG_HANDLE_FIELDS if r.get(f) is not None}
    m = re.match(r"(\d{1,2})/(\d{1,2})/(\d{4})", str(r.get("GAME_DATE") or ""))
    if m:
        o["date"] = f"{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    team = r.get("TEAM_ABBREVIATION")
    o["team"] = team
    o["opp"] = r.get("HOME_TEAM_ABBREVIATION") if r.get("AWAY_TEAM_ABBREVIATION") == team else r.get("AWAY_TEAM_ABBREVIATION")
    o["name"] = _abbr_name(r.get("PLAYER_NAME"))
    v = r.get("VIDEO_DATA") or {}
    if v.get("GUID"):
        # 影片是 NBA 的：前端只連結出去、不嵌入
        o["video"] = {"guid": v["GUID"], "url": v.get("MED_URL") or v.get("LARGE_URL"), "thumb": v.get("MED_THUMB")}
    return o


def itg_handle(rows):
    """持球分數（NBA 只收 60 分以上的片段）→ {n, games, mine: 灰狼的片段, top: 全聯盟最高的幾段}"""
    rows = rows or []
    mine = sorted((_handle_row(r) for r in rows if r.get("TEAM_ID") == TEAM_ID),
                  key=lambda x: (x.get("date") or "", -(x.get("HANDLE_SCORE") or 0)))
    top = [_handle_row(r) for r in sorted(rows, key=lambda r: -(r.get("HANDLE_SCORE") or 0))[:ITG_HANDLE_TOP_N]]
    return {"n": len(rows), "games": len({r.get("GAME_ID") for r in rows}), "mine": mine, "top": top}


ITG_DOC_CONTENT_KEYS = ("players", "pairs", "bsTeam", "zone", "handle", "shotqLeague", "seasonVals", "trimmed")
# 出手難度的聯盟對照（前端「和聯盟中位數比」用，2026-12-19 起）：NBA 合格名單的中位數與 P10／P90；兩分命中率自己算
ITG_SHOTQ_LEAGUE_FIELDS = ["AVGSHOTQUALITY", "AVGSHOTQUALITY2PT", "AVGSHOTQUALITY3PT", "FGPCT", "FG3PCT",
                           "FGPCTABOVEEXPECTED", "FG3PCTABOVEEXPECTED", "AVGDEFENDERBALLDISTANCE", "AVGDEFENDERPRESSURESCORE"]


def _quantile(vals, p):
    vals = sorted(v for v in vals if isinstance(v, (int, float)) and not isinstance(v, bool))
    return vals[int(round(p * (len(vals) - 1)))] if vals else None


def itg_shotq_league(rows):
    """出手難度全聯盟名單 → {欄位: {med, p10, p90}, "FG2PCT": {...}, "n": 人數}；沒資料回 None"""
    rows = [r for r in rows or [] if r.get("PLAYERID") is not None]
    if not rows:
        return None
    out = {"n": len(rows)}
    for f in ITG_SHOTQ_LEAGUE_FIELDS:
        vals = [r.get(f) for r in rows]
        out[f] = {"med": _quantile(vals, .5), "p10": _quantile(vals, .1), "p90": _quantile(vals, .9)}
    fg2 = [r["FG2M"] / r["FG2A"] for r in rows if r.get("FG2A")]
    out["FG2PCT"] = {"med": _quantile(fg2, .5), "p10": _quantile(fg2, .1), "p90": _quantile(fg2, .9)}
    return out


def itg_season_vals(itg):
    """全聯盟每人的整季引力（AVGGRAVITYSCORE）與勝負影響值（FULL）→ {PlayerID字串: {g, l}}。
    單場頁「NBA 單場聚焦」旁邊附整季值用（單場頁不讀每日快照，2026-12-19 起）；兩支都沒抓到回 None"""
    if itg.get("gravity") is None and itg.get("leverage") is None:
        return None
    out = {}
    for cat, f, k in (("gravity", "AVGGRAVITYSCORE", "g"), ("leverage", "FULL", "l")):
        for r in itg.get(cat) or []:
            if r.get("PLAYERID") is not None and _num_or_none(r.get(f)) is not None:
                out.setdefault(str(r["PLAYERID"]), {})[k] = round(r[f], 4)
    return out


def itg_doc(season, season_type_label, itg, tables, as_of):
    """組 wolves_games_index/{season}_{type}_itg。沒抓到的部分是 None（write_itg_doc 會沿用舊文件那一塊）。
    超過 ITG_DOC_MAX_BYTES 從擋拆組合次數最少的列開始砍、記 trimmed=True"""
    players = {}
    pairs = {s: (itg_pairs(itg[f"bs_pairs_{s}"], s, players) if itg.get(f"bs_pairs_{s}") is not None else None)
             for s in ("off", "def")}
    doc = {
        "season": season, "seasonType": season_type_label, "asOf": as_of,
        "updatedAt": int(datetime.now().timestamp() * 1000),
        "players": players, "pairs": pairs,
        "bsTeam": {"off": tables.get("bs_off"), "def": tables.get("bs_def")},
        "zone": {"off": tables.get("zone_off"), "def": tables.get("zone_def")},
        "handle": itg_handle(itg["handle"]) if itg.get("handle") is not None else None,
        "shotqLeague": itg_shotq_league(itg["shotq"]) if itg.get("shotq") is not None else None,
        "seasonVals": itg_season_vals(itg),
        "trimmed": False,
    }

    def size():
        return len(json.dumps(doc, ensure_ascii=False).encode("utf-8"))
    while size() > ITG_DOC_MAX_BYTES:
        lists = [v for v in pairs.values() if v]
        if not lists:
            break
        max(lists, key=len).pop()   # 已依擋拆次數由多到少
        doc["trimmed"] = True
    return doc


def _itg_summary(doc):
    pr = doc.get("pairs") or {}
    h = doc.get("handle") or {}
    kb = len(json.dumps(doc, ensure_ascii=False).encode("utf-8")) // 1024
    return (f"擋拆組合 進攻 {len(pr.get('off') or [])}／防守 {len(pr.get('def') or [])} 列、"
            f"全隊表 {len((doc.get('bsTeam') or {}).get('off') or {})} 隊、區域聯防 {len((doc.get('zone') or {}).get('off') or {})} 隊、"
            f"持球分數 灰狼 {len(h.get('mine') or [])}／全聯盟 {h.get('n', 0)} 段，{kb} KB"
            + ("（⚠️ 超過大小上限，已砍掉次數最少的組合）" if doc.get("trimmed") else ""))


ITG_LITE_KEYS = ("handle", "seasonVals", "shotqLeague")   # 小文件比對用的內容欄


def itg_lite_doc(doc):
    """ITG 文件 → 單場頁（首頁）與「出手難度」用的小文件：灰狼持球片段、全聯盟整季引力／勝負影響值、出手難度聯盟中位數。
    完整文件七成是擋拆組合，首頁用不到（2026-12-22 拆出）"""
    h = doc.get("handle")
    return {**{k: doc.get(k) for k in ("season", "seasonType", "asOf", "updatedAt", "seasonVals", "shotqLeague")},
            "handle": {k: h.get(k) for k in ("n", "games", "mine")} if h else None}


def write_itg_lite(db, doc_id, doc):
    """由完整 ITG 文件（doc_id＝{season}_{type}_itg）導出 {doc_id}lite；內容相同就略過。0 個 NBA request"""
    lite = itg_lite_doc(doc)
    ref = db.collection("wolves_games_index").document(f"{doc_id}lite")
    snap = ref.get()
    old = (snap.to_dict() or {}) if snap.exists else {}
    if old and all(old.get(k) == lite.get(k) for k in ITG_LITE_KEYS):
        return False
    ref.set(lite)
    print(f"✅ ITG 小文件已寫入 wolves_games_index/{doc_id}lite（{len(json.dumps(lite, ensure_ascii=False).encode('utf-8')) // 1024} KB）")
    return True


def write_itg_doc(db, season, season_type_api, season_type_label, itg, tables, as_of):
    """ITG 文件 wolves_games_index/{season}_{type}_itg（每天覆寫）。
    沒抓到的部分沿用舊文件那一塊（不會因為一支失敗就把整塊洗掉）；全部都沒抓到或附加賽 → 不寫、回 False。
    內容和現有文件相同就略過寫入。db=None（dry-run）只印摘要、回傳組好的文件。
    兩種情況都會接著核對小文件 {id}lite（write_itg_lite；上次沒寫成的這次補上）"""
    if not itg or all(v is None for v in itg.values()):
        print("⚠️ Inside the Game 全部沒抓到，ITG 文件不更新")
        return False
    doc_id = f"{season}_{type_key_of(season_type_api)}_itg"
    doc = itg_doc(season, season_type_label, itg, tables, as_of)
    if db is None:
        print(f"🔍 ITG 文件（未寫入）{doc_id}：{_itg_summary(doc)}")
        return doc
    ref = db.collection("wolves_games_index").document(doc_id)
    snap = ref.get()
    old = (snap.to_dict() or {}) if snap.exists else {}
    for k in ("pairs", "bsTeam", "zone"):
        for s in ("off", "def"):
            if doc[k][s] is None:
                doc[k][s] = (old.get(k) or {}).get(s)
    for k in ("handle", "shotqLeague", "seasonVals"):
        if doc[k] is None:
            doc[k] = old.get(k)
    doc["players"] = {**(old.get("players") or {}), **doc["players"]} if old else doc["players"]
    if old and all(old.get(k) == doc.get(k) for k in ITG_DOC_CONTENT_KEYS):
        print(f"⏭️  ITG 文件與現有 {doc_id} 相同，略過寫入")
        write_itg_lite(db, doc_id, old)
        return True
    ref.set(doc)
    print(f"✅ ITG 文件已寫入 wolves_games_index/{doc_id}：{_itg_summary(doc)}")
    write_itg_lite(db, doc_id, doc)
    return True


# ==========================================
# 賽後 Blueprint（NBA Inside the Game 單場報告，2026-12-19 起）
# ==========================================
# 網頁 www.nba.com/inside-the-game/blueprint/{GAME_ID}/postgame 的 __NEXT_DATA__（props.pageProps.report）。
# 只存數值模組（使用者決定：不取英文摘要、影片說明）：逐球 xFG%、單場引力／勝負影響值聚焦、防守聚焦。
# team_top_sets 不存（戰術群組只有編號、沒有名稱，次數欄也對不起來）；top_performers 與 box score 重複；heatmap 太大。
# 報告約在比賽隔天美東 06:00 產出 → 比賽日 00:00 起算 BLUEPRINT_READY_HOURS 後才去抓；附加賽不抓（同其他 ITG 規則）
# 存放：wolves_blueprints/{比賽日 YYYY-MM-DD}（一場一份，約 30 KB）
BLUEPRINT_URL = "https://www.nba.com/inside-the-game/blueprint/{gid}/postgame"
BLUEPRINT_READY_HOURS = 30
BLUEPRINT_LOOKBACK = 5   # 每日只看最近幾場有沒有缺
_NEXT_DATA_RE = re.compile(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', re.S)
# 逐球欄位：短鍵 → (來源, 欄位)；attributes 的單位：干擾距離、干擾高度、出手高度推定英吋，出手距離呎，射手速度 mph，出手時間秒
BLUEPRINT_SHOT_ATTRS = {"cd": "contestDistance", "ch": "contestHeight", "sv": "shotVertical", "spd": "shooterSpeed",
                        "dist": "shotDistance", "rt": "releaseTime"}


def blueprint_ready(game_date, now=None):
    """比賽日（美東 YYYY-MM-DD）的賽後報告照理已產出？"""
    now = now or now_east()
    return now >= datetime.strptime(game_date, "%Y-%m-%d") + timedelta(hours=BLUEPRINT_READY_HOURS)


def fetch_blueprint(game_id):
    """抓一場賽後報告 → report dict；頁面沒有報告、或沒有逐球模組 → None（下次再試）。1 個 request，不走 stats 的 block guard"""
    try:
        r = nba_get(BLUEPRINT_URL.format(gid=game_id), timeout=30)
    except Exception as e:
        print(f"⚠️ Blueprint {game_id} 連線失敗：{e}")
        return None
    if r.status_code != 200:
        print(f"⚠️ Blueprint {game_id} HTTP {r.status_code}")
        return None
    m = _NEXT_DATA_RE.search(r.text)
    if not m:
        print(f"⚠️ Blueprint {game_id} 頁面沒有 __NEXT_DATA__")
        return None
    try:
        rep = ((json.loads(m.group(1)).get("props") or {}).get("pageProps") or {}).get("report") or {}
    except ValueError:
        print(f"⚠️ Blueprint {game_id} 解析失敗")
        return None
    if not ((rep.get("shot_difficulty") or {}).get("shotDifficulty")):
        print(f"⏳ Blueprint {game_id} 還沒有賽後報告")
        return None
    return rep


def _bp_side_abbrs(rep):
    """gameCode '20261216/LALMIN' → (客隊, 主隊) 三碼"""
    code = str(((rep.get("game_header") or {}).get("gameCode")) or "").split("/")[-1]
    return (code[:3], code[3:6]) if len(code) == 6 else (None, None)


def blueprint_doc(rep, game_date, game_id):
    """賽後報告 → 只含數值的文件（見本區開頭說明）。players＝{PlayerID字串: {n: 'L. Ball', tm: 三碼}}"""
    away, home = _bp_side_abbrs(rep)
    players, shots = {}, []

    def who(p):
        if not p or p.get("playerId") is None:
            return None
        pid = p["playerId"]
        players.setdefault(str(pid), {"n": p.get("nameI") or _abbr_name(f"{p.get('firstName', '')} {p.get('lastName', '')}".strip()),
                                      "tm": p.get("teamAbbreviation")})
        return pid

    for s in (rep.get("shot_difficulty") or {}).get("shotDifficulty") or []:
        sh = s.get("shooter") or {}
        a = s.get("attributes") or {}
        o = {"p": s.get("period"), "gc": s.get("gameClockTime"), "sc": s.get("shotClockTime"),
             "t3": s.get("shotType") == "3pt", "m": bool(s.get("success")), "s": who(sh), "tm": sh.get("teamAbbreviation"),
             "d": who(s.get("defender")), "xfg": s.get("expFieldGoalPct"), "x": s.get("x"), "y": s.get("y"), "e": s.get("ngssEventId")}
        for k, f in BLUEPRINT_SHOT_ATTRS.items():
            if _num_or_none(a.get(f)) is not None:
                o[k] = a[f]
        shots.append({k: v for k, v in o.items() if v is not None})

    g = rep.get("gravity_spotlight") or {}
    gravity = {}
    for side in ("home", "away"):
        if g.get(f"{side}PlayerId") is None:
            continue
        frames = ((g.get(f"{side}GravityHeatMap") or {}).get("frames")) or {}
        gravity[side] = {"pid": g[f"{side}PlayerId"], "overall": g.get(f"{side}OverallGravity"),
                         "offPerim": g.get(f"{side}OffBallPerimeter"), "onPerim": g.get(f"{side}OnBallPerimeter"),
                         "offInt": g.get(f"{side}OffBallInterior"), "onInt": g.get(f"{side}OnBallInterior"),
                         "frames": frames.get("total"), "onBallFrames": frames.get("onBall")}
        players.setdefault(str(g[f"{side}PlayerId"]), {
            "n": _abbr_name(f"{g.get(f'{side}PlayerFirstName', '')} {g.get(f'{side}PlayerLastName', '')}".strip()),
            "tm": home if side == "home" else away})

    lv = rep.get("leverage_spotlight") or {}
    leverage = {}
    for side in ("home", "away"):
        x = lv.get(f"{side}LeverageSpotlight") or {}
        if x.get("playerId") is None:
            continue
        who(x)
        leverage[side] = {"pid": x["playerId"], **{k: v for k, v in (x.get("leverage") or {}).items() if _num_or_none(v) is not None}}

    dfs = rep.get("defensive_spotlight") or {}
    defense = {}
    for side in ("home", "away"):
        x = dfs.get(f"{side}DefensiveSpotlight") or {}
        if x.get("defPlayerId") is None:
            continue
        for k in ("def", "off"):
            players.setdefault(str(x[f"{k}PlayerId"]), {"n": x.get(f"{k}PlayerFIName") or "", "tm": x.get(f"{k}TeamAbbreviation")})
        defense[side] = {"def": x["defPlayerId"], "off": x.get("offPlayerId"), "time": x.get("matchupTime"),
                         "fgm": x.get("fieldGoalMakes"), "fga": x.get("fieldGoalAttempts"),
                         "fg3m": x.get("threePointMakes"), "fg3a": x.get("threePointAttempts"), "ast": x.get("assists"),
                         "pts": x.get("playerPointsOffFieldGoals"), "teamPts": x.get("teamPointsOffFieldGoals"),
                         "total": x.get("totalDefenseTime")}
    return {"gameId": game_id, "date": game_date, "home": home, "away": away,
            "shots": shots, "players": players, "gravity": gravity, "leverage": leverage, "defense": defense,
            "updatedAt": now_east().strftime("%Y-%m-%d %H:%M")}


def capture_blueprints(db, games, dry_run=False, force=False):
    """games：[(比賽日, GAME_ID)]。還沒存、而且照理報告已產出的場次逐場抓（每場 1 request）→ wolves_blueprints/{比賽日}。
    force＝已存也重抓。回傳寫入（dry-run＝會寫入）的場數；單場失敗只印警告"""
    n = 0
    for d, gid in games:
        if not blueprint_ready(d):
            continue
        if db is not None and not force and db.collection("wolves_blueprints").document(d).get(field_paths=["gameId"]).exists:
            continue
        rep = fetch_blueprint(gid)
        if not rep:
            continue
        doc = blueprint_doc(rep, d, gid)
        size = len(json.dumps(doc, ensure_ascii=False).encode("utf-8"))
        tag = f"{d} [{gid}] {doc['away']}@{doc['home']}：{len(doc['shots'])} 球、{size // 1024} KB"
        if dry_run or db is None:
            print(f"🔍 Blueprint（未寫入）{tag}")
        else:
            db.collection("wolves_blueprints").document(d).set(doc)
            print(f"✅ Blueprint 已寫入 wolves_blueprints/{tag}")
        n += 1
    return n


# ==========================================
# 防守：對位防守（leaguedashptdefend，僅球員）
# ==========================================
def fetch_matchup_defense(season, season_type_api, game_date=None, team_id=TEAM_ID, categories=None, failed=None):
    """
    對位防守（被該球員防守時對手的命中率）。此 endpoint 以 defender 為主鍵，僅球員層級。
    合併 categories（預設 MATCHUP_CATEGORIES 全部，每類 1 request）。回傳 {PlayerID字串: {playerName, ...}}。
    某類沒有出手的球員不會出現在那類的回應裡 → 該類欄位不存在（不補 0）。
    game_date（MM/DD/YYYY）指定時抓該單場
    failed：給 list 時把抓失敗的類別標籤 append 進去（單場擷取據此標 partial，下次重抓）
    """
    results = {}
    for category, fields, label in (categories or MATCHUP_CATEGORIES):
        url = _with_date((f"https://stats.nba.com/stats/leaguedashptdefend?{LEAGUE_DASH_COMMON}"
               f"&DefenseCategory={category}&Season={season}&SeasonType={season_type_api}&TeamID={team_id}"), game_date)
        data = fetch_with_retry(url, f"MatchupDefense {label}")
        if data is None:
            if failed is not None:
                failed.append(label)
            continue
        headers_list = data['resultSets'][0]['headers']
        for row in data['resultSets'][0]['rowSet']:
            ident = str(row[headers_list.index("CLOSE_DEF_PERSON_ID")])
            if ident not in results:
                results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
            apply_fields(results[ident], row, headers_list, fields)
    return results


def fetch_team_matchup_defense(season, season_type_api, team_id=TEAM_ID, categories=None):
    """
    全隊版最近防守者（leaguedashptteamdefend，NBA.com Teams > Defense Dashboard）。
    欄位名稱與球員版相同，共用 MATCHUP_CATEGORIES 的欄位表（每類 1 request，預設全部 4 類）。
    全隊的 D_FG_PCT 等同對手整體命中率；PCT_PLUSMINUS＝比對手平常低多少（負＝守得好）。
    回傳 {'MIN': {...}}；team_id=0 時含全聯盟（其他隊 key 為 TEAM_ID 字串，排名用）。
    """
    results = {}
    for category, fields, label in (categories or MATCHUP_CATEGORIES):
        url = (f"https://stats.nba.com/stats/leaguedashptteamdefend?{LEAGUE_DASH_COMMON}"
               f"&DefenseCategory={category}&Season={season}&SeasonType={season_type_api}&TeamID={team_id}")
        data = fetch_with_retry(url, f"TeamMatchupDefense {label}")
        if data is None:
            continue
        headers_list = data['resultSets'][0]['headers']
        for row in data['resultSets'][0]['rowSet']:
            ident = _team_key(row[headers_list.index("TEAM_ID")])
            apply_fields(results.setdefault(ident, {}), row, headers_list, fields)
    return results


# ==========================================
# 防守：Hustle 拼勁（leaguehustlestats{player|team}）
# ==========================================
def fetch_hustle(season, season_type_api, player_or_team="Player", game_date=None, team_id=TEAM_ID):
    """抓取拼勁數據。球員以 PlayerID 字串為 key（含 playerName），球隊為 'MIN'。
    game_date（MM/DD/YYYY）指定時抓該單場。"""
    endpoint = "leaguehustlestatsplayer" if player_or_team == "Player" else "leaguehustlestatsteam"
    team_id_param = team_id if player_or_team == "Team" else 0
    url = _with_date((f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&PlayerOrTeam={player_or_team}&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}"), game_date)
    results = {}
    data = fetch_with_retry(url, f"Hustle [{player_or_team}]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    # 只寫 endpoint 真的有的欄位：球隊版沒有 BOX_OUT_PLAYER_REBS／PCT_BOX_OUTS_REB，
    # 走 apply_fields 會被 safe_col 補成 0，前端就顯示成假的「0」
    hustle_fields = [f for f in HUSTLE_FIELDS if f[1] in headers_list]
    for row in data['resultSets'][0]['rowSet']:
        if player_or_team == "Player":
            ident = str(row[headers_list.index("PLAYER_ID")])
            results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
        else:
            ident = _team_key(row[headers_list.index("TEAM_ID")])
            results[ident] = {}
        apply_fields(results[ident], row, headers_list, hustle_fields)
    return results


HUSTLE_MIN_KEEP = 0.7   # 重查時干擾投籃掉到原本的幾成以下就不採用（NBA 回半成品或改到不合理）


def merge_hustle(team_doc, player_doc, teams, players):
    """把重查的拚搶數據併進既有單場文件（純函式，refresh_hustle.py 用）。
    team_doc／player_doc：wolves_team_games／wolves_player_games 文件；
    teams／players：fetch_hustle 單日結果（球隊 key 為 'MIN'／TEAM_ID、球員 key 為 PlayerID）。
    只改文件裡已經有的 HUSTLE_FIELDS 欄位：不新增欄位、不動其他數據；NBA 沒回的球員維持原值。
    回傳 {error, changes, team_update, player_update}；error 非空＝整場不採用（缺灰狼或對手、球員空的、數字異常變少）。
    changes＝[(誰, 欄位, 舊值, 新值)]，誰＝'MIN'／對手 TEAM_ID／球員名。"""
    out = {"error": "", "changes": [], "team_update": {}, "player_update": {}}
    keys = [f[0] for f in HUSTLE_FIELDS]
    opp_id = str(team_doc.get("oppId") or "")
    sides = [("MIN", "stats")] + ([(opp_id, "opp")] if opp_id and team_doc.get("opp") else [])
    if not players:
        out["error"] = "NBA 沒有回球員資料"
        return out
    for who, _field in sides:
        if not teams.get(who):
            out["error"] = f"NBA 沒有回 {'灰狼' if who == 'MIN' else '對手'} 的球隊資料"
            return out
    for who, field in sides:
        old, new = (team_doc.get(field) or {}).get("CONTESTED_SHOTS") or 0, teams[who].get("CONTESTED_SHOTS") or 0
        if new < old * HUSTLE_MIN_KEEP:
            out["error"] = f"干擾投籃從 {old:g} 掉到 {new:g}，數字不合理，不採用"
            return out

    def merged(who, rec, fresh):
        rec = dict(rec or {})
        for k in keys:
            if k in rec and k in fresh and rec[k] != fresh[k]:
                out["changes"].append((who, k, rec[k] or 0, fresh[k]))
                rec[k] = fresh[k]
        return rec

    out["team_update"] = {field: merged(who, team_doc.get(field), teams[who]) for who, field in sides}
    out["player_update"] = {
        field: {name: merged(name, rec, players.get(str((rec or {}).get("playerId")), {}))
                for name, rec in player_doc[field].items()}
        for field in ("players", "oppPlayers") if player_doc.get(field)}
    return out


# ==========================================
# 防守：防守 box（leaguedash{player|team}stats?MeasureType=Defense）
# ==========================================
def fetch_defense_box(season, season_type_api, player_or_team="Player", team_id=TEAM_ID):
    """防守 box（防守效率、抄截、阻攻、對手各類得分）。回傳結構同 fetch_hustle。"""
    endpoint = "leaguedashplayerstats" if player_or_team == "Player" else "leaguedashteamstats"
    team_id_param = team_id if player_or_team == "Team" else 0
    url = (f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&MeasureType=Defense&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment=&PlayerOrTeam={player_or_team}"
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}")
    results = {}
    data = fetch_with_retry(url, f"DefenseBox [{player_or_team}]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        if player_or_team == "Player":
            ident = str(row[headers_list.index("PLAYER_ID")])
            results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
        else:
            ident = _team_key(row[headers_list.index("TEAM_ID")])
            results[ident] = {}
        apply_fields(results[ident], row, headers_list, DEFENSE_BOX_FIELDS)
    return results


# ==========================================
# 全隊進階（leaguedashteamstats?MeasureType=Advanced，僅球隊）
# ==========================================
def fetch_team_advanced(season, season_type_api, team_id=TEAM_ID):
    """全隊進階效率（OffRtg/DefRtg/NetRtg/Pace/TS%/eFG%/AST%/TOV%/OREB%/DREB%，欄位見 ADVANCED_FIELDS）。
    回傳 {'MIN': {...}}；team_id=0 時含全聯盟（其他隊 key 為 TEAM_ID 字串，排名用）。"""
    url = (f"https://stats.nba.com/stats/leaguedashteamstats?{LEAGUE_DASH_COMMON}"
           f"&MeasureType=Advanced&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment=&PlayerOrTeam=Team"
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id}")
    results = {}
    data = fetch_with_retry(url, "Advanced [Team]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        ident = _team_key(row[headers_list.index("TEAM_ID")])
        results[ident] = {}
        apply_fields(results[ident], row, headers_list, ADVANCED_FIELDS)
    return results


# ==========================================
# 傳統基本數據（leaguedash{player|team}stats?MeasureType=Base）
# ==========================================
def fetch_base_box(season, season_type_api, player_or_team="Player", game_date=None,
                   with_team_abbr=False, team_id=TEAM_ID, team_of=None):
    """傳統基本數據（PTS/REB/AST/FG% 等，欄位見 BASE_FIELDS）。
    球員以 PlayerID 字串為 key（含 playerName），球隊為 'MIN'。
    game_date（MM/DD/YYYY）指定時抓該單場（單場回補用）。

    with_team_abbr=True 時額外輸出 teamAbbr（歷史回補標示新援的舊東家用）。
    預設關閉：每日快照與單場文件的 to_name_keyed / pid_to_name 只 pop playerName，
    多出來的 key 會流進文件汙染 schema，並讓 fetch_data 的去重比對永遠不相等。
    team_of：給 dict 時（球員模式）另外填 {PlayerID: TEAM_ID}，不寫進結果（球員聯盟名次對各隊場數用）。"""
    endpoint = "leaguedashplayerstats" if player_or_team == "Player" else "leaguedashteamstats"
    team_id_param = team_id if player_or_team == "Team" else 0
    url = _with_date((f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&MeasureType=Base&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment=&PlayerOrTeam={player_or_team}"
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}"), game_date)
    results = {}
    data = fetch_with_retry(url, f"BaseBox [{player_or_team}]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        if player_or_team == "Player":
            ident = str(row[headers_list.index("PLAYER_ID")])
            # teamAbbr 為 metadata 非統計欄位，比照 playerName 直接設值（不走 *_FIELDS，
            # apply_fields 會對值做數值處理，字串欄位不適用）
            results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
            if with_team_abbr:
                results[ident]["teamAbbr"] = row[headers_list.index("TEAM_ABBREVIATION")]
            if team_of is not None:
                team_of[ident] = row[headers_list.index("TEAM_ID")]
        else:
            ident = _team_key(row[headers_list.index("TEAM_ID")])
            results[ident] = {}
        apply_fields(results[ident], row, headers_list, BASE_FIELDS)
    return results


def fetch_player_season_teams(player_id, type_key="regular"):
    """查球員生涯各季所屬球隊，回傳 {season_id: "GSW/ATL"}。

    用途：leaguedashplayerstats 對季中換隊球員回的是整季合併值，但 TEAM_ABBREVIATION
    只標最後一隊（例：Kuminga 2025-26 GP=36 = GSW 20 + ATL 16，卻標成 ATL），
    會誤導。改用 playercareerstats 的逐隊列還原正確的多隊標記。

    type_key 為 regular / playoffs——兩者必須分開查，否則同一個 season_id 會互相覆寫。
    """
    url = (f"https://stats.nba.com/stats/playercareerstats"
           f"?PerMode=Totals&PlayerID={player_id}&LeagueID=00")
    data = fetch_with_retry(url, f"CareerTeams [{player_id}]")
    if data is None:
        return {}
    rs_name = "SeasonTotalsPostSeason" if type_key == "playoffs" else "SeasonTotalsRegularSeason"
    rs = next((r for r in data['resultSets'] if r['name'] == rs_name), None)
    if not rs:
        return {}
    headers_list = rs['headers']
    si, ti = headers_list.index("SEASON_ID"), headers_list.index("TEAM_ABBREVIATION")
    per_season = {}
    for row in rs['rowSet']:
        # TOT 是 NBA 自己的合併列，不是真的球隊，排除
        if row[ti] == "TOT":
            continue
        per_season.setdefault(row[si], []).append(row[ti])
    # 同季多隊 → "GSW/ATL"（保留出現順序，playercareerstats 已依時序排列）
    return {s: "/".join(dict.fromkeys(t)) for s, t in per_season.items()}


# ==========================================
# 受助攻比例（leaguedash{player|team}stats?MeasureType=Scoring）
# ==========================================
def fetch_assisted_pct(season, season_type_api, player_or_team="Player"):
    """受助攻/無助攻比例（2分/3分/整體，欄位見 ASSISTED_FIELDS）。單一 request 拿全聯盟。
    球員以 PlayerID 字串為 key（含 playerName），球隊為 'MIN'。投籃分頁的受助攻卡用。"""
    endpoint = "leaguedashplayerstats" if player_or_team == "Player" else "leaguedashteamstats"
    team_id_param = TEAM_ID if player_or_team == "Team" else 0
    url = (f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
           f"&MeasureType=Scoring&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment=&PlayerOrTeam={player_or_team}"
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}")
    results = {}
    data = fetch_with_retry(url, f"Assisted [{player_or_team}]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        if player_or_team == "Player":
            ident = str(row[headers_list.index("PLAYER_ID")])
            results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
        else:
            ident = "MIN"
            results[ident] = {}
        apply_fields(results[ident], row, headers_list, ASSISTED_FIELDS)
    return results


def fetch_player_advanced(season, season_type_api):
    """球員整季進階（欄位見 PLAYER_ADVANCED_FIELDS），1 request 拿全聯盟（TeamID=0，季中轉隊也抓得到）。
    回傳 {PlayerID字串: {playerName, ...}}，由呼叫端以名冊過濾"""
    url = (f"https://stats.nba.com/stats/leaguedashplayerstats?{LEAGUE_DASH_COMMON}"
           f"&MeasureType=Advanced&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment=&PlayerOrTeam=Player"
           f"&Season={season}&SeasonType={season_type_api}&TeamID=0")
    results = {}
    data = fetch_with_retry(url, "Advanced [Player]")
    if data is None:
        return results
    headers_list = data['resultSets'][0]['headers']
    for row in data['resultSets'][0]['rowSet']:
        ident = str(row[headers_list.index("PLAYER_ID")])
        results[ident] = {"playerName": row[headers_list.index("PLAYER_NAME")]}
        apply_fields(results[ident], row, headers_list, PLAYER_ADVANCED_FIELDS)
    return results


def fetch_scoring(season, season_type_api, player_or_team="Player", team_id=TEAM_ID):
    """得分組成：Scoring（占比，SCORING_FIELDS）＋ Misc（情境得分，MISC_FIELDS）合併，2 requests。
    球員抓全聯盟（PlayerID 字串為 key，含 playerName）；球隊 key 'MIN'，team_id=0 時含 30 隊（其他隊 key 為 TEAM_ID 字串，排名用）。
    只寫 endpoint 真的有的欄位（全隊 Misc 沒有 PFD，走 apply_fields 會被 safe_col 補成假的 0）。
    任一支抓不到就整份回空（不寫半套：占比和次數要同一天的）"""
    endpoint = "leaguedashplayerstats" if player_or_team == "Player" else "leaguedashteamstats"
    team_id_param = 0 if player_or_team == "Player" else team_id
    results = {}
    for measure, fields in (("Scoring", SCORING_FIELDS), ("Misc", MISC_FIELDS)):
        url = (f"https://stats.nba.com/stats/{endpoint}?{LEAGUE_DASH_COMMON}"
               f"&MeasureType={measure}&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
               f"&ShotClockRange=&GameSegment=&PlayerOrTeam={player_or_team}"
               f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id_param}")
        data = fetch_with_retry(url, f"{measure} [{player_or_team}]")
        if data is None:
            return {}
        headers_list = data['resultSets'][0]['headers']
        have = [f for f in fields if f[1] in headers_list]
        for row in data['resultSets'][0]['rowSet']:
            if player_or_team == "Player":
                ident = str(row[headers_list.index("PLAYER_ID")])
                rec = results.setdefault(ident, {"playerName": row[headers_list.index("PLAYER_NAME")]})
            else:
                rec = results.setdefault(_team_key(row[headers_list.index("TEAM_ID")]), {})
            apply_fields(rec, row, headers_list, have)
    return results


# ==========================================
# 在場/不在場進階效率（teamplayeronoffdetails，僅球員）
# ==========================================
def fetch_onoff(season, season_type_api, game_date=None):
    """在場/不在場進階效率（球隊在該球員上/下場時的 OFF/DEF/NET_RATING/PACE）。
    回傳 {PlayerID字串: {ON_OFF_RATING, ON_DEF_RATING, ..., OFF_OFF_RATING, ...}}。
    此 endpoint 的 PLAYER_NAME 為 'Last, First' 格式，故不回傳 playerName，
    由呼叫端以 PlayerID 對照名單取名（避免與其他 endpoint 的 'First Last' 不一致）。
    game_date（MM/DD/YYYY）：只算那一天＝單場（2026-10-29 實測 GP=1、On 與進階 box 一致；舊註解說沒有單場版本是錯的）。"""
    url = _with_date(f"https://stats.nba.com/stats/teamplayeronoffdetails?{LEAGUE_DASH_COMMON}"
           f"&MeasureType=Advanced&PaceAdjust=N&PlusMinus=N&Rank=N&Period=0"
           f"&ShotClockRange=&GameSegment=&Season={season}&SeasonType={season_type_api}&TeamID={TEAM_ID}", game_date)
    results = {}
    data = fetch_with_retry(url, f"OnOff [Team]{' ' + game_date if game_date else ''}")
    if data is None:
        return results
    # resultSets[1]=在場(On), [2]=不在場(Off)；皆以 VS_PLAYER_ID 為主鍵
    for rs, prefix in [(data['resultSets'][1], "ON"), (data['resultSets'][2], "OFF")]:
        headers_list = rs['headers']
        prefixed = [(f"{prefix}_{out}", api, pct) for out, api, pct in ONOFF_FIELDS]
        for row in rs['rowSet']:
            ident = str(row[headers_list.index("VS_PLAYER_ID")])
            results.setdefault(ident, {})
            apply_fields(results[ident], row, headers_list, prefixed)
    return results


# ==========================================
# 防守：對手分區命中（leaguedashteamshotlocations?MeasureType=Opponent，僅球隊）
# ==========================================
def fetch_opp_shot_locations(season, season_type_api, team_id=TEAM_ID):
    """
    對手在各區的出手與命中率（球隊防守熱圖用）。雙層 header，比照 fetch_shot_locations。
    輸出 {'MIN': {區域前綴_OPP_FGA / _OPP_FG_PCT}}；team_id=0 時含全聯盟（排名用）。
    """
    url = (f"https://stats.nba.com/stats/leaguedashteamshotlocations?{LEAGUE_DASH_COMMON}"
           f"&DistanceRange=By+Zone&MeasureType=Opponent&PaceAdjust=N&PlusMinus=N&Rank=N"
           f"&Period=0&ShotClockRange=&GameSegment="
           f"&Season={season}&SeasonType={season_type_api}&TeamID={team_id}")
    results = {}
    data = fetch_with_retry(url, "OppShotLocations [Team]")
    if data is None:
        return results
    rs = data['resultSets']
    zone_header = rs['headers'][0]
    flat_columns = rs['headers'][1]['columnNames']
    skip = zone_header['columnsToSkip']
    span = zone_header['columnSpan']
    zone_names = zone_header['columnNames']
    for row in rs['rowSet']:
        ident = _team_key(row[flat_columns.index("TEAM_ID")])
        results[ident] = {}
        for prefix, zone_name in SHOT_ZONES:
            if zone_name not in zone_names:
                continue
            offset = skip + zone_names.index(zone_name) * span
            fga, fg_pct = row[offset + 1], row[offset + 2]  # OPP_FGM, OPP_FGA, OPP_FG_PCT
            results[ident][f"{prefix}_OPP_FGA"] = fga if fga is not None else 0
            results[ident][f"{prefix}_OPP_FG_PCT"] = round(fg_pct * 100, 1) if fg_pct is not None else 0
    return results


# ==========================================
# 資料整形（三支腳本共用；CLAUDE.md：邏輯集中在 nba_common.py）
# ==========================================
def merge_maps(*maps):
    """合併多個同 key 結構的 dict（後者欄位補進前者）"""
    merged = {}
    for m in maps:
        for ident, data in m.items():
            merged.setdefault(ident, {}).update(data)
    return merged


# ── 快照類別表（每日 fetch_data.py 與歷史 backfill_history.py 共用，2026-11-19 起）──
# 新增快照類別：在這裡加一列，兩支腳本都會抓、都會寫進文件（球員的聯盟名次另看 PLAYER_RANK_CATS）。
# 每列 (文件欄位, 抓取函式(season, season_type_api, team_id))；lambda 執行時才查函式名，測試可替換。
# team_id：每日傳 0 拿 30 隊／全聯盟（拆灰狼＋名次）；歷史傳 TEAM_ID 只拿灰狼（文件不存名次）。
TEAM_SNAPSHOT_CATEGORIES = [
    ("base", lambda s, t, tid: fetch_base_box(s, t, "Team", team_id=tid)),
    ("tracking", lambda s, t, tid: fetch_tracking_data(s, t, "Team", team_id=tid)),
    # 投籃拆分（fetch_pt_shots）2026-11-12 起不抓：欄位可由逐場 base 算出、前端不讀快照值
    ("shooting", lambda s, t, tid: fetch_shot_locations(s, t, "Team", team_id=tid)),
    ("clutch", lambda s, t, tid: fetch_clutch(s, t, "Team", team_id=tid)),
    # Hustle＋防守 box＋對手分區＋全隊最近防守者
    ("defense", lambda s, t, tid: merge_maps(
        fetch_hustle(s, t, "Team", team_id=tid),
        fetch_defense_box(s, t, "Team", team_id=tid),
        fetch_opp_shot_locations(s, t, team_id=tid),
        fetch_team_matchup_defense(s, t, team_id=tid))),
    ("advanced", lambda s, t, tid: fetch_team_advanced(s, t, team_id=tid)),
    # 得分組成（Scoring 占比＋Misc 情境得分，2 requests）
    ("scoring", lambda s, t, tid: fetch_scoring(s, t, "Team", team_id=tid)),
]

# 球員類別：結果一律 PlayerID 字串為 key（含 playerName），由呼叫端過濾、換 key。
# team_id 只影響最近防守者與防守 box：每日 0（全聯盟，球員名次要用），歷史 TEAM_ID（只抓灰狼，新援這兩類留空）。
# base_kw：fetch_base_box 的額外參數（每日 team_of＝{PlayerID: TEAM_ID}；歷史 with_team_abbr＝標新援舊東家）
PLAYER_SNAPSHOT_CATEGORIES = [
    ("base", lambda s, t, tid, base_kw: fetch_base_box(s, t, "Player", **base_kw)),
    ("tracking", lambda s, t, tid, base_kw: fetch_tracking_data(s, t, "Player")),
    ("shooting", lambda s, t, tid, base_kw: fetch_shot_locations(s, t, "Player")),
    ("clutch", lambda s, t, tid, base_kw: fetch_clutch(s, t, "Player")),
    # 最近防守者＋Hustle＋防守 box
    ("defense", lambda s, t, tid, base_kw: merge_maps(
        fetch_matchup_defense(s, t, team_id=tid),
        fetch_hustle(s, t, "Player"),
        fetch_defense_box(s, t, "Player", team_id=tid))),
    # 在場／不在場效率（endpoint 的球員名是 'Last, First'，呼叫端改用 PlayerID 對名字）
    ("onoff", lambda s, t, tid, base_kw: fetch_onoff(s, t)),
    ("advanced", lambda s, t, tid, base_kw: fetch_player_advanced(s, t)),
    ("scoring", lambda s, t, tid, base_kw: fetch_scoring(s, t, "Player")),
]


def fetch_team_snapshot(season, season_type_api, team_id=TEAM_ID):
    """全隊快照各類別 → {類別: {隊 key: {...}}}（未拆灰狼）。灰狼的 key 是 'MIN'"""
    return {cat: fn(season, season_type_api, team_id) for cat, fn in TEAM_SNAPSHOT_CATEGORIES}


def fetch_player_snapshot(season, season_type_api, team_id=TEAM_ID, base_kw=None):
    """球員快照各類別 → {類別: {PlayerID: {...}}}（全聯盟原始資料，未過濾）"""
    return {cat: fn(season, season_type_api, team_id, base_kw or {}) for cat, fn in PLAYER_SNAPSHOT_CATEGORIES}


def _rank_rule_match(field, rules):
    """欄名是否符合 RANK_LOWER_BETTER／RANK_SKIP（* 開頭為結尾比對）"""
    return any(field.endswith(r[1:]) if r.startswith("*") else field == r for r in rules)


def league_ranks(team_map):
    """全聯盟球隊 dict（key 'MIN' 與其他隊 TEAM_ID 字串）→ 灰狼各欄位的聯盟名次 {欄位: 名次}。
    方向依 RANK_LOWER_BETTER／RANK_SKIP；同分取最小名次（1、2、2、4）；
    以存進文件的值（已四捨五入）排，畫面上同值就同名次。非數值欄位與灰狼缺值的欄位略過。
    另寫 _n＝參與排名的隊數（開季初 Clutch 等類別可能不足 30 隊）；灰狼無資料時回空 dict。"""
    mine = team_map.get("MIN") or {}
    if not mine:
        return {}
    ranks = {"_n": len(team_map)}
    for field, v in mine.items():
        if not isinstance(v, (int, float)) or isinstance(v, bool) or _rank_rule_match(field, RANK_SKIP):
            continue
        vals = [d.get(field) for d in team_map.values()]
        vals = [x for x in vals if isinstance(x, (int, float)) and not isinstance(x, bool)]
        if _rank_rule_match(field, RANK_LOWER_BETTER):
            ranks[field] = 1 + sum(1 for x in vals if x < v)
        else:
            ranks[field] = 1 + sum(1 for x in vals if x > v)
    return ranks


def split_league(team_map):
    """全聯盟球隊 dict → (灰狼那份 dict, 灰狼的聯盟名次 dict)"""
    return team_map.get("MIN", {}), league_ranks(team_map)


OPP_ZONES = ("RA", "PAINT", "MID", "C3", "AB3")   # 防守熱圖的五區（前端 DefZones.ZONES）


def opp_zone_league_avg(defense_map):
    """30 隊防守分區（fetch_opp_shot_locations，team_id=0）→ 聯盟平均的對手命中率 {RA_OPP_FG_PCT: 65.5, …, _n: 隊數}。
    依出手數加權（大量出手的隊權重大），不是 30 個命中率直接平均。前端防守熱圖的比較基準（2026-12-23 起，取代寫死的參考值）；
    出手數是場均、各隊場數差 1～2 場，與 Σ命中÷Σ出手 的差在小數第一位以下。任一區沒有資料就回空 dict（前端退回參考值）"""
    out = {}
    for prefix in OPP_ZONES:
        fga_key, pct_key = f"{prefix}_OPP_FGA", f"{prefix}_OPP_FG_PCT"
        rows = [(t.get(fga_key), t.get(pct_key)) for t in defense_map.values()]
        rows = [(a, p) for a, p in rows if isinstance(a, (int, float)) and isinstance(p, (int, float)) and a > 0]
        if not rows:
            return {}
        out[pct_key] = round(sum(a * p for a, p in rows) / sum(a for a, _p in rows), 1)
        out["_n"] = max(out.get("_n", 0), len(rows))
    return out


# ── 球員聯盟名次（每日球員快照的 ranks，2026-11-13 起；0 額外 request）──
# 合格名單：出賽 ≥ 所屬球隊場數 × gp_ratio 且場均上場 ≥ min_mpg 分鐘（NBA 官方排行榜「出賽 70%」的精神）。
# 命中率類另有出手門檻：att_fixed（場均出手，2026-11-13 用全聯盟資料校準：投籃 5 留 87%、三分 3 留 70%、罰球 2 留 55%）；
# 其他有對應出手欄的比率（PLAYER_RANK_ATT_PAIRS）→ 出手要達合格名單該欄的 att_quantile 分位數（P25）。
# no_highlight：照樣排名，但前端不上前 30 名綠字（越少越好卻主要反映球權多寡）
PLAYER_RANK_RULES = {
    "gp_ratio": 0.7,
    "min_mpg": 15,
    "att_fixed": {"FG_PCT": ("FGA", 5), "TS_PCT": ("FGA", 5), "EFG_PCT": ("FGA", 5),
                  "FG3_PCT": ("FG3A", 3), "FT_PCT": ("FTA", 2)},
    "att_quantile": 0.25,
    "top": 30,
    "no_highlight": ["TOV", "PF"],
}
# 比率欄 → 出手（分母）欄；沒列的比率（使用率、助攻率、籃板率、PIE、得分占比）不設出手門檻
PLAYER_RANK_ATT_PAIRS = {
    "DRIVE_FG_PCT": "DRIVE_FGA", "DRIVE_PTS_PCT": "DRIVES", "DRIVE_AST_PCT": "DRIVES", "DRIVE_TOV_PCT": "DRIVES",
    "CATCH_SHOOT_FG3_PCT": "CATCH_SHOOT_FG3A", "CATCH_SHOOT_EFG_PCT": "CATCH_SHOOT_FGA",
    "PULL_UP_FG3_PCT": "PULL_UP_FG3A", "PULL_UP_EFG_PCT": "PULL_UP_FGA",
    "REB_COL_PCT": "REB_CHANCES", "REB_CONTEST_PCT": "REB",
    "RA_FG_PCT": "RA_FGA", "PAINT_FG_PCT": "PAINT_FGA", "MID_FG_PCT": "MID_FGA", "C3_FG_PCT": "C3_FGA", "AB3_FG_PCT": "AB3_FGA",
    "D_FG_PCT": "D_FGA", "PCT_PLUSMINUS": "D_FGA", "D_FG2_PCT": "D_FG2A", "D_FG2_PLUSMINUS": "D_FG2A",
    "D_FG3_PCT": "D_FG3A", "D_FG3_PLUSMINUS": "D_FG3A", "D_RIM_PCT": "D_RIM_FGA", "D_RIM_PLUSMINUS": "D_RIM_FGA",
    "PCT_BOX_OUTS_REB": "BOX_OUTS",
}
# 要排名的快照類別（Clutch 樣本太小、On/Off 是球隊在場差，不排）
PLAYER_RANK_CATS = ["base", "tracking", "shooting", "defense", "advanced", "scoring"]


def player_league_ranks(league_by_cat, base_league, player_team, team_gp, roster_ids, rules=None):
    """灰狼球員在全聯盟合格球員中的名次（純函式，0 request）。
    league_by_cat：{類別: {PlayerID字串: {欄位: 值}}}（全聯盟，未過濾）；base_league：全聯盟 base（取 GP、MIN、playerName）；
    player_team：{PlayerID: TEAM_ID}；team_gp：{TEAM_ID字串: 球隊已賽場數}；roster_ids：灰狼名冊 PlayerID 字串集合。
    回傳（名字 key 同 pid_to_name_keyed）：
      {類別: {球員名: {欄位: 名次}}, "_n": {類別: {欄位: 參與人數}},
       "_meta": {球員名: {qualified, gp, teamGp, mpg}}, "_ref": {類別: {球員名: {欄位: 若列入名次}}}（只有未合格者）,
       "_rules": {gp_ratio, min_mpg, att_fixed, att_thresholds, n_qualified, top, no_highlight}}
    同分取最小名次；方向照 RANK_LOWER_BETTER；RANK_SKIP 不排；命中率類先過出手門檻（沒過就沒有名次也沒有 _ref）"""
    r = dict(PLAYER_RANK_RULES, **(rules or {}))
    name_of = {pid: (d.get("playerName") or "").strip() for pid, d in base_league.items()}

    def att_val(pid, key):   # 出手欄可能在別的類別（真實命中率的 FGA 在 base）
        for cat in ["base"] + list(league_by_cat):
            v = ((league_by_cat.get(cat) if cat != "base" else base_league) or {}).get(pid, {}).get(key)
            if isinstance(v, (int, float)):
                return v
        return None

    def qualifies(pid):
        b = base_league.get(pid) or {}
        tgp = team_gp.get(str(player_team.get(pid))) or 0
        return bool(tgp) and (b.get("GP") or 0) >= r["gp_ratio"] * tgp and (b.get("MIN") or 0) >= r["min_mpg"]

    qualified = {pid for pid in base_league if qualifies(pid)}
    # 分位數門檻：合格名單中各出手欄的 P25
    att_thr = {}
    for att in set(PLAYER_RANK_ATT_PAIRS.values()):
        xs = sorted(v for v in (att_val(pid, att) for pid in qualified) if isinstance(v, (int, float)))
        if xs:
            att_thr[att] = xs[int(r["att_quantile"] * (len(xs) - 1))]

    def passes(pid, field):
        if field in r["att_fixed"]:
            a, t = r["att_fixed"][field]
            return (att_val(pid, a) or 0) >= t
        if field in PLAYER_RANK_ATT_PAIRS:
            a = PLAYER_RANK_ATT_PAIRS[field]
            return a in att_thr and (att_val(pid, a) or 0) >= att_thr[a]
        return True

    out = {"_n": {}, "_meta": {}, "_ref": {}}
    wolves = [pid for pid in roster_ids if pid in base_league and name_of.get(pid)]
    for pid in wolves:
        b = base_league[pid]
        out["_meta"][name_of[pid]] = {"qualified": pid in qualified, "gp": b.get("GP"),
                                      "teamGp": team_gp.get(str(player_team.get(pid))), "mpg": b.get("MIN")}
    for cat in PLAYER_RANK_CATS:
        src = base_league if cat == "base" else (league_by_cat.get(cat) or {})
        fields = set()
        for pid in wolves:
            fields.update(k for k, v in (src.get(pid) or {}).items()
                          if isinstance(v, (int, float)) and not isinstance(v, bool) and k not in ("playerId",))
        for field in sorted(fields):
            if _rank_rule_match(field, RANK_SKIP):
                continue
            pool = [src[p][field] for p in qualified
                    if isinstance((src.get(p) or {}).get(field), (int, float)) and passes(p, field)]
            if not pool:
                continue
            lower = _rank_rule_match(field, RANK_LOWER_BETTER)
            out["_n"].setdefault(cat, {})[field] = len(pool)
            for pid in wolves:
                v = (src.get(pid) or {}).get(field)
                if not isinstance(v, (int, float)) or not passes(pid, field):
                    continue
                rank = 1 + sum(1 for x in pool if (x < v if lower else x > v))
                if pid in qualified:
                    out.setdefault(cat, {}).setdefault(name_of[pid], {})[field] = rank
                else:
                    out["_ref"].setdefault(cat, {}).setdefault(name_of[pid], {})[field] = rank
    out["_rules"] = {"gp_ratio": r["gp_ratio"], "min_mpg": r["min_mpg"], "att_fixed": {k: list(v) for k, v in r["att_fixed"].items()},
                     "att_pairs": PLAYER_RANK_ATT_PAIRS, "att_thresholds": att_thr, "n_qualified": len(qualified),
                     "top": r["top"], "no_highlight": r["no_highlight"]}
    return out


def pack_rank_ref(ranks):
    """球員名次存檔前把 `_ref`（未達門檻者的參考名次）改存成一個 JSON 字串（2026-12-22 起）：內容不變，
    但 Firestore 逐欄帶型別，展開成物件時讀者端要解析約 74 KB、字串只要 13 KB，而主畫面一次讀十幾份快照。
    前端 constants.js 的 rankWhy 用到時才解析，舊快照的物件格式照樣能讀"""
    if isinstance(ranks.get("_ref"), dict):
        ranks["_ref"] = json.dumps(ranks["_ref"], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return ranks


def rank_all(values, lower=False):
    """{隊: 值} → {隊: 名次}；同分取最小名次（1、2、2、4），與 league_ranks 同規則；非數值的隊不排"""
    nums = {k: v for k, v in values.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
    return {k: 1 + sum(1 for x in nums.values() if (x < v if lower else x > v)) for k, v in nums.items()}


_SCHEDULE_CACHE = {"at": 0.0, "data": None}
SCHEDULE_CACHE_SECONDS = 30 * 60   # 同一次執行（賽別判斷＋賽前預覽）共用，不多發 request


def fetch_league_schedule(retries=3):
    """全聯盟賽程（SCHEDULE_URL）→ 正式比賽清單（依開賽時間排序），每場：
    {id, date（美東日期）, utc, status（1 未開打／2 進行中／3 結束）, label, arena, city,
     home: {id, tri, score, w, l}, away: {…}}；抓不到回 None（呼叫端自行略過，不影響其他抓取）。
    成功的結果快取 SCHEDULE_CACHE_SECONDS（回傳同一份 list，呼叫端不可改動）"""
    if _SCHEDULE_CACHE["data"] is not None and time.time() - _SCHEDULE_CACHE["at"] < SCHEDULE_CACHE_SECONDS:
        return _SCHEDULE_CACHE["data"]
    for i in range(retries):
        try:
            r = nba_get(SCHEDULE_URL, timeout=60)
            if r.status_code == 200:
                ls = r.json()["leagueSchedule"]
                out = []
                for gd in ls.get("gameDates", []):
                    for g in gd.get("games", []):
                        if str(g.get("gameId", ""))[:3] not in SCHEDULE_GAME_PREFIXES:
                            continue
                        team = lambda t: {"id": t.get("teamId"), "tri": t.get("teamTricode"), "score": t.get("score"),
                                          "w": t.get("wins"), "l": t.get("losses")}
                        out.append({"id": g["gameId"], "date": str(g.get("gameDateEst", ""))[:10], "utc": g.get("gameDateTimeUTC"),
                                    "status": g.get("gameStatus"), "label": g.get("gameLabel") or "", "arena": g.get("arenaName") or "",
                                    "city": g.get("arenaCity") or "", "home": team(g["homeTeam"]), "away": team(g["awayTeam"])})
                out = sorted(out, key=lambda g: g["utc"] or "")
                _SCHEDULE_CACHE.update(at=time.time(), data=out)
                return out
            print(f"⚠️ 賽程檔 HTTP {r.status_code}（第 {i + 1} 次）")
        except Exception as e:
            print(f"⚠️ 賽程檔抓取失敗（第 {i + 1} 次）：{e}")
        time.sleep(3)
    return None


def pid_to_name_keyed(pid_map, keep=None, casefold=False, keep_ids=None):
    """
    PlayerID 為 key 的 dict → 球員名稱為 key（每日/單場快照的既有格式）。
    名稱取自數據 API 的 playerName（前端以 nameKey 比對，句點/重音差異不影響）。

    keep_ids：保留的 PlayerID 字串集合（None 或空 = 不過濾）。**過濾灰狼球員優先用這個**：
        名冊 API（commonteamroster）與數據 API（leaguedash*/synergyplaytypes）的名字寫法可能不同，
        例 2025-26 名冊 "Terrence Shannon Jr." vs 數據 "Terrence Shannon Jr"，用名字比對會整個人漏掉。
    keep：保留名單（None 或空 = 不過濾）。只給沒有 PlayerID 名單的情境（單場 box 抓不到時的後備、回補 rotation）。
    casefold：以小寫比對（keep 也必須是小寫）。
        兩種比對方式刻意保留：fetch_data.py 的 normalized_active 是小寫清單，
        backfill_games.py 的 rotation 名單是原樣，收斂時若統一成其中一種會
        悄悄改變另一支腳本的過濾結果。呼叫端自己決定，不在這裡猜。
    """
    out = {}
    for pid_str, data in pid_map.items():
        if keep_ids and pid_str not in keep_ids:
            continue
        data = dict(data)
        name = (data.pop("playerName", "") or "").strip()
        if not name:
            continue
        if keep and (name.lower() if casefold else name) not in keep:
            continue
        out[name] = {"playerId": int(pid_str), **data}
    return out


# ==========================================
# 單場 box score（boxscoretraditionalv3 + boxscoresummaryv3，以 GameID 查）
# ==========================================
# box score 球員/球隊數據欄位：(輸出欄名, v3 statistics 欄名, 是否百分比)。輸出名沿用 BASE_FIELDS 慣例。
# 想多存欄位：在這裡加一行即可（v3 欄名見 boxscoretraditionalv3 的 statistics）
BOX_STAT_FIELDS = [
    ("MIN", "minutes", False),            # 字串 "38:01"（DNP 為空字串）
    ("PTS", "points", False),
    ("FGM", "fieldGoalsMade", False), ("FGA", "fieldGoalsAttempted", False), ("FG_PCT", "fieldGoalsPercentage", True),
    ("FG3M", "threePointersMade", False), ("FG3A", "threePointersAttempted", False), ("FG3_PCT", "threePointersPercentage", True),
    ("FTM", "freeThrowsMade", False), ("FTA", "freeThrowsAttempted", False), ("FT_PCT", "freeThrowsPercentage", True),
    ("OREB", "reboundsOffensive", False), ("DREB", "reboundsDefensive", False), ("REB", "reboundsTotal", False),
    ("AST", "assists", False), ("STL", "steals", False), ("BLK", "blocks", False),
    ("TOV", "turnovers", False), ("PF", "foulsPersonal", False), ("PLUS_MINUS", "plusMinusPoints", False),
]


# boxscoreadvancedv3 進階欄位（每場 1 request，兩隊球員＋球隊）：比例欄 API 為 0～1 → ×100。
# OFF/DEF/NET_RATING 對球員是「在場時」球隊每 100 回合得失分，與 teamplayeronoffdetails 單場的 On 完全一致（2026-10-29 驗證）
BOX_ADV_FIELDS = [
    ("OFF_RATING", "offensiveRating", False), ("DEF_RATING", "defensiveRating", False), ("NET_RATING", "netRating", False),
    ("POSS", "possessions", False), ("PACE", "pace", False),
    ("USG_PCT", "usagePercentage", True), ("TS_PCT", "trueShootingPercentage", True),
    ("AST_PCT", "assistPercentage", True),
    ("OREB_PCT", "offensiveReboundPercentage", True), ("DREB_PCT", "defensiveReboundPercentage", True),
    ("REB_PCT", "reboundPercentage", True), ("PIE", "PIE", True),
]
# 單場 On/Off 只存「不在場」（在場＝進階 box 的 OFF/DEF/NET_RATING）；只有灰狼球員。
# 不能用「全隊－在場」推：NBA 依每段上場分開算回合數，在場＋不在場回合 ≠ 全隊回合，推算差 7～16 分（2026-10-29 實測）
# OFF_PACE（不在場節奏）2026-11-21 起存：同一個回應本來就有，總覽在場／不在場的「節奏」與不在場回合估計要用
BOX_ONOFF_KEYS = ["OFF_OFF_RATING", "OFF_DEF_RATING", "OFF_NET_RATING", "OFF_MIN", "OFF_PACE"]


def _box_stats(st, fields=BOX_STAT_FIELDS):
    out = {}
    for name, key, pct in fields:
        v = (st or {}).get(key)
        out[name] = (round(v * 100, 1) if v is not None else 0) if pct else (v if v is not None else 0)
    return out


def _full_name(pl):
    return f"{pl.get('firstName', '')} {pl.get('familyName', '')}".strip()


def fetch_boxscore(game_id):
    """單場完整 box score（兩隊）。回傳 (box, complete)；traditional 抓不到回 (None, False)。
    box = {gameId, homeTeamId, awayTeamId, arena, attendance, duration, officials[],
           teams: [{teamId, tricode, name, home, score, periods[{period,type,pts}], totals{}}],
           players: [{personId, name, nameI, tricode, jersey, starter, position, comment, stats{}}]（DNP 的 stats 為空）,
           inactives: [{personId, name, tricode, jersey}]}
    先發判定：v3 只有先發球員有 position（F/C/G），替補為空字串。背號只有 summary 有。
    complete=False 表示 summary（每節比分/傷停/背號）沒抓到，呼叫端應視為 partial。"""
    trad = fetch_with_retry(
        f"https://stats.nba.com/stats/boxscoretraditionalv3?GameID={game_id}"
        f"&StartPeriod=0&EndPeriod=0&StartRange=0&EndRange=0&RangeType=0", f"BoxScore {game_id}")
    if not trad or "boxScoreTraditional" not in trad:
        return None, False
    summ = fetch_with_retry(f"https://stats.nba.com/stats/boxscoresummaryv3?GameID={game_id}", f"BoxSummary {game_id}")
    bt = trad["boxScoreTraditional"]
    sm = (summ or {}).get("boxScoreSummary") or {}
    jersey = {}
    for side in ("homeTeam", "awayTeam"):
        for pl in (sm.get(side) or {}).get("players") or []:
            jersey[pl.get("personId")] = (pl.get("jerseyNum") or "").strip()
    box = {"gameId": game_id, "homeTeamId": bt.get("homeTeamId"), "awayTeamId": bt.get("awayTeamId"),
           "teams": [], "players": [], "inactives": []}
    if sm:
        arena = sm.get("arena") or {}
        box["arena"] = ", ".join(x for x in (arena.get("arenaName"), arena.get("arenaCity")) if x)
        box["attendance"] = sm.get("attendance") or 0
        box["duration"] = sm.get("duration") or ""
        box["officials"] = [o.get("name", "") for o in sm.get("officials") or []]
    for side in ("homeTeam", "awayTeam"):
        t = bt.get(side) or {}
        st = sm.get(side) or {}
        tri = t.get("teamTricode", "")
        box["teams"].append({
            "teamId": t.get("teamId"), "tricode": tri, "home": side == "homeTeam",
            "name": f"{t.get('teamCity', '')} {t.get('teamName', '')}".strip(),
            "score": st.get("score", (t.get("statistics") or {}).get("points", 0)),
            "periods": [{"period": x.get("period"), "type": x.get("periodType"), "pts": x.get("score")}
                        for x in st.get("periods") or []],
            "totals": _box_stats(t.get("statistics")),
        })
        for pl in t.get("players") or []:
            played = bool((pl.get("statistics") or {}).get("minutes"))
            box["players"].append({
                "personId": pl.get("personId"), "tricode": tri, "name": _full_name(pl), "nameI": pl.get("nameI", ""),
                "jersey": jersey.get(pl.get("personId"), ""), "position": pl.get("position", ""),
                "starter": bool(pl.get("position")), "comment": pl.get("comment", ""),
                "stats": _box_stats(pl.get("statistics")) if played else {},
            })
        for pl in st.get("inactives") or []:
            box["inactives"].append({"personId": pl.get("personId"), "tricode": tri, "name": _full_name(pl),
                                     "jersey": (pl.get("jerseyNum") or "").strip()})
    # summary 偶爾回傳空殼（2025-11-19 實例：有回應但兩隊 periods 皆空、無背號/傷停/場館），
    # 只看 bool(sm) 會誤判完整 → 以「兩隊都有每節比分」為準
    adv_ok = add_box_advanced(box, game_id)
    complete = bool(sm) and all(t["periods"] for t in box["teams"]) and adv_ok
    return box, complete


def add_box_advanced(box, game_id):
    """抓 boxscoreadvancedv3，把 BOX_ADV_FIELDS 併進 box 的球員 stats 與球隊 totals（就地修改）。
    DNP（stats 為空）不併。回傳是否抓到（False → 呼叫端視為 partial）。"""
    adv = fetch_with_retry(
        f"https://stats.nba.com/stats/boxscoreadvancedv3?GameID={game_id}"
        f"&StartPeriod=0&EndPeriod=0&StartRange=0&EndRange=0&RangeType=0", f"BoxAdvanced {game_id}")
    ba = (adv or {}).get("boxScoreAdvanced")
    if not ba:
        return False
    players, teams = {}, {}
    for side in ("homeTeam", "awayTeam"):
        t = ba.get(side) or {}
        teams[t.get("teamId")] = _box_stats(t.get("statistics"), BOX_ADV_FIELDS)
        for pl in t.get("players") or []:
            if (pl.get("statistics") or {}).get("minutes"):
                players[pl.get("personId")] = _box_stats(pl.get("statistics"), BOX_ADV_FIELDS)
    for t in box["teams"]:
        t["totals"].update(teams.get(t["teamId"]) or {})
    for pl in box["players"]:
        if pl["stats"] and pl["personId"] in players:
            pl["stats"].update(players[pl["personId"]])
    return bool(players)


def box_oncourt_totals(box):
    """逐場 bundle 用：灰狼球員本場「在場」的得分／失分／回合數（由進階 box 的效率 × 回合數還原）。
    前端 GameAgg 以 Σ得分 ÷ Σ回合 重算任意期間的在場效率（ON_OFF_RATING／ON_DEF_RATING）；
    2026-10-29 驗證：本季前 4 場加權的進攻效率與 On/Off 整季快照一致，防守效率差 ≤ 0.9（NBA 防守回合另計）。
    回傳 {personId字串: {ON_PTS, ON_OPP_PTS, ON_POSS}}；沒有進階欄位的場次回 {}。"""
    out = {}
    for pl in (box or {}).get("players", []):
        s = pl.get("stats") or {}
        if pl.get("tricode") == "MIN" and s.get("POSS") and isinstance(s.get("OFF_RATING"), (int, float)):
            out[str(pl["personId"])] = {"ON_PTS": round(s["OFF_RATING"] * s["POSS"] / 100, 2),
                                        "ON_OPP_PTS": round(s["DEF_RATING"] * s["POSS"] / 100, 2),
                                        "ON_POSS": s["POSS"]}
    return out


# ── 逐場 bundle 的 adv 欄位（總覽「全隊效率／個人效率／在場不在場」跟著期間重算用，2026-11-20 起）──
# 放在 bundle 每場的 adv（不混進 stats：stats 會被 GameAgg.aggregate 逐欄平均、被逐場對帳加總）。
# 公式與 2026-11-19 整季快照對帳過，見 doc/handover.md「總覽」；前端讀法在 gameAggregates.js 的 teamAdvanced／playerAdvanced／onOff
BUNDLE_TEAM_ADV_KEYS = ("POSS", "OPP_POSS", "PACE", "GMIN", "OREB_CH", "DREB_CH")
BUNDLE_PLAYER_ADV_KEYS = ("POSS", "USG_PCT", "AST_PCT", "OREB_PCT", "DREB_PCT", "REB_PCT", "PIE", "PIE_W", "PACE",
                          "OFF_OFF_RATING", "OFF_DEF_RATING", "OFF_W", "OFF_PACE", "OFF_MIN")


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _box_minutes(v):
    """box 的 MIN（"240:00" 或數字）→ 分鐘數；抓不到回 0"""
    if _num(v):
        return float(v)
    if not v or not isinstance(v, str):
        return 0.0
    m, _, s = v.partition(":")
    try:
        return int(m) + int(s or 0) / 60
    except ValueError:
        return 0.0


def _pie_part(s):
    """PIE 公式的一邊（球員或球隊）：PTS+FGM+FTM−FGA−FTA+DREB+OREB/2+AST+STL+BLK/2−PF−TOV"""
    g = lambda k: s.get(k) or 0
    return (g("PTS") + g("FGM") + g("FTM") - g("FGA") - g("FTA") + g("DREB") + g("OREB") / 2
            + g("AST") + g("STL") + g("BLK") / 2 - g("PF") - g("TOV"))


def _box_two_teams(box):
    """(灰狼 totals, 對手 totals)；任一缺回 (None, None)"""
    teams = (box or {}).get("teams") or []
    mine = next((t for t in teams if t.get("tricode") == "MIN"), None)
    opp = next((t for t in teams if t.get("tricode") != "MIN"), None)
    if not mine or not opp:
        return None, None
    return mine.get("totals") or {}, opp.get("totals") or {}


def box_team_adv(box):
    """逐場 bundle 球隊那場的 adv：{POSS, OPP_POSS, PACE, GMIN, OREB_CH, DREB_CH}；沒有進階 box（2026-10-29 前的場次）回 {}。
    POSS／OPP_POSS：兩隊回合（進攻效率＝Σ得分÷ΣPOSS、防守效率＝Σ對手得分÷ΣOPP_POSS，與整季快照一致）；
    GMIN：比賽分鐘（節奏依此加權）；OREB_CH／DREB_CH：籃板機會，由本場官方 OREB_PCT／DREB_PCT 反推
    （NBA 的分母不是單純「己方＋對方籃板」，直接相加整季差 5 個百分點；反推後差約 0.4）。比率是 0（本場 0 個）無法反推 → 退回己方＋對方籃板"""
    tt, ot = _box_two_teams(box)
    if tt is None or not _num(tt.get("POSS")) or not _num(ot.get("POSS")):
        return {}
    gmin = _box_minutes(tt.get("MIN"))
    out = {"POSS": tt["POSS"], "OPP_POSS": ot["POSS"]}
    if _num(tt.get("PACE")):
        out["PACE"] = tt["PACE"]
    if gmin:
        out["GMIN"] = round(gmin, 2)
    for k, other in (("OREB", "DREB"), ("DREB", "OREB")):
        n, pct = tt.get(k), tt.get(k + "_PCT")
        if _num(n) and _num(pct) and pct > 0:
            out[k + "_CH"] = round(n * 100 / pct, 2)
        elif _num(n) and _num(ot.get(other)):
            out[k + "_CH"] = n + ot[other]
    return out


def box_player_adv(box):
    """逐場 bundle 灰狼球員那場的 adv：{personId字串: {...}}；沒有進階 box 回 {}。
    USG_PCT／AST_PCT／籃板率／PIE 是本場官方值，前端依 POSS（PIE 依 PIE_W＝全場兩隊 PIE 分母）加權成區間近似值；
    PACE＝本場在場節奏（box 官方值，前端依上場分鐘加權，與 On/Off 快照的 ON_PACE 一致）；
    不在場：OFF_OFF_RATING／OFF_DEF_RATING／OFF_PACE／OFF_MIN 是單場官方值，OFF_W＝估計的不在場回合
    （有 OFF_PACE 時＝OFF_PACE × OFF_MIN ÷ 48；舊資料＝全隊回合 × 不在場分鐘 ÷ (比賽分鐘÷5)），
    前端加權用（不可用「全隊−在場」推不在場的效率，見 BOX_ONOFF_KEYS 註解；這裡只拿來當權重）"""
    tt, ot = _box_two_teams(box)
    if tt is None or not _num(tt.get("POSS")):
        return {}
    gmin = _box_minutes(tt.get("MIN"))
    pie_w = round(_pie_part(tt) + _pie_part(ot), 2)
    out = {}
    for pl in (box or {}).get("players", []):
        s = pl.get("stats") or {}
        if pl.get("tricode") != "MIN" or not _num(s.get("POSS")):
            continue
        rec = {k: s[k] for k in ("POSS", "USG_PCT", "AST_PCT", "OREB_PCT", "DREB_PCT", "REB_PCT", "PIE", "PACE") if _num(s.get(k))}
        rec["PIE_W"] = pie_w
        if gmin and _num(s.get("OFF_OFF_RATING")) and _num(s.get("OFF_DEF_RATING")) and _num(s.get("OFF_MIN")):
            rec["OFF_OFF_RATING"], rec["OFF_DEF_RATING"], rec["OFF_MIN"] = s["OFF_OFF_RATING"], s["OFF_DEF_RATING"], s["OFF_MIN"]
            # 不在場回合：有單場不在場節奏（2026-11-21 起存）就用它估（節奏 × 不在場分鐘 ÷ 48），否則用全隊回合按分鐘比例
            if _num(s.get("OFF_PACE")):
                rec["OFF_PACE"] = s["OFF_PACE"]
                rec["OFF_W"] = round(s["OFF_PACE"] * s["OFF_MIN"] / 48, 2)
            else:
                rec["OFF_W"] = round(tt["POSS"] * s["OFF_MIN"] / (gmin / 5), 2)
        out[str(pl["personId"])] = rec
    return out


def add_box_onoff(box, season, season_type_api, api_date):
    """單場 On/Off（teamplayeronoffdetails 帶單場日期，1 request）：灰狼球員的「不在場」併進 box 球員 stats。
    回傳是否抓到（False → 呼叫端視為 partial）。"""
    oo = fetch_onoff(season, season_type_api, game_date=api_date)
    for pl in box["players"]:
        v = oo.get(str(pl["personId"]))
        if pl["stats"] and pl["tricode"] == "MIN" and v:
            pl["stats"].update({k: v[k] for k in BOX_ONOFF_KEYS if k in v})
    return bool(oo)


# ==========================================
# 單場擷取（每日 fetch_data.py 與 backfill_games.py 共用）
# ==========================================
ZERO_FILL_PREFIXES = ("CATCH_SHOOT_", "PULL_UP_")


def tracking_zero_filled(stats):
    """NBA 單場 Tracking 還沒釋出時，CatchShoot／PullUpShot 會回「整組 0」而不是空的，
    同時 Possessions（TOUCHES）整個缺——來源「有值」所以舊的 partial 判定抓不到。
    缺 TOUCHES 且任一組前綴欄位全是 0 → True（球隊整場不可能 0 次接球跳投）。
    前端 gamesData.cleanGameStats 用同一規則把這種 0 顯示成「—」。"""
    if not stats or stats.get("TOUCHES") is not None:
        return False
    for pre in ZERO_FILL_PREFIXES:
        vals = [v for k, v in stats.items() if k.startswith(pre)]
        if vals and all(v == 0 for v in vals):
            return True
    return False

def fetch_single_game(season, season_type_api, api_date, game_id, keep=None, casefold=False, keep_is_fallback=True):
    """抓指定日期（MM/DD/YYYY）、GameID 的單場數據（灰狼＋對手），回傳 dict：
      player / team          灰狼球員（球員名 key）/ 灰狼球隊
                             球員以 box score 上場名單的 PlayerID 過濾（不靠名字：名冊 API 與數據 API 的寫法
                             可能不同，例 "Terrence Shannon Jr." vs "Terrence Shannon Jr"，用名字會整個人漏掉）。
                             keep（名字清單，語意同 pid_to_name_keyed）只在 box 抓不到時當後備；
                             keep_is_fallback=False 時另外再套用（回補 --min-gp 用）
      opp_players / opp_team 對手球員（以 box score 上場名單篩，球員名 key）/ 對手球隊
      opp_id / opp_abbr      對手 TEAM_ID / 三碼縮寫（取自 box score）
      box                    完整 box score（見 fetch_boxscore）
      partial                某來源缺漏（NBA 單場資料偶爾晚更新；Tracking 回整組 0 也算，見 tracking_zero_filled），
                             寫入時標記、每日腳本下次重抓
    request 數約 28：box 3（傳統＋summary＋進階）+ 單場 On/Off 1 + 球員 13（全聯盟；最近防守者 4 類）
    + 對手對位防守 2（只抓 MATCHUP_OPP_CATEGORIES）+ 球隊 9（TeamID=0 一次拿兩隊）。"""
    box, box_complete = fetch_boxscore(game_id)
    if box and not add_box_onoff(box, season, season_type_api, api_date):
        box_complete = False
    opp = next((t for t in (box or {}).get("teams", []) if t.get("teamId") != TEAM_ID), None)
    opp_id = opp["teamId"] if opp else None
    matchup_failed = []   # 最近防守者某一類沒抓到（其他類有值時整份不會空，要另外記）
    p_sources = [
        fetch_base_box(season, season_type_api, "Player", game_date=api_date),
        fetch_tracking_data(season, season_type_api, "Player", game_date=api_date),
        fetch_matchup_defense(season, season_type_api, game_date=api_date, failed=matchup_failed),
        fetch_hustle(season, season_type_api, "Player", game_date=api_date),
        fetch_shot_locations(season, season_type_api, "Player", game_date=api_date),
    ]
    opp_def = fetch_matchup_defense(season, season_type_api, game_date=api_date, team_id=opp_id,
                                    categories=MATCHUP_OPP_CATEGORIES) if opp_id else {}
    t_sources = [
        fetch_base_box(season, season_type_api, "Team", game_date=api_date, team_id=0),
        fetch_tracking_data(season, season_type_api, "Team", game_date=api_date, team_id=0),
        fetch_hustle(season, season_type_api, "Team", game_date=api_date, team_id=0),
        fetch_shot_locations(season, season_type_api, "Team", game_date=api_date, team_id=0),
    ]
    league = merge_maps(*p_sources)
    min_pids = {str(pl["personId"]) for pl in (box or {}).get("players", [])
                if pl.get("tricode") == "MIN" and pl.get("stats")}
    if min_pids:
        player = pid_to_name_keyed({pid: v for pid, v in league.items() if pid in min_pids},
                                   None if keep_is_fallback else keep, casefold=casefold)
    else:
        player = pid_to_name_keyed(league, keep, casefold=casefold)
    teams = merge_maps(*t_sources)
    team = teams.get("MIN", {})
    opp_team = teams.get(str(opp_id), {}) if opp_id else {}
    # 對手球員：box score 中該隊有上場者（DNP 不列）；對位防守另以對手 TeamID 抓
    opp_tri = (opp or {}).get("tricode")
    opp_pids = {str(pl["personId"]) for pl in (box or {}).get("players", [])
                if pl.get("tricode") == opp_tri and pl.get("stats")}
    opp_players = pid_to_name_keyed(merge_maps(
        {pid: v for pid, v in league.items() if pid in opp_pids},
        {pid: v for pid, v in opp_def.items() if pid in opp_pids}))
    # 球隊來源看兩隊那列（全聯盟有別場時 dict 不會空）；球員來源全聯盟，看非空即可
    # Tracking 回「整組 0」也算缺漏（看兩隊球隊數據即可，球員跟著球隊一起缺）
    partial = bool(player or team) and (
        any(not s for s in p_sources) or any(not s.get("MIN") for s in t_sources)
        or not box_complete or not opp_id or not opp_def or bool(matchup_failed)
        or any(not s.get(str(opp_id)) for s in t_sources)
        or tracking_zero_filled(team) or (bool(opp_team) and tracking_zero_filled(opp_team)))
    return {"player": player, "team": team, "opp_players": opp_players, "opp_team": opp_team,
            "opp_id": opp_id, "opp_abbr": opp_tri or "", "box": box, "partial": partial}


def game_docs(date, season_type_label, matchup, wl, g, extra=None):
    """由 fetch_single_game 結果組 wolves_player_games / wolves_team_games 文件（每日與回補共用格式）。
    extra：額外欄位（每日擷取的 partial/final/captureTries）。回傳 (player_doc, team_doc)。"""
    common = {"date": date, "seasonType": season_type_label, "type": "單場", "matchup": matchup, "wl": wl,
              "timestamp": int(datetime.now().timestamp() * 1000), **(extra or {})}
    meta = {"gameId": (g["box"] or {}).get("gameId", ""), "oppId": g["opp_id"], "oppAbbr": g["opp_abbr"]}
    player_doc = {**common, **meta, "players": g["player"], "oppPlayers": g["opp_players"]}
    team_doc = {**common, **meta, "stats": g["team"], "opp": g["opp_team"], "box": g["box"]}
    return player_doc, team_doc
