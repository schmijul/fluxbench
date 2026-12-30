// Local simulated QPSK link. Save the actual receive bytes on Linux x86-64.
#include "client.hpp"
#include <algorithm>
#include <fstream>
#include <iostream>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    std::cin.tie(nullptr);
    fluxbench::WorldClient client(std::cin, std::cout);
    std::ofstream capture(argv[1], std::ios::binary);
    constexpr unsigned count = 1000000;
    for (unsigned base = 0; base < count; ) {
        const auto size = std::min(count - base, 8191u);
        std::vector<fluxbench::WorldClient::IQ> block;
        for (auto k = base; k < base + size; ++k)
            block.emplace_back(k % 7 < 3 ? .25f : -.25f, k % 11 < 6 ? .25f : -.25f);
        if (client.send(block) != size) return 2;
        const auto received = client.receive(size);
        if (received != block) return 3;
        for (const auto sample : received) {
            const float pair[] = {sample.real(), sample.imag()};
            capture.write(reinterpret_cast<const char*>(pair), sizeof pair);
        }
        base += size;
    }
    capture.close();
    return capture && client.sample_tick() == count && client.stop() ? 0 : 4;
}
