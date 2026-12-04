#pragma once

// Define FLUXBENCH_ENABLE_UHD and compile/link with UHD only for an explicitly
// selected physical-device run. The SIL build never opens hardware.
#ifdef FLUXBENCH_ENABLE_UHD
#include <uhd/usrp/multi_usrp.hpp>

#include <cstdint>
#include <string>
#include <utility>

namespace fluxbench {

class UhdManualGpioDevice {
 public:
  explicit UhdManualGpioDevice(uhd::usrp::multi_usrp::sptr device, std::string bank = "FP0")
      : device_(std::move(device)), bank_(std::move(bank)) {}

  std::uint32_t set_direction(std::uint32_t mask, std::uint32_t output_bits) {
    device_->set_gpio_attr(bank_, "CTRL", 0, mask);
    device_->set_gpio_attr(bank_, "DDR", output_bits, mask);
    return static_cast<std::uint32_t>(device_->get_gpio_attr(bank_, "DDR"));
  }

  std::uint32_t write(std::uint32_t mask, std::uint32_t value) {
    device_->set_gpio_attr(bank_, "OUT", value, mask);
    return static_cast<std::uint32_t>(device_->get_gpio_attr(bank_, "OUT"));
  }

  std::uint32_t read(std::uint32_t mask) {
    return static_cast<std::uint32_t>(device_->get_gpio_attr(bank_, "READBACK")) & mask;
  }

 private:
  uhd::usrp::multi_usrp::sptr device_;
  std::string bank_;
};

}  // namespace fluxbench
#endif
