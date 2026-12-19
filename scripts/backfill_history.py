# -*- coding: utf-8 -*-
"""
Wolves Tracker - 歷史賽季回補腳本

Usage:
    python backfill_history.py --season 2022-23 --type regular
    python backfill_history.py --season 2023-24 --type playoffs
    python backfill_history.py --season 2024-25 --type regular --only-matchup --dry-run   # 只補最近防守者兩分／護框（4 requests）
    python backfill_history.py --season 2024-25 --type regular --only-adv-scoring --dry-run   # 只補球員進階＋得分組成＋全隊進階（6 requests）

說明：
    - 抓取指定歷史賽季的灰狼球隊與球員數據（賽季末終點快照，完整類別）
    - 類別：Synergy / Base / Tracking / Shooting / Clutch / Lineups / Defense / On-Off
      （比照每日快照結構，供前端「跨季比較」分頁涵蓋所有數據）
    - 球員資料以 PlayerID 為主鍵，並標記是否為現役球員
    - API 不加 TeamID 篩選，改用歷史名單 PlayerID 過濾，確保整季數據完整（含轉隊球員）
    - 抓取邏輯與欄位設定表共用 nba_common.py
"""

import json
import sys
import os
import argparse
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nba_common import (
    init_firebase,
    fetch_roster_with_ids,
    fetch_synergy_data,
    fetch_lineups,
    fetch_lineup_rows,
    write_lineups,
    LINEUP_GROUPS,
    fetch_matchup_defense,
    fetch_team_matchup_defense,
    MATCHUP_CATEGORIES,
    fetch_team_advanced,
    fetch_player_advanced,
    fetch_scoring,
    fetch_hustle,
    fetch_player_season_teams,
    get_roster_season,
    season_type,
    fetch_team_snapshot,
    fetch_player_snapshot,
    PLAYER_SNAPSHOT_CATEGORIES,
    fetch_itg,
    itg_player_cats,
    itg_team_cats,
    write_itg_doc,
)

CURRENT_SEASON = get_roster_season()  # 用來抓現役名單（7/1 起即為新一季名冊）：作為 isCurrentRoster 對照，並讓新援納入回補

# 球員終點快照的類別欄位（除 synergy 走 stats[] 陣列外，其餘為 dict）
PLAYER_CATEGORY_KEYS = [cat for cat, _ in PLAYER_SNAPSHOT_CATEGORIES]


def patch_hustle(season, season_type_api, doc_id, dry_run=False):
    """只重抓 Hustle 併入既有歷史快照（球隊 defense、各球員 defense），其他欄位原封不動。
    只更新 doc 裡已有的球員（不新增人）；讀整份 doc 改完再 set 回去，避免 dotted path 遇到數字 PlayerID 要跳脫"""
    team_h = fetch_hustle(season, season_type_api, "Team").get("MIN", {})
    player_h = fetch_hustle(season, season_type_api, "Player")
    if not team_h or not player_h:
        print("❌ Hustle 抓取失敗，終止（不寫入）")
        sys.exit(1)
    db = None if dry_run else init_firebase()
    if not db:
        print(f"🔍 dry-run：球隊 {len(team_h)} 欄、全聯盟球員 {len(player_h)} 位，略過寫入")
        return
    team_ref = db.collection("wolves_team_history").document(doc_id)
    team_doc = team_ref.get().to_dict()
    player_ref = db.collection("wolves_player_history").document(doc_id)
    player_doc = player_ref.get().to_dict()
    if not team_doc or not player_doc:
        print(f"❌ {doc_id} 歷史快照不存在，請先跑完整回補")
        sys.exit(1)
    team_doc.setdefault("defense", {}).update(team_h)
    n = 0
    for pid_str, rec in (player_doc.get("stats") or {}).items():
        h = player_h.get(pid_str)
        if not h:
            continue
        rec.setdefault("defense", {}).update({k: v for k, v in h.items() if k != "playerName"})
        n += 1
    team_ref.set(team_doc)
    player_ref.set(player_doc)
    print(f"✅ {doc_id}：球隊 Hustle {len(team_h)} 欄、球員 {n}/{len(player_doc.get('stats') or {})} 位已併入")


