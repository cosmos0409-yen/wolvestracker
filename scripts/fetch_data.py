# -*- coding: utf-8 -*-
"""
Wolves Tracker - 每日當季數據抓取

抓取灰狼隊當季 Synergy 戰術 / Tracking / 投籃 / Clutch / 陣容數據，
寫入 Firestore（wolves_team_stats / wolves_player_stats，doc id 為日期）。
共用抓取邏輯與欄位設定表見 nba_common.py。
"""

import json
import sys
import os
import argparse
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nba_common import (
    pid_to_name_keyed,
    TEAM_ID,
    get_today_str,
    now_east as nc_now_east,
    get_season_type,
    init_firebase,
    fetch_roster_with_ids,
    fetch_team_game_log,
    fetch_synergy_data,
    fetch_lineup_rows,
    top_lineups,
    write_lineups,
    LINEUP_GROUPS,
    player_league_ranks,
    pack_rank_ref,
    split_league,
    opp_zone_league_avg,
    fetch_single_game,
    game_docs,
    get_current_season,
    enable_block_guard,
    NBABlockedError,
    fingerprint_info,
    season_type,
    type_key_of,
    pending_playin,
    fetch_team_snapshot,
    fetch_base_box,
    fetch_team_advanced,
    fetch_player_snapshot,
    write_game_playtypes,
    fetch_itg,
    itg_player_cats,
    itg_team_cats,
    write_itg_doc,
    capture_blueprints,
    BLUEPRINT_LOOKBACK,
    SNAPSHOT_TYPE_KEYS,
)
from build_bundles import upsert_game
import build_insights
import build_availability
import build_matchup
import build_preview
from fetch_shotchart import capture_game_shots

SEASON = get_current_season()  # 10/20 起切換為新賽季；前端 constants.js 同規則

# 每日快照文件中參與去重比對的資料欄位
DATA_KEYS = ["stats", "base", "tracking", "shooting", "clutch", "lineups", "defense", "onoff", "advanced", "scoring", "ranks", "leagueAvg",
             # Inside the Game（2026-12-19 起；nba_common.ITG_*）：球員三類、全隊四類
             "gravity", "leverage", "shotq", "bs_off", "bs_def", "zone_off", "zone_def"]
ITG_PLAYER_KEYS = ["gravity", "leverage", "shotq"]
ITG_TEAM_KEYS = ["bs_off", "bs_def", "zone_off", "zone_def"]

# 執行結果狀態檔（本機產物、不進版控）：watchdog.py 讀它判斷 03:00 主排程有沒有完成。
# 不能改看快照文件在不在——沒比賽的日子數據相同會被 dedup 跳過寫入
STATUS_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "fetch_status.json")
STATUS_MODE = None  # 這次執行要寫的狀態（'full'／'games'；強制模式 None 不寫），提前結束時用


def write_status(mode, ok, note=""):
    """mode 'full'（完整抓取）／'games'（--games-only）分開記，互不覆蓋"""
    try:
        with open(STATUS_PATH, encoding="utf-8") as f:
            status = json.load(f)
    except (OSError, ValueError):
        status = {}
    # 指紋與有沒有中途換過（fingerprint／switchedFrom）給 watchdog.py 回報
    status[mode] = {"ok": ok, "finishedAt": datetime.now().isoformat(timespec="seconds"),
                    "etDate": get_today_str(), "note": note, **fingerprint_info()}
    with open(STATUS_PATH, "w", encoding="utf-8") as f:
        json.dump(status, f, ensure_ascii=False, indent=2)


# ==========================================
# Dedup 比對工具：避免連續兩天寫入完全相同的資料
# ==========================================
def _normalize(value):
    """遞迴標準化供比對使用；list 內若全為 dict，依 JSON 字串排序，避免順序差異造成誤判"""
    if isinstance(value, dict):
        return {k: _normalize(v) for k, v in value.items()}
    if isinstance(value, list):
        norm = [_normalize(x) for x in value]
        if norm and all(isinstance(x, dict) for x in norm):
            try:
                norm.sort(key=lambda x: json.dumps(x, sort_keys=True, ensure_ascii=False))
            except TypeError:
                pass
        return norm
    if isinstance(value, float):
        return round(value, 4)
    return value


def _data_equal(a, b):
    return _normalize(a) == _normalize(b)


