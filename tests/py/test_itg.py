# -*- coding: utf-8 -*-
"""Inside the Game（nba_common.ITG_*）：欄位裁切、名字對照、名次方向、擋拆組合、ITG 文件（大小上限、沿用舊塊、相同略過）、
賽季／賽別閘門。欄位名照真實 API（見 doc/itg-research.md），0 個 request"""
import json
import unittest
from unittest import mock

import _common  # noqa: F401
import nba_common as nc


def player_rows(field, vals, extra=None):
    """[(PlayerID, 值), …] → 球員 API 的列"""
    return [{"PLAYERID": pid, "FIRSTNAME": f"F{pid}", "LASTNAME": f"L{pid}", field: v, **(extra or {})} for pid, v in vals]


class PlayerCats(unittest.TestCase):
    def test_names_keep_ids_and_ranks_use_whole_league(self):
        rows = player_rows("AVGGRAVITYSCORE", [(1, 5.0), (2, 9.0), (3, 7.0)], {"GAMESPLAYED": 20, "PTS": 30, "JERSEYNUM": "1"})
        cats, ranks = nc.itg_player_cats({"gravity": rows}, {"1": "Alpha One"}, keep_ids={"1", "3"})
        self.assertEqual(sorted(cats["gravity"]), ["Alpha One", "F3 L3"])     # 名字對照沒有 → 退回 ITG 的名＋姓
        self.assertEqual(cats["gravity"]["Alpha One"]["playerId"], 1)
        self.assertNotIn("PTS", cats["gravity"]["Alpha One"])                 # 只留 ITG_PLAYER_FIELDS
        self.assertNotIn("JERSEYNUM", cats["gravity"]["Alpha One"])
        self.assertEqual(ranks["gravity"]["Alpha One"]["AVGGRAVITYSCORE"], 3)  # 名次照全聯盟 3 人排（2 號不是灰狼也算）
        self.assertEqual(ranks["gravity"]["F3 L3"]["AVGGRAVITYSCORE"], 2)
        self.assertEqual(ranks["_n"]["gravity"]["AVGGRAVITYSCORE"], 3)

    def test_shot_difficulty_lower_xfg_ranks_first(self):
        rows = [{"PLAYERID": p, "AVGSHOTQUALITY": q, "FGPCTABOVEEXPECTED": e, "AVGROTATIONDEGREES": 0}
                for p, q, e in [(1, 0.40, 0.05), (2, 0.50, 0.10), (3, 0.45, -0.02)]]
        cats, ranks = nc.itg_player_cats({"shotq": rows}, key="pid")
        self.assertEqual(ranks["shotq"]["1"]["AVGSHOTQUALITY"], 1)      # 預期命中率最低＝出手最難 → 第 1
        self.assertEqual(ranks["shotq"]["2"]["FGPCTABOVEEXPECTED"], 1)  # 超出預期越高越前面
        self.assertNotIn("AVGROTATIONDEGREES", cats["shotq"]["1"])       # 全部是 0 的欄位不留
        self.assertNotIn("playerId", cats["shotq"]["1"])                  # pid 格式（歷史快照）不帶 playerId

    def test_leverage_ties_and_raw_precision(self):
        rows = player_rows("FULL", [(1, 0.4194572727), (2, 0.4194572727), (3, 0.1)])
        cats, ranks = nc.itg_player_cats({"leverage": rows}, key="pid")
        self.assertEqual(cats["leverage"]["1"]["FULL"], 0.4194572727)    # 原值不四捨五入
        self.assertEqual((ranks["leverage"]["1"]["FULL"], ranks["leverage"]["2"]["FULL"], ranks["leverage"]["3"]["FULL"]), (1, 1, 3))

    def test_missing_or_failed_category_is_absent(self):
        cats, ranks = nc.itg_player_cats({"gravity": None, "leverage": []})
        self.assertEqual(cats, {})
        self.assertEqual(ranks, {"_n": {}})


def bs_team(ab, tid, poss, pts, gp=10, bs=700, **acts):
    return {"TEAM_ID": tid, "TEAM_ABBREVIATION": ab, "TEAM_CITY": ab, "GP": gp, "TEAM_POSS": 1000, "POSS": poss, "PTS": pts,
            "BALL_SCREENS": bs, "PCT_SC_ROLL": 0.99, "PTS_RANK": 1, **acts}


