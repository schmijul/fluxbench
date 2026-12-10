// Independent UHD receiver for a bounded, explicitly supplied virtual SC16 input.
#include <uhd/usrp/multi_usrp.hpp>
#include <array>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <string>

int main() {
    const char* target = std::getenv("FLUXBENCH_UHD_ARGS");
    const char* pair_count = std::getenv("FLUXBENCH_RX_PAIRS");
    if (!target || !pair_count) {
        std::cerr << "Use FluxBench run-source with --rx-input.\n";
        return 2;
    }
    const auto count = std::stoul(pair_count);
    using IQ = std::complex<std::int16_t>;
    std::array<IQ, 2048> received{};
    if (count < 1 || count > received.size()) return 2;
    const auto radio = uhd::usrp::multi_usrp::make(target);
    radio->set_rx_rate(1'000'000);
    const auto rx = radio->get_rx_stream(uhd::stream_args_t("sc16", "sc16"));
    uhd::stream_cmd_t start(uhd::stream_cmd_t::STREAM_MODE_NUM_SAMPS_AND_DONE);
    start.stream_now = true;
    start.num_samps = count;
    rx->issue_stream_cmd(start);
    std::size_t offset = 0;
    for (; offset < count;) {
        uhd::rx_metadata_t metadata{};
        const auto n = rx->recv(received.data() + offset, count - offset, metadata, 0.2, true);
        if (!n || metadata.error_code != uhd::rx_metadata_t::ERROR_CODE_NONE
            || metadata.end_of_burst != (offset + n == count)) return 3;
        offset += n;
    }
    uhd::rx_metadata_t end{};
    IQ extra{};
    if (rx->recv(&extra, 1, end, 0.01, true) || end.error_code != uhd::rx_metadata_t::ERROR_CODE_TIMEOUT)
        return 4;
    std::uint64_t checksum = 14695981039346656037ull;
    for (std::size_t i = 0; i < offset; ++i) {
        for (const auto value : {received[i].real(), received[i].imag()}) {
            const auto v = static_cast<std::uint16_t>(value);
            for (const auto octet : {v & 255, v >> 8}) {
                checksum ^= static_cast<std::uint64_t>(octet);
                checksum *= 1099511628211ull;
            }
        }
    }
    std::cout << offset << " SC16 pairs received (finite EOB), FNV-1a 64: " << std::hex << checksum << '\n';
}
