# -*- coding: utf-8 -*-
"""假資料跑抓取流程（0 個 NBA／Firestore request）。test_fetch_flow.py 以子程序呼叫：

    python tests/py/fake_nba.py <情境> <輸出 JSON>

把 nba_common 的 fetch_* 換成「依（函式名、參數）產生固定資料」的假函式、Firestore 換成記錄器，
跑 fetch_data.py／backfill_history.py 的 main()，輸出 {exit, calls（抓取呼叫）, writes（Firestore 寫入）, side（旁路呼叫）}。
參數只要被改到，假資料就跟著不同——重構時寫入內容不變＝行為不變。
所有本地輸出（local_test_data.json、backfill 驗證檔）一律寫在暫存資料夾，不碰專案目錄（2026-11-19 曾覆蓋掉真的驗證檔）。
情境：daily｜itg_fail（Inside the Game 有兩支沒抓到）｜games_only｜force｜playin_main｜pending｜hist_regular｜hist_playoffs｜
      hist_itg（2025-26 --only-itg）｜hist_itg_2425（2024-25 只有擋拆）"""
import atexit
import contextlib
import hashlib
import inspect
import io
import json
import os
import shutil
import sys
import tempfile

scenario, out_path = sys.argv[1], sys.argv[2]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
work = tempfile.mkdtemp(prefix="wolves_fake_")
atexit.register(lambda: (os.chdir(ROOT), shutil.rmtree(work, ignore_errors=True)))   # 先離開才刪得掉（Windows 不能刪目前所在的資料夾）
os.environ["WOLVES_LOCAL_DIR"] = work
os.chdir(work)
sys.path.insert(0, os.path.join(ROOT, "scripts"))

import nba_common as nc  # noqa: E402

CALLS, WRITES, SIDE = [], [], []
TEAMS = ["MIN", "1610612737", "1610612738"]
PLAYERS = {"101": "Alpha One", "102": "Beta Two Jr", "103": "Gamma Three", "201": "Other Guy", "202": "Another Guy"}
WOLVES = {"101", "102", "103"}


def h(*parts):
    return int(hashlib.md5(repr(parts).encode()).hexdigest()[:6], 16) % 1000 / 10


def bound(real, args, kw):
    b = inspect.signature(real).bind(*args, **kw)
    b.apply_defaults()
    return {k: v for k, v in b.arguments.items() if k not in ("team_of", "failed")}


def make_fake(name):
    real = getattr(nc, name)

    def fake(*args, **kw):
        a = bound(real, args, kw)
        CALLS.append([name, repr(sorted(a.items()))])
        pot = a.get("player_or_team")
        team_only = name in ("fetch_team_advanced", "fetch_opp_shot_locations", "fetch_team_matchup_defense")
        if name == "fetch_synergy_data":
            if pot == "P":
                return [{"playerId": int(p), "playerName": n, "PLAY_TYPE": "Iso", "PPP": h(name, p, repr(a))} for p, n in PLAYERS.items()]
            return [{"PLAY_TYPE": "Iso", "PPP": h(name, repr(a))}]
        if team_only or pot in ("Team", "T"):
            teams = TEAMS if a.get("team_id") == 0 else ["MIN"]
            return {t: {f"{name}_v": h(name, t, repr(a)), "GP": 10} for t in teams}
        ids = list(PLAYERS)
        if name == "fetch_matchup_defense" and a.get("team_id") not in (0, None):
            ids = [p for p in ids if p in WOLVES]
        out = {}
        for p in ids:
            out[p] = {"playerName": PLAYERS[p], f"{name}_v": h(name, p, repr(a)), "GP": 10, "MIN": 20}
            if name == "fetch_base_box" and a.get("with_team_abbr"):
                out[p]["teamAbbr"] = "MIN" if p in WOLVES else "ATL"
        if name == "fetch_base_box" and kw.get("team_of") is not None:
            for p in ids:
                kw["team_of"][p] = nc.TEAM_ID if p in WOLVES else 1610612737
        return out
    return fake


for n in ["fetch_synergy_data", "fetch_tracking_data", "fetch_shot_locations", "fetch_clutch", "fetch_matchup_defense",
          "fetch_team_matchup_defense", "fetch_hustle", "fetch_defense_box", "fetch_opp_shot_locations", "fetch_team_advanced",
          "fetch_player_advanced", "fetch_scoring", "fetch_base_box", "fetch_onoff"]:
    setattr(nc, n, make_fake(n))


