"""Acceptance tests for developer-selected C++ and the offline process boundary."""
import os
from pathlib import Path
import tempfile
import unittest

from test_virtual_usrp import RUN, cli

QUERY_CLIENT = r"""
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>
int main() {
    namespace fs = std::filesystem;
    if (fs::exists("/home") || fs::exists("/sys") || fs::exists("/dev/bus/usb")
        || fs::exists("/run/carryover") || fs::exists("/workspace")
        || !fs::exists("/input/client.cpp")) return 5;
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    if (u->get_rx_num_channels() != 1) return 6;
    std::cout << u->get_mboard_name() << " / " << u->get_rx_num_channels();
}
"""
STREAM_CLIENT = r"""
#include <array>
#include <complex>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>
int main() {
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    u->set_tx_rate(1e6);
    u->set_rx_rate(1e6);
    using Sample = std::complex<int16_t>;
    std::array<Sample,4> sent{Sample{17, -85}, {42, 18}, {-25, -95}, {7, 0}}, got{};
    {
        auto tx = u->get_tx_stream(uhd::stream_args_t("sc16","sc16"));
        uhd::tx_metadata_t m{};
        m.start_of_burst = m.end_of_burst = true;
        if (tx->send(sent.data(), sent.size(), m, 0.1) != sent.size()) return 7;
    }
    std::filesystem::copy_file("tx-wire.sc16", "rx-wire.sc16");
    auto rx = u->get_rx_stream(uhd::stream_args_t("sc16","sc16"));
    uhd::stream_cmd_t c(uhd::stream_cmd_t::STREAM_MODE_NUM_SAMPS_AND_DONE);
    c.stream_now = true;
    c.num_samps = sent.size();
    rx->issue_stream_cmd(c);
    uhd::rx_metadata_t m{};
    if (rx->recv(got.data(), got.size(), m, 0.1) != sent.size() ||
        m.error_code != uhd::rx_metadata_t::ERROR_CODE_NONE || got != sent) return 8;
    std::cout << "Custom UHD round trip: 4 exact SC16 pairs";
}
"""


class LocalInputs(unittest.TestCase):
    def test_only_bounded_regular_text_is_snapshotted(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            selected = root / "source.cpp"
            output = root / "copy.cpp"
            for data in (b"", b"x" * (RUN.SOURCE_LIMIT + 1), b"\0"):
                selected.write_bytes(data)
                with self.assertRaises(RUN.Unavailable):
                    RUN.snapshot_source(selected, output)
            fifo = root / "fifo.cpp"
            os.mkfifo(fifo)
            with self.assertRaises(RUN.Unavailable):
                RUN.snapshot_source(fifo, output)
            selected.write_bytes(b"int main(){}")
            link = root / "link.cpp"
            link.symlink_to(selected)
            with self.assertRaises(OSError):
                RUN.snapshot_source(link, output)
            RUN.snapshot_source(selected, output)
            self.assertEqual(selected.read_bytes(), output.read_bytes())

    def test_supervisor_enforces_wall_clock_and_output(self):
        from unittest.mock import patch
        with patch.object(RUN, "CLIENT_WALL_SECONDS", 0.1):
            with self.assertRaisesRegex(RUN.Unavailable, "wall clock"):
                RUN.bounded_client_command(["/bin/sleep", "5"])
        with self.assertRaisesRegex(RUN.Unavailable, "output limit"):
            RUN.bounded_client_command(["/usr/bin/yes"])


@unittest.skipUnless(os.environ.get("FLUXBENCH_UHD_RUNTIME"), "no local pinned UHD runtime")
class RealSourceUhd(unittest.TestCase):
    def run_source(self, code, name="selected source.cpp"):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            source = work / name
            source.write_text(code)
            result = cli(Path(os.environ["FLUXBENCH_UHD_RUNTIME"]).resolve(),
                         "run-source", "--source", source)
            self.assertEqual(list(work.iterdir()), [source])
            self.assertEqual(source.read_text(), code)
            return result

    def test_independent_clients_load_uhd_and_verify_sc16(self):
        for source, expected in ((QUERY_CLIENT, "FluxBench SC16 offline endpoint / 1"),
                                 (STREAM_CLIENT, "Custom UHD round trip: 4 exact SC16 pairs")):
            code, result = self.run_source(source)
            self.assertEqual(code, 0, result)
            self.assertTrue(result["virtualOnly"])
            self.assertIn(expected, result["output"])

    def test_virtual_antenna_accepts_only_the_advertised_port(self):
        code, result = self.run_source(r"""
#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>
#include <uhd/usrp/multi_usrp.hpp>
int main() {
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    for (const bool tx : {false, true}) {
        const auto antennas = tx ? u->get_tx_antennas() : u->get_rx_antennas();
        if (antennas.size() != 1 || antennas.front() != "VIRTUAL") return 7;
        const auto select = [&](const std::string& name) {
            if (tx) u->set_tx_antenna(name); else u->set_rx_antenna(name);
        };
        select("VIRTUAL");
        bool rejected = false;
        try {
            select(tx ? "TX/RX" : "RX2");
        } catch (const std::exception& e) {
            rejected = std::string(e.what()).find("VIRTUAL antenna only") != std::string::npos;
        }
        if (!rejected || (tx ? u->get_tx_antenna() : u->get_rx_antenna()) != "VIRTUAL") return 8;
    }
    std::cout << "Unsupported antenna rejected on both UHD directions";
}
""")
        self.assertEqual(code, 0, result)
        self.assertIn("Unsupported antenna rejected", result["output"])

    def test_compile_error_does_not_run(self):
        code, result = self.run_source('#error build must fail')
        self.assertEqual(code, 2, result)
        self.assertIn("build must fail", result["error"])
        self.assertNotIn("Running against", result["error"])

    def test_excess_output_is_a_failure_and_tmpfs_does_not_persist(self):
        code, result = self.run_source(
            '#include <cstdio>\nint main(){ FILE* f=fopen("carryover","w"); '
            'if (!f) return 15; fclose(f); for(int i=0;i<10000;i++) putchar(65); }')
        self.assertEqual(code, 2, result)
        self.assertIn("8192-byte combined output limit", result["error"])
        code, result = self.run_source(QUERY_CLIENT)
        self.assertEqual(code, 0, result)
