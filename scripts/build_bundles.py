# -*- coding: utf-8 -*-
"""
Wolves Tracker - 逐場資料打包

把某季某賽別的所有單場濃縮成 bundle doc（每場統一為 {date,matchup,wl,stats} 形狀；
球隊另有 opp/oppAbbr（2026-10 起）、球隊與球員有進階 box 的場次另帶 adv（2026-10-29 起，總覽區間效率用））：
    wolves_games_bundle/{season}_{type}              球隊逐場（stats=球隊當場數據）
    wolves_pgames_bundle/{season}_{type}_{playerId}  逐球員逐場（stats=該員當場數據）

球員拆成「每人一份」是因為整季 15 人一份會超過 Firestore 單 doc 1 MiB 上限。
前端 Splits 分頁只需讀 1 份 bundle（球隊）或該球員 1 份，即可用 GameAgg 在瀏覽器算
任意期間（每月/勝敗/自訂區間/趨勢），避免一次讀 90+ 份文件（long-polling 會卡死）。

Usage:
    python build_bundles.py --season 2025-26 --type regular
    python build_bundles.py --all        # 依索引現有的所有 season_type 全部打包
"""

import sys
import os
import argparse
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nba_common as nc

MiB = 1024 * 1024


def build_one(db, index_id):
    """依 wolves_games_index/{index_id} 的日期，打包 team 與 player 兩份 bundle。"""
    idx = db.collection("wolves_games_index").document(index_id).get()
    if not idx.exists:
        print(f"❌ 無索引 {index_id}，略過")
        return
    idata = idx.to_dict()
    season = idata.get("season")
    season_type_label = idata.get("seasonType")
    dates = [g["date"] for g in idata.get("games", [])]
    print(f"\n=== 打包 {index_id}（{len(dates)} 場）===")

    import json
    ts = int(datetime.now().timestamp() * 1000)

    # 球隊 bundle（單一 doc）
    team_games = []
    # 逐球員彙整：{playerId: {playerName, games: [...]}}
    per_player = {}
    for d in dates:
        tg = db.collection("wolves_team_games").document(d).get()
        m = w = ""
        oncourt, padv = {}, {}
        if tg.exists:
            t = tg.to_dict()
            oncourt = nc.box_oncourt_totals(t.get("box"))
            padv = nc.box_player_adv(t.get("box"))
            m, w = t.get("matchup", ""), t.get("wl", "")
            team_games.append(_team_entry(d, m, w, t.get("stats", {}), t.get("opp"), t.get("oppAbbr", ""),
                                          nc.box_team_adv(t.get("box"))))
        pg = db.collection("wolves_player_games").document(d).get()
        if pg.exists:
            p = pg.to_dict()
            m, w = p.get("matchup", m), p.get("wl", w)
            for name, pdata in (p.get("players") or {}).items():
                pid = str(pdata.get("playerId", ""))
                if not pid:
                    continue
                rec = per_player.setdefault(pid, {"playerName": name, "games": []})
                rec["playerName"] = name
                rec["games"].append(_player_entry(d, m, w, pdata, oncourt.get(pid), padv.get(pid)))

    team_doc = {"season": season, "seasonType": season_type_label, "type": "逐場打包",
                "count": len(team_games), "timestamp": ts, "games": team_games}
    t_size = len(json.dumps(team_doc, ensure_ascii=False).encode("utf-8"))
    db.collection("wolves_games_bundle").document(index_id).set(team_doc)
    print(f"   ✅ team bundle ~{t_size/1024:.0f} KB → wolves_games_bundle/{index_id}")

    max_p = 0
    for pid, rec in per_player.items():
        pdoc = {"season": season, "seasonType": season_type_label, "type": "逐場打包",
                "playerId": int(pid), "playerName": rec["playerName"],
                "count": len(rec["games"]), "timestamp": ts, "games": rec["games"]}
        size = len(json.dumps(pdoc, ensure_ascii=False).encode("utf-8"))
        max_p = max(max_p, size)
        if size > 0.95 * MiB:
            print(f"   ⚠️ {rec['playerName']} bundle 逼近 1 MiB（{size/MiB:.2f}）")
        db.collection("wolves_pgames_bundle").document(f"{index_id}_{pid}").set(pdoc)
    print(f"   ✅ 逐球員 {len(per_player)} 份（最大 ~{max_p/1024:.0f} KB）→ wolves_pgames_bundle/{index_id}_*")


def _upsert_entry(games, entry):
    """依 date 取代或加入一場，回傳由舊到新排序的新 list"""
    out = [g for g in games if g.get("date") != entry["date"]]
    out.append(entry)
    out.sort(key=lambda g: g.get("date", ""))
    return out