def patch_team_matchup(season, season_type_api, doc_id, dry_run=False):
    """只重抓全隊最近防守者（leaguedashptteamdefend，MATCHUP_CATEGORIES 每類 1 request，共 4）併入既有歷史快照的球隊 defense，其他欄位原封不動。"""
    team_m = fetch_team_matchup_defense(season, season_type_api).get("MIN", {})
    if not team_m:
        print("❌ 全隊最近防守者抓取失敗，終止（不寫入）")
        sys.exit(1)
    print(f"   灰狼：{team_m}")
    db = None if dry_run else init_firebase()
    if not db:
        print(f"🔍 dry-run：球隊 {len(team_m)} 欄，略過寫入")
        return
    team_ref = db.collection("wolves_team_history").document(doc_id)
    team_doc = team_ref.get().to_dict()
    if not team_doc:
        print(f"❌ {doc_id} 歷史快照不存在，請先跑完整回補")
        sys.exit(1)
    team_doc.setdefault("defense", {}).update(team_m)
    team_ref.set(team_doc)
    print(f"✅ {doc_id}：全隊最近防守者 {len(team_m)} 欄已併入")


def matchup_categories(labels):
    """'2PT,Rim' → MATCHUP_CATEGORIES 中對應標籤的類別（標籤打錯直接終止，不默默略過）"""
    want = [x.strip() for x in labels.split(",") if x.strip()]
    known = {c[2]: c for c in MATCHUP_CATEGORIES}
    bad = [x for x in want if x not in known]
    if bad or not want:
        print(f"❌ --matchup-cats 不認得：{bad or labels}（可用：{', '.join(known)}）")
        sys.exit(1)
    return [known[x] for x in want]


def patch_matchup(season, season_type_api, doc_id, labels, dry_run=False):
    """只重抓最近防守者指定類別（球員＋全隊，每類各 1 request），併入既有歷史快照的 defense，其他欄位原封不動。
    用在新增 MATCHUP_CATEGORIES 類別之後補舊賽季（2026-11 加的兩分、護框：--matchup-cats 2PT,Rim，共 4 requests）。
    只更新 doc 裡已有的球員（不新增人）；某類沒有出手的球員不會出現在回應裡 → 不寫該類欄位（不補 0）"""
    cats = matchup_categories(labels)
    failed = []
    player_m = fetch_matchup_defense(season, season_type_api, categories=cats, failed=failed)
    team_m = fetch_team_matchup_defense(season, season_type_api, categories=cats).get("MIN", {})
    expect = {f[0] for _, fields, _ in cats for f in fields}
    if failed or not player_m or not expect <= set(team_m):
        print(f"❌ 最近防守者抓取不完整（球員失敗類別 {failed or '無'}、全隊缺 {sorted(expect - set(team_m))}），終止（不寫入）")
        sys.exit(1)
    print(f"   灰狼全隊：{ {k: team_m[k] for k in sorted(expect)} }")
    db = None if dry_run else init_firebase()
    if not db:
        print(f"🔍 dry-run：全隊 {len(expect)} 欄、球員 {len(player_m)} 位，略過寫入")
        return
    team_ref = db.collection("wolves_team_history").document(doc_id)
    team_doc = team_ref.get().to_dict()
    player_ref = db.collection("wolves_player_history").document(doc_id)
    player_doc = player_ref.get().to_dict()
    if not team_doc or not player_doc:
        print(f"❌ {doc_id} 歷史快照不存在，請先跑完整回補")
        sys.exit(1)
    team_doc.setdefault("defense", {}).update({k: team_m[k] for k in expect})
    n = 0
    for pid_str, rec in (player_doc.get("stats") or {}).items():
        m = player_m.get(pid_str)
        if not m:
            continue
        rec.setdefault("defense", {}).update({k: v for k, v in m.items() if k in expect})
        n += 1
    team_ref.set(team_doc)
    player_ref.set(player_doc)
    print(f"✅ {doc_id}：最近防守者 {', '.join(c[2] for c in cats)}——全隊 {len(expect)} 欄、"
          f"球員 {n}/{len(player_doc.get('stats') or {})} 位已併入")


