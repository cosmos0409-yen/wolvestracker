# -*- coding: utf-8 -*-
"""
Wolves Tracker - 對戰頁用的兩份文件（2026-12-24 起），都放既有的 wolves_games_index（已有安全規則與索引豁免）

{season}_teams   30 隊本季檔案（每天覆寫，約 60 KB）：對戰頁「本季雙方對照」、首頁與單隊頁的本季戰績
    teams  {三碼: {v: {欄位: 值}, r: {欄位: 聯盟名次}, pt: {off|def: {playType: [每回合得分, 名次, 占比%]}}}}
           欄位見 TEAM_FIELDS；名次方向與快照的 ranks 同規則（nba_common.RANK_LOWER_BETTER）
    statsAsOf  數據截至日
{season}_pavg    全聯盟球員例行賽場均（約 50 KB）：對戰頁「雙方主力」的 +/−（和自己整季平均的差）
    players {PlayerID: {n: 姓名, t: 三碼, gp, m, p, r, a}}
    當季每天覆寫，t 也是「目前在哪一隊」的依據（列對手現役主力用）；已結束賽季用 --season 補一次就不再變

只處理例行賽：季後賽期間保留例行賽最後一版（季後賽場數少、對照意義不大，球員平均也以例行賽為準）。

Usage:
    python build_matchup.py --season 2024-25 [--dry-run]   # 只補該季的球員場均（1 個 request）
每日由 fetch_data.py 呼叫 build()，傳入已抓好的全聯盟資料與賽程（0 個額外 request）。
"""

import sys
import os
import argparse
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nba_common as nc

COL = "wolves_games_index"
TEAMS = 30
ZONES = nc.OPP_ZONES
# (快照類別, 欄位)；欄位名在不同類別之間不可重複（全部攤平放在 v／r）
TEAM_FIELDS = (
    [("base", f) for f in ("W", "L", "STL")]
    + [("advanced", f) for f in ("OFF_RATING", "DEF_RATING", "OREB_PCT", "DREB_PCT", "TM_TOV_PCT")]
    + [("shooting", f"{z}_{k}") for z in ZONES for k in ("FGA", "FG_PCT")]
    + [("defense", f"{z}_OPP_FG_PCT") for z in ZONES]
)
SIDES = {"offensive": "off", "defensive": "def"}


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def tri_map(sched):
    """賽程 → {TEAM_ID: 三碼}"""
    return {g[s]["id"]: g[s]["tri"] for g in sched or [] for s in ("home", "away") if g[s]["id"] and g[s]["tri"]}


def compose_teams(season, league, synergy, id2tri, as_of):
    """league：fetch_team_snapshot(team_id=0) 的結果；synergy：fetch_synergy_data(league_out=…) 收集的全隊列"""
    tri_of = lambda k: "MIN" if str(k) in ("MIN", str(nc.TEAM_ID)) else id2tri.get(int(k)) if str(k).isdigit() else None
    teams = {}
    for cat, f in TEAM_FIELDS:
        vals = {tri_of(k): d.get(f) for k, d in (league.get(cat) or {}).items() if _num(d.get(f))}
        vals.pop(None, None)
        ranks = nc.rank_all(vals, lower=nc._rank_rule_match(f, nc.RANK_LOWER_BETTER))
        for t, v in vals.items():
            row = teams.setdefault(t, {"v": {}, "r": {}, "pt": {"off": {}, "def": {}}})
            row["v"][f], row["r"][f] = v, ranks[t]
    for (side, ptype), rows in (synergy or {}).items():
        ppp = {tri_of(r["teamId"]): r["ppp"] for r in rows}
        ppp.pop(None, None)
        ranks = nc.rank_all(ppp, lower=(side == "defensive"))
        for r in rows:
            t = tri_of(r["teamId"])
            if t in teams:
                # 名次用 NBA 給的百分位換算（同前端 ptRank），同分時才會和 Playtype 頁一致；沒有百分位才用自己排的
                pct = r.get("pct")
                rank = 1 + round((1 - pct) * (TEAMS - 1)) if _num(pct) else ranks[t]
                teams[t]["pt"][SIDES[side]][ptype] = [round(r["ppp"], 3), rank, r["freq"]]
    return {"season": season, "statsAsOf": as_of, "teamsN": len(teams), "teams": teams,
            "updatedAt": int(datetime.now().timestamp() * 1000)}


