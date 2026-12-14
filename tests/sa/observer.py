"""Cross-check OAI log formats and correlate feedback without launching containers."""
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'native' / 'sa'))
from observer import Collector, PROFILE, grant

DL = ('   2. 4 [DLSCH/PDSCH/PUCCH] RNTI 00fe DCI L 2 start   0 RBs  39 startSymbol  2 '
      'nb_symbol 12 dmrspos 4 MCS 21 nrOfLayers 1 TBS 1310 HARQ PID  5 round 0 RV 0 NDI 1')
UL = ('ULSCH/PUSCH:   10.15 RNTI 0f23 UL sched   11. 2 DCI L 4 start 18 RBS  30 TDA  2 '
      'dmrs_pos 2 MCS Table  0 MCS 22 nrOfLayers  1 num_dmrs_cdm_grps_no_data  1 '
      'TBS 2488 HARQ PID  0 round 2 RV 3 NDI 0')


class Observer(unittest.TestCase):
    def test_parser(self):
        self.assertEqual(grant(DL, 44), [44, 254, 'DL', 0, 39, 21, 5, 0, 1310])
        self.assertEqual(grant(UL, 20480+222), [20702, 3875, 'UL', 18, 30, 22, 0, 2, 2488])
        with self.assertRaises(ValueError):
            grant(UL, 215)
        with self.assertRaises(ValueError):
            grant(DL.replace('nrOfLayers 1', 'nrOfLayers 2'), 44)

    def test_feedback(self):
        output = []
        collector = Collector('test', output.append)
        collector.process(dict(type='cell', profile=PROFILE))
        collector.process(dict(type='clock', slot=0))
        collector.process(dict(type='armed', firstSlot=40))
        collector.process(dict(type='grant', slot=44, line=DL))
        with self.assertRaises(ValueError):
            collector.process(dict(type='end', rows=1))
        collector.process(dict(type='feedback', slot=44, rnti=254, direction='DL', pid=5, ack=True))
        self.assertEqual(output[-1]['value'], [44, 254, 'DL', 0, 39, 21, 5, 0, 1310, True])
        with self.assertRaises(ValueError):
            collector.process(dict(type='clock', slot=101))


if __name__ == '__main__':
    unittest.main()
