# -*- coding: utf-8 -*-
"""看門狗的斷網處理：等網路、賽程重試、沒網路時不補抓也不對帳（不真的等待、0 個 request）"""
import sys
import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest import mock

import _common  # noqa: F401
import watchdog as wd

GAME = ("2026-12-18", "MIN vs. LAL", "L")


class Network(unittest.TestCase):
    def setUp(self):
        self.sleeps, self.logs = [], []
        for name, fn in (("log", self.logs.append), ("notify", lambda *a: self.fail("不該跳通知"))):
            p = mock.patch.object(wd, name, fn); p.start(); self.addCleanup(p.stop)
        p = mock.patch.object(wd.time, "sleep", self.sleeps.append); p.start(); self.addCleanup(p.stop)

    def test_waits_until_network_is_back(self):
        with mock.patch.object(wd, "network_up", side_effect=[False, False, True]):
            self.assertTrue(wd.wait_for_network())
        self.assertEqual(self.sleeps, [60, 60])

    def test_gives_up_after_limit(self):
        with mock.patch.object(wd, "network_up", return_value=False):
            self.assertFalse(wd.wait_for_network())
        self.assertEqual(len(self.sleeps), wd.NET_WAIT_MINUTES)

    def test_network_up_needs_every_host(self):
        def conn(addr, timeout):
            if addr[0] == wd.NET_HOSTS[-1]:
                raise OSError("getaddrinfo failed")
            return mock.Mock()
        with mock.patch.object(wd.socket, "create_connection", conn):
            self.assertFalse(wd.network_up())
        with mock.patch.object(wd.socket, "create_connection", return_value=mock.Mock()):
            self.assertTrue(wd.network_up())

    def test_schedule_retry(self):
        with mock.patch.object(wd, "latest_watched_game", side_effect=[None, GAME]) as m:
            self.assertEqual(wd.latest_watched_game_retry("S", "T"), GAME)
            self.assertEqual(m.call_count, 2)
        with mock.patch.object(wd, "latest_watched_game", return_value=None) as m:
            self.assertIsNone(wd.latest_watched_game_retry("S", "T"))
            self.assertEqual(m.call_count, 1 + wd.SCHEDULE_RETRIES)
        with mock.patch.object(wd, "latest_watched_game", return_value=GAME) as m:   # 正常日不多花 request、不等
            self.sleeps.clear()
            wd.latest_watched_game_retry("S", "T")
            self.assertEqual((m.call_count, self.sleeps), (1, []))

    def run_main(self, argv, net):
        with mock.patch.object(sys, "argv", ["watchdog.py"] + argv), mock.patch.object(wd, "wait_for_network", return_value=net) as w, \
             mock.patch.object(wd, "watch") as watch, mock.patch.object(wd, "check_data") as check:
            wd.main()
        return w.call_count, watch.call_count, check.call_count

    def test_main_skips_everything_without_network(self):
        self.assertEqual(self.run_main([], False), (1, 0, 0))
        self.assertIn("網路仍不通", self.logs[0])
        self.assertEqual(self.run_main([], True), (1, 1, 1))
        self.assertEqual(self.run_main(["--dry-run"], False), (0, 1, 1))   # 試跑不等網路

    def test_morning_without_network_does_not_fetch(self):
        """沒網路就開抓會記成「今天已失敗過」，之後解鎖不再重試"""
        args = SimpleNamespace(morning=True, dry_run=False)
        with mock.patch.object(wd, "get_season_type", return_value=("Regular+Season", "例行賽")), \
             mock.patch.object(wd, "read_status", return_value={}), \
             mock.patch.object(wd, "main_state", return_value={"due_passed_today": True}), \
             mock.patch.object(wd, "wait_for_network", return_value=False), \
             mock.patch.object(wd, "wait_for_main") as wait_main, mock.patch.object(wd, "run_fetch") as fetch:
            wd.watch(args)
        wait_main.assert_not_called(); fetch.assert_not_called()
        self.assertIn("網路仍不通", self.logs[0])

    def test_morning_done_today_stays_silent(self):
        done = {"ok": True, "finishedAt": datetime.now().isoformat(timespec="seconds")}
        with mock.patch.object(wd, "get_season_type", return_value=("Regular+Season", "例行賽")), \
             mock.patch.object(wd, "read_status", return_value=done), mock.patch.object(wd, "wait_for_network") as net:
            wd.watch(SimpleNamespace(morning=True, dry_run=False))
        net.assert_not_called()
        self.assertEqual(self.logs, [])


if __name__ == "__main__":
    unittest.main()