def patch_adv_scoring(season, season_type_api, doc_id, dry_run=False):
    """只抓球員整季進階＋得分組成（球員、全隊）與全隊進階，併入既有歷史快照，其他欄位原封不動（6 requests）。
    球員：advanced（1）、scoring（Scoring＋Misc 2）；全隊：scoring（2）、advanced（1，歷史期末快照原本沒有全隊進階）。
    只更新 doc 裡已有的球員（不新增人）；任一支沒抓到就整份不寫"""
    p_adv = fetch_player_advanced(season, season_type_api)
    p_sc = fetch_scoring(season, season_type_api, "Player")
    t_sc = fetch_scoring(season, season_type_api, "Team").get("MIN", {})
    t_adv = fetch_team_advanced(season, season_type_api).get("MIN", {})
    if not (p_adv and p_sc and t_sc and t_adv):
        print(f"❌ 抓取不完整（球員進階 {len(p_adv)}、球員得分 {len(p_sc)}、全隊得分 {len(t_sc)} 欄、全隊進階 {len(t_adv)} 欄），終止（不寫入）")
        sys.exit(1)
    print(f"   灰狼全隊得分組成：{t_sc}")
    print(f"   灰狼全隊進階：{t_adv}")
    db = None if dry_run else init_firebase()
    if not db:
        print(f"🔍 dry-run：全聯盟球員進階 {len(p_adv)} 位、得分 {len(p_sc)} 位，略過寫入")
        return
    team_ref = db.collection("wolves_team_history").document(doc_id)
    team_doc = team_ref.get().to_dict()
    player_ref = db.collection("wolves_player_history").document(doc_id)
    player_doc = player_ref.get().to_dict()
    if not team_doc or not player_doc:
        print(f"❌ {doc_id} 歷史快照不存在，請先跑完整回補")
        sys.exit(1)
    team_doc["scoring"] = t_sc
    team_doc["advanced"] = t_adv
    n_adv = n_sc = 0
    for pid_str, rec in (player_doc.get("stats") or {}).items():
        a, sc = p_adv.get(pid_str), p_sc.get(pid_str)
        if a:
            rec["advanced"] = {k: v for k, v in a.items() if k != "playerName"}
            n_adv += 1
        if sc:
            rec["scoring"] = {k: v for k, v in sc.items() if k != "playerName"}
            n_sc += 1
    team_ref.set(team_doc)
    player_ref.set(player_doc)
    total = len(player_doc.get("stats") or {})
    print(f"✅ {doc_id}：全隊得分組成 {len(t_sc)} 欄、全隊進階 {len(t_adv)} 欄；球員進階 {n_adv}/{total}、得分組成 {n_sc}/{total} 位已併入")


def patch_lineups(season, season_type_api, season_type_label, type_key, dry_run=False):
    """只抓二人／三人／五人全部組合（每種 1 request），寫 wolves_games_index/{season}_{type}_lineups（組合頁用）。
    歷史快照的 lineups（五人前 10 組）不動。場數取自 wolves_games_index/{season}_{type}（0 request）"""
    groups = {k: fetch_lineup_rows(season, season_type_api, k) for k in LINEUP_GROUPS}
    db = None if dry_run else init_firebase()
    gp = None
    if db:
        idx = db.collection("wolves_games_index").document(f"{season}_{type_key}").get()
        gp = len((idx.to_dict() or {}).get("games") or []) if idx.exists else None
    # 歷史賽季的「截至」＝該季最後一場的日期不易取得，寫賽季標籤即可（前端顯示「季末」）
    if not write_lineups(db, season, season_type_api, season_type_label, groups, "final", gp):
        sys.exit(1)


