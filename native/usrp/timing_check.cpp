// Fixed local acceptance test exercising the public, genuine libuhd API.
#include <uhd/usrp/multi_usrp.hpp>
#include <uhd/types/metadata.hpp>
#include <uhd/types/stream_cmd.hpp>
#include <complex>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <vector>

using Sample=std::complex<int16_t>;
using Time=uhd::time_spec_t;
static Time timeNs(long long ns) {return Time::from_ticks(ns,1e9);}
static void require(bool yes, const char* message) {
    if (!yes) throw std::runtime_error(message);
}

int main() try {
    const auto radio=uhd::usrp::multi_usrp::make("type=soapy,driver=fluxbench,serial=FLUXBENCH-VIRTUAL-1");
    radio->set_tx_rate(1e6);
    radio->set_rx_rate(1e6);
    radio->set_time_now(timeNs(1'000'000));
    require(radio->get_time_now().to_ticks(1e9)==1'000'000,"set/get virtual clock mismatch");

    std::vector<Sample> samples(1300), capture(1300);
    for (size_t i=0;i<samples.size();++i)
        samples[i]=Sample(static_cast<int16_t>(i*7),static_cast<int16_t>(-static_cast<int>(i)*3));
    {
        auto tx=radio->get_tx_stream(uhd::stream_args_t("sc16","sc16"));
        uhd::tx_metadata_t send;
        send.has_time_spec=true;send.start_of_burst=true;send.end_of_burst=true;
        send.time_spec=timeNs(3'000'000);
        require(tx->send(samples.data(),samples.size(),send,0.2)==samples.size(),"timed TX short");
        require(radio->get_time_now().to_ticks(1e9)==4'300'000,"timed TX did not advance device clock");
        send.time_spec=timeNs(2'000'000);
        require(tx->send(samples.data(),1,send,0.2)==1,"late TX did not consume host sample");
        uhd::async_metadata_t late;
        require(tx->recv_async_msg(late,0.2),"late TX did not deliver async metadata");
        require(late.event_code==uhd::async_metadata_t::EVENT_CODE_TIME_ERROR&&late.has_time_spec
                  &&late.time_spec.to_ticks(1e9)==2'000'000,"late TX metadata mismatch");
        require(!tx->recv_async_msg(late,0.01),"late TX error was emitted again");
        require(radio->get_time_now().to_ticks(1e9)==4'300'000,"dropped TX advanced clock");
    }
    require(std::filesystem::file_size("tx-wire.sc16")==samples.size()*4,"late TX contaminated capture");
    std::filesystem::copy_file("tx-wire.sc16","rx-wire.sc16");

    auto rx=radio->get_rx_stream(uhd::stream_args_t("sc16","sc16"));
    uhd::stream_cmd_t start(uhd::stream_cmd_t::STREAM_MODE_NUM_SAMPS_AND_DONE);
    start.stream_now=false;start.time_spec=timeNs(4'000'000);start.num_samps=samples.size();
    rx->issue_stream_cmd(start);
    uhd::rx_metadata_t read;
    require(rx->recv(capture.data(),capture.size(),read,0.1,true)==0&&
              read.error_code==uhd::rx_metadata_t::ERROR_CODE_LATE_COMMAND,"late RX command not surfaced in metadata");

    start.time_spec=timeNs(5'000'000);
    rx->issue_stream_cmd(start);
    size_t cursor=0;
    for (size_t packetSize:{512,512,276}) {
        require(rx->recv(capture.data()+cursor,capture.size()-cursor,read,0.2,true)==packetSize,
                "timed RX packet size mismatch");
        require(read.error_code==uhd::rx_metadata_t::ERROR_CODE_NONE&&read.has_time_spec&&
                  read.time_spec.to_ticks(1e9)==5'000'000+1000*static_cast<long long>(cursor),
                "timed RX metadata mismatch");
        cursor+=packetSize;
        require(read.end_of_burst==(cursor==capture.size()),"finite RX burst marker mismatch");
    }
    require(samples==capture,"timed round trip changed I/Q bytes");
    require(radio->get_time_now().to_ticks(1e9)==6'300'000,"timed RX did not advance device clock");
    require(rx->recv(capture.data(),1,read,0.01,true)==0&&
              read.error_code==uhd::rx_metadata_t::ERROR_CODE_TIMEOUT,"samples escaped finite RX command");
    std::cout << "Timed libuhd TX/RX passed: 1300 exact I/Q pairs, late RX and TX metadata, 3 timestamps, finite burst." << std::endl;
    return 0;
} catch(const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