def find_latest_existing(db, collection, today_str, lookback_days=14):
    """從今天往回找最多 lookback_days 天，回傳第一個存在的 doc dict，找不到回 None"""
    today_dt = datetime.strptime(today_str, "%Y-%m-%d")
    for delta in range(1, lookback_days + 1):
        check_date = (today_dt - timedelta(days=delta)).strftime("%Y-%m-%d")
        doc = db.collection(collection).document(check_date).get()
        if doc.exists:
            data = doc.to_dict()
            data["_doc_id"] = check_date
            return data
    return None


def should_skip_write(db, collection, today_str, new_data):
    """與最近一筆既存文件比對 DATA_KEYS 各欄位，全部相同回傳 (True, prev_doc_id)"""
    prev = find_latest_existing(db, collection, today_str)
    if prev is None:
        return False, None
    if all(_data_equal(prev.get(k), new_data.get(k)) for k in DATA_KEYS):
        return True, prev["_doc_id"]
    return False, prev["_doc_id"]


# ==========================================
# 單場擷取（G2）：每日補抓「已完賽但尚未擷取」的場次 → wolves_*_games + bundle 增量更新
# ==========================================
# 往回檢查最近幾場：排程漏跑（電腦關機）或某場被標 partial 時，下次執行自動補上
CAPTURE_LOOKBACK_GAMES = 5
# partial 場次最多擷取幾次就放棄（避免某來源永久沒資料時每天白打 ~20 個 request）；只計「定稿」後的擷取
CAPTURE_MAX_TRIES = 3
# 定稿門檻：比賽隔天美東 13:00（nc.now_east，含夏令）。NBA 賽後最多約 12 小時才把數據補齊，
# 最晚的西岸場約美東 01:00 結束 → +12h ≈ 13:00。早於此時擷取的單場標 final=False，下次一定重抓，
# 避免把「各來源都有值但還沒更新完」的半成品鎖死（partial 只抓得到「某來源整個空」的情況）。
# 正式排程在台北 03:00（≈ 美東 13:00 夏令／14:00 冬令），一次即可定稿。
FINAL_AFTER_HOURS = 24 + 13


def is_final_capture(game_date, now_east=None):
    """game_date 'YYYY-MM-DD'；now_east 預設為現在的美東時間（nc.now_east）"""
    now_east = now_east or nc_now_east()
    return now_east >= datetime.strptime(game_date, "%Y-%m-%d") + timedelta(hours=FINAL_AFTER_HOURS)


