// Exec the unchanged pinned Ettus program with a bounded 20 kHz tone.
#include <cstdlib>
#include <unistd.h>
int main() {
    const auto* device = std::getenv("FLUXBENCH_UHD_ARGS");
    if (!device) return 4;
    const char* exe = "/flux-runtime/sysroot/usr/libexec/uhd/examples/tx_waveforms";
    const char* a[] = {
        exe, "--args", device, "--nsamps", "2048", "--rate", "1000000",
        "--freq", "915000000", "--spb", "256", "--wave-type", "SINE",
        "--wave-freq", "20000", "--ampl", "0.3", nullptr,
    };
    execv(exe, const_cast<char* const*>(a));
    return 127;
}
