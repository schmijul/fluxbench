// Genuine UHD acceptance client: no sample files, no device-specific C++ APIs.
#include <array>
#include <chrono>
#include <complex>
#include <cstdlib>
#include <future>
#include <filesystem>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    constexpr size_t block = 320, blocks = 20;
    using Sample = std::complex<int16_t>;
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    auto tx = u->get_tx_stream(uhd::stream_args_t("sc16", "sc16"));
    auto rx = u->get_rx_stream(uhd::stream_args_t("sc16", "sc16"));
    uhd::stream_cmd_t start(uhd::stream_cmd_t::STREAM_MODE_START_CONTINUOUS);
    start.stream_now = true;
    rx->issue_stream_cmd(start);
    for (size_t i = 0; i < blocks; ++i) {
        std::array<Sample, block> input{}, output{};
        for (size_t j = 0; j < block; ++j) {
            const auto v = static_cast<int16_t>(i * block + j);
            input[j] = {v, static_cast<int16_t>(-v - 7)};
        }
        auto read = std::async(std::launch::async, [&] {
            uhd::rx_metadata_t md{};
            const auto n = rx->recv(output.data(), output.size(), md, 0.4);
            return n == block && md.error_code == uhd::rx_metadata_t::ERROR_CODE_NONE
                && md.has_time_spec && md.time_spec.to_ticks(1e6) == static_cast<int64_t>(i * block);
        });
        if (i == 0 && read.wait_for(std::chrono::milliseconds(15)) != std::future_status::timeout) return 5;
        uhd::tx_metadata_t md{};
        md.start_of_burst = i == 0;
        md.end_of_burst = i + 1 == blocks;
        const auto sent = tx->send(input.data(), input.size(), md, 0.4);
        if (!read.get() || sent != block || input != output) {
            std::cerr << "TX/RX differs at block " << i << '\n';
            return 3;
        }
    }
    uhd::stream_cmd_t stop(uhd::stream_cmd_t::STREAM_MODE_STOP_CONTINUOUS);
    rx->issue_stream_cmd(stop);
    uhd::rx_metadata_t md{};
    Sample extra{};
    if (rx->recv(&extra, 1, md, 0.03) || md.error_code != uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) return 4;
    if (std::filesystem::exists("tx-wire.sc16") || std::filesystem::exists("rx-wire.sc16")) return 6;
    std::cout << "Live UHD loopback: 6400 exact SC16 pairs, contiguous timestamps, stop/timeout\n";
}
