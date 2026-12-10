// One separately compiled RX program, using only the ordinary UHD API.
#include <algorithm>
#include <array>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample=std::complex<int16_t>;
    constexpr size_t total=14983;
    auto u=uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    auto rx=u->get_rx_stream(uhd::stream_args_t("sc16","sc16"));
    uhd::stream_cmd_t s(uhd::stream_cmd_t::STREAM_MODE_START_CONTINUOUS);
    s.stream_now=true;rx->issue_stream_cmd(s);
    for(size_t i=0;i<total;){
        std::array<Sample,197> output{};
        uhd::rx_metadata_t md{};
        const auto n=rx->recv(output.data(),std::min(output.size(),total-i),md,0.4,true);
        if(!n||md.error_code!=uhd::rx_metadata_t::ERROR_CODE_NONE||!md.has_time_spec||
            md.time_spec.to_ticks(1e6)!=static_cast<int64_t>(i)){
            std::cerr<<"RX metadata mismatch "<<i<<' '<<n<<' '<<md.strerror()<<'\n';
            return 6;
        }
        for(size_t j=0;j<n;++j){
            const auto v=static_cast<int16_t>(static_cast<int>((53*(i+j)+7)%32000)-16000);
            if(output[j]!=Sample{v,static_cast<int16_t>(-v-13)})return 7;
        }
        i+=n;
    }
    uhd::rx_metadata_t md{};
    Sample extra{};
    if(rx->recv(&extra,1,md,0.05)||md.error_code!=uhd::rx_metadata_t::ERROR_CODE_TIMEOUT)return 8;
    if(std::filesystem::exists("tx-wire.sc16") || std::filesystem::exists("rx-wire.sc16"))return 9;
    std::cout<<"RX verified "<<total<<" exact I/Q pairs, contiguous timestamps and end-of-input timeout\n";
}
