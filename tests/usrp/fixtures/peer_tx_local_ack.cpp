#include <array>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample = std::complex<int16_t>;
    auto u = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    u->set_time_now(uhd::time_spec_t(.040));
    auto tx = u->get_tx_stream(uhd::stream_args_t("sc16", "sc16"));
    uhd::async_metadata_t event{};
    std::array<Sample, 1937> input{};
    for (size_t i = 0; i < input.size(); ++i)
        input[i] = {static_cast<int16_t>((i * 19) % 4096), static_cast<int16_t>((i * 97) % 4096)};
    uhd::tx_metadata_t md{};
    md.has_time_spec = true;
    md.time_spec = uhd::time_spec_t(.140);
    constexpr size_t first = 125;
    if (tx->send(input.data(), first, md, 1) != first) return 2;
    if (tx->recv_async_msg(event, .005)) return 3;
    md.has_time_spec = false;
    md.end_of_burst = true;
    // The pinned bridge sends this across several writes. The ACK must point
    // to the end of the last successfully enqueued fragment, not the first.
    if (tx->send(input.data() + first, input.size() - first, md, 1) != input.size() - first) return 4;
    if (!tx->recv_async_msg(event, .1)) { std::cerr << "No local UHD TX ACK\n"; return 5; }
    if (event.channel != 0 || !event.has_time_spec || event.time_spec.to_ticks(1e6) != 141937 ||
        event.event_code != uhd::async_metadata_t::EVENT_CODE_BURST_ACK) return 6;
    if (tx->recv_async_msg(event, .005)) return 7;
    // Rejected later timed sends, including ones marked EOB, must not create an ACK.
    md.has_time_spec = true;
    md.time_spec = uhd::time_spec_t(.010);
    try {
        tx->send(input.data(), 1, md, .1);
        return 8;
    } catch (const std::exception&) {}
    if (tx->recv_async_msg(event, .005)) return 9;
    std::cout << "One local peer TX ACK at the exact end of 1937 accepted pairs\n";
}
