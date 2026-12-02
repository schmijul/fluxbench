#include "fluxbench_gpio.hpp"

#include <istream>
#include <ostream>
#include <regex>
#include <sstream>
#include <utility>

namespace fluxbench {
namespace {

std::string quote(const std::string& value) {
  std::ostringstream result;
  result << '"';
  for (const char character : value) {
    if (character == '"' || character == '\\') result << '\\';
    result << character;
  }
  result << '"';
  return result.str();
}

std::uint64_t number_field(const std::string& line, const std::string& key) {
  const std::regex expression("\\\"" + key + "\\\"\\s*:\\s*([0-9]+)");
  std::smatch match;
  if (!std::regex_search(line, match, expression)) throw ProtocolError("INVALID_RESPONSE", "missing numeric field " + key);
  return std::stoull(match[1].str());
}

std::string string_field(const std::string& line, const std::string& key, const std::string& fallback) {
  const std::regex expression("\\\"" + key + "\\\"\\s*:\\s*\\\"([^\\\"]*)\\\"");
  std::smatch match;
  return std::regex_search(line, match, expression) ? match[1].str() : fallback;
}

}  // namespace

ProtocolError::ProtocolError(std::string code, const std::string& message)
    : std::runtime_error(code + ": " + message), code_(std::move(code)) {}

JsonLineTransport::JsonLineTransport(std::istream& input, std::ostream& output) : input_(input), output_(output) {}

std::uint64_t JsonLineTransport::request(const std::string& operation, const std::string& fields,
                                         const std::string& result_key) {
  ++request_id_;
  output_ << "{\"id\":" << request_id_ << ",\"op\":" << quote(operation);
  if (!fields.empty()) output_ << ',' << fields;
  output_ << "}\n" << std::flush;
  std::string response;
  if (!std::getline(input_, response)) throw ProtocolError("TRANSPORT_CLOSED", "GPIO service closed the JSON Lines stream");
  if (number_field(response, "id") != request_id_) throw ProtocolError("RESPONSE_MISMATCH", "response id does not match request");
  if (response.find("\"ok\":true") == std::string::npos) {
    throw ProtocolError(string_field(response, "code", "GPIO_ERROR"), string_field(response, "message", "operation failed"));
  }
  return number_field(response, result_key);
}

ManualGpioDevice::ManualGpioDevice(JsonLineTransport& transport, std::string bank)
    : transport_(transport), bank_(std::move(bank)) {}

std::uint32_t ManualGpioDevice::set_direction(std::uint32_t mask, std::uint32_t output_bits) {
  const auto fields = "\"bank\":" + quote(bank_) + ",\"mask\":" + std::to_string(mask) +
                      ",\"value\":" + std::to_string(output_bits);
  return static_cast<std::uint32_t>(transport_.request("set_direction", fields, "value"));
}

std::uint32_t ManualGpioDevice::write(std::uint32_t mask, std::uint32_t value) {
  const auto fields = "\"bank\":" + quote(bank_) + ",\"mask\":" + std::to_string(mask) +
                      ",\"value\":" + std::to_string(value);
  return static_cast<std::uint32_t>(transport_.request("write", fields, "value"));
}

std::uint32_t ManualGpioDevice::read(std::uint32_t mask) {
  const auto fields = "\"bank\":" + quote(bank_) + ",\"mask\":" + std::to_string(mask);
  return static_cast<std::uint32_t>(transport_.request("read", fields, "value"));
}

std::uint64_t VirtualClock::sleep_us(std::uint64_t duration) {
  return transport_.request("sleep_us", "\"duration\":" + std::to_string(duration), "cycles");
}

}  // namespace fluxbench