class TeamCats(unittest.TestCase):
    def test_derived_rates_and_direction_by_side(self):
        rows = [bs_team("MIN", nc.TEAM_ID, 500, 600, SC_ROLL=350), bs_team("ATL", 1, 500, 550, SC_ROLL=100),
                bs_team("BOS", 2, 500, 650, SC_ROLL=200)]
        cats, ranks, tables = nc.itg_team_cats({"bs_team_off": rows, "bs_team_def": rows})
        m = cats["bs_off"]
        self.assertEqual(m["PTS_PER_POSS"], 1.2)
        self.assertEqual(m["BS_PG"], 70.0)
        self.assertEqual(m["PCT_POSS"], 0.5)
        self.assertEqual(m["PCT_SC_ROLL"], 0.5)          # 自己用次數 ÷ BALL_SCREENS 推，不用 API 的 PCT_
        self.assertNotIn("PTS_RANK", m)
        self.assertEqual(ranks["bs_off"]["PTS_PER_POSS"], 2)   # 進攻端每回合得分越高越好
        self.assertEqual(ranks["bs_def"]["PTS_PER_POSS"], 2)   # 防守端越低越好（550 最低 → ATL 第 1、MIN 第 2）
        self.assertEqual(ranks["bs_off"]["PCT_SC_ROLL"], 1)
        self.assertEqual(ranks["bs_off"]["_n"], 3)
        self.assertEqual(sorted(tables["bs_off"]), ["ATL", "BOS", "MIN"])

    def test_zone_turnover_direction(self):
        z = lambda ab, tov, ppp: {"TEAM_ID": 0, "TEAM_ABBREVIATION": ab, "TEAM_NAME": ab, "PCT_TOV_ZONE": tov,
                                  "PTS_PER_POSS_ZONE": ppp, "PCT_POSS_ZONE": 0.02, "GP_RANK": 1}
        rows = [z("MIN", 0.10, 0.9), z("ATL", 0.05, 1.0), z("BOS", 0.15, 0.8)]
        cats, ranks, _ = nc.itg_team_cats({"zone_off": rows, "zone_def": rows})
        self.assertEqual(ranks["zone_off"]["PCT_TOV_ZONE"], 2)      # 進攻端失誤越少越好
        self.assertEqual(ranks["zone_def"]["PCT_TOV_ZONE"], 2)      # 防守端逼出失誤越多越好
        self.assertEqual(ranks["zone_off"]["PTS_PER_POSS_ZONE"], 2)
        self.assertEqual(ranks["zone_def"]["PTS_PER_POSS_ZONE"], 2)
        self.assertNotIn("GP_RANK", cats["zone_off"])
        self.assertNotIn("TEAM_ID", cats["zone_off"])

    def test_no_wolves_row_means_no_snapshot_category(self):
        cats, ranks, tables = nc.itg_team_cats({"bs_team_off": [bs_team("ATL", 1, 500, 550)]})
        self.assertNotIn("bs_off", cats)
        self.assertIn("bs_off", tables)


def pair(a, b, cov, n, side="off", **extra):
    ka, kb = nc.ITG_PAIR_IDS[side]
    return {f"{ka}_ID": a, f"{ka}_NAME": f"First{a} Last{a}", f"{kb}_ID": b, f"{kb}_NAME": f"Terrence Shannon Jr",
            "SC_DEF_COVERAGE": cov, "GP": 5, "POSS": n, "PTS": n, "BALL_SCREENS": n, "SC_POP": 0, "PCT_SC_ROLL": 0.3, **extra}


class Pairs(unittest.TestCase):
    def test_zero_rows_dropped_and_players_abbreviated(self):
        players = {}
        out = nc.itg_pairs([pair(1, 2, "All", 10), pair(1, 2, "Blitz", 0), pair(1, 2, "Drop", 30)], "off", players)
        self.assertEqual([r["cov"] for r in out], ["Drop", "All"])     # 0 次的策略列不存，依次數由多到少
        self.assertNotIn("SC_POP", out[0])                              # 值為 0 的欄不存（前端缺值當 0）
        self.assertNotIn("PCT_SC_ROLL", out[0])
        self.assertEqual(players, {"1": "F. Last1", "2": "T. Shannon Jr"})

    def test_defense_side_ids(self):
        out = nc.itg_pairs([pair(7, 8, "All", 12, side="def")], "def", {})
        self.assertEqual((out[0]["a"], out[0]["b"]), (7, 8))