def capture_recent_games(db, season, season_type_api, season_type_label, normalized_active):
    """以賽程（teamgamelog，只列已完賽場次）找出缺漏、未定稿或不完整的單場，逐場擷取。
    場次日期取自賽程本身，不用執行當天日期——排程在台北 14:00（美東凌晨）執行，
    當天日期永遠是比賽隔天，用它查單場會落空。
    同時以最新賽程重建比賽索引 wolves_games_index（前端日期選單用），並增量更新 bundle（前端 Splits/總覽用）。
    回傳 False 表示本次沒擷取成功（名單／賽程抓不到或有場次無資料），--games-only 據此回報失敗。"""
    if not normalized_active:
        # 名單抓失敗時 pid_to_name_keyed 不過濾 → 會把全聯盟球員寫進單場與 bundle
        print("（現役名單為空，本次不擷取單場）")
        return False
    game_log = fetch_team_game_log(season, season_type_api)
    if not game_log:
        print("（賽程為空或抓取失敗，本次不擷取單場）")
        return False
    type_key = type_key_of(season_type_api)
    index_id = f"{season}_{type_key}"
    db.collection("wolves_games_index").document(index_id).set({
        "season": season, "seasonType": season_type_label,
        "games": [{"date": d, "matchup": m, "wl": w, "gameId": gid} for d, _api, m, w, gid in game_log],
    })

    todo = []
    for d, api_date, m, w, gid in game_log[-CAPTURE_LOOKBACK_GAMES:]:
        snap = db.collection("wolves_player_games").document(d).get(
            field_paths=["partial", "final", "captureTries"])
        if not snap.exists:
            todo.append((d, api_date, m, w, gid, 0, "缺漏"))
            continue
        prev = snap.to_dict() or {}
        # 舊文件（回補產生、無 final 欄）一律視為已定稿
        if not prev.get("final", True):
            todo.append((d, api_date, m, w, gid, 0, "上次未定稿"))
            continue
        tries = prev.get("captureTries", 1)
        if prev.get("partial") and tries < CAPTURE_MAX_TRIES:
            todo.append((d, api_date, m, w, gid, tries, f"上次不完整，第 {tries + 1} 次"))
    if not todo:
        print(f"（最近 {min(len(game_log), CAPTURE_LOOKBACK_GAMES)} 場皆已擷取，比賽索引已更新）")

    ok = True
    wrote_any = False
    for d, api_date, m, w, gid, tries, why in todo:
        print(f"--- 擷取單場 {d} {m} {w} [{gid}]（{why}）---")
        g = fetch_single_game(season, season_type_api, api_date, gid, normalized_active, casefold=True)
        player, team, partial = g["player"], g["team"], g["partial"]
        if not player and not team:
            print(f"[FAILED] {d} 單場無資料，下次再試")
            ok = False
            continue
        final = is_final_capture(d)
        player_doc, team_doc = game_docs(d, season_type_label, m, w, g, extra={
            "partial": partial, "final": final, "captureTries": tries + 1 if final else 0})
        db.collection("wolves_player_games").document(d).set(player_doc)
        db.collection("wolves_team_games").document(d).set(team_doc)
        upsert_game(db, index_id, season, season_type_label, d, m, w, team, player,
                    opp_stats=g["opp_team"], opp_abbr=g["opp_abbr"], box=g["box"])
        flag = ("未定稿（距比賽未滿 12 小時），下次重抓" if not final else "完整" if not partial else
                "⚠️ 部分來源缺漏，下次重抓" if tries + 1 < CAPTURE_MAX_TRIES else "⚠️ 部分來源缺漏，已達重試上限")
        print(f"✅ 單場已寫入 wolves_*_games/{d}（灰狼 {len(player)} 人、對手 {g['opp_abbr']} {len(g['opp_players'])} 人，{flag}）")
        wrote_any = True

    # 單場題材：有新寫入的場次才重算（全部場次重算「之後被超越」註記，只寫有變動的；0 個 NBA request）。
    # 失敗不影響抓取結果，下次有新場次會再算；也可手動 python scripts/build_insights.py
    if wrote_any:
        try:
            build_insights.run(db)
        except Exception as e:
            print(f"⚠️ 單場題材計算失敗（不影響抓取）：{e}")
        # 出賽與缺陣名單（單場頁「缺陣」、總覽「出賽狀況」）：由 box 重算整份，0 request；手動 build_availability.py
        try:
            build_availability.run(db, season, type_key)
        except Exception as e:
            print(f"⚠️ 出賽名單計算失敗（不影響抓取）：{e}")

    # 單場 Playtype：每日快照相減（0 request）。單場重抓是 .set() 整份覆寫會洗掉 playtype，
    # 所以每次擷取後都重算（內容相同不寫）；主排程與 --games-only 都經過這裡
    try:
        write_game_playtypes(db, season, type_key)
    except Exception as e:
        print(f"⚠️ 單場 Playtype 計算失敗（不影響抓取）：{e}")

    capture_recent_shots(db, season, season_type_api, season_type_label, game_log[-CAPTURE_LOOKBACK_GAMES:])

    # 賽後 Blueprint（NBA Inside the Game 單場報告）：最近幾場還沒存、報告照理已出的才抓（每場 1 request）。
    # 附加賽不抓；失敗不影響抓取結果，下次排程再補
    if type_key != "playin":
        try:
            capture_blueprints(db, [(d, gid) for d, _api, _m, _w, gid in game_log[-BLUEPRINT_LOOKBACK:]])
        except Exception as e:
            print(f"⚠️ Blueprint 擷取失敗（不影響抓取）：{e}")
    return ok


def capture_recent_shots(db, season, season_type_api, season_type_label, recent_games):
    """投籃點每日增量：最近幾場中「已定稿、但全隊投籃文件 gameDates 還沒有」的場次，每場 1 個 request 併入。
    每週 fetch_shotchart.py 仍整季重抓（對帳、更新受助攻比例），這裡只負責讓賽後隔天就有點位。"""
    type_key = type_key_of(season_type_api)
    snap = db.collection("wolves_shotcharts").document(f"TEAM_{season}_{type_key}").get(field_paths=["gameDates"])
    have = set((snap.to_dict() or {}).get("gameDates") or []) if snap.exists else set()
    todo = [(d, gid) for d, _api, _m, _w, gid in recent_games if d not in have and is_final_capture(d)]
    if not todo:
        print("（最近場次的投籃點皆已併入）")
        return
    for d, gid in todo:
        print(f"--- 併入投籃點 {d} [{gid}] ---")
        capture_game_shots(db, season, season_type_api, season_type_label, d, gid)


