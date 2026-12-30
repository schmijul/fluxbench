// Independent CF32 stream example: seven complex symbols plus two flush samples.
// Protocol checks also support a scripted peer on stdin for invalid responses.
#include "client.hpp"
#include <iostream>
#include <string_view>

using IQ = fluxbench::WorldClient::IQ;

int main(int argc, char **argv) {
    std::cin.tie(nullptr);
    fluxbench::WorldClient client(std::cin, std::cout);
    if (argc == 2) {
        const std::string_view mode(argv[1]);
        try {
            if (mode == "stop-pending") {
                if (client.send({IQ(.25f, -.5f)}) != 1) return 1;
                client.stop();
            } else if (mode == "overflow") {
                if (client.send(std::vector<IQ>(5)) != 5) return 1;
                client.send({IQ(.25f, -.5f)});
            } else if (mode == "unsolicited") {
                client.receive(1);
            } else {
                return 1;
            }
        } catch (const std::runtime_error&) {
            return 0;
        }
        return 1;
    }

    const std::vector<IQ> x{
        { .5f, .25f}, {-.5f, .5f}, { .25f,-.5f}, {0,.5f},
        {-.5f,-.5f}, { .25f, 0}, {0,-.25f}, {}, {}
    };
    if (client.capacity() != 5 || client.send({x.begin(), x.begin()+5}) != 5) return 2;
    const std::vector<IQ> second(x.begin()+5, x.end());
    if (client.send(second) != 0 || client.stop()) return 3;
    auto y = client.receive(4);
    if (y.size() != 4 || client.sample_tick() != 4 || client.send(second) != 4) return 4;
    auto rest = client.receive(7);
    y.insert(y.end(), rest.begin(), rest.end());
    if (y.size() != x.size() || client.sample_tick() != x.size()) return 5;
    for (std::size_t n=0; n<x.size(); ++n) {
        const auto echo = n<2 ? IQ{} : IQ(-x[n-2].imag(), x[n-2].real())/4.f;
        if (y[n] != x[n]/2.f + echo) return 6;
    }
    return client.stop() ? 0 : 7;
}
