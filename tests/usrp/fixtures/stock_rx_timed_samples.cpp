// Exec the unchanged pinned Ettus program with a finite RX arm at 90 ms.
#include <cstdlib>
#include <unistd.h>
int main() {
    const auto* device = std::getenv("FLUXBENCH_UHD_ARGS");
    if (!device) return 4;
    const char* exe = "/flux-runtime/sysroot/usr/libexec/uhd/examples/rx_timed_samples";
    const char* a[] = {
        exe, "--args", device, "--nsamps", "1937", "--rate", "1000000",
        "--secs", "0.09", "--wire", "sc16", nullptr,
    };
    execv(exe, const_cast<char* const*>(a));
    return 127;
}