def capture_all(db, season_type_api, season_type_label, normalized_active):
    """單場擷取：主賽別＋（主賽別已切成季後賽、但灰狼附加賽剛打完還沒定稿時）附加賽。全部成功才回 True"""
    ok = capture_recent_games(db, SEASON, season_type_api, season_type_label, normalized_active)
    if season_type_api != season_type("playin")[0] and pending_playin():
        print("=== 灰狼附加賽剛打完，另外擷取附加賽單場 ===")
        ok = capture_recent_games(db, SEASON, *season_type("playin"), normalized_active) and ok
    return ok


# ==========================================
# 主程式
# ==========================================
# ==========================================
# Inside the Game（2026-12-19 起；抓取與整理在 nba_common.ITG_*）
# ==========================================
def build_itg(season, season_type_api, name_of, roster_ids):
    """抓 ITG（當季 10 個 request）並整理 → (itg 原始表, 球員類別, 球員名次, 全隊類別, 全隊名次, 30 隊表)。
    抓失敗只印警告、回空的（不擋其他資料寫入）；被 NBA 擋（NBABlockedError）照常往上丟"""
    try:
        itg = fetch_itg(season, season_type_api)
        p_cats, p_ranks = itg_player_cats(itg, name_of, roster_ids)
        t_cats, t_ranks, tables = itg_team_cats(itg)
    except NBABlockedError:
        raise
    except Exception as e:
        print(f"⚠️ Inside the Game 抓取／整理失敗（其他資料照常寫入）：{type(e).__name__}: {e}")
        return {}, {}, {"_n": {}}, {}, {}, {}
    missing = [k for k, v in itg.items() if v is None]
    if missing:
        print(f"⚠️ Inside the Game 沒抓到：{'、'.join(missing)}（快照不寫這幾類，ITG 文件沿用舊的那一塊）")
    return itg, p_cats, p_ranks, t_cats, t_ranks, tables


def merge_player_ranks(player_ranks, p_ranks):
    """把 ITG 球員名次併進球員快照的 ranks（{類別: {名字: {欄位: 名次}}, "_n": {類別: {欄位: 人數}}}）"""
    for cat, v in p_ranks.items():
        if cat != "_n":
            player_ranks[cat] = v
    if p_ranks.get("_n"):
        player_ranks.setdefault("_n", {}).update(p_ranks["_n"])
    return player_ranks


def latest_doc_id(db, collection, today_str):
    """今天的文件在就回今天，否則回最近一份既存文件的 id（沒有回 None）"""
    if db.collection(collection).document(today_str).get().exists:
        return today_str
    prev = find_latest_existing(db, collection, today_str)
    return prev["_doc_id"] if prev else None


