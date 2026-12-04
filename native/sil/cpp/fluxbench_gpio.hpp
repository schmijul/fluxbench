#pragma once

#include <cstdint>
#include <iosfwd>
#include <stdexcept>
#include <string>

namespace fluxbench {

class ProtocolError : public std::runtime_error {
 public:
  ProtocolError(std::string code, const std::string& message);
  const std::string& code() const noexcept { return code_; }

 private:
  std::string code_;
};

class JsonLineTransport {
 public:
  JsonLineTransport(std::istream& input, std::ostream& output);
  std::uint64_t request(const std::string& operation, const std::string& fields, const std::string& result_key);

 private:
  std::istream& input_;
  std::ostream& output_;
  std::uint64_t request_id_ = 0;
};

class ManualGpioDevice {
 public:
  ManualGpioDevice(JsonLineTransport& transport, std::string bank = "FP0");
  std::uint32_t set_direction(std::uint32_t mask, std::uint32_t output_bits);
  std::uint32_t write(std::uint32_t mask, std::uint32_t value);
  std::uint32_t read(std::uint32_t mask);

 private:
  JsonLineTransport& transport_;
  std::string bank_;
};

class VirtualClock {
 public:
  explicit VirtualClock(JsonLineTransport& transport) : transport_(transport) {}
  std::uint64_t sleep_us(std::uint64_t duration);

 private:
  JsonLineTransport& transport_;
};

}  // namespace fluxbench
