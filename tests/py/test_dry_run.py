# -*- coding: utf-8 -*-
"""--dry-run 不可寫入：回補腳本的預覽模式、打包腳本在 cp950 主控台印測試報告"""
import io
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

import _common  # noqa: F401  （把 scripts/ 加進 import 路徑）
import backfill_games as bg
import bundle


class Refuse:
    """任何寫入都算失敗的假 Firestore"""
    def __init__(self):
        self.writes = []

    def collection(self, name):
        self.name = name
        return self

    def document(self, doc_id):
        self.doc_id = doc_id
        return self

    def set(self, *_a, **_k):
        self.writes.append(f"{self.name}/{self.doc_id}")


def run(db, *argv):
    games = [("2026-12-21", "12/21/2026", "MIN vs. PHX", "L", "0022600400")]
    cap = mock.Mock(return_value=1)
    with mock.patch.object(sys, "argv", ["backfill_games.py", *argv]), \
            mock.patch.object(bg.nc, "init_firebase", lambda: db), \
            mock.patch.object(bg.nc, "fetch_team_game_log", lambda *_a: games), \
            mock.patch.object(bg.nc, "capture_blueprints", cap), \
            redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
        bg.main()
    return cap


class DryRun(unittest.TestCase):
    def test_blueprint_dry_run_writes_nothing(self):
        db = Refuse()
        cap = run(db, "--season", "2026-27", "--type", "regular", "--blueprint-only", "--dry-run")
        self.assertEqual(db.writes, [])
        self.assertTrue(cap.call_args.kwargs["dry_run"])

    def test_without_dry_run_index_is_written(self):
        db = Refuse()
        run(db, "--season", "2026-27", "--type", "regular", "--blueprint-only")
        self.assertEqual(db.writes, ["wolves_games_index/2026-27_regular"])

    def test_unsupported_modes_are_rejected(self):
        for extra in ([], ["--index-only"], ["--box-only"]):
            db = Refuse()
            with self.assertRaises(SystemExit):
                run(db, "--type", "regular", "--dry-run", *extra)
            self.assertEqual(db.writes, [])


class BundleReport(unittest.TestCase):
    def test_failed_report_prints_on_cp950(self):
        out = io.TextIOWrapper(io.BytesIO(), encoding="cp950")
        steps = {n: mock.Mock() for n in ("check_tools", "build_js", "build_react", "build_fonts", "build_css", "stamp_versions")}
        bad = subprocess.CompletedProcess([], 1, stdout="✖ 某個測試失敗", stderr="")
        with mock.patch.multiple(bundle, **steps), mock.patch.object(bundle.subprocess, "run", lambda *_a, **_k: bad), \
                mock.patch.object(sys, "argv", ["bundle.py"]), mock.patch.object(sys, "stdout", out):
            bundle.main()
        out.flush()
        self.assertIn("? 某個測試失敗", out.buffer.getvalue().decode("cp950"))


if __name__ == "__main__":
    unittest.main()