def run_itg_only(dry_run):
    """--itg-only：只抓 Inside the Game（10＋1 個 request：ITG＋名冊），寫 ITG 文件，
    並把球員三類、全隊四類與名次以 update 補進最新一份每日快照（今天的不在就補最近那份，會印出是哪一份）。
    名字對照用那份快照的 base（0 request）。--dry-run 只印摘要、寫本地檔，不寫 Firestore"""
    season_type_api, season_type_label = get_season_type()
    if season_type_api is None or type_key_of(season_type_api) not in SNAPSHOT_TYPE_KEYS:
        print("目前不是例行賽／季後賽（休賽期或附加賽），Inside the Game 不抓。")
        return
    today = get_today_str()
    db = init_firebase()   # dry-run 也要讀（名字對照、最新快照是哪份），只是不寫
    if not db:
        print("❌ Firebase 初始化失敗")
        sys.exit(1)
    pid_doc = latest_doc_id(db, "wolves_player_stats", today)
    team_doc = latest_doc_id(db, "wolves_team_stats", today)
    base = ((db.collection("wolves_player_stats").document(pid_doc).get().to_dict() or {}).get("base") or {}) if pid_doc else {}
    name_of = {str(v["playerId"]): n for n, v in base.items() if isinstance(v, dict) and v.get("playerId")}
    roster_ids = {str(p["id"]) for p in fetch_roster_with_ids(SEASON)}
    print(f"=== 只抓 Inside the Game（{season_type_label}；名字對照取自 {pid_doc or '（沒有快照）'}，{len(name_of)} 人）===")
    itg, p_cats, p_ranks, t_cats, t_ranks, tables = build_itg(SEASON, season_type_api, name_of, roster_ids)
    for cat in ITG_PLAYER_KEYS:
        print(f"   球員 {cat}：灰狼 {len(p_cats.get(cat) or {})} 人／合格 {max((p_ranks.get('_n', {}).get(cat) or {'': 0}).values())} 人")
    for cat in ITG_TEAM_KEYS:
        print(f"   全隊 {cat}：{'有' if cat in t_cats else '沒有'}（{len(tables.get(cat) or {})} 隊）")
    if dry_run:
        doc = write_itg_doc(None, SEASON, season_type_api, season_type_label, itg, tables, today)
        local_dir = os.environ.get("WOLVES_LOCAL_DIR") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_local")
        os.makedirs(local_dir, exist_ok=True)
        path = os.path.join(local_dir, "itg_dry_run.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"player": p_cats, "playerRanks": p_ranks, "team": t_cats, "teamRanks": t_ranks,
                       "itgDoc": doc if isinstance(doc, dict) else None}, f, ensure_ascii=False, indent=1)
        print(f"🔍 dry-run：未寫入 Firestore；內容已寫到 {path}")
        return
    write_itg_doc(db, SEASON, season_type_api, season_type_label, itg, tables, today)
    if pid_doc and p_cats:
        upd = {cat: p_cats[cat] for cat in ITG_PLAYER_KEYS if cat in p_cats}
        upd.update({f"ranks.{cat}": p_ranks[cat] for cat in upd})
        upd.update({f"ranks._n.{cat}": p_ranks["_n"][cat] for cat in p_cats if cat in p_ranks.get("_n", {})})
        db.collection("wolves_player_stats").document(pid_doc).update(upd)
        print(f"✅ 球員 {', '.join(c for c in ITG_PLAYER_KEYS if c in p_cats)} 已補進 wolves_player_stats/{pid_doc}"
              + ("" if pid_doc == today else f"（⚠️ 今天的快照不存在，補在最近一份 {pid_doc}）"))
    if team_doc and t_cats:
        upd = {cat: t_cats[cat] for cat in ITG_TEAM_KEYS if cat in t_cats}
        upd.update({f"ranks.{cat}": t_ranks[cat] for cat in upd if cat in t_ranks})
        db.collection("wolves_team_stats").document(team_doc).update(upd)
        print(f"✅ 全隊 {', '.join(c for c in ITG_TEAM_KEYS if c in t_cats)} 已補進 wolves_team_stats/{team_doc}"
              + ("" if team_doc == today else f"（⚠️ 今天的快照不存在，補在最近一份 {team_doc}）"))


