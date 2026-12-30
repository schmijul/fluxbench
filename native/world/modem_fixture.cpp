// Fixed benign test modem, not a downloaded or untrusted executable.
#include "client.hpp"
#include <algorithm>
#include <iostream>
#include <sstream>
#include <string_view>

static fluxbench::WorldClient::IQ sample(std::uint32_t i) {
    return {float(int(i%1024)-512)/1024.f,float(int((3*i)%2048)-1024)/2048.f};
}
int main(int argc, char** argv) {
    if (argc == 2 && std::string_view(argv[1]) == "--check-flush") {
        struct BrokenFlush : std::stringbuf {
            int sync() override { return -1; }
        } buffer;
        std::ostream output(&buffer);
        std::istringstream input;
        try {
            fluxbench::WorldClient client(input, output);
        } catch (const std::runtime_error& error) {
            // Must detect failed flush before attempting a blocking response read.
            return std::string_view(error.what()).find("flush failed") != std::string_view::npos
                && input.good() ? 0 : 1;
        }
        return 1;
    }
    try {
        std::ios::sync_with_stdio(false);
        std::cin.tie(nullptr);
        fluxbench::WorldClient client(std::cin,std::cout);
        constexpr std::uint32_t target=1000000;
        std::uint32_t sent=0, received=0, blocked=0;
        if(!client.receive(11).empty()) throw std::runtime_error("Unexpected initial RX");
        while(received<target) {
            if(sent<target) {
                std::vector<fluxbench::WorldClient::IQ> block;
                const auto n=std::min({client.capacity(),client.max_frame,target-sent});
                for(std::uint32_t i=0;i<n;++i) block.push_back(sample(sent+i));
                const auto accepted=client.send(block);
                if (accepted) {sent+=accepted;continue;}
                ++blocked; // caller keeps/recreates exact rejected data
                if(client.stop()) throw std::runtime_error("Stopped with pending samples");
            }
            const auto block=client.receive(8191);
            if(block.empty()) throw std::runtime_error("No queued RX samples");
            for(auto value:block) {
                if(value!=sample(received++)) throw std::runtime_error("RX mismatch");
            }
            if(client.sample_tick()!=received) throw std::runtime_error("Clock mismatch");
        }
        if(sent!=target || blocked==0 || !client.stop())
            throw std::runtime_error("Incomplete transfer/backpressure");
        std::cerr << "TX=" << sent << " RX=" << received << " blocked=" << blocked
                  << " ticks=" << client.sample_tick() << "\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << e.what() << "\n";
        return 1;
    }
}
