# -*- coding: utf-8 -*-
"""出賽與缺陣名單（build_availability.py）：0 request，用假 box"""
import json
import unittest

from _common import NODE, eval_js
import build_availability as ba


def P(pid, name, mins=None, pts=0, comment="", tri="MIN"):
    return {"personId": pid, "name": name, "tricode": tri, "comment": comment, "stats": {"MIN": mins, "PTS": pts} if mins else {}}


BOX1 = {"players": [P(1, "A One", "30:00", 20), P(2, "B Two", "10:30", 4), P(3, "C Three", comment="DNP - Coach's Decision"),
                    P(4, "D Four", comment="DND - Injury/Illness"), P(90, "Opp", "20:00", 9, tri="PHX")],
        "inactives": [{"personId": 4, "name": "D Four", "tricode": "MIN"}, {"personId": 5, "name": "E Five", "tricode": "MIN"},
                      {"personId": 91, "name": "Opp Out", "tricode": "PHX"}]}
BOX2 = {"players": [P(1, "A One", "20:00", 11), P(4, "D Four", "24:00", 8)], "inactives": []}
COMMENTS = ["DNP - Coach's Decision", "Inactive - Coach's Decision", "Inactive - G League - Two-Way", "DND - Injury/Illness",
            "Inactive - Injury/Illness", "NWT - Injury/Illness", "NWT - League Suspension", "DND - Rest", "NWT - Not With Team", "", None]


class Availability(unittest.TestCase):
    def test_kind(self):
        self.assertEqual([ba.absence_kind(c) for c in COMMENTS], ["dnp"] * 3 + ["out"] * 8)

    def test_lists_merge_inactives_once_and_skip_opponent(self):
        on, out, dnp = ba.game_lists(BOX1)
        self.assertEqual([[x[0] for x in l] for l in (on, out, dnp)], [[1, 2], [4, 5], [3]])
        self.assertIsNone(ba.game_lists(None))
        self.assertIsNone(ba.game_lists({"players": [], "inactives": BOX1["inactives"]}))

    def test_averages_and_reference(self):
        d = ba.summarize([("2026-11-01", BOX1), ("2026-11-02", None), ("2026-11-03", BOX2)],
                         {"5": {"gp": 70, "m": 30.4, "p": 12.2}, "1": {"gp": 9, "m": 1.0, "p": 1.0}})
        self.assertEqual([g["date"] for g in d["games"]], ["2026-11-01", "2026-11-03"])   # 沒有 box 的場次略過
        self.assertEqual(d["players"]["1"], {"n": "A One", "gp": 2, "m": 25.0, "p": 15.5})   # 有出賽就不看參考
        self.assertEqual(d["players"]["5"], {"n": "E Five", "gp": 0, "m": 30.4, "p": 12.2, "ref": True})
        self.assertEqual(d["players"]["3"], {"n": "C Three", "gp": 0})   # 前一份也沒有 → 沒有場均

    def test_ref_key(self):
        self.assertEqual(ba.ref_key("2026-27", "regular"), ("2025-26", "regular"))
        self.assertEqual(ba.ref_key("2025-26", "playoffs"), ("2025-26", "regular"))

    @unittest.skipIf(not NODE, "沒有 Node.js")
    def test_front_and_back_same_absence_rule(self):
        """缺陣判斷：absence_kind／game_lists ⇔ 前端 Avail.isDnp／outOf（單場頁直接讀 box）"""
        js = eval_js("return { dnp: %s.map(c => w.Avail.isDnp(c)), out: w.Avail.outOf(%s, true).map(p => p.id), opp: w.Avail.outOf(%s, false).map(p => p.id) };"
                     % (json.dumps(COMMENTS), json.dumps(BOX1), json.dumps(BOX1)))
        self.assertEqual(js["dnp"], [ba.absence_kind(c) == "dnp" for c in COMMENTS])
        self.assertEqual(sorted(js["out"]), sorted(x[0] for x in ba.game_lists(BOX1)[1]))
        self.assertEqual(js["opp"], [91])


if __name__ == "__main__":
    unittest.main()
