// Independent FC32 UHD receiver: requantize the captured values exactly to verify the SC16 wire.
#include <array>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample = std::complex<int16_t>;
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    auto rx = u->get_rx_stream(uhd::stream_args_t("fc32", "sc16"));
    uhd::stream_cmd_t s(uhd::stream_cmd_t::STREAM_MODE_START_CONTINUOUS);
    s.stream_now = true;
    rx->issue_stream_cmd(s);
    std::ofstream capture("/run/rx.sc16", std::ios::binary);
    if (!capture) return 4;
    size_t seen = 0;
    for (;;) {
        std::array<std::complex<float>, 197> block{};
        uhd::rx_metadata_t md{};
        const auto count = rx->recv(block.data(), block.size(), md, 0.5, true);
        if (!count && md.error_code == uhd::rx_metadata_t::ERROR_CODE_TIMEOUT) break;
        if (!count || md.error_code != uhd::rx_metadata_t::ERROR_CODE_NONE ||
            !md.has_time_spec || md.time_spec.to_ticks(1e6) != static_cast<int64_t>(seen) ||
            seen + count > 2048) return 5;
        std::array<Sample, 197> restored{};
        for (size_t i = 0; i < count; ++i) {
            const float a = block[i].real() * 32768.0f;
            const float b = block[i].imag() * 32768.0f;
            if (!(a >= -32768.0f && a <= 32767.0f && b >= -32768.0f && b <= 32767.0f)) return 7;
            restored[i] = Sample{static_cast<int16_t>(a), static_cast<int16_t>(b)};
            if (restored[i].real() != a || restored[i].imag() != b) return 8;
        }
        capture.write(reinterpret_cast<const char*>(restored.data()), count * sizeof(Sample));
        seen += count;
    }
    capture.close();
    return capture ? 0 : 6;
}
