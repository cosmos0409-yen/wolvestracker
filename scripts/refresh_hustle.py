# -*- coding: utf-8 -*-
"""
Wolves Tracker - 拚搶數據賽後重查（每週執行，接在投籃熱圖後面，見 run_shotchart.bat）

NBA 會在賽後陸續修正拚搶數據（地板球、干擾投籃、卡位……），單場文件定稿後不會再抓，數字就停在舊的。
2026-12-23 查證：本季 30 場有 23 場至少一項被改過，全隊地板球逐場加總 111 次、NBA 現值 121 次
（11/29 一場就從 1 次改成 6 次，約 4 天後才改）。NBA 現在的單場加總與整季累計完全一致，重抓就補得回來。

這支腳本只更新既有單場文件裡的 HUSTLE_FIELDS（灰狼與對手的球隊、球員），其他欄位都不動——
尤其不碰 Tracking（NBA 事後把開季 4 場的切入次數改到不合理，見 doc/handover.md「待辦與可清理」）。
每場 2 個 NBA request（全聯盟球員、全聯盟球隊各一）。最後重建逐場 bundle 與單場題材（0 request）。

Usage:
    python refresh_hustle.py                       # 最近 14 天、本季所有賽別（每週排程用）
    python refresh_hustle.py --days 30             # 改重查天數
    python refresh_hustle.py --all                 # 本季全部場次
    python refresh_hustle.py --dates 2026-11-29    # 只查指定日期（逗號分隔）
    python refresh_hustle.py --dates … --dry-run   # 只列出差異，不寫入

結束碼：0 正常；1 有場次沒查成；2 疑似被 NBA 擋，提早收手
"""

import sys
import os
import argparse
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nba_common as nc
import build_bundles
import build_insights

DEFAULT_DAYS = 14


def pick_games(db, season, days=DEFAULT_DAYS, dates=None, everything=False, today=None):
    """要重查的場次 [(日期, 賽別鍵, 對戰)]，由舊到新。取自比賽索引（0 NBA request）；
    每個賽別都看，例行賽剛結束、季後賽開打那兩週才不會漏掉例行賽最後幾場"""
    today = today or nc.now_east()
    since = (today - timedelta(days=days)).strftime("%Y-%m-%d")
    out = []
    for type_key in nc.SEASON_TYPES:
        snap = db.collection("wolves_games_index").document(f"{season}_{type_key}").get()
        for g in ((snap.to_dict() or {}).get("games") or []) if snap.exists else []:
            d = g["date"]
            if (d in dates) if dates else (everything or d >= since):
                out.append((d, type_key, g.get("matchup", "")))
    return sorted(out)


def refresh_game(db, season, type_key, date, dry_run=False):
    """重查一場。回傳 (狀態, 訊息)：狀態 changed／same／skip／failed。球隊與球員兩份文件一起寫（不會只更新一半）"""
    tref = db.collection("wolves_team_games").document(date)
    pref = db.collection("wolves_player_games").document(date)
    tsnap, psnap = tref.get(), pref.get()
    if not tsnap.exists or not psnap.exists:
        return "skip", "沒有單場文件"
    team_doc, player_doc = tsnap.to_dict() or {}, psnap.to_dict() or {}
    if team_doc.get("final") is False or player_doc.get("final") is False:
        return "skip", "還沒定稿，交給每日排程"
    season_type_api, _ = nc.season_type(type_key)
    api_date = datetime.strptime(date, "%Y-%m-%d").strftime("%m/%d/%Y")
    players = nc.fetch_hustle(season, season_type_api, "Player", game_date=api_date)
    teams = nc.fetch_hustle(season, season_type_api, "Team", game_date=api_date, team_id=0)
    res = nc.merge_hustle(team_doc, player_doc, teams, players)
    if res["error"]:
        return "failed", res["error"]
    if not res["changes"]:
        return "same", "和 NBA 現值一致"
    if not dry_run:
        batch = db.batch()
        batch.update(tref, res["team_update"])
        batch.update(pref, res["player_update"])
        batch.commit()
    mine = "、".join(f"{k} {a:g}→{b:g}" for who, k, a, b in res["changes"] if who == "MIN")
    return "changed", f"改 {len(res['changes'])} 格（灰狼全隊：{mine or '不變'}）"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Wolves Tracker 拚搶數據賽後重查")
    ap.add_argument("--season", default=nc.get_current_season())
    ap.add_argument("--days", type=int, default=DEFAULT_DAYS, help=f"重查最近幾天的比賽（預設 {DEFAULT_DAYS}）")
    ap.add_argument("--dates", default="", help="只查指定日期（逗號分隔 YYYY-MM-DD）")
    ap.add_argument("--all", action="store_true", help="該季全部場次")
    ap.add_argument("--dry-run", action="store_true", help="只列出差異，不寫入")
    args = ap.parse_args(argv)

    print(f"=== 拚搶數據重查 {args.season}（{datetime.now():%Y-%m-%d %H:%M}{'，試跑不寫入' if args.dry_run else ''}）===")
    db = nc.init_firebase()
    if not db:
        print("❌ 需要 Firebase（找不到憑證），終止")
        return 1
    dates = {d.strip() for d in args.dates.split(",") if d.strip()}
    games = pick_games(db, args.season, args.days, dates, args.all)
    missing = sorted(dates - {g[0] for g in games})
    if missing:
        print(f"⚠️ 比賽索引裡沒有：{', '.join(missing)}")
    if not games:
        print("（沒有要重查的場次）")
        return 1 if missing else 0

    nc.enable_block_guard()
    count, failed, blocked = {}, [], False
    for date, type_key, matchup in games:
        try:
            status, msg = refresh_game(db, args.season, type_key, date, args.dry_run)
        except nc.NBABlockedError as e:
            print(f"❌ {date}：{e}，疑似被 NBA 擋，剩下的場次下次再查")
            blocked = True
            break
        count[status] = count.get(status, 0) + 1
        if status == "failed":
            failed.append(date)
        print(f"{ {'changed': '✅', 'same': '－', 'skip': '[SKIP]', 'failed': '[FAILED]'}[status] } {date} {matchup}：{msg}")
    print(f"=== 共 {len(games)} 場：{'會更新' if args.dry_run else '已更新'} {count.get('changed', 0)}、"
          f"一致 {count.get('same', 0)}、略過 {count.get('skip', 0)}、失敗 {len(failed)} ===")
    if failed:
        print(f"[FAILED] 之後重查：python scripts/refresh_hustle.py --season {args.season} --dates {','.join(failed)}")

    # 不管這次有沒有改到都重建：上次若寫完單場、重建前中斷，這次會自己補上（0 個 NBA request）
    if not args.dry_run:
        for type_key in sorted({g[1] for g in games}):
            build_bundles.build_one(db, f"{args.season}_{type_key}")
        build_insights.run(db)
    return 2 if blocked else 1 if failed or missing else 0


if __name__ == "__main__":
    sys.exit(main())
