"""Run independent C++ clients through the same graph as the Workbench."""
import hashlib
import json
import math
import os
import re
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import unittest

from test_virtual_usrp import CLI, RUN, cli

FIXTURE = RUN.HERE.parents[1] / 'dist/examples/rf-spectrum-probe.fluxbench.json'
TX = RUN.HERE / 'project_tx_example.cpp'
RX = RUN.HERE / 'project_rx_example.cpp'
FLOAT_TX = Path(__file__).with_name('fixtures') / 'peer_tx_fc32.cpp'
SAMPLES = 1937
TX_HASH = '2345656c0a66acaa683087e098f306dad7651cea1d527d7f21df54f5b20764f8'
WIDE_HASH = '2b44fdcc7629ddf45852933a801b2a1d25d8d9d2c92d126dd1c5fd251e27a22e'


class ProjectOptions(unittest.TestCase):
    def test_project_and_transmitter_belong_only_to_project_pair(self):
        for args, message in (
            (('run-pair', '--tx-source', TX, '--rx-source', RX, '--rx-window', '1:2'),
             '--rx-window requires --project'),
            (('run-pair', '--tx-source', TX, '--rx-source', RX, '--rx-window', '1:0',
              '--project', FIXTURE, '--tx-id', 'tx'), '--rx-window must select'),
            (('run-pair', '--tx-source', TX, '--rx-source', RX, '--rx-window', '2000:50',
              '--project', FIXTURE, '--tx-id', 'tx'), '--rx-window must select'),
            (('run-pair', '--tx-source', TX, '--rx-source', RX, '--rx-window', 'no:10',
              '--project', FIXTURE, '--tx-id', 'tx'), '--rx-window must be START:COUNT'),
            (('run', '--project', FIXTURE), '--project is only for run-pair'),
            (('run-pair', '--tx-source', TX, '--rx-source', RX, '--project', FIXTURE),
             '--project and --tx-id must be used together'),
            (('run-pair', '--tx-source', TX, '--rx-source', RX, '--tx-id', 'tx'),
             '--project and --tx-id must be used together'),
        ):
            with self.subTest(args=args):
                result = subprocess.run([sys.executable, CLI, '--runtime', '/nonexistent', *args],
                                        capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn(message, result.stderr)


@unittest.skipUnless(os.environ.get('FLUXBENCH_UHD_RUNTIME'), 'no local pinned UHD runtime')
class RealProjectPair(unittest.TestCase):
    def run_pair(self, project, tx=TX, rx=RX, tx_id='tx', window=None, rate=None):
        with tempfile.TemporaryDirectory() as d:
            saved = Path(d) / 'project.fluxbench.json'
            saved.write_text(json.dumps(project))
            return cli(Path(os.environ['FLUXBENCH_UHD_RUNTIME']), 'run-pair',
                       '--tx-source', tx, '--rx-source', rx, '--project', saved, '--tx-id', tx_id,
                       *(() if window is None else ('--rx-window', window)),
                       *(() if rate is None else ('--sample-rate', str(rate))))

    def test_invalid_transmitter_reports_a_project_error_before_compiling(self):
        project = json.loads(FIXTURE.read_text())
        code, result = self.run_pair(project, tx=Path('/not-selected.cpp'), tx_id='unknown-tx')
        self.assertEqual(code, 2, result)
        self.assertFalse(result['available'])
        self.assertIn('Select an existing virtual USRP transmitter id.', result['error'])

    def test_tx_label_reports_wired_part_id_before_compiling(self):
        project = json.loads(FIXTURE.read_text())
        code, result = self.run_pair(project, tx=Path('/not-selected.cpp'), tx_id='Signal source')
        self.assertEqual(code, 2, result)
        self.assertFalse(result['available'])
        self.assertNotIn('Invalid Workbench project', result['error'])
        self.assertIn('project part ID, not its display name', result['error'])
        self.assertTrue(result['error'].endswith('Try --tx-id tx'), result)

    def test_tx_id_diagnostic_does_not_guess_when_no_tx_is_wired(self):
        project = json.loads(FIXTURE.read_text())
        project['wires'].pop(0)
        code, result = self.run_pair(project, tx=Path('/not-selected.cpp'), tx_id='Signal source')
        self.assertEqual(code, 2, result)
        self.assertIn('project part ID, not its display name', result['error'])
        self.assertNotIn('Try --tx-id', result['error'])

    def test_custom_source_follows_filter_and_open_wire(self):
        results = {}
        for case in ('narrow', 'wide', 'bypass', 'open'):
            with self.subTest(case=case):
                project = json.loads(FIXTURE.read_text())
                if case == 'wide':
                    project['parts'][1]['props']['passbandMHz'] = .60
                if case == 'bypass':
                    project['parts'][1]['props'].update(passbandMHz=2, insertionLoss=0)
                    project['parts'][2]['props']['gain'] = 0
                    for wire in project['wires']:
                        wire['lossPerM'] = 0
                if case == 'open':
                    project['wires'].pop(1)
                code, result = self.run_pair(project)
                self.assertEqual(code, 0, result)
                self.assertEqual(result['streamMode'], 'workbench-pair')
                self.assertEqual((result['txPairs'], result['txSha256']), (SAMPLES, TX_HASH))
                self.assertEqual(result['rxPairs'], 0 if case == 'open' else SAMPLES)
                results[case] = result['rxSha256']
        self.assertEqual(results['bypass'], TX_HASH)
        self.assertEqual(results['wide'], WIDE_HASH)
        self.assertNotEqual(results['narrow'], results['wide'])
        self.assertEqual(results['open'], hashlib.sha256(b'').hexdigest())

    def test_automatic_frequency_readback_stays_on_project_carrier(self):
        project = json.loads(FIXTURE.read_text())
        project['parts'][1]['props']['passbandMHz'] = .60
        with tempfile.TemporaryDirectory() as d:
            clients = []
            for direction, example in (('tx', TX), ('rx', RX)):
                client = Path(d) / example.name
                source = example.read_text()
                anchor = '    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));'
                self.assertEqual(source.count(anchor), 1)
                client.write_text(source.replace(anchor, anchor + (
                    f'\n    const auto tune = u->set_{direction}_freq(920e6);'
                    f'\n    if (tune.actual_rf_freq != 915e6 || u->get_{direction}_freq() != 915e6)'
                    ' return 16;')))
                clients.append(client)

            code, result = self.run_pair(project, *clients)
            self.assertEqual(code, 0, result)
            self.assertEqual((result['txPairs'], result['txSha256']), (SAMPLES, TX_HASH))
            self.assertEqual((result['rxPairs'], result['rxSha256']), (SAMPLES, WIDE_HASH))

            tx = next(part for part in project['parts'] if part['id'] == 'tx')
            tx['props']['frequencyHz'] = 920e6
            code, rejected = self.run_pair(project, tx=Path('/not-selected.cpp'))
            self.assertEqual(code, 2, rejected)
            self.assertFalse(rejected['available'])
            self.assertIn('requires a 915 MHz virtual TX', rejected['error'])

    def test_fc32_host_tx_quantizes_before_the_sc16_circuit(self):
        project = json.loads(FIXTURE.read_text())
        pairs = [(0, 0), (8192, -16384), (32767, -32768),
                 (32767, -32768), (1, -1), (2, -2)]
        encoded = b''.join(struct.pack('<hh', *pairs[i % len(pairs)]) for i in range(SAMPLES))
        expected = hashlib.sha256(encoded).hexdigest()
        code, filtered = self.run_pair(project, tx=FLOAT_TX)
        self.assertEqual(code, 0, filtered)
        self.assertEqual((filtered['txPairs'], filtered['txSha256']), (SAMPLES, expected))
        self.assertEqual(filtered['rxPairs'], SAMPLES)
        self.assertNotEqual(filtered['rxSha256'], expected)

        project['parts'][1]['props'].update(passbandMHz=2, insertionLoss=0)
        project['parts'][2]['props']['gain'] = 0
        for wire in project['wires']:
            wire['lossPerM'] = 0
        code, bypass = self.run_pair(project, tx=FLOAT_TX)
        self.assertEqual(code, 0, bypass)
        self.assertEqual((bypass['rxPairs'], bypass['rxSha256']), (SAMPLES, expected))

        with tempfile.TemporaryDirectory() as d:
            tx = Path(d) / 'invalid-float.cpp'
            source = FLOAT_TX.read_text()
            invalid = source.replace('{0, 0},', '{std::numeric_limits<float>::quiet_NaN(), 0},')
            self.assertNotEqual(invalid, source)
            tx.write_text('#include <limits>\n' + invalid)
            code, rejected = self.run_pair(project, tx=tx)
            self.assertEqual(code, 2, rejected)
            self.assertFalse(rejected['available'])
            self.assertIn('UHDSoapyTxStream::send() = -2', rejected['error'])

    def test_fc32_host_rx_preserves_normalized_sc16_samples_and_timestamps(self):
        project = json.loads(FIXTURE.read_text())
        rx = Path(__file__).with_name('fixtures') / 'peer_rx_fc32.cpp'
        code, normal = self.run_pair(project, rx=rx)
        self.assertEqual(code, 0, normal)
        self.assertEqual((normal['txPairs'], normal['rxPairs']), (SAMPLES, SAMPLES))
        code, sc16 = self.run_pair(project)
        self.assertEqual(code, 0, sc16)
        self.assertEqual(normal['rxSha256'], sc16['rxSha256'])

        pairs = [(0, 0), (8192, -16384), (32767, -32768),
                 (32767, -32768), (1, -1), (2, -2)]
        encoded = b''.join(struct.pack('<hh', *pairs[i % len(pairs)]) for i in range(SAMPLES))
        project['parts'][1]['props'].update(passbandMHz=2, insertionLoss=0)
        project['parts'][2]['props']['gain'] = 0
        for wire in project['wires']:
            wire['lossPerM'] = 0
        code, rails = self.run_pair(project, tx=FLOAT_TX, rx=rx)
        self.assertEqual(code, 0, rails)
        self.assertEqual((rails['txPairs'], rails['rxPairs']), (SAMPLES, SAMPLES))
        self.assertEqual(rails['rxSha256'], hashlib.sha256(encoded).hexdigest())

    def test_scheduled_receive_arms_before_the_waveform_without_relabeling_it(self):
        project = json.loads(FIXTURE.read_text())
        fixtures = Path(__file__).with_name('fixtures')
        with tempfile.TemporaryDirectory() as d:
            tx = Path(d) / 'scheduled-tx.cpp'
            tx_text = TX.read_text().replace(
                '        md.end_of_burst',
                '        md.has_time_spec = first == 0;\n'
                '        md.time_spec = uhd::time_spec_t(.100);\n'
                '        md.end_of_burst')
            self.assertIn('md.has_time_spec', tx_text)
            tx.write_text(tx_text)
            rx = fixtures / 'peer_rx_scheduled.cpp'
            code, scheduled = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 0, scheduled)
            self.assertEqual((scheduled['txPairs'], scheduled['rxPairs']), (SAMPLES, SAMPLES))
            code, immediate = self.run_pair(project)
            self.assertEqual(code, 0, immediate)
            self.assertEqual(scheduled['rxSha256'], immediate['rxSha256'])

            for gate, expected in (('.225', None), ('.226', 'receive'), ('.124', 'late')):
                with self.subTest(gate=gate):
                    changed = Path(d) / 'changed-gate.cpp'
                    source = rx.read_text()
                    revised = source.replace('time_spec_t(.215)', f'time_spec_t({gate})')
                    self.assertNotEqual(source, revised)
                    if expected == 'late':
                        revised = revised.replace('        if (!count && md.error_code',
                            '        if (md.error_code == uhd::rx_metadata_t::ERROR_CODE_LATE_COMMAND) return 17;\n'
                            '        if (!count && md.error_code')
                    changed.write_text(revised)
                    if expected == 'late':
                        code, outcome = cli(Path(os.environ['FLUXBENCH_UHD_RUNTIME']), 'run-pair',
                            '--tx-source', tx, '--rx-source', changed)
                    else:
                        code, outcome = self.run_pair(project, tx=tx, rx=changed)
                    if expected is None:
                        self.assertEqual(code, 0, outcome)
                        self.assertEqual(outcome['rxSha256'], scheduled['rxSha256'])
                    else:
                        self.assertEqual(code, 2, outcome)
                        self.assertFalse(outcome['available'])
                        if expected == 'late':
                            self.assertIn('RX exited 17', outcome['error'])
                        else:
                            self.assertIn('scheduled RX must arm no later than the first signal sample',
                                          outcome['error'])

            code, stock = cli(Path(os.environ['FLUXBENCH_UHD_RUNTIME']), 'run-pair',
                '--tx-source', tx, '--rx-source', fixtures / 'stock_rx_timed_samples.cpp')
            self.assertEqual(code, 0, stock)
            self.assertNotIn('Receive timeout', stock['output'])
            packets = re.findall(r'Received packet: (\d+) samples, (\d+) full secs, ([.\d]+) frac secs',
                                 stock['output'])
            cursor = 100000
            for count, seconds, fraction in packets:
                self.assertEqual(round((int(seconds) + float(fraction)) * 1e6), cursor)
                cursor += int(count)
            self.assertEqual(cursor, 100000 + SAMPLES, stock)

    def test_tx_burst_ack_is_local_and_tracks_the_entire_accepted_buffer(self):
        project = json.loads(FIXTURE.read_text())
        tx = Path(__file__).with_name('fixtures') / 'peer_tx_local_ack.cpp'
        with tempfile.TemporaryDirectory() as d:
            rx = Path(d) / 'rx-time-check.cpp'
            rx.write_text(RX.read_text().replace('!= static_cast<int64_t>(seen)',
                                                '!= 100000 + static_cast<int64_t>(seen)'))
            code, result = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 0, result)
            self.assertEqual((result['txPairs'], result['rxPairs']), (SAMPLES, SAMPLES))
            # The same client must see send completion even with no RF path to RX.
            project['wires'].pop(1)
            code, result = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 0, result)
            self.assertEqual((result['txPairs'], result['rxPairs']), (SAMPLES, 0))

    def test_scheduled_continuous_receive_captures_the_whole_workbench_waveform(self):
        project = json.loads(FIXTURE.read_text())
        rx = Path(__file__).with_name('fixtures') / 'peer_rx_scheduled_continuous.cpp'
        with tempfile.TemporaryDirectory() as d:
            tx = Path(d) / 'scheduled-tx.cpp'
            tx.write_text(TX.read_text().replace(
                '        md.end_of_burst',
                '        md.has_time_spec = first == 0;\n'
                '        md.time_spec = uhd::time_spec_t(.100);\n'
                '        md.end_of_burst'))
            code, scheduled = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 0, scheduled)
            self.assertEqual((scheduled['txPairs'], scheduled['rxPairs']), (SAMPLES, SAMPLES))
            code, immediate = self.run_pair(project)
            self.assertEqual(code, 0, immediate)
            self.assertEqual(scheduled['rxSha256'], immediate['rxSha256'])
            rx_inside = Path(d) / 'inside.cpp'
            rx_inside.write_text(rx.read_text().replace('time_spec_t(.215)', 'time_spec_t(.226)'))
            code, rejected = self.run_pair(project, tx=tx, rx=rx_inside)
            self.assertEqual(code, 2, rejected)
            self.assertIn('scheduled RX must arm no later than the first signal sample',
                          rejected['error'])

    def test_two_msps_timed_receive_and_mismatched_client_rate(self):
        project = json.loads(FIXTURE.read_text())
        rx_source = RX.read_text().replace('    auto rx =',
            '    u->set_rx_rate(2e6);\n    if (u->get_rx_rate() != 2e6) return 22;\n    auto rx =').replace('to_ticks(1e6)', 'to_ticks(2e6)').replace('STREAM_MODE_START_CONTINUOUS',
                                           'STREAM_MODE_NUM_SAMPS_AND_DONE')
        rx_source = rx_source.replace('    s.stream_now = true;',
            '    u->set_time_now(uhd::time_spec_t(.125));\n'
            '    s.stream_now = false;\n    s.num_samps = 512;\n'
            '    s.time_spec = uhd::time_spec_t(.22555025);')
        rx_source = rx_source.replace('!= static_cast<int64_t>(seen)',
                                      '!= 451101 + static_cast<int64_t>(seen)')
        rx_source = rx_source.replace('        seen += count;',
            '        seen += count;\n        if (md.end_of_burst != (seen == 512)) return 8;')
        # The local provider bounds each read to 100 ms. A temporary timeout
        # while the graph processes a packet is not the end of a finite burst.
        rx_source = rx_source.replace('    size_t seen = 0;',
                                      '    size_t seen = 0;\n    unsigned timeouts = 0;')
        rx_source = rx_source.replace(
            'md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) break;',
            'md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) {\n'
            '            if (seen == 512 || ++timeouts == 12) break;\n'
            '            continue;\n        }')
        rx_source = rx_source.replace('return capture ? 0 : 6;', 'return capture && seen == 512 ? 0 : 6;')
        tx_source = TX.read_text().replace('    auto tx =',
            '    u->set_tx_rate(2e6);\n    if (u->get_tx_rate() != 2e6) return 21;\n'
            '    u->set_time_now(uhd::time_spec_t(.040));\n    auto tx =').replace(
            '        md.end_of_burst',
            '        md.has_time_spec = first == 0;\n'
            '        md.time_spec = uhd::time_spec_t(.140);\n        md.end_of_burst')
        with tempfile.TemporaryDirectory() as d:
            tx, rx = Path(d) / 'timed-tx.cpp', Path(d) / 'window-rx.cpp'
            tx.write_text(tx_source)
            rx.write_text(rx_source)
            code, filtered = self.run_pair(project, tx=tx, rx=rx, window='1101:512', rate=2_000_000)
            self.assertEqual(code, 0, filtered)
            self.assertEqual(filtered['sampleRate'], 2_000_000)
            self.assertEqual((filtered['txPairs'], filtered['rxStartSample'], filtered['rxPairs']),
                             (SAMPLES, 1101, 512))

            project['parts'][1]['props'].update(passbandMHz=2, insertionLoss=0)
            project['parts'][2]['props']['gain'] = 0
            for wire in project['wires']:
                wire['lossPerM'] = 0
            code, bypass = self.run_pair(project, tx=tx, rx=rx, window='1101:512', rate=2_000_000)
            self.assertEqual(code, 0, bypass)
            wave = bytearray()
            for sample in range(1101, 1613):
                phi = math.tau * (sample % 50) / 50
                wave.extend(struct.pack('<hh', round(2400*math.cos(phi) + 1200*math.cos(11*phi)),
                                        round(2400*math.sin(phi) + 1200*math.sin(11*phi))))
            self.assertEqual(bypass['rxSha256'], hashlib.sha256(wave).hexdigest())
            self.assertNotEqual(bypass['rxSha256'], filtered['rxSha256'])
            rx.write_text(rx_source.replace('set_rx_rate(2e6)', 'set_rx_rate(1e6)'))
            code, rejected = self.run_pair(project, tx=tx, rx=rx, window='1101:512', rate=2_000_000)
            self.assertEqual(code, 2, rejected)
            self.assertIn('configured 2 MS/s rate', rejected['error'])

    def test_timed_rx_checks_the_declared_workbench_sample_range(self):
        project = json.loads(FIXTURE.read_text())
        rx_source = RX.read_text().replace('STREAM_MODE_START_CONTINUOUS',
                                           'STREAM_MODE_NUM_SAMPS_AND_DONE')
        rx_source = rx_source.replace('    s.stream_now = true;',
            '    u->set_time_now(uhd::time_spec_t(.125));\n'
            '    s.stream_now = false;\n    s.num_samps = 512;\n'
            '    s.time_spec = uhd::time_spec_t(.2261005);')
        rx_source = rx_source.replace('!= static_cast<int64_t>(seen)',
                                      '!= 226101 + static_cast<int64_t>(seen)')
        rx_source = rx_source.replace('        seen += count;',
            '        seen += count;\n        if (md.end_of_burst != (seen == 512)) return 8;')
        # The local provider bounds each read to 100 ms. A temporary timeout
        # while the graph processes a packet is not the end of a finite burst.
        rx_source = rx_source.replace('    size_t seen = 0;',
                                      '    size_t seen = 0;\n    unsigned timeouts = 0;')
        rx_source = rx_source.replace(
            'md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) break;',
            'md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) {\n'
            '            if (seen == 512 || ++timeouts == 12) break;\n'
            '            continue;\n        }')
        rx_source = rx_source.replace('return capture ? 0 : 6;', 'return capture && seen == 512 ? 0 : 6;')
        tx_source = TX.read_text().replace('    auto tx =',
            '    u->set_time_now(uhd::time_spec_t(.040));\n    auto tx =').replace(
            '        md.end_of_burst',
            '        md.has_time_spec = first == 0;\n'
            '        md.time_spec = uhd::time_spec_t(.140);\n        md.end_of_burst')
        with tempfile.TemporaryDirectory() as d:
            tx, rx = Path(d) / 'timed-tx.cpp', Path(d) / 'window-rx.cpp'
            tx.write_text(tx_source)
            rx.write_text(rx_source)
            code, filtered = self.run_pair(project, tx=tx, rx=rx, window='1101:512')
            self.assertEqual(code, 0, filtered)
            self.assertEqual((filtered['txPairs'], filtered['rxStartSample'], filtered['rxPairs']),
                             (SAMPLES, 1101, 512))

            project['parts'][1]['props'].update(passbandMHz=2, insertionLoss=0)
            project['parts'][2]['props']['gain'] = 0
            for wire in project['wires']:
                wire['lossPerM'] = 0
            code, bypass = self.run_pair(project, tx=tx, rx=rx, window='1101:512')
            self.assertEqual(code, 0, bypass)
            wave = bytearray()
            for sample in range(1101, 1613):
                phi = math.tau * (sample % 50) / 50
                wave.extend(struct.pack('<hh', round(2400*math.cos(phi) + 1200*math.cos(11*phi)),
                                        round(2400*math.sin(phi) + 1200*math.sin(11*phi))))
            self.assertEqual(bypass['rxSha256'], hashlib.sha256(wave).hexdigest())
            self.assertNotEqual(bypass['rxSha256'], filtered['rxSha256'])
            # Fifty samples later is byte-identical in this periodic waveform;
            # raw matching by itself would accept the wrong time.
            for window, error in (('1151:512', 'differs from the declared start sample'),
                                  ('1101:511', 'requires the declared timed sample count')):
                with self.subTest(window=window):
                    code, rejected = self.run_pair(project, tx=tx, rx=rx, window=window)
                    self.assertEqual(code, 2, rejected)
                    self.assertIn(error, rejected['error'])

            # A caller that catches the wrong-window error cannot arm again
            # after the first packet has been consumed.
            retry = rx_source.replace('    std::ofstream capture', r"""
    std::array<Sample, 2> scratch{};
    uhd::rx_metadata_t metadata{};
    try {
        for (unsigned attempt = 0; attempt < 12; ++attempt) {
            if (rx->recv(scratch.data(), scratch.size(), metadata, 0.5, true) ||
                metadata.error_code != uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) return 21;
        }
        return 21;
    } catch (const std::exception& error) {
        if (std::string(error.what()).find("declared start sample") == std::string::npos) return 22;
    }
    s.time_spec = uhd::time_spec_t(.2261505);
    try {
        rx->issue_stream_cmd(s);
        return 23;
    } catch (const std::exception&) {
        return 24;
    }
    std::ofstream capture""")
            rx.write_text(retry)
            code, rejected = self.run_pair(project, tx=tx, rx=rx, window='1151:512')
            self.assertEqual(code, 2, rejected)
            self.assertIn('RX exited 24', rejected['error'])

            project['wires'].pop(1)
            rx.write_text(rx_source.replace('capture && seen == 512', 'capture && seen == 0'))
            code, rejected = self.run_pair(project, tx=tx, rx=rx, window='1101:512')
            self.assertEqual(code, 2, rejected)
            self.assertIn('Expected RX window is outside', rejected['error'])

    def test_unchanged_ettus_waveforms_preserves_scheduled_first_tx(self):
        project = json.loads(FIXTURE.read_text())
        fixtures = Path(__file__).with_name('fixtures')
        tx = fixtures / 'stock_tx_waveforms.cpp'
        rx = fixtures / 'peer_rx_timed_stock.cpp'
        code, filtered = self.run_pair(project, tx=tx, rx=rx)
        self.assertEqual(code, 0, filtered)
        self.assertEqual((filtered['txPairs'], filtered['rxPairs']), (2048, 2048))
        self.assertNotEqual(filtered['txSha256'], filtered['rxSha256'])
        project['parts'][1]['props'].update(passbandMHz=2, insertionLoss=0)
        project['parts'][2]['props']['gain'] = 0
        for wire in project['wires']:
            wire['lossPerM'] = 0
        code, bypass = self.run_pair(project, tx=tx, rx=rx)
        self.assertEqual(code, 0, bypass)
        self.assertEqual((bypass['txPairs'], bypass['rxPairs']), (2048, 2048))
        self.assertEqual(bypass['txSha256'], filtered['txSha256'])
        self.assertEqual(bypass['rxSha256'], bypass['txSha256'])

    def test_compile_error_and_overlimit_report_unavailable(self):
        project = json.loads(FIXTURE.read_text())
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / 'bad.cpp'
            bad.write_text('#error verify custom project build diagnostics\n')
            code, result = self.run_pair(project, rx=bad)
        self.assertEqual(code, 2, result)
        self.assertFalse(result['available'])
        self.assertIn('verify custom project build diagnostics', result['error'])
        code, result = self.run_pair(project, tx=RUN.HERE / 'peer_tx_example.cpp')
        self.assertEqual(code, 2, result)
        self.assertFalse(result['available'])
        self.assertIn('limited to 2,048', result['error'])

    def test_immediate_finite_receiver_requires_the_whole_project_transfer(self):
        project = json.loads(FIXTURE.read_text())
        project['parts'][1]['props']['passbandMHz'] = .60
        source = RX.read_text()
        with tempfile.TemporaryDirectory() as d:
            receiver = Path(d) / 'finite.cpp'
            for count, error in (
                (SAMPLES, None),
                (SAMPLES - 3, 'receiver disagreed with the Workbench'),
                (SAMPLES + 3, 'RX exited 7'),
            ):
                with self.subTest(count=count):
                    finite = source.replace('STREAM_MODE_START_CONTINUOUS',
                                            'STREAM_MODE_NUM_SAMPS_AND_DONE')
                    finite = finite.replace('    rx->issue_stream_cmd(s);',
                                            f'    s.num_samps = {count};\n    rx->issue_stream_cmd(s);')
                    finite = finite.replace(
                        'md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) break;',
                        'md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) {\n'
                        '            if (seen != s.num_samps) return 7;\n'
                        '            break;\n'
                        '        }')
                    finite = finite.replace('        seen += count;',
                                            '        seen += count;\n'
                                            '        if (md.end_of_burst != (seen == s.num_samps)) return 8;')
                    self.assertIn('s.num_samps = ', finite)
                    receiver.write_text(finite)
                    code, result = self.run_pair(project, rx=receiver)
                    if error is None:
                        self.assertEqual(code, 0, result)
                        self.assertEqual((result['rxPairs'], result['rxSha256']), (SAMPLES, WIDE_HASH))
                    else:
                        self.assertEqual(code, 2, result)
                        self.assertFalse(result['available'])
                        self.assertIn(error, result['error'])

    def test_wired_clients_count_samples_on_independent_device_clocks(self):
        project = json.loads(FIXTURE.read_text())
        project['parts'][1]['props']['passbandMHz'] = .60
        with tempfile.TemporaryDirectory() as d:
            tx, rx = Path(d) / 'tx-clock.cpp', Path(d) / 'rx-clock.cpp'
            tx_text = TX.read_text().replace(
                '    auto tx =', '    u->set_time_now(uhd::time_spec_t(.040));\n    auto tx =')
            tx_text = tx_text.replace(
                '        first += count;',
                '        first += count;\n'
                '        if (u->get_time_now().to_ticks(1e6) != 40000 + static_cast<int64_t>(first)) return 21;')
            rx_text = RX.read_text().replace(
                '    rx->issue_stream_cmd(s);',
                '    u->set_time_now(uhd::time_spec_t(.125));\n    rx->issue_stream_cmd(s);')
            rx_text = rx_text.replace('!= static_cast<int64_t>(seen)',
                                      '!= 125000 + static_cast<int64_t>(seen)')
            rx_text = rx_text.replace(
                '    return capture ? 0 : 6;',
                '    if (u->get_time_now().to_ticks(1e6) != 125000 + static_cast<int64_t>(seen)) return 23;\n'
                '    return capture ? 0 : 6;')
            self.assertIn('return 21;', tx_text)
            self.assertIn('!= 125000 + static_cast<int64_t>(seen) ||', rx_text)
            tx.write_text(tx_text)
            rx.write_text(rx_text)
            code, result = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 0, result)
            self.assertEqual((result['txPairs'], result['txSha256']), (SAMPLES, TX_HASH))
            self.assertEqual((result['rxPairs'], result['rxSha256']), (SAMPLES, WIDE_HASH))

    def test_first_tx_delay_is_relative_and_late_tx_is_rejected(self):
        project = json.loads(FIXTURE.read_text())
        project['parts'][1]['props']['passbandMHz'] = .60
        with tempfile.TemporaryDirectory() as d:
            tx, rx = Path(d) / 'tx-delay.cpp', Path(d) / 'rx-delay.cpp'
            tx_text = TX.read_text().replace(
                '    auto tx =', '    u->set_time_now(uhd::time_spec_t(.040));\n    auto tx =')
            tx_text = tx_text.replace(
                '        md.end_of_burst',
                '        md.has_time_spec = first == 0;\n'
                '        md.time_spec = uhd::time_spec_t(.140);\n'
                '        md.end_of_burst')
            tx_text = tx_text.replace(
                '        first += count;',
                '        first += count;\n'
                '        if (u->get_time_now().to_ticks(1e6) != 140000 + static_cast<int64_t>(first)) return 21;')
            rx_text = RX.read_text().replace(
                '    rx->issue_stream_cmd(s);',
                '    u->set_time_now(uhd::time_spec_t(.125));\n    rx->issue_stream_cmd(s);')
            rx_text = rx_text.replace('!= static_cast<int64_t>(seen)',
                                      '!= 225000 + static_cast<int64_t>(seen)')
            self.assertIn('return 21;', tx_text)
            self.assertIn('!= 225000 + static_cast<int64_t>(seen) ||', rx_text)
            tx.write_text(tx_text)
            rx.write_text(rx_text)
            code, result = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 0, result)
            self.assertEqual((result['txPairs'], result['txSha256']), (SAMPLES, TX_HASH))
            self.assertEqual((result['rxPairs'], result['rxSha256']), (SAMPLES, WIDE_HASH))

            tx.write_text(tx_text.replace('uhd::time_spec_t(.140)', 'uhd::time_spec_t(.030)'))
            code, rejected = self.run_pair(project, tx=tx, rx=rx)
            self.assertEqual(code, 2, rejected)
            self.assertFalse(rejected['available'])
            self.assertIn('UHDSoapyTxStream::send() = -6', rejected['error'])

    def test_mismatched_independent_rx_is_not_a_success(self):
        project = json.loads(FIXTURE.read_text())
        with tempfile.TemporaryDirectory() as d:
            wrong = Path(d) / 'wrong.cpp'
            text = RX.read_text().replace('        capture.write(', '        block[0] = {};\n        capture.write(')
            self.assertNotEqual(text, RX.read_text())
            wrong.write_text(text)
            code, result = self.run_pair(project, rx=wrong)
        self.assertEqual(code, 2, result)
        self.assertFalse(result['available'])
        self.assertIn('receiver disagreed with the Workbench', result['error'])