class Handle(unittest.TestCase):
    def test_mine_top_date_and_video(self):
        rows = [{"GAME_ID": "1", "GAME_DATE": "10/21/2026", "TEAM_ID": nc.TEAM_ID, "TEAM_ABBREVIATION": "MIN",
                 "HOME_TEAM_ABBREVIATION": "MIA", "AWAY_TEAM_ABBREVIATION": "MIN", "PLAYER_NAME": "LaMelo Ball", "HANDLE_SCORE": 69.8,
                 "VIDEO_DATA": {"GUID": "g", "MED_URL": "m.mp4", "LARGE_URL": "l.mp4", "MED_THUMB": "t", "VTT": "v"}},
                {"GAME_ID": "2", "GAME_DATE": "11/2/2026", "TEAM_ID": 1, "TEAM_ABBREVIATION": "ATL",
                 "HOME_TEAM_ABBREVIATION": "ATL", "AWAY_TEAM_ABBREVIATION": "BOS", "PLAYER_NAME": "Other Guy", "HANDLE_SCORE": 80.7}]
        h = nc.itg_handle(rows)
        self.assertEqual((h["n"], h["games"]), (2, 2))
        self.assertEqual(len(h["mine"]), 1)
        m = h["mine"][0]
        self.assertEqual((m["date"], m["opp"], m["name"]), ("2026-10-21", "MIA", "L. Ball"))
        self.assertEqual(m["video"], {"guid": "g", "url": "m.mp4", "thumb": "t"})
        self.assertEqual(h["top"][0]["HANDLE_SCORE"], 80.7)
        self.assertEqual(h["top"][0]["date"], "2026-11-02")


class FakeRef:
    def __init__(self, store, k): self.store, self.k = store, k
    def get(self, **_kw):
        v = self.store.get(self.k)

        class S:
            exists = v is not None
            def to_dict(self): return json.loads(json.dumps(v)) if v is not None else None
        return S()
    def set(self, d): self.store[self.k] = json.loads(json.dumps(d)); self.store.setdefault("_sets", []).append(self.k)


class FakeDB:
    def __init__(self, store=None): self.store = store if store is not None else {}
    def collection(self, c):
        db = self

        class C:
            def document(self, d): return FakeRef(db.store, f"{c}/{d}")
        return C()


def full_itg():
    team = [bs_team("MIN", nc.TEAM_ID, 500, 600), bs_team("ATL", 1, 500, 550)]
    return {"bs_team_off": team, "bs_team_def": team, "zone_off": [], "zone_def": [],
            "bs_pairs_off": [pair(1, 2, "All", 10)], "bs_pairs_def": [pair(1, 2, "All", 9, side="def")], "handle": []}