def patch_itg(season, season_type_api, season_type_label, doc_id, dry_run=False):
    """只抓 Inside the Game（2025-26 起 10 requests；2024-25 只有擋拆 4 requests），
    寫 wolves_games_index/{season}_{type}_itg，並把球員三類（PlayerID key）、全隊四類併入既有歷史快照（其他欄位不動）。
    歷史快照沒有名次；只更新 doc 裡已有的球員（不新增人）。回補後前端 CACHE_NS.hist 要 +1"""
    itg = fetch_itg(season, season_type_api)
    if not itg or all(v is None for v in itg.values()):
        print(f"❌ Inside the Game 沒有 {season} 的資料（擋拆從 2024-25、其餘從 2025-26 起），終止（不寫入）")
        sys.exit(1)
    missing = [k for k, v in itg.items() if v is None]
    if missing:
        print(f"⚠️ 沒抓到：{'、'.join(missing)}")
    p_cats, _ = itg_player_cats(itg, key="pid")
    t_cats, _, tables = itg_team_cats(itg)
    db = None if dry_run else init_firebase()
    write_itg_doc(db, season, season_type_api, season_type_label, itg, tables, "final")
    if not db:
        print(f"🔍 dry-run：球員 {', '.join(f'{c} {len(v)} 位' for c, v in p_cats.items()) or '無'}；"
              f"全隊 {', '.join(t_cats) or '無'}，略過寫入")
        return
    team_ref = db.collection("wolves_team_history").document(doc_id)
    player_ref = db.collection("wolves_player_history").document(doc_id)
    team_doc, player_doc = team_ref.get().to_dict(), player_ref.get().to_dict()
    if not team_doc or not player_doc:
        print(f"⚠️ {doc_id} 歷史快照不存在：只寫了 ITG 文件，快照類別沒併入（先跑完整回補再重跑 --only-itg）")
        return
    if t_cats:
        team_doc.update(t_cats)
        team_ref.set(team_doc)
    n = {c: 0 for c in p_cats}
    for pid_str, rec in (player_doc.get("stats") or {}).items():
        for cat, m in p_cats.items():
            if pid_str in m:
                rec[cat] = m[pid_str]
                n[cat] += 1
    if p_cats:
        player_ref.set(player_doc)
    total = len(player_doc.get("stats") or {})
    print(f"✅ {doc_id}：全隊 {', '.join(t_cats) or '無'}；球員 {', '.join(f'{c} {k}/{total}' for c, k in n.items()) or '無'} 位已併入")


