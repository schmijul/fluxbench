#include <algorithm>
#include <array>
#include <complex>
#include <cstdlib>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample = std::complex<float>;
    constexpr size_t total = 1937;
    // Include both rails, overflow on both sides, and positive/negative half ties.
    constexpr std::array<Sample, 6> input{{
        {0, 0}, {.25f, -.5f}, {1, -1}, {2, -2},
        {.5f/32768, -.5f/32768}, {1.5f/32768, -1.5f/32768}
    }};
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    auto tx = u->get_tx_stream(uhd::stream_args_t("fc32", "sc16"));
    for (size_t first = 0; first < total;) {
        std::array<Sample, 471> block{};
        const auto count = std::min(block.size(), total - first);
        for (size_t k = 0; k < count; ++k)
            block[k] = input[(first + k) % input.size()];
        uhd::tx_metadata_t md{};
        md.start_of_burst = first == 0;
        md.end_of_burst = first + count == total;
        if (tx->send(block.data(), count, md, 0.5) != count) return 3;
        first += count;
    }
}
