// One persistent synchronous DUT. Every transaction advances whole clock
// periods. No implicit tail clocks, reset, or pipeline flush between batches.
#include "Vstream.h"
#include "verilated.h"

#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

static int signed_word(unsigned word) {
    return (word & 0x8000U) ? static_cast<int>(word) - 65536 : static_cast<int>(word);
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    const auto period = std::strtoull(argv[1], nullptr, 10);
    if (period < 5000 || period > 1000000000ULL) return 2;
    VerilatedContext context;
    context.threads(1);
    Vstream dut{&context};
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::uint64_t cursor = 0;
    char op;
    int count, stride, gpio;
    while (std::cin >> op) {
        if (op == 'X') break;
        if (op != 'S' && op != 'I' && op != 'R') return 2;
        if (!(std::cin >> count >> stride >> gpio)) return 2;
        if (count < 1 || count > 65536 || stride < 1 || stride > 128 ||
            gpio < 0 || gpio > 255 || count * stride > 65536) return 2;
        if (op != 'S' && stride != 1) return 2;
        if (op == 'S' && count > 8192) return 2;
        // Reject the entire request before mutating the model or its clock.
        std::vector<std::pair<int, int>> iq;
        if (op == 'S') {
            iq.resize(count);
            for (auto &sample : iq) {
                if (!(std::cin >> sample.first >> sample.second)) return 2;
                if (sample.first < -32768 || sample.first > 32767 ||
                    sample.second < -32768 || sample.second > 32767) return 2;
            }
        }
        for (int n = 0; n < count * stride; ++n) {
            const bool valid = op == 'S' && n % stride == 0;
            dut.clk = 0;
            dut.rst = op == 'R';
            dut.in_valid = valid;
            dut.in_i = valid ? iq[n / stride].first : 0;
            dut.in_q = valid ? iq[n / stride].second : 0;
            dut.gpio_in = gpio;
            dut.eval();
            if (context.gotFinish()) return 3;
            context.timeInc(period / 2);
            dut.clk = 1;
            dut.eval();
            if (context.gotFinish()) return 3;
            if (dut.out_valid) {
                std::cout << "O " << cursor << ' ' << signed_word(dut.out_i) << ' '
                          << signed_word(dut.out_q) << ' ' << unsigned(dut.gpio_out) << '\n';
            }
            context.timeInc(period - period / 2);
            dut.clk = 0;
            dut.eval();
            if (context.gotFinish()) return 3;
            ++cursor;
        }
        std::cout << "D " << cursor << '\n' << std::flush;
    }
    dut.final();
    return 0;
}