def main():
    parser = argparse.ArgumentParser(description="Wolves Tracker 歷史賽季回補")
    parser.add_argument("--season", required=True, help="例：2022-23")
    parser.add_argument("--type", required=True, choices=["regular", "playoffs"], help="regular 或 playoffs")
    parser.add_argument("--dry-run", action="store_true",
                        help="只寫本地驗證檔，不寫入 Firestore（供上線前比對用）")
    parser.add_argument("--only-hustle", action="store_true",
                        help="只重抓 Hustle（2 requests）併入既有歷史快照的 defense，其他類別不動（新增 HUSTLE_FIELDS 欄位時用）")
    parser.add_argument("--only-team-matchup", action="store_true",
                        help="只重抓全隊最近防守者（4 requests）併入既有歷史快照的球隊 defense，其他類別不動")
    parser.add_argument("--only-matchup", action="store_true",
                        help="只重抓最近防守者 --matchup-cats 指定類別（球員＋全隊，每類 2 requests）併入既有歷史快照的 defense，其他類別不動")
    parser.add_argument("--matchup-cats", default="2PT,Rim",
                        help="搭配 --only-matchup：類別標籤（MATCHUP_CATEGORIES 第三欄，逗號分隔），預設 2PT,Rim")
    parser.add_argument("--only-adv-scoring", action="store_true",
                        help="只抓球員整季進階＋得分組成（球員、全隊）與全隊進階（6 requests）併入既有歷史快照，其他類別不動")
    parser.add_argument("--only-lineups", action="store_true",
                        help="只抓二人／三人／五人全部組合（3 requests），寫 wolves_games_index/{season}_{type}_lineups（組合頁用）")
    parser.add_argument("--only-itg", action="store_true",
                        help="只抓 Inside the Game（2025-26 起 10 requests；2024-25 只有擋拆 4 requests），"
                             "寫 {season}_{type}_itg 並併入既有歷史快照，其他類別不動")
    args = parser.parse_args()

    season = args.season
    type_key = args.type
    season_type_api, season_type_label = season_type(type_key)
    doc_id = f"{season}_{type_key}"

    print(f"\n=== 開始回補 {season} {season_type_label}（{doc_id}）===\n")

    if args.only_hustle:
        patch_hustle(season, season_type_api, doc_id, args.dry_run)
        return
    if args.only_team_matchup:
        patch_team_matchup(season, season_type_api, doc_id, args.dry_run)
        return
    if args.only_matchup:
        patch_matchup(season, season_type_api, doc_id, args.matchup_cats, args.dry_run)
        return
    if args.only_adv_scoring:
        patch_adv_scoring(season, season_type_api, doc_id, args.dry_run)
        return
    if args.only_lineups:
        patch_lineups(season, season_type_api, season_type_label, type_key, args.dry_run)
        return
    if args.only_itg:
        patch_itg(season, season_type_api, season_type_label, doc_id, args.dry_run)
        return

    # Step 1: 抓歷史名單
    historical_roster = fetch_roster_with_ids(season)
    if not historical_roster:
        print(f"❌ 無法取得 {season} 歷史名單，終止")
        sys.exit(1)
    historical_ids = {p['id'] for p in historical_roster}
    historical_id_to_name = {p['id']: p['name'] for p in historical_roster}

    # Step 2: 抓現役名單，建立 PlayerID 對照
    print()
    current_roster = fetch_roster_with_ids(CURRENT_SEASON)
    if not current_roster:
        # 不可降級：current_ids 為空會讓所有球員 isCurrentRoster/isNewcomer 皆為 False、
        # 新援全被過濾掉，然後把這份殘缺資料寫進 Firestore 覆蓋掉正確的 doc
        print(f"❌ 無法取得 {CURRENT_SEASON} 現役名單，終止（避免寫入缺少新援的殘缺快照）")
        sys.exit(1)
    current_ids = {p['id'] for p in current_roster}

    # Step 3: 抓球隊數據（完整類別終點快照，比照每日快照結構）
    print(f"\n--- 抓取 {season} {season_type_label} 球隊數據 ---")
    # 類別在 nba_common.TEAM_SNAPSHOT_CATEGORIES（與每日快照共用）；只抓灰狼（TEAM_ID），歷史快照不存名次
    team_synergy = fetch_synergy_data(season, season_type_api, "T")
    team_cats = {cat: m.get("MIN", {}) for cat, m in fetch_team_snapshot(season, season_type_api).items()}
    team_lineups = fetch_lineups(season, season_type_api)

    # Step 4: 抓全聯盟球員數據（皆 PlayerID 為 key，待過濾）
    print(f"\n--- 抓取全聯盟球員數據（將以歷史名單過濾） ---")
    all_player_synergy = fetch_synergy_data(season, season_type_api, "P")
    # 類別在 nba_common.PLAYER_SNAPSHOT_CATEGORIES；最近防守者與防守 box 只抓灰狼（新援這兩類留空，前端標跨隊不適用）
    p_raw = fetch_player_snapshot(season, season_type_api, base_kw={"with_team_abbr": True})

    # Step 5: 過濾與組裝（PlayerID 為主鍵，內層比照每日快照的 per-player 結構）
    #
    # 過濾集合 = 該季灰狼名單 ∪ 現役（CURRENT_SEASON）名單。
    # 聯集的用意：讓「本季才加入灰狼、該季還在別隊」的新援也被保留，
    # 面板才追得到他在舊東家的表現。全聯盟資料本來就已抓下來（Step 4），
    # 這裡只是不再把他們丟掉。
    include_ids = historical_ids | current_ids
    player_stats = {}

    def ensure(pid_int, fallback_name=""):
        pid_str = str(pid_int)
        if pid_str not in player_stats:
            player_stats[pid_str] = {
                "playerName": historical_id_to_name.get(pid_int, fallback_name),
                "isCurrentRoster": pid_int in current_ids,
                # 該季不在灰狼、但現在是灰狼 → 新援。前端據此判定
                # 對位防守 / On-Off 為「跨隊不適用」而非 0
                "isNewcomer": pid_int in current_ids and pid_int not in historical_ids,
                "teamAbbr": None,
                "stats": [],
                **{k: {} for k in PLAYER_CATEGORY_KEYS},
            }
        return player_stats[pid_str]

    for item in all_player_synergy:
        pid_int = item.pop("playerId")
        pname = item.pop("playerName")
        if pid_int not in include_ids:
            continue
        ensure(pid_int, pname)["stats"].append(item)

    for field, src in p_raw.items():
        for pid_str, data in src.items():
            pid_int = int(pid_str)
            if pid_int not in include_ids:
                continue
            rec = ensure(pid_int, data.get("playerName", ""))
            data = dict(data)
            data.pop("playerName", None)
            # teamAbbr 只有 base 帶，提到 per-player 頂層當 metadata
            abbr = data.pop("teamAbbr", None)
            if abbr:
                rec["teamAbbr"] = abbr
            rec[field] = data

    # Step 5b: 修正新援的 teamAbbr
    # leaguedashplayerstats 對季中換隊球員回的是整季合併值，但 TEAM_ABBREVIATION
    # 只標最後一隊（Kuminga 2025-26 標成 ATL，實際是 GSW 20 場 + ATL 16 場），
    # 直接顯示會誤導。只對新援逐人查生涯分隊（人數少，request 量可忽略）。
    newcomers = [(pid, rec) for pid, rec in player_stats.items() if rec["isNewcomer"]]
    if newcomers:
        print(f"\n--- 修正 {len(newcomers)} 位新援的所屬球隊標記 ---")
        for pid_str, rec in newcomers:
            teams = fetch_player_season_teams(int(pid_str), type_key)
            accurate = teams.get(season)
            if accurate and accurate != rec["teamAbbr"]:
                print(f"   {rec['playerName']}: {rec['teamAbbr']} → {accurate}")
                rec["teamAbbr"] = accurate

    n_newcomer = sum(1 for p in player_stats.values() if p["isNewcomer"])
    print(f"\n✅ 共組裝 {len(player_stats)} 位球員資料")
    print(f"   該季灰狼現役：{sum(1 for p in player_stats.values() if p['isCurrentRoster'] and not p['isNewcomer'])} 位")
    print(f"   已離隊：{sum(1 for p in player_stats.values() if not p['isCurrentRoster'])} 位")
    print(f"   新援（該季在別隊）：{n_newcomer} 位")

    # Step 6: 寫入 Firebase
    final_team_data = {
        "season": season,
        "seasonType": season_type_label,
        "type": "歷史快照",
        "timestamp": int(datetime.now().timestamp() * 1000),
        "stats": team_synergy,
        **team_cats,
        "lineups": team_lineups,
    }
    final_player_data = {
        "season": season,
        "seasonType": season_type_label,
        "type": "歷史快照",
        "timestamp": int(datetime.now().timestamp() * 1000),
        "stats": player_stats
    }

    if not team_synergy and not player_stats:
        print("❌ 警告：未成功抓取任何數據，終止寫入")
        sys.exit(1)

    db = None if args.dry_run else init_firebase()
    if args.dry_run:
        print("🔍 dry-run：略過 Firestore 寫入")
    if db:
        db.collection("wolves_team_history").document(doc_id).set(final_team_data)
        print(f"✅ 球隊歷史數據已寫入 wolves_team_history/{doc_id}")
        db.collection("wolves_player_history").document(doc_id).set(final_player_data)
        print(f"✅ 球員歷史數據已寫入 wolves_player_history/{doc_id}")

    # 本地驗證輸出（寫到 _local/backfill/，不進版控、不堆在根目錄）
    # dry-run 另存檔名，避免覆寫既有的基準驗證檔（比對前後差異時要用）
    # WOLVES_LOCAL_DIR：測試用，把本地輸出導到暫存資料夾（2026-11-19 測試曾覆蓋掉真的驗證檔）
    local_dir = os.environ.get("WOLVES_LOCAL_DIR") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_local")
    out_dir = os.path.join(local_dir, "backfill")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"backfill_{doc_id}.dryrun.json" if args.dry_run else f"backfill_{doc_id}.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"team": final_team_data, "player": final_player_data}, f, ensure_ascii=False, indent=2)
    print(f"📁 已寫出本地驗證檔：{out_path}")


if __name__ == "__main__":
    main()
