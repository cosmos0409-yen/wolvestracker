# -*- coding: utf-8 -*-
"""對戰頁用的兩份文件（build_matchup.py）：30 隊本季檔案、全聯盟球員場均（0 request）"""
import contextlib
import io
import os
import re
import unittest

from _common import ROOT
import nba_common as nc
import build_matchup as bm

REG = nc.season_type("regular")[0]
IDS = [nc.TEAM_ID] + [1610612700 + i for i in range(29)]
SCHED = [{"home": {"id": IDS[i], "tri": "MIN" if i == 0 else f"T{i:02d}"}, "away": {"id": IDS[i + 1], "tri": f"T{i + 1:02d}"}} for i in range(29)]
KEY = lambda i: "MIN" if i == 0 else str(IDS[i])


def league():
    out = {}
    for cat, f in bm.TEAM_FIELDS:
        for i in range(30):
            out.setdefault(cat, {}).setdefault(KEY(i), {"playerName": "x"})[f] = 100 + i
    return out


SYN = {("offensive", "Transition"): [{"teamId": IDS[i], "ppp": 1 + i / 100, "freq": 15.0} for i in range(30)],
       ("defensive", "Transition"): [{"teamId": IDS[i], "ppp": 1 + i / 100, "freq": 15.0} for i in range(30)]}
BASE = {str(i): {"playerName": f"Player {i}", "GP": 10, "MIN": 20.5, "PTS": 11.1, "REB": 4.0, "AST": 2.0} for i in range(150)}
TEAM_OF = {str(i): IDS[i % 30] for i in range(150)}


class DB:
    def __init__(self): self.w = {}
    def collection(self, c): self.c = c; return self
    def document(self, d): self.d = d; return self
    def set(self, doc): self.w[f"{self.c}/{self.d}"] = doc


def build(db, **kw):
    a = dict(season_type_api=REG, league=league(), synergy=SYN, base_raw=BASE, player_team=TEAM_OF, sched=SCHED)
    a.update(kw)
    with contextlib.redirect_stdout(io.StringIO()):
        return bm.build(db, "2026-27", a["season_type_api"], a["league"], a["synergy"], a["base_raw"], a["player_team"], "2026-12-23", sched=a["sched"])


class Teams(unittest.TestCase):
    def test_writes_both_docs_with_rank_direction(self):
        db = DB()
        build(db)
        self.assertEqual(sorted(db.w), ["wolves_games_index/2026-27_pavg", "wolves_games_index/2026-27_teams"])
        t = db.w["wolves_games_index/2026-27_teams"]["teams"]
        self.assertEqual(len(t), 30)
        # MIN 的值全部最小：越高越好的排第 30、越低越好的排第 1
        self.assertEqual((t["MIN"]["r"]["OFF_RATING"], t["MIN"]["r"]["DEF_RATING"], t["MIN"]["r"]["RA_OPP_FG_PCT"], t["MIN"]["r"]["TM_TOV_PCT"]), (30, 1, 1, 1))
        self.assertEqual(t["MIN"]["pt"], {"off": {"Transition": [1.0, 30, 15.0]}, "def": {"Transition": [1.0, 1, 15.0]}})

    def test_ranks_match_daily_snapshot_rule(self):
        """名次規則要和每日快照（league_ranks）一致，否則總覽和對戰頁會顯示不同名次"""
        L = league()
        mine = bm.compose_teams("2026-27", L, SYN, bm.tri_map(SCHED), "x")["teams"]["MIN"]["r"]
        for cat, f in bm.TEAM_FIELDS:
            snap = nc.league_ranks(L[cat])
            if f in snap:
                self.assertEqual(mine[f], snap[f], f)

    def test_playtype_rank_follows_nba_percentile(self):
        """同分時 NBA 仍分先後（2026-12-24 實例：MIN、CLE 同為 1.074，官方排 16、17）→ 用百分位換算，和 Playtype 頁一致"""
        rows = [{"teamId": IDS[i], "ppp": 1.0, "freq": 5.0, "pct": 1 - i / 29} for i in range(30)]
        t = bm.compose_teams("x", league(), {("defensive", "Spotup"): rows}, bm.tri_map(SCHED), "x")["teams"]
        self.assertEqual([t["MIN"]["pt"]["def"]["Spotup"][1], t["T16"]["pt"]["def"]["Spotup"][1]], [1, 17])

    def test_field_names_are_unique(self):
        fs = [f for _, f in bm.TEAM_FIELDS]
        self.assertEqual(len(fs), len(set(fs)))

    def test_keeps_old_version_when_incomplete_or_playoffs(self):
        short = {c: dict(list(m.items())[:20]) for c, m in league().items()}
        for kw, want in (({"league": short}, ["wolves_games_index/2026-27_pavg"]), ({"base_raw": {}}, ["wolves_games_index/2026-27_teams"]),
                         ({"sched": []}, []), ({"season_type_api": nc.season_type("playoffs")[0]}, [])):
            db = DB()
            build(db, **kw)
            self.assertEqual(sorted(db.w), want, list(kw))


class Players(unittest.TestCase):
    def test_player_row(self):
        db = DB()
        build(db)
        p = db.w["wolves_games_index/2026-27_pavg"]["players"]
        self.assertEqual(p["0"], {"n": "Player 0", "t": "MIN", "gp": 10, "m": 20.5, "p": 11.1, "r": 4.0, "a": 2.0})


class Contracts(unittest.TestCase):
    def test_frontend_reads_same_doc_ids_and_fields(self):
        src = open(os.path.join(ROOT, "components", "gamesData.js"), encoding="utf-8").read()
        self.assertIn("${season}_teams", src)
        self.assertIn("${season}_pavg", src)
        js = open(os.path.join(ROOT, "components", "matchupData.js"), encoding="utf-8").read()
        zones = re.search(r"const ZONE_LABEL = (\[.*\]);", js).group(1)
        self.assertEqual(re.findall(r"\['(\w+)', ", zones), list(bm.ZONES))
        labels = re.search(r"const PT_LABEL = \{(.*?)\};", js, re.S).group(1)
        self.assertLessEqual(set(re.findall(r"(\w+): '", labels)), set(nc.PLAY_TYPES))
        for f in re.findall(r"v\([AB], '(\w+)'\)", js):
            self.assertIn(f, [x for _, x in bm.TEAM_FIELDS])


if __name__ == "__main__":
    unittest.main()