class ItgDoc(unittest.TestCase):
    ID = "wolves_games_index/2026-27_regular_itg"

    def write(self, db, itg, as_of="2026-12-19"):
        _, _, tables = nc.itg_team_cats(itg)
        return nc.write_itg_doc(db, "2026-27", "Regular+Season", "例行賽", itg, tables, as_of)

    def test_trims_smallest_pairs_over_size_limit(self):
        itg = {"bs_pairs_off": [pair(1, 2, c, n) for c, n in [("All", 50), ("Drop", 40), ("Switch", 5)]], "bs_pairs_def": None}
        full = len(json.dumps(nc.itg_doc("2026-27", "例行賽", itg, {}, "x"), ensure_ascii=False).encode())
        limit = full - 10   # 只要砍一列就放得下
        with mock.patch.object(nc, "ITG_DOC_MAX_BYTES", limit):
            doc = nc.itg_doc("2026-27", "例行賽", itg, {}, "x")
        self.assertTrue(doc["trimmed"])
        kept = [r["BALL_SCREENS"] for r in doc["pairs"]["off"]]
        self.assertEqual(kept, [50, 40])          # 砍掉次數最少的那一列
        self.assertLessEqual(len(json.dumps(doc, ensure_ascii=False).encode()), limit)

    def test_failed_part_keeps_old_block_and_same_content_skips(self):
        db = FakeDB()
        self.assertTrue(self.write(db, full_itg()))
        first = db.store[self.ID]
        itg = full_itg()
        itg["bs_pairs_def"] = None          # 這支今天沒抓到
        itg["handle"] = None
        self.assertTrue(self.write(db, itg, as_of="2026-12-20"))
        self.assertEqual(db.store["_sets"], [self.ID, self.ID + "lite"], "內容相同（沒抓到的沿用舊塊）→ 不重寫")
        self.assertEqual(db.store[self.ID]["pairs"]["def"], first["pairs"]["def"])

    def test_lite_doc_only_small_blocks_and_self_heals(self):
        db = FakeDB()
        itg = {**full_itg(), "handle": [{"TEAM_ID": nc.TEAM_ID, "GAME_ID": "1", "HANDLE_SCORE": 70, "PLAYER_NAME": "A B"},
                                        {"TEAM_ID": 1, "GAME_ID": "2", "HANDLE_SCORE": 80, "PLAYER_NAME": "C D"}],
               "gravity": [{"PLAYERID": 9, "AVGGRAVITYSCORE": 3.0}]}
        self.write(db, itg)
        lite, full = db.store[self.ID + "lite"], db.store[self.ID]
        self.assertEqual(set(lite), {"season", "seasonType", "asOf", "updatedAt", "handle", "seasonVals", "shotqLeague"})
        self.assertEqual(lite["handle"], {"n": 2, "games": 2, "mine": full["handle"]["mine"]})   # 全聯盟前幾名不帶
        self.assertEqual(lite["seasonVals"], full["seasonVals"])
        del db.store[self.ID + "lite"]                       # 上次小文件沒寫成
        self.write(db, itg)                                  # 完整文件相同略過，小文件仍補上
        self.assertEqual(db.store["_sets"], [self.ID, self.ID + "lite", self.ID + "lite"])

    def test_all_failed_does_not_write(self):
        db = FakeDB()
        self.assertFalse(self.write(db, {k: None for k in nc.ITG_PARTS}))
        self.assertEqual(db.store, {})
        self.assertFalse(self.write(db, {}))   # 附加賽 fetch_itg 回 {}

    def test_dry_run_returns_doc(self):
        doc = self.write(None, full_itg())
        self.assertIsInstance(doc, dict)
        self.assertEqual(doc["bsTeam"]["off"]["MIN"]["PTS_PER_POSS"], 1.2)
        self.assertEqual(doc["players"], {"1": "F. Last1", "2": "T. Shannon Jr"})


class ShotqLeague(unittest.TestCase):
    def test_median_quantiles_and_two_point(self):
        rows = [{"PLAYERID": i, "AVGSHOTQUALITY": q, "FG2M": m, "FG2A": 10} for i, (q, m) in enumerate([(0.4, 4), (0.5, 5), (0.6, 6), (0.45, 3), (0.55, 7)])]
        lg = nc.itg_shotq_league(rows)
        self.assertEqual(lg["n"], 5)
        self.assertEqual(lg["AVGSHOTQUALITY"]["med"], 0.5)
        self.assertEqual(lg["AVGSHOTQUALITY"]["p10"], 0.4)
        self.assertEqual(lg["FG2PCT"]["med"], 0.5)
        self.assertIsNone(lg["FG3PCT"]["med"])          # 沒這欄 → None，不報錯
        self.assertIsNone(nc.itg_shotq_league(None))

    def test_doc_keeps_old_league_block_when_shotq_failed(self):
        db = FakeDB()
        itg = full_itg()
        itg["shotq"] = [{"PLAYERID": 1, "AVGSHOTQUALITY": 0.5}]
        ItgDoc.write(None, db, itg)
        first = db.store[ItgDoc.ID]["shotqLeague"]
        itg["shotq"] = None
        ItgDoc.write(None, db, itg, as_of="x")
        self.assertEqual(db.store[ItgDoc.ID]["shotqLeague"], first)