def _team_entry(date, matchup, wl, stats, opp=None, opp_abbr="", adv=None):
    """球隊 bundle 的一場；有對手數據（2026-10 起擷取的場次）才帶 opp/oppAbbr，有進階 box（2026-10-29 起）才帶 adv
    （nba_common.box_team_adv），舊場次維持原形狀"""
    e = {"date": date, "matchup": matchup, "wl": wl, "stats": stats}
    if opp:
        e["opp"], e["oppAbbr"] = opp, opp_abbr
    if adv:
        e["adv"] = adv
    return e


def _player_entry(date, matchup, wl, pdata, oncourt=None, adv=None):
    """球員 bundle 的一場：stats＝單場數據＋在場得失分／回合（box_oncourt_totals）；有進階 box 才帶 adv（box_player_adv）"""
    e = {"date": date, "matchup": matchup, "wl": wl, "stats": {**pdata, **(oncourt or {})}}
    if adv:
        e["adv"] = adv
    return e


def upsert_game(db, index_id, season, season_type_label, date, matchup, wl, team_stats, players,
                opp_stats=None, opp_abbr="", box=None):
    """增量更新：把單場併入既有 bundle（每日 fetch_data.py 用；同日重抓會取代舊的那場）。
    只讀寫這場有關的 doc（球隊 1 份 + 當場出賽球員各 1 份），不像 build_one 重讀整季。
    players：球員名為 key 的 dict（同 wolves_player_games.players），值須含 playerId。
    box：本場 box score（有進階欄位時把在場得失分／回合數併進球員逐場，見 nba_common.box_oncourt_totals；
         並在球隊與球員那場帶 adv，見 box_team_adv／box_player_adv）。"""
    import json
    ts = int(datetime.now().timestamp() * 1000)
    base = {"season": season, "seasonType": season_type_label, "type": "逐場打包", "timestamp": ts}

    if team_stats:
        ref = db.collection("wolves_games_bundle").document(index_id)
        snap = ref.get()
        games = _upsert_entry((snap.to_dict() or {}).get("games", []) if snap.exists else [],
                              _team_entry(date, matchup, wl, team_stats, opp_stats, opp_abbr, nc.box_team_adv(box)))
        ref.set({**base, "count": len(games), "games": games})

    oncourt = nc.box_oncourt_totals(box)
    padv = nc.box_player_adv(box)
    n = 0
    for name, pdata in (players or {}).items():
        pid = str(pdata.get("playerId", ""))
        if not pid:
            continue
        ref = db.collection("wolves_pgames_bundle").document(f"{index_id}_{pid}")
        snap = ref.get()
        games = _upsert_entry((snap.to_dict() or {}).get("games", []) if snap.exists else [],
                              _player_entry(date, matchup, wl, pdata, oncourt.get(pid), padv.get(pid)))
        pdoc = {**base, "playerId": int(pid), "playerName": name, "count": len(games), "games": games}
        if len(json.dumps(pdoc, ensure_ascii=False).encode("utf-8")) > 0.95 * MiB:
            print(f"   ⚠️ {name} bundle 逼近 1 MiB")
        ref.set(pdoc)
        n += 1
    print(f"   ✅ bundle 增量更新 {index_id} @ {date}（球隊 {'1' if team_stats else '0'} 份、球員 {n} 份）")


def main():
    parser = argparse.ArgumentParser(description="Wolves Tracker 逐場打包")
    parser.add_argument("--season", help="例：2025-26")
    parser.add_argument("--type", choices=list(nc.SEASON_TYPES))
    parser.add_argument("--all", action="store_true", help="依索引現有的所有 season_type 全部打包")
    args = parser.parse_args()

    db = nc.init_firebase()
    if not db:
        print("❌ 無法連線 Firebase")
        sys.exit(1)

    if args.all:
        # 同集合還有 {season}_preview（賽前預覽）、{season}_{type}_lineups 等非索引文件，只處理 {season}_{賽別鍵}
        import re
        type_re = "|".join(nc.SEASON_TYPES)
        # 先把文件 ID 全部讀完再逐季打包：邊讀邊打包會讓同一個查詢開太久而逾時（2026-12-24 實例：跑到最後一季中斷）
        ids = [ref.id for ref in db.collection("wolves_games_index").list_documents()]
        for index_id in ids:
            if re.fullmatch(rf"\d{{4}}-\d{{2}}_({type_re})", index_id):
                build_one(db, index_id)
    elif args.season and args.type:
        build_one(db, f"{args.season}_{args.type}")
    else:
        parser.error("需指定 --season 與 --type，或用 --all")


if __name__ == "__main__":
    main()
