// One separately compiled TX program, using only the ordinary UHD API.
#include <algorithm>
#include <array>
#include <complex>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    using Sample=std::complex<int16_t>;
    constexpr size_t total=14983;
    auto u=uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    auto tx=u->get_tx_stream(uhd::stream_args_t("sc16","sc16"));
    for(size_t i=0;i<total;){
        std::array<Sample,471> input{};
        const auto count=std::min(input.size(),total-i);
        for(size_t j=0;j<count;++j){
            const auto v=static_cast<int16_t>(static_cast<int>((53*(i+j)+7)%32000)-16000);
            input[j]={v,static_cast<int16_t>(-v-13)};
        }
        uhd::tx_metadata_t md{};
        md.start_of_burst=i==0;
        md.end_of_burst=i+count==total;
        if(tx->send(input.data(),count,md,0.2)!=count)return 5;
        i+=count;
    }
    std::cout<<"TX sent "<<total<<" pairs\n";
}