def fake_lineup_rows(season, season_type_api, group_quantity=5):
    CALLS.append(["fetch_lineup_rows", repr((season, season_type_api, group_quantity))])
    return [{"players": f"G{group_quantity}-{i}", **{f[0]: h("lu", group_quantity, i, f[0]) for f in nc.LINEUP_FIELDS}} for i in range(12)]


ITG_TEAMS = {"MIN": nc.TEAM_ID, "ATL": 1610612737, "BOS": 1610612738}
ITG_FAIL = {"gravity", "bs_pairs_def"} if scenario == "itg_fail" else set()


def fake_itg_table(part, season, season_type_api):
    """Inside the Game 假回應：欄位名照真實 API（nba_common.ITG_*），數值依（part、參數）固定"""
    CALLS.append(["fetch_itg_table", repr((part, season, season_type_api))])
    if part in ITG_FAIL:
        return None
    v = lambda *k: h(part, season, season_type_api, *k)
    if part in nc.ITG_PLAYER_FIELDS:
        return [{"PLAYERID": int(p), "FIRSTNAME": n.split()[0], "LASTNAME": " ".join(n.split()[1:]), "JERSEYNUM": "1",
                 **{f: v(p, f) for f in nc.ITG_PLAYER_FIELDS[part]}, "AVGROTATIONDEGREES": 0, "PTS_RANK": 3}
                for p, n in PLAYERS.items()]
    if part == "handle":
        return [{"GAME_ID": f"00226000{i}", "GAME_DATE": f"10/2{i}/2026", "TEAM_ID": tid, "TEAM_ABBREVIATION": ab,
                 "HOME_TEAM_ABBREVIATION": ab, "AWAY_TEAM_ABBREVIATION": "ATL" if ab != "ATL" else "BOS",
                 "PLAYER_ID": 101 if ab == "MIN" else 201, "PLAYER_NAME": "Alpha One" if ab == "MIN" else "Other Guy",
                 "HANDLE_SCORE": 60 + v(i, ab) / 10, "DRIBBLES": 5, "DEFENDER_ON_GROUND": False,
                 "VIDEO_DATA": {"GUID": f"g{i}{ab}", "MED_URL": f"https://videos.nba.com/{i}{ab}.mp4", "MED_THUMB": "t.jpg", "VTT": "x"}}
                for i in range(3) for ab, tid in ITG_TEAMS.items()]
    if part.startswith("zone"):
        return [{"TEAM_ID": tid, "TEAM_ABBREVIATION": ab, "TEAM_NAME": ab, "GP": 10, "POSS": 900, "POSS_ZONE": int(v(ab, 1)),
                 "PCT_POSS_ZONE": v(ab, 2) / 1000, "PTS_PER_POSS_ZONE": 0.7 + v(ab, 3) / 1000, "PTS_PER_POSS_NO_ZONE": 0.8,
                 "FG_PCT_ZONE": v(ab, 4) / 100, "FG3_PCT_ZONE": 0.3, "PCT_TOV_ZONE": v(ab, 5) / 1000, "GP_RANK": 1}
                for ab, tid in ITG_TEAMS.items()]
    if part.startswith("bs_team"):
        return [{"TEAM_ID": tid, "TEAM_ABBREVIATION": ab, "TEAM_CITY": ab, "GP": 10, "TEAM_POSS": 1000, "POSS": 500 + int(v(ab)),
                 "PTS": 560 + int(v(ab, "p")), "BALL_SCREENS": 700, **{a: int(v(ab, a)) for a in nc.ITG_BS_ACTIONS},
                 "PCT_SC_ROLL": 0.5, "BALL_SCREENS_RANK": 2}
                for ab, tid in ITG_TEAMS.items()]
    if part.startswith("bs_pairs"):
        ka, kb = nc.ITG_PAIR_IDS[part[-3:]]
        rows = []
        for a, b in (("101", "103"), ("103", "101"), ("101", "102")):
            for cov, n in (("All", 40), ("Drop", 25), ("Switch", 15), ("Blitz", 0)):
                rows.append({f"{ka}_ID": int(a), f"{ka}_NAME": PLAYERS[a], f"{kb}_ID": int(b), f"{kb}_NAME": PLAYERS[b],
                             "TEAM_ID": nc.TEAM_ID, "SC_DEF_COVERAGE": cov, "GP": 8, "POSS": n, "PTS": n + 3, "BALL_SCREENS": n,
                             "SC_ROLL": n // 2, "SC_POP": 0, "PCT_SC_ROLL": 0.5, "BALL_SCREENS_RANK": 1})
        return rows
    raise AssertionError(part)


def fake_roster(season):
    CALLS.append(["fetch_roster_with_ids", repr(season)])
    ids = ["101", "102", "103"] if season != "2026-27" else ["101", "103", "201"]
    return [{"id": int(p), "name": PLAYERS[p]} for p in ids]


def fake_season_teams(pid, type_key="regular"):
    CALLS.append(["fetch_player_season_teams", repr((pid, type_key))])
    return {"2024-25": "ATL", "2025-26": "ATL"}


class Doc:
    def __init__(self, c, d): self.c, self.d = c, d
    def set(self, data, merge=False): WRITES.append([self.c, self.d, data])
    def get(self, *a, **k):
        class S:
            exists = False
            def to_dict(self): return None
        return S()


class DB:
    def collection(self, c):
        class C:
            def document(self, d): return Doc(c, d)
        return C()


def rec(label):
    def f(*args, **kw):
        SIDE.append([label, [x for x in args if not isinstance(x, DB)], sorted(kw)])
        return True
    return f


nc.fetch_lineup_rows = fake_lineup_rows
nc.fetch_roster_with_ids = fake_roster
nc.fetch_player_season_teams = fake_season_teams
nc.init_firebase = lambda: DB()
nc.write_lineups = rec("write_lineups")
nc.fetch_itg_table = fake_itg_table
_real_write_itg_doc = nc.write_itg_doc


def fake_write_itg_doc(db, season, season_type_api, season_type_label, itg, tables, as_of):
    """記錄呼叫（parts 與各塊筆數），並用 db=None 跑真的組文件流程（驗證不會出錯）"""
    doc = _real_write_itg_doc(None, season, season_type_api, season_type_label, itg, tables, as_of)
    SIDE.append(["write_itg_doc", [season, season_type_api, as_of, sorted(itg)],
                 {"pairs": {s: len((doc or {}).get("pairs", {}).get(s) or []) for s in ("off", "def")} if doc else None}])
    return True


nc.write_itg_doc = fake_write_itg_doc
nc.get_current_season = lambda: "2026-27"
nc.get_roster_season = lambda: "2026-27"
nc.get_today_str = lambda: "2026-11-19"
_ST = {"playin_main": ("PlayIn", "附加賽"), "pending": ("Playoffs", "季後賽")}.get(scenario, ("Regular+Season", "例行賽"))
nc.get_season_type = lambda *a, **k: _ST
nc.pending_playin = lambda *a, **k: scenario == "pending"
nc.fetch_league_schedule = lambda *a, **k: None
nc.enable_block_guard = lambda: None
nc.fingerprint_info = lambda: {}

code = None
with contextlib.redirect_stdout(io.StringIO()):
    try:
        if scenario.startswith("hist"):
            import backfill_history as m
            m.write_lineups = nc.write_lineups
            if scenario.startswith("hist_itg"):
                season = "2024-25" if scenario == "hist_itg_2425" else "2025-26"
                sys.argv = ["x", "--season", season, "--type", "regular", "--only-itg"]
            else:
                sys.argv = ["x", "--season", "2024-25", "--type", "regular" if scenario == "hist_regular" else "playoffs"]
            m.main()
        else:
            import build_preview
            build_preview.build = rec("build_preview.build")
            import build_matchup
            build_matchup.build = rec("build_matchup.build")
            import fetch_data as m
            m.should_skip_write = lambda db, c, t, d: (False, None)
            m.capture_recent_games = rec("capture_recent_games")
            m.write_status = rec("write_status")
            sys.argv = {"daily": ["x"], "itg_fail": ["x"], "games_only": ["x", "--games-only"], "playin_main": ["x"], "pending": ["x"],
                        "force": ["x", "--force-type", "playoffs", "--date", "2026-06-01"]}[scenario]
            m.main()
    except SystemExit as e:
        code = e.code


def scrub(o):
    if isinstance(o, dict):
        return {k: (0 if k in ("timestamp", "updatedAt") else scrub(v)) for k, v in o.items()}
    if isinstance(o, list):
        return [scrub(x) for x in o]
    return o


local_files = sorted(os.path.relpath(os.path.join(dp, f), work) for dp, _, fs in os.walk(work) for f in fs)
json.dump(scrub({"exit": code, "calls": CALLS, "writes": WRITES, "side": SIDE, "local_files": local_files}),
          open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1, sort_keys=True, default=repr)
