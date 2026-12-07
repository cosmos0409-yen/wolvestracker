# -*- coding: utf-8 -*-
"""block_guard 熔斷測試：開頭連續失敗與中途連續失敗皆應中斷，零星失敗遇成功歸零"""
import unittest
import _common  # noqa: F401
import nba_common as nc


class BlockGuardTest(unittest.TestCase):
    def tearDown(self):
        nc._block_guard.update(on=False, ok=0, fails=0)

    def test_opening_consecutive_failures_abort(self):
        nc.enable_block_guard()
        for _ in range(nc.BLOCK_ABORT_AFTER - 1):
            nc._block_guard_update(False)
        with self.assertRaises(nc.NBABlockedError):
            nc._block_guard_update(False)

    def test_mid_run_consecutive_failures_abort(self):
        nc.enable_block_guard()
        nc._block_guard_update(True)
        for _ in range(nc.MID_RUN_ABORT_AFTER - 1):
            nc._block_guard_update(False)
        with self.assertRaises(nc.NBABlockedError):
            nc._block_guard_update(False)

    def test_success_resets_failure_counter(self):
        nc.enable_block_guard()
        nc._block_guard_update(True)
        for _ in range(nc.MID_RUN_ABORT_AFTER - 1):
            nc._block_guard_update(False)
        nc._block_guard_update(True)
        self.assertEqual(nc._block_guard["fails"], 0)
        for _ in range(nc.MID_RUN_ABORT_AFTER - 1):
            nc._block_guard_update(False)


if __name__ == "__main__":
    unittest.main()
