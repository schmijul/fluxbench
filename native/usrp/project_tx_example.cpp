// Trusted local UHD example: send two baseband tones in uneven blocks.
#include <algorithm>
#include <array>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample = std::complex<int16_t>;
    constexpr size_t total = 1937;
    constexpr double turn = 6.283185307179586;
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    auto tx = u->get_tx_stream(uhd::stream_args_t("sc16", "sc16"));
    for (size_t first = 0; first < total;) {
        std::array<Sample, 471> block{};
        const auto count = std::min(block.size(), total - first);
        for (size_t k = 0; k < count; ++k) {
            const double phase = turn * ((first + k) % 50) / 50;
            const auto i = std::lround(2400 * std::cos(phase) + 1200 * std::cos(11 * phase));
            const auto q = std::lround(2400 * std::sin(phase) + 1200 * std::sin(11 * phase));
            block[k] = Sample{static_cast<int16_t>(i), static_cast<int16_t>(q)};
        }
        uhd::tx_metadata_t md{};
        md.start_of_burst = first == 0;
        md.end_of_burst = first + count == total;
        if (tx->send(block.data(), count, md, 0.5) != count) return 3;
        first += count;
    }
}