class FetchGates(unittest.TestCase):
    def test_playin_and_first_season(self):
        calls = []
        with mock.patch.object(nc, "fetch_itg_table", lambda part, s, st: calls.append(part) or []):
            self.assertEqual(nc.fetch_itg("2026-27", nc.season_type("playin")[0]), {})
            self.assertEqual(calls, [])
            out = nc.fetch_itg("2024-25", nc.season_type("regular")[0])
            self.assertEqual(sorted(out), sorted(p for p in nc.ITG_PARTS if p.startswith("bs_")))
            calls.clear()
            nc.fetch_itg("2026-27", nc.season_type("playoffs")[0])
            self.assertEqual(sorted(calls), sorted(nc.ITG_PARTS))

    def test_urls_never_carry_date_filters(self):
        """這幾支會默默忽略日期參數、照樣回整季：網址裡不可以出現任何日期／場次過濾"""
        urls = []
        with mock.patch.object(nc, "fetch_with_retry", lambda url, label: urls.append(url) or None):
            for p in nc.ITG_PARTS:
                nc.fetch_itg_table(p, "2026-27", "Regular+Season")
        self.assertEqual(len(urls), len(nc.ITG_PARTS))
        for u in urls:
            for bad in ("DateFrom", "DateTo", "GameID", "LastNGames", "OpponentTeamID"):
                self.assertNotIn(bad, u)
            self.assertNotIn("{tid}", u)
        self.assertTrue(any(f"TeamID={nc.TEAM_ID}" in u for u in urls))


def bp_player(pid, first, last, tm):
    return {"playerId": pid, "firstName": first, "lastName": last, "nameI": f"{first[0]}. {last}", "teamAbbreviation": tm}


def bp_report():
    """賽後報告的最小樣本（欄位名照 2026-12-16 LAL@MIN 的真實 __NEXT_DATA__）"""
    melo, luka = bp_player(1630163, "LaMelo", "Ball", "MIN"), bp_player(1629029, "Luka", "Doncic", "LAL")
    return {
        "game_header": {"gameCode": "20261216/LALMIN"},
        "shot_difficulty": {"shotDifficulty": [
            {"period": 1, "gameClockTime": "11:42", "shotClockTime": 11, "shotType": "2pt", "success": True, "featured": True,
             "shooter": luka, "defender": melo, "expFieldGoalPct": 0.494, "ngssEventId": 7, "x": 65, "y": 78,
             "attributes": {"contestDistance": 28.9, "contestHeight": 92.3, "shotVertical": 17.5, "shooterSpeed": 3.2,
                            "shotDistance": 11.1, "releaseTime": 0.9, "result": "MADE"}},
            {"period": 2, "gameClockTime": "3:10", "shotClockTime": None, "shotType": "3pt", "success": False,
             "shooter": melo, "defender": None, "expFieldGoalPct": 0.31, "x": -220, "y": 40, "attributes": {"shotDistance": 24.2}},
        ], "homeTeamSummary": "英文摘要不存"},
        "gravity_spotlight": {"homePlayerId": 1630245, "homeOverallGravity": 6.041, "homeOffBallPerimeter": 8.078,
                              "homeOnBallPerimeter": 6.707, "homeOffBallInterior": -1.09, "homeOnBallInterior": -16.04,
                              "homePlayerFirstName": "Ayo", "homePlayerLastName": "Dosunmu", "homeSummary": "x",
                              "homeGravityHeatMap": {"frames": {"total": 5532, "onBall": 1426}, "heatmaps": {"overall": {"grid": [[1]]}}}},
        "leverage_spotlight": {"homeLeverageSpotlight": {**bp_player(1626168, "Trey", "Lyles", "MIN"),
                                                         "leverage": {"overall": 0.3628, "turnovers": -0.153}, "summary": "x"}},
        "defensive_spotlight": {"awayDefensiveSpotlight": {"defPlayerId": 1629680, "defPlayerFIName": "M. Thybulle", "defTeamAbbreviation": "LAL",
                                                           "offPlayerId": 1630163, "offPlayerFIName": "L. Ball", "offTeamAbbreviation": "MIN",
                                                           "matchupTime": "4:52", "fieldGoalMakes": 2, "fieldGoalAttempts": 6,
                                                           "threePointMakes": 2, "threePointAttempts": 4, "assists": 4,
                                                           "playerPointsOffFieldGoals": 6, "teamPointsOffFieldGoals": 30,
                                                           "totalDefenseTime": "9:36", "summary": "x"}},
        "team_top_sets": {"homeTeam": {"clusters": [{"teamClusterId": 443}]}},
        "top_performers": {"topPerformers": [{"summary": "x"}]},
    }


