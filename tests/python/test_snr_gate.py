"""Simulated RF packet SNR and CI decisions against coherent BPSK theory."""
import json
import math
from pathlib import Path
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import Experiment, channels
from fluxbench.modem_verification import exit_code, verify_modem_suite, parse_modem_suite


def bpsk(bits):
    # A non-unit waveform also catches an assumed 1.0 power reference.
    return .1 * (1.0 - 2.0 * bits)


def padded_bpsk(bits):
    return np.pad(bpsk(bits), (0, 768))


def silent(bits):
    return np.zeros(len(bits))


def decisions(iq):
    return iq[:256].real < 0


class PacketSnrTests(unittest.TestCase):
    def test_sweep_payload_snr_excludes_idle_samples(self):
        # Ideal uses the general propagation + noise adapter. A pure
        # line of sight is the unity-gain limit of static Rician fading.
        for channel in ("awgn", channels.Ideal(), channels.Rician(k_factor_db=400)):
            control = None
            for name, stride, offset, length in [
                ("control", 1, 0, 256),
                ("tail", 1, 0, 1024),
                ("gaps", 4, 2, 1024),
            ]:
                with self.subTest(channel=channel, placement=name):
                    active = slice(offset, offset + stride * 256, stride)
                    transmitted = []
                    received = []

                    def transmit(bits):
                        symbols = bpsk(bits)
                        transmitted.append(symbols)
                        packet = np.zeros(length, dtype=complex)
                        packet[active] = symbols
                        return packet

                    def receive(iq):
                        received.append(iq[active])
                        return iq[active].real < 0

                    exp = Experiment(seed=17, packet_bits=256, transmitter=transmit,
                                     receiver=receive)
                    result = exp.sweep(channel=channel, snr_db=3, trials=256).run()
                    self.assertEqual(result.rows[0].compared_bits, 256 * 256)
                    noise = np.concatenate(received) - np.concatenate(transmitted)
                    snr = 10 * math.log10(.1**2 / np.mean(np.abs(noise)**2))
                    print(f"Simulated {result.rows[0].point.channel} {name} SNR {snr:.6f} dB")
                    if name == "control":
                        control = snr
                    else:
                        self.assertAlmostEqual(snr, control, delta=.1)
                    self.assertAlmostEqual(snr, 3, delta=.1)

    def test_reference_is_versioned_positive_and_finite(self):
        doc = json.loads((ROOT / "examples/verification/bpsk-modem-suite.json").read_text())
        case = doc["cases"][0]
        case["signal_power"] = .01
        with self.assertRaises(ValueError):
            parse_modem_suite(doc)
        doc["version"] = 2
        for invalid in [True, 0, -.01, ".01", None, float("inf"), float("nan")]:
            case["signal_power"] = invalid
            with self.subTest(value=invalid), self.assertRaises(ValueError):
                parse_modem_suite(doc)

    def test_idle_leakage_requires_a_declared_reference(self):
        doc = json.loads((ROOT / "examples/verification/bpsk-modem-suite.json").read_text())
        case = doc["cases"][0]
        case.update(snrDb=3, packetBits=256, trials=2500, minTrials=2500)
        for level in (1e-9, 1e-3):
            def leaking(bits):
                return np.pad(bpsk(bits), (0, 768), constant_values=level)

            for explicit in (False, True):
                with self.subTest(level=level, explicit=explicit):
                    doc["version"] = 2 if explicit else 1
                    case.pop("signal_power", None)
                    if explicit:
                        case["signal_power"] = .01
                    result = verify_modem_suite(doc, transmitter=leaking, receiver=decisions)
                    entry = result["cases"][0]
                    print(level, explicit, entry["status"], entry["observed"])
                    if explicit:
                        self.assertEqual(entry["status"], "failed")
                        expected = .5 * math.erfc(math.sqrt(10**.3))
                        self.assertAlmostEqual(entry["observed"], expected,
                                               delta=5 * math.sqrt(expected*(1-expected)/640000))
                    else:
                        self.assertEqual(entry["status"], "not checked")
                        self.assertIn("signal_power", entry["reason"])
                    self.assertNotEqual(exit_code(result), 0)

    def test_silent_packet_cannot_be_verified(self):
        doc = json.loads((ROOT / "examples/verification/bpsk-modem-suite.json").read_text())
        doc["cases"][0].update(packetBits=256)
        report = verify_modem_suite(doc, transmitter=silent, receiver=decisions)
        self.assertEqual(report["cases"][0]["status"], "not checked")
        self.assertEqual(report["cases"][0]["comparedBits"], 0)
        self.assertEqual(exit_code(report), 2)

    def test_padding_cannot_turn_three_db_into_a_modem_pass(self):
        doc = json.loads((ROOT / "examples/verification/bpsk-modem-suite.json").read_text())
        case = doc["cases"][0]
        # Independent packet bounds for custom callbacks need enough trials
        # to distinguish an actual pass from insufficient evidence.
        case.update(id="awgn-3db-ber", snrDb=3, packetBits=256, trials=2500, minTrials=2500)
        expected = .5 * math.erfc(math.sqrt(10**.3))  # One complex sample per bit.
        self.assertGreater(expected, case["threshold"])
        count = case["trials"] * case["packetBits"]
        for transmitter in (bpsk, padded_bpsk):
            with self.subTest(modem=transmitter.__name__):
                report = verify_modem_suite(doc, transmitter=transmitter, receiver=decisions)
                entry = report["cases"][0]
                self.assertEqual(entry["comparedBits"], count)
                self.assertEqual(entry["trialErrors"], 0)
                print(f"Simulated {transmitter.__name__} 3 dB BER {entry['observed']:.8f}, "
                      f"theory {expected:.8f}, upper95 {entry['upper95']:.8f}, "
                      f"status {entry['status']}, exit {exit_code(report)}")
                self.assertEqual(exit_code(report), 1)
                self.assertEqual(entry["status"], "failed")
                self.assertGreater(entry["observed"], case["threshold"])
                self.assertAlmostEqual(entry["observed"], expected,
                                       delta=5 * math.sqrt(expected * (1 - expected) / count))


if __name__ == "__main__":
    unittest.main()
