#include "fluxbench_gpio.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <iostream>

namespace {

std::uint64_t setting(const char* name, std::uint64_t fallback) {
  const char* value = std::getenv(name);
  return value == nullptr ? fallback : std::stoull(value);
}

}  // namespace

int main() {
  try {
    const auto deadline_us = setting("FLUXBENCH_DEADLINE_US", 2000);
    const auto poll_us = setting("FLUXBENCH_POLL_US", 50);
    fluxbench::JsonLineTransport transport(std::cin, std::cout);
    fluxbench::ManualGpioDevice device(transport);
    fluxbench::VirtualClock clock(transport);
    constexpr std::uint32_t request_mask = 1u << 0;
    constexpr std::uint32_t acknowledge_mask = 1u << 1;
    device.set_direction(request_mask | acknowledge_mask, request_mask);
    device.write(request_mask, request_mask);
    std::uint64_t elapsed = 0;
    while (elapsed < deadline_us) {
      const auto step = std::min(poll_us, deadline_us - elapsed);
      clock.sleep_us(step);
      elapsed += step;
      if ((device.read(acknowledge_mask) & acknowledge_mask) != 0) return 0;
    }
    std::cerr << "Acknowledgment was not observed within " << deadline_us << " us.\n";
    return 3;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}
