# -*- coding: utf-8 -*-
"""聯盟名次：全隊 league_ranks／split_league、球員 player_league_ranks（合格門檻、出手門檻、方向、並列）"""
import json
import unittest

import _common
import nba_common as nc


class LeagueRanks(unittest.TestCase):
    def test_direction_ties_skip_and_n(self):
        lower = next(f for f in sorted(nc.RANK_LOWER_BETTER) if not f.startswith("*"))
        skip = next(f for f in sorted(nc.RANK_SKIP) if not f.startswith("*"))
        teams = {
            "MIN": {"PTS": 110, lower: 10, skip: 5, "NAME": "x"},
            "1": {"PTS": 120, lower: 12, skip: 1},
            "2": {"PTS": 110, lower: 8, skip: 9},
            "3": {"PTS": 100, lower: 10},
        }
        mine, r = nc.split_league(teams)
        self.assertIs(mine, teams["MIN"])
        self.assertEqual(r["_n"], 4)
        self.assertEqual(r["PTS"], 2)          # 120 比較高 → 第 2；與另一隊 110 並列取最小名次
        self.assertEqual(r[lower], 2)          # 越低越好：8 比較低 → 第 2（與 10 並列）
        self.assertNotIn(skip, r)              # RANK_SKIP 不排
        self.assertNotIn("NAME", r)            # 非數值不排

    def test_opp_zone_league_avg(self):
        """防守熱圖基準：依出手加權、含灰狼；任一區沒有資料就整份不給（前端退回參考值）"""
        team = lambda fga, pct: {k: v for z in nc.OPP_ZONES for k, v in ((f"{z}_OPP_FGA", fga), (f"{z}_OPP_FG_PCT", pct))}
        r = nc.opp_zone_league_avg({"MIN": team(30, 60.0), "1": team(10, 70.0), "2": {"DREB": 1}})
        self.assertEqual(r["RA_OPP_FG_PCT"], 62.5)      # (30×60＋10×70)÷40，不是 65
        self.assertEqual(r["_n"], 2)
        self.assertEqual(len(r), 6)
        broken = {"MIN": {k: v for k, v in team(30, 60.0).items() if not k.startswith("C3")}}
        self.assertEqual(nc.opp_zone_league_avg(broken), {})
        self.assertEqual(nc.opp_zone_league_avg({}), {})

    def test_no_wolves_data(self):
        self.assertEqual(nc.league_ranks({"1": {"PTS": 1}}), {})


class PlayerLeagueRanks(unittest.TestCase):
    def setUp(self):
        # 球隊各打 10 場；灰狼 101 合格、102 出賽不足（6 場 < 70%）、103 上場不足（12 分 < 15）
        self.base = {
            "101": {"playerName": "Alpha One", "GP": 10, "MIN": 30, "PTS": 20, "FG_PCT": 50.0, "FGA": 10, "TOV": 2},
            "102": {"playerName": "Beta Two", "GP": 6, "MIN": 30, "PTS": 25, "FG_PCT": 60.0, "FGA": 12, "TOV": 1},
            "103": {"playerName": "Gamma Three", "GP": 10, "MIN": 12, "PTS": 5, "FG_PCT": 70.0, "FGA": 3, "TOV": 3},
            "201": {"playerName": "Other A", "GP": 10, "MIN": 35, "PTS": 30, "FG_PCT": 45.0, "FGA": 20, "TOV": 4},
            "202": {"playerName": "Other B", "GP": 9, "MIN": 25, "PTS": 20, "FG_PCT": 55.0, "FGA": 4, "TOV": 2},
        }
        self.team_of = {"101": nc.TEAM_ID, "102": nc.TEAM_ID, "103": nc.TEAM_ID, "201": 1, "202": 2}
        self.team_gp = {str(nc.TEAM_ID): 10, "1": 10, "2": 10}
        self.out = nc.player_league_ranks({}, self.base, self.team_of, self.team_gp, {"101", "102", "103"})

    def test_qualification(self):
        meta = self.out["_meta"]
        self.assertTrue(meta["Alpha One"]["qualified"])
        self.assertFalse(meta["Beta Two"]["qualified"])      # 出賽 < 70%
        self.assertFalse(meta["Gamma Three"]["qualified"])   # 每場 < 15 分鐘
        self.assertEqual(self.out["_rules"]["n_qualified"], 3)   # 101、201、202

    def test_ranks_among_qualified(self):
        r = self.out["base"]["Alpha One"]
        self.assertEqual(r["PTS"], 2)        # 30、20、20 → 並列第 2
        self.assertEqual(r["TOV"], 1)        # 失誤越少越好：2、4、2 → 並列第 1
        # 命中率出手門檻 FGA ≥ 5：202 只有 4 次不列入母體 → 50.0 vs 45.0 → 第 1
        self.assertEqual(r["FG_PCT"], 1)
        self.assertEqual(self.out["_n"]["base"]["FG_PCT"], 2)

    def test_unqualified_get_reference_rank_only(self):
        self.assertNotIn("Beta Two", self.out.get("base", {}))
        self.assertEqual(self.out["_ref"]["base"]["Beta Two"]["PTS"], 2)   # 若列入：25 → 第 2（30 之後）
        # 103 出手 3 次沒過命中率門檻 → 連參考名次都沒有
        self.assertNotIn("FG_PCT", self.out["_ref"]["base"].get("Gamma Three", {}))

    def test_packed_ref_is_lossless(self):
        ref = json.loads(json.dumps(self.out["_ref"]))
        packed = nc.pack_rank_ref(dict(self.out))
        self.assertIsInstance(packed["_ref"], str)
        self.assertEqual(json.loads(packed["_ref"]), ref)
        self.assertEqual(nc.pack_rank_ref(dict(packed)), packed)   # 重複呼叫不會再包一層
        self.assertEqual(nc.pack_rank_ref({}), {})                 # 名次計算失敗時是空的

    def test_front_end_reads_both_formats(self):
        """rankWhy 對舊快照（物件）與新快照（字串）要寫出同一句話"""
        js = """const out = [];
            for (const ranks of [%s, %s]) {
                w.RankCtx = { kind: 'player', name: 'Beta Two', ranks, vals: {}, date: 'x' };
                out.push(w.rankWhy('base', 'PTS'));
            }
            return out;""" % (json.dumps(self.out), json.dumps(nc.pack_rank_ref(dict(self.out))))
        old, new = _common.eval_js(js)
        self.assertEqual(old, new)
        self.assertIn("若列入約第 2", new)


if __name__ == "__main__":
    unittest.main()