class Blueprint(unittest.TestCase):
    def test_doc_keeps_numbers_only(self):
        doc = nc.blueprint_doc(bp_report(), "2026-12-16", "0022600380")
        self.assertEqual((doc["away"], doc["home"]), ("LAL", "MIN"))
        s0, s1 = doc["shots"]
        self.assertEqual(s0, {"p": 1, "gc": "11:42", "sc": 11, "t3": False, "m": True, "s": 1629029, "tm": "LAL", "d": 1630163,
                              "xfg": 0.494, "x": 65, "y": 78, "e": 7, "cd": 28.9, "ch": 92.3, "sv": 17.5, "spd": 3.2, "dist": 11.1, "rt": 0.9})
        self.assertTrue(s1["t3"]); self.assertFalse(s1["m"])
        self.assertNotIn("d", s1); self.assertNotIn("sc", s1)          # 沒有防守者、沒有進攻時間 → 不存
        self.assertEqual(doc["players"]["1630163"], {"n": "L. Ball", "tm": "MIN"})
        self.assertEqual(doc["players"]["1630245"]["n"], "A. Dosunmu")  # 引力聚焦的人也補進名單
        self.assertEqual(doc["gravity"]["home"]["frames"], 5532)
        self.assertEqual(doc["leverage"]["home"], {"pid": 1626168, "overall": 0.3628, "turnovers": -0.153})
        self.assertEqual(doc["defense"]["away"]["fga"], 6)
        text = json.dumps(doc, ensure_ascii=False)
        for k in ("summary", "Summary", "英文摘要", "heatmaps", "clusters", "topPerformers"):
            self.assertNotIn(k, text)                                     # 文字、heatmap、戰術群組、表現摘要都不存

    def test_ready_after_next_morning(self):
        self.assertFalse(nc.blueprint_ready("2026-12-16", now=nc.datetime(2026, 12, 17, 5, 59)))
        self.assertTrue(nc.blueprint_ready("2026-12-16", now=nc.datetime(2026, 12, 17, 6, 0)))

    def test_capture_skips_stored_and_not_ready(self):
        db = FakeDB({"wolves_blueprints/2026-12-14": {"gameId": "old"}})
        calls = []
        with mock.patch.object(nc, "fetch_blueprint", lambda gid: calls.append(gid) or (bp_report() if gid != "bad" else None)), \
             mock.patch.object(nc, "now_east", lambda: nc.datetime(2026, 12, 17, 12, 0)):
            n = nc.capture_blueprints(db, [("2026-12-14", "a"), ("2026-12-15", "bad"), ("2026-12-16", "c"), ("2026-12-17", "d")])
        self.assertEqual(calls, ["bad", "c"])        # 已存的不抓；12-17 的報告還沒出不抓
        self.assertEqual(n, 1)
        self.assertEqual(db.store["wolves_blueprints/2026-12-16"]["gameId"], "c")
        self.assertNotIn("wolves_blueprints/2026-12-15", db.store)   # 抓不到就不寫，下次再試

    def test_fetch_parses_next_data_and_rejects_missing_report(self):
        class R:
            def __init__(self, code, text): self.status_code, self.text = code, text
        page = lambda rep: f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps({"props": {"pageProps": {"report": rep}}})}</script>'
        with mock.patch.object(nc, "nba_get", lambda url, timeout=30: R(200, page(bp_report()))):
            self.assertEqual(len(nc.fetch_blueprint("x")["shot_difficulty"]["shotDifficulty"]), 2)
        with mock.patch.object(nc, "nba_get", lambda url, timeout=30: R(200, page({"game_header": {}}))):
            self.assertIsNone(nc.fetch_blueprint("x"))   # 報告還沒出
        with mock.patch.object(nc, "nba_get", lambda url, timeout=30: R(404, "")):
            self.assertIsNone(nc.fetch_blueprint("x"))


class SeasonVals(unittest.TestCase):
    def test_all_league_gravity_and_leverage_by_pid(self):
        itg = {"gravity": [{"PLAYERID": 1, "AVGGRAVITYSCORE": 3.41234}, {"PLAYERID": 2, "AVGGRAVITYSCORE": None}],
               "leverage": [{"PLAYERID": 1, "FULL": 0.105}, {"PLAYERID": 3, "FULL": -0.02}]}
        self.assertEqual(nc.itg_season_vals(itg), {"1": {"g": 3.4123, "l": 0.105}, "3": {"l": -0.02}})
        self.assertIsNone(nc.itg_season_vals({"gravity": None, "leverage": None}))
        self.assertIn("seasonVals", nc.ITG_DOC_CONTENT_KEYS)


if __name__ == "__main__":
    unittest.main()
