# -*- coding: utf-8 -*-
"""拚搶數據賽後重查（refresh_hustle.py）：只改拚搶欄位、異常回應不採用、試跑不寫入、選場次"""
import copy
import io
import unittest
from contextlib import redirect_stdout
from datetime import datetime
from unittest import mock

import _common  # noqa: F401  （把 scripts/ 加進 import 路徑）
import refresh_hustle as rh

nc = rh.nc
OPP = "1610612756"


def docs():
    team = {"final": True, "oppId": int(OPP), "playtype": {"x": 1}, "box": {"teams": []},
            "stats": {"PTS": 110, "DRIVES": 62, "CONTESTED_SHOTS": 68, "LOOSE_BALLS": 1},
            "opp": {"PTS": 100, "CONTESTED_SHOTS": 40, "LOOSE_BALLS": 5}}
    player = {"final": True, "players": {"Jaden McDaniels": {"playerId": 1630183, "PTS": 20, "LOOSE_BALLS": 0},
                                         "Rudy Gobert": {"playerId": 203497, "PTS": 8, "LOOSE_BALLS": 1}},
              "oppPlayers": {"Devin Booker": {"playerId": 1626164, "LOOSE_BALLS": 2}}}
    return team, player


TEAMS = {"MIN": {"CONTESTED_SHOTS": 66, "LOOSE_BALLS": 6, "BOX_OUTS": 9}, OPP: {"CONTESTED_SHOTS": 40, "LOOSE_BALLS": 4}}
PLAYERS = {"1630183": {"playerName": "Jaden McDaniels", "LOOSE_BALLS": 3}, "1626164": {"playerName": "Devin Booker", "LOOSE_BALLS": 2}}


class Snap:
    def __init__(self, d):
        self.d, self.exists = d, d is not None

    def to_dict(self):
        return copy.deepcopy(self.d)


class FakeDb:
    def __init__(self, store):
        self.store, self.writes = store, []

    def collection(self, name):
        db = self

        class Ref:
            def __init__(self, doc_id):
                self.path = f"{name}/{doc_id}"

            def get(self):
                return Snap(db.store.get(self.path))
        return type("Col", (), {"document": staticmethod(Ref)})

    def batch(self):
        db, pending = self, []
        return type("Batch", (), {"update": staticmethod(lambda ref, v: pending.append((ref.path, v))),
                                  "commit": staticmethod(lambda: db.writes.extend(pending))})


class Merge(unittest.TestCase):
    def test_only_hustle_fields_change(self):
        team, player = docs()
        r = nc.merge_hustle(team, player, TEAMS, PLAYERS)
        self.assertEqual(r["error"], "")
        self.assertEqual(r["team_update"]["stats"], {"PTS": 110, "DRIVES": 62, "CONTESTED_SHOTS": 66, "LOOSE_BALLS": 6})
        self.assertEqual(r["team_update"]["opp"]["LOOSE_BALLS"], 4)
        self.assertEqual(set(r["team_update"]), {"stats", "opp"})          # playtype、box 不碰
        self.assertEqual(r["player_update"]["players"]["Jaden McDaniels"], {"playerId": 1630183, "PTS": 20, "LOOSE_BALLS": 3})
        self.assertEqual(r["player_update"]["players"]["Rudy Gobert"]["LOOSE_BALLS"], 1)   # NBA 沒回的維持原值
        self.assertIn(("MIN", "LOOSE_BALLS", 1, 6), r["changes"])
        self.assertEqual((team, player), docs())                           # 不改動傳進來的文件

    def test_bad_responses_are_rejected(self):
        team, player = docs()
        zero = {**TEAMS, "MIN": {"CONTESTED_SHOTS": 0, "LOOSE_BALLS": 0}}
        for teams, players in ((TEAMS, {}), ({OPP: TEAMS[OPP]}, PLAYERS), ({"MIN": TEAMS["MIN"]}, PLAYERS), (zero, PLAYERS)):
            r = nc.merge_hustle(team, player, teams, players)
            self.assertTrue(r["error"])
            self.assertEqual((r["changes"], r["team_update"], r["player_update"]), ([], {}, {}))


class Script(unittest.TestCase):
    def setUp(self):
        team, player = docs()
        self.db = FakeDb({
            "wolves_games_index/2026-27_regular": {"games": [{"date": "2026-04-01"}, {"date": "2026-04-11"}]},
            "wolves_games_index/2026-27_playoffs": {"games": [{"date": "2026-04-18"}]},
            "wolves_team_games/2026-04-11": team, "wolves_player_games/2026-04-11": player})

    def run_main(self, *argv, teams=TEAMS):
        fetch = lambda _s, _t, who, **_k: teams if who == "Team" else PLAYERS
        with mock.patch.object(nc, "init_firebase", lambda: self.db), mock.patch.object(nc, "fetch_hustle", fetch), \
                mock.patch.object(nc, "enable_block_guard"), mock.patch.object(rh.build_bundles, "build_one") as bundle, \
                mock.patch.object(rh.build_insights, "run") as insights, redirect_stdout(io.StringIO()):
            code = rh.main(["--season", "2026-27", *argv])
        return code, bundle, insights

    def test_picks_recent_games_of_every_type(self):
        got = rh.pick_games(self.db, "2026-27", today=datetime(2026, 4, 20))
        self.assertEqual([g[:2] for g in got], [("2026-04-11", "regular"), ("2026-04-18", "playoffs")])

    def test_writes_both_docs_and_rebuilds(self):
        code, bundle, insights = self.run_main("--dates", "2026-04-11")
        self.assertEqual(code, 0)
        self.assertEqual([p for p, _ in self.db.writes], ["wolves_team_games/2026-04-11", "wolves_player_games/2026-04-11"])
        bundle.assert_called_once_with(self.db, "2026-27_regular")
        insights.assert_called_once()

    def test_dry_run_writes_nothing(self):
        code, bundle, insights = self.run_main("--dates", "2026-04-11", "--dry-run")
        self.assertEqual((code, self.db.writes), (0, []))
        bundle.assert_not_called()
        insights.assert_not_called()

    def test_failed_game_is_reported_and_not_written(self):
        code, _b, _i = self.run_main("--dates", "2026-04-11", teams={})
        self.assertEqual((code, self.db.writes), (1, []))

    def test_unfinal_game_is_left_to_daily_job(self):
        self.db.store["wolves_team_games/2026-04-11"]["final"] = False
        code, _b, _i = self.run_main("--dates", "2026-04-11")
        self.assertEqual((code, self.db.writes), (0, []))


if __name__ == "__main__":
    unittest.main()
