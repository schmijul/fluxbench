"""Known-grant Wireless PHY API regression."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import FluxBenchError
from fluxbench.radio import run_radio


class RadioTests(unittest.TestCase):
    def test_projects_and_replay(self):
        for version in (1, 2):
            settings = dict(mode="nr-pusch", bandwidth=5, mcs=4, blocks=2, data="Example")
            project = dict(format="fluxbench-studio", version=version, modules={"radio": settings})
            r = run_radio(project, traces=True)
            self.assertTrue(r["measurement"]["valid"])
            self.assertEqual(r["measurement"]["payload"][:7], b"Example")
            self.assertEqual(r["statistics"]["blocks"], 2)
            self.assertEqual(r["statistics"]["ber"], 0)
            replay = run_radio(settings, capture=r["rx"])
            self.assertIsNone(replay["statistics"]["ber"])
            self.assertEqual(replay["measurement"]["payload"], r["measurement"]["payload"])
            self.assertNotIn("tx", replay)

    def test_profiles(self):
        for mode in ("nr-pdsch", "nr", "wlan"):
            self.assertTrue(run_radio(dict(mode=mode))["measurement"]["valid"])
        with self.assertRaisesRegex(FluxBenchError, "MCS"):
            run_radio(dict(mode="nr-pdsch", mcs=40))
        with self.assertRaisesRegex(FluxBenchError, "run_5g_session"):
            run_radio(dict(mode="sa"))