def main():
    parser = argparse.ArgumentParser(description="Wolves Tracker 每日數據抓取")
    parser.add_argument("--force-type", choices=["regular", "playoffs"],
                        help="繞過休賽期，強制指定賽別（一次性補期末完整快照用）")
    parser.add_argument("--date", help="強制快照 doc id 日期 YYYY-MM-DD（配合 --force-type）")
    parser.add_argument("--games-only", action="store_true",
                        help="只擷取缺漏單場（約 28 requests），不抓累積快照；watchdog.py 下午補抓昨晚那場用")
    parser.add_argument("--itg-only", action="store_true",
                        help="只抓 Inside the Game（約 11 requests），寫 ITG 文件並補進最新一份每日快照（不重抓其他類別）")
    parser.add_argument("--dry-run", action="store_true", help="搭配 --itg-only：只印摘要、寫本地檔，不寫 Firestore")
    args = parser.parse_args()
    if args.games_only and args.force_type:
        parser.error("--games-only 不能和 --force-type 併用")
    if args.itg_only and (args.games_only or args.force_type):
        parser.error("--itg-only 不能和 --games-only／--force-type 併用")
    if args.dry_run and not args.itg_only:
        parser.error("--dry-run 目前只支援搭配 --itg-only")
    if args.itg_only:
        enable_block_guard()
        run_itg_only(args.dry_run)
        return

    force = bool(args.force_type)
    global STATUS_MODE
    STATUS_MODE = None if force else ("games" if args.games_only else "full")
    enable_block_guard()
    if force:
        season_type_api, season_type_label = season_type(args.force_type)
        today = args.date or get_today_str()
        print(f"=== 強制模式：補寫 {season_type_label} 期末完整快照 doc={today} ===")
    else:
        season_type_api, season_type_label = get_season_type()
        if season_type_api is None:
            print("目前為休賽期，不需要抓取數據，結束執行。")
            return
        today = get_today_str()

    playin_only = not force and season_type_api == season_type("playin")[0]
    if args.games_only or playin_only:
        # --games-only：下午先抓暫定版（未過定稿門檻 final=False），隔天 03:00 主排程照定稿規則重抓
        # 附加賽期間的主排程：附加賽沒有累積快照，只擷取單場＋更新賽前預覽
        print(f"=== 只擷取單場（{season_type_label}）===")
        roster_full = fetch_roster_with_ids(SEASON)
        normalized_active = [p["name"].strip().lower() for p in roster_full]
        db = init_firebase()
        ok = bool(db) and capture_all(db, season_type_api, season_type_label, normalized_active)
        if db and playin_only and not args.games_only:
            # 預覽對照表用例行賽數據（附加賽沒有整季數據）；2 個 request＋賽程檔（已快取）
            try:
                rs = season_type("regular")[0]
                build_preview.build(db, SEASON, fetch_base_box(SEASON, rs, "Team", team_id=0),
                                    fetch_team_advanced(SEASON, rs, team_id=0), today)
            except Exception as e:
                print(f"⚠️ 賽前預覽更新失敗（不影響抓取）：{e}")
        write_status("games" if args.games_only else "full", ok, "" if ok else "單場擷取未成功")
        if not ok:
            sys.exit(1)
        return

    if not force:
        print(f"=== 開始抓取灰狼隊數據（{season_type_label}）===")

    # 1. 抓取球隊資料
    # 類別在 nba_common.TEAM_SNAPSHOT_CATEGORIES（與歷史回補共用）；以 TeamID=0 一次拿全聯盟 30 隊（請求數不變），
    # 拆出灰狼那份與聯盟名次（split_league）
    league_synergy = {}   # 30 隊 Playtype（對戰頁 build_matchup 用，不寫進快照）
    team_synergy = fetch_synergy_data(SEASON, season_type_api, "T", league_out=league_synergy)
    league = fetch_team_snapshot(SEASON, season_type_api, team_id=0)
    team_cats, team_ranks = {}, {}
    for cat, team_map in league.items():
        team_cats[cat], team_ranks[cat] = split_league(team_map)
    # base／advanced 的 30 隊原始資料留著給賽前預覽（build_preview 的聯盟表，0 額外 request）
    league_base, league_advanced = league["base"], league["advanced"]
    team_base = team_cats["base"]
    # 組合：二人／三人／五人全部組合（組合頁用，另寫一份文件）；快照的 lineups 仍只取五人前 10 組（總覽用，形狀不變）
    lineup_groups = {k: fetch_lineup_rows(SEASON, season_type_api, k) for k in LINEUP_GROUPS}
    team_lineups = top_lineups(lineup_groups.get(5))

    final_team_data = {
        "date": today,
        "type": "官方數據",
        "seasonType": season_type_label,
        "timestamp": int(datetime.now().timestamp() * 1000),
        "stats": team_synergy,      # Array
        **team_cats,                # 各類別 Dict（TEAM_SNAPSHOT_CATEGORIES；base 為 PerMode=PerGame 每場平均）
        "lineups": team_lineups,    # Array
        # 聯盟名次 {類別: {欄位: 名次}}，方向見 nba_common.RANK_LOWER_BETTER／RANK_SKIP
        # 每類另記參與排名的隊數 _n（開季初 Clutch 可能只有 28 隊有資料）
        "ranks": team_ranks,
        # 聯盟平均 {類別: {欄位: 值, _n}}：目前只有對手分區命中（防守熱圖的比較基準），由同一份 30 隊資料算，0 額外 request
        "leagueAvg": {"defense": opp_zone_league_avg(league["defense"])},
    }

    # 2. 先抓取目前的現役球員名單，用來過濾已經離隊的球員
    roster_full = fetch_roster_with_ids(SEASON)
    # 以 PlayerID 過濾，不比名字：名冊 API 與數據 API 的名字寫法可能不同
    # （2025-26 名冊 "Terrence Shannon Jr." vs 數據 "Terrence Shannon Jr"，比名字會整個人消失）。
    # 輸出 key 一律用數據 API 的寫法（pid_to_name_keyed 取 playerName）
    roster_ids = {str(p["id"]) for p in roster_full}
    # 小寫名字清單只留給單場擷取當後備（box score 抓不到時）
    normalized_active = [p["name"].strip().lower() for p in roster_full]

    # 3. 抓取球員資料（類別在 nba_common.PLAYER_SNAPSHOT_CATEGORIES；全聯盟後以現役名單 PlayerID 過濾）
    player_synergy = fetch_synergy_data(SEASON, season_type_api, "P")
    # 全聯盟原始資料先留著（球員聯盟名次要用），存檔前才用名冊過濾。
    # 最近防守者、防守 box 2026-11-13 起抓全聯盟（team_id=0，支數不變）：球員聯盟名次要全聯盟才排得出來
    player_team = {}   # {PlayerID: TEAM_ID}（不寫進文件，名次對各隊場數用）
    raw = fetch_player_snapshot(SEASON, season_type_api, team_id=0, base_kw={"team_of": player_team})
    base_raw = raw["base"]
    player_cats = {cat: pid_to_name_keyed(m, keep_ids=roster_ids) for cat, m in raw.items() if cat != "onoff"}
    player_base = player_cats["base"]
    # On/Off（在場/不在場效率）：endpoint 的球員名為 'Last, First'，改以 PlayerID 取名。
    # 優先用 base 的寫法（與其他類別 key 一致，前端 current.onoff[球員名] 直接查），沒有才退回名冊
    id2name = {str(p["id"]): p["name"] for p in roster_full}
    id2name.update({pid: v["playerName"].strip() for pid, v in base_raw.items()
                    if pid in id2name and (v.get("playerName") or "").strip()})
    # 球員聯盟名次（2026-11-13 起，0 額外 request；規則 nba_common.PLAYER_RANK_RULES）。算失敗不影響其他資料寫入
    try:
        team_gp = {(str(TEAM_ID) if k == "MIN" else k): v.get("GP") for k, v in league_base.items()}
        player_ranks = player_league_ranks(
            {cat: raw[cat] for cat in ("tracking", "shooting", "defense", "advanced", "scoring")},
            base_raw, player_team, team_gp, roster_ids)
        print(f"🏅 球員聯盟名次：合格 {player_ranks['_rules']['n_qualified']} 人，"
              f"灰狼合格 {sum(1 for m in player_ranks['_meta'].values() if m['qualified'])}／{len(player_ranks['_meta'])} 人")
    except Exception as e:
        print(f"⚠️ 球員聯盟名次計算失敗（其他資料照常寫入）：{type(e).__name__}: {e}")
        player_ranks = {}
    player_cats["onoff"] = {id2name[pid]: v for pid, v in raw["onoff"].items() if pid in id2name}

    # Inside the Game（2026-12-19 起，10 個 request）：球員三類＋全隊四類與名次進快照；擋拆組合等另寫 ITG 文件（下面）
    # 名字對照用全聯盟 base 的 playerName（和其他類別的 key 一致）
    itg, itg_p, itg_pr, itg_t, itg_tr, itg_tables = build_itg(
        SEASON, season_type_api, {pid: (v.get("playerName") or "").strip() for pid, v in base_raw.items()}, roster_ids)
    player_cats.update(itg_p)
    merge_player_ranks(player_ranks, itg_pr)
    final_team_data.update(itg_t)
    team_ranks.update(itg_tr)   # final_team_data["ranks"] 就是這個 dict

    # 將 Synergy 資料轉換以球員名稱為 key 的 dict（同樣以 PlayerID 過濾）
    player_stats_map = {}
    for item in player_synergy:
        pid = str(item.pop("playerId", ""))
        ident = item.pop("playerName").strip()
        if roster_ids and pid not in roster_ids:
            continue
        player_stats_map.setdefault(ident, []).append(item)

    final_player_data = {
        "date": today,
        "type": "官方數據",
        "seasonType": season_type_label,
        "timestamp": int(datetime.now().timestamp() * 1000),
        "stats": player_stats_map,    # Dict of Arrays
        **player_cats,                # 各類別 Dict of Dicts（PLAYER_SNAPSHOT_CATEGORIES，以球員名為 key）
        "ranks": pack_rank_ref(player_ranks),   # 球員聯盟名次（2026-11-13 起，結構見 nba_common.player_league_ranks）
    }

    print("=== 資料整理完成，準備寫入 Firebase ===")

    # 防止 API 抓取失敗導致洗掉資料庫：Synergy 與 base 都空才視為被擋。
    # 開季初 NBA 尚未釋出 Synergy（回傳 0 筆、非錯誤），此時其他類別與單場照常寫入
    if not team_synergy and not player_synergy:
        if not team_base and not player_base:
            print("❌ 警告：Synergy 與 base 皆無資料，可能遭到 NBA API 阻擋，本次終止寫入。")
            # 非 0 結束碼讓排程「上次執行結果」與 watchdog 看得出被擋（舊版 return 結束碼為 0）
            if not force:
                write_status("full", False, "Synergy 與 base 皆無資料，疑似被 NBA 擋")
            sys.exit(2)
        print("⚠️ Synergy 無資料（開季初 NBA 尚未釋出？），其他類別與單場照常寫入。")

    db = init_firebase()
    if db:
        # 強制模式（補期末快照）一律寫入，不做 dedup、不擷取單場
        # Dedup：若與最近一筆既存資料完全相同，跳過寫入（節省 Firestore 用量 & 避免 UI 出現多日相同點）
        skip_team, prev_team = (False, None) if force else should_skip_write(db, 'wolves_team_stats', today, final_team_data)
        if skip_team:
            print(f"⏭️  球隊數據與 {prev_team} 完全相同，跳過寫入 {today}")
        else:
            db.collection('wolves_team_stats').document(today).set(final_team_data)
            print(f"✅ 球隊數據已寫入 Document: {today}（前一筆：{prev_team or '無'}）")

        skip_player, prev_player = (False, None) if force else should_skip_write(db, 'wolves_player_stats', today, final_player_data)
        if skip_player:
            print(f"⏭️  球員數據與 {prev_player} 完全相同，跳過寫入 {today}")
        else:
            db.collection('wolves_player_stats').document(today).set(final_player_data)
            print(f"✅ 球員數據已寫入 Document: {today}（前一筆：{prev_player or '無'}）")

        # 組合頁文件（強制補期末快照時也寫，等於該季的期末組合）；失敗不影響抓取結果
        try:
            write_lineups(db, SEASON, season_type_api, season_type_label, lineup_groups, today,
                          team_base.get("GP"))
        except Exception as e:
            print(f"⚠️ 組合文件更新失敗（不影響抓取）：{e}")

        # Inside the Game 文件（擋拆組合、30 隊全隊表、區域聯防、持球分數）；失敗不影響抓取結果
        try:
            write_itg_doc(db, SEASON, season_type_api, season_type_label, itg, itg_tables, today)
        except Exception as e:
            print(f"⚠️ Inside the Game 文件更新失敗（不影響抓取）：{e}")

        # 對戰頁：30 隊本季檔案＋全聯盟球員場均（用上面已抓的資料；賽程檔和下面的賽前預覽共用快取）；失敗不影響抓取結果
        try:
            build_matchup.build(db, SEASON, season_type_api, league, league_synergy, base_raw, player_team, today)
        except Exception as e:
            print(f"⚠️ 對戰頁文件更新失敗（不影響抓取）：{type(e).__name__}: {e}")

        # G2：每次都對賽程補抓缺漏單場（無缺漏時只花 1 個 request 讀賽程）
        # 強制模式為補期末整季快照，不擷取單場（該場已由 backfill_games 回補）
        if not force:
            games_ok = capture_all(db, season_type_api, season_type_label, normalized_active)
            # 賽前預覽：賽程檔 1 個 request（cdn.nba.com）＋上面已抓的 30 隊資料；失敗不影響抓取結果
            try:
                build_preview.build(db, SEASON, league_base, league_advanced, today)
            except Exception as e:
                print(f"⚠️ 賽前預覽更新失敗（不影響抓取）：{e}")
            write_status("full", True, "" if games_ok else "快照已寫入，但單場擷取未成功")

    # 本地測試模式：寫出為 json (一律寫出以供驗證)
    with open("local_test_data.json", "w", encoding="utf-8") as f:
        json.dump({
            "team": final_team_data,
            "player": final_player_data
        }, f, ensure_ascii=False, indent=2)
    print("📁 已更新 local_test_data.json")
    if not db:
        if not force:
            write_status("full", False, "Firebase 初始化失敗，未寫入")
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except NBABlockedError as e:
        # 開頭連續失敗就提前結束，不把剩下幾百個 request 打完；結束碼同「Synergy 與 base 皆無資料」
        print(f"❌ {e}，疑似遭到 NBA API 阻擋，提前結束（未寫入）。")
        if STATUS_MODE:
            write_status(STATUS_MODE, False, f"{e}，疑似被 NBA 擋（提前結束）")
        sys.exit(2)
