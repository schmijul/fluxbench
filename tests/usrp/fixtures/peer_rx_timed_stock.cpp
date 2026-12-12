// Independent UHD capture: the RX clock starts 125 ms ahead of its own zero.
// The timed TX contributes a 100 ms delay, not the absolute TX timestamp.
#include <array>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample = std::complex<int16_t>;
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    u->set_time_now(uhd::time_spec_t(.125));
    auto rx = u->get_rx_stream(uhd::stream_args_t("sc16", "sc16"));
    uhd::stream_cmd_t s(uhd::stream_cmd_t::STREAM_MODE_START_CONTINUOUS);
    s.stream_now = true;
    rx->issue_stream_cmd(s);
    std::ofstream capture("/run/rx.sc16", std::ios::binary);
    if (!capture) return 4;
    size_t seen = 0;
    for (;;) {
        std::array<Sample, 197> block{};
        uhd::rx_metadata_t md{};
        const auto count = rx->recv(block.data(), block.size(), md, 0.5, true);
        if (!count && md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) break;
        if (!count || md.error_code != uhd::rx_metadata_t::ERROR_CODE_NONE ||
            !md.has_time_spec || md.time_spec.to_ticks(1e6) != 225000 + static_cast<int64_t>(seen) ||
            seen + count > 2048) return 5;
        capture.write(reinterpret_cast<const char*>(block.data()), count * sizeof(Sample));
        seen += count;
    }
    capture.close();
    return capture && seen == 2048 ? 0 : 6;
}
