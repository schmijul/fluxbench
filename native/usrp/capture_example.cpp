// A small stock-libuhd host client; the virtual radio, not this client, writes TX I/Q.
#include <uhd/usrp/multi_usrp.hpp>
#include <array>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <iostream>

int main() {
    const char* target = std::getenv("FLUXBENCH_UHD_ARGS");
    if (!target) {
        std::cerr << "Use FluxBench run-source for the offline target.\n";
        return 2;
    }
    const auto radio = uhd::usrp::multi_usrp::make(target);
    radio->set_tx_rate(1'000'000);
    const auto tx = radio->get_tx_stream(uhd::stream_args_t("sc16", "sc16"));
    using IQ = std::complex<std::int16_t>;
    std::array<IQ, 2048> samples{};
    constexpr double tau = 6.283185307179586;
    for (std::size_t n = 0; n < samples.size(); ++n) {
        const double a = tau * 0.020 * n, b = tau * 0.220 * n;
        samples[n] = IQ(std::lround(12000 * std::cos(a) + 6000 * std::cos(b)),
                        std::lround(12000 * std::sin(a) + 6000 * std::sin(b)));
    }
    uhd::tx_metadata_t metadata{};
    metadata.start_of_burst = metadata.end_of_burst = true;
    const auto count = tx->send(samples.data(), samples.size(), metadata, 0.2);
    std::cout << count << " SC16 pairs sent to the offline virtual USRP.\n";
    return count == samples.size() ? 0 : 1;
}