def compose_players(season, base_raw, player_team, id2tri, as_of):
    """base_raw：全聯盟 fetch_base_box（例行賽場均）；player_team：{PlayerID: TEAM_ID}"""
    players = {}
    for pid, d in base_raw.items():
        if not _num(d.get("GP")) or not d["GP"] or not _num(d.get("MIN")):
            continue
        players[str(pid)] = {"n": (d.get("playerName") or "").strip(), "t": id2tri.get(player_team.get(pid), ""),
                             "gp": d["GP"], "m": d["MIN"], "p": d.get("PTS"), "r": d.get("REB"), "a": d.get("AST")}
    return {"season": season, "statsAsOf": as_of, "players": players, "updatedAt": int(datetime.now().timestamp() * 1000)}


def build(db, season, season_type_api, league, synergy, base_raw, player_team, as_of, sched=None, dry_run=False):
    """每日更新兩份文件。季後賽不更新；資料不齊（隊數或人數太少）的那份保留舊版。回傳 (teams 文件, pavg 文件)"""
    if season_type_api != nc.season_type("regular")[0]:
        print("（對戰頁文件：不是例行賽，保留例行賽最後一版）")
        return None, None
    sched = sched if sched is not None else nc.fetch_league_schedule()
    id2tri = tri_map(sched)
    if len(id2tri) < TEAMS:
        print("⚠️ 對戰頁文件：賽程檔抓不到、無法對照隊名，本次不更新")
        return None, None
    teams = compose_teams(season, league, synergy, id2tri, as_of)
    pavg = compose_players(season, base_raw, player_team, id2tri, as_of)
    for doc, suffix, n, need in ((teams, "teams", len(teams["teams"]), TEAMS), (pavg, "pavg", len(pavg["players"]), 100)):
        if n < need:
            print(f"⚠️ 對戰頁文件 {season}_{suffix}：只有 {n} 筆，不更新")
        elif dry_run or db is None:
            print(f"[dry-run] {season}_{suffix}：{n} 筆")
        else:
            db.collection(COL).document(f"{season}_{suffix}").set(doc)
            print(f"✅ 對戰頁文件已寫入 {COL}/{season}_{suffix}（{n} 筆）")
    return teams, pavg


def main():
    ap = argparse.ArgumentParser(description="補已結束賽季的全聯盟球員例行賽場均（wolves_games_index/{season}_pavg）")
    ap.add_argument("--season", required=True, help="例：2024-25")
    ap.add_argument("--dry-run", action="store_true", help="只印摘要，不寫入")
    args = ap.parse_args()
    if args.season == nc.get_current_season():
        ap.error("當季由每日抓取更新，這裡只補已結束的賽季")
    team_of = {}
    base = nc.fetch_base_box(args.season, nc.season_type("regular")[0], "Player", team_id=0, with_team_abbr=True, team_of=team_of)
    id2tri = {team_of[pid]: d["teamAbbr"] for pid, d in base.items() if d.get("teamAbbr")}
    doc = compose_players(args.season, base, team_of, id2tri, "final")
    n = len(doc["players"])
    if n < 300:
        print(f"❌ {args.season} 只抓到 {n} 人，不寫入")
        sys.exit(1)
    if args.dry_run:
        print(f"[dry-run] {args.season}_pavg：{n} 人")
        return
    db = nc.init_firebase()
    if db is None:
        sys.exit(1)
    db.collection(COL).document(f"{args.season}_pavg").set(doc)
    print(f"✅ {COL}/{args.season}_pavg 已寫入（{n} 人）")


if __name__ == "__main__":
    main()
