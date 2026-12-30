#pragma once

// Developer-owned local byte transport. stdout/stdin are protocol streams,
// never logs. No process launch, network connection or radio driver.
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstring>
#include <istream>
#include <limits>
#include <ostream>
#include <stdexcept>
#include <vector>

namespace fluxbench {

class WorldClient {
public:
    using IQ = std::complex<float>;
    static constexpr std::uint32_t max_frame = 16384;

    WorldClient(std::istream& from_world, std::ostream& to_world)
        : input_(from_world), output_(to_world) {
        request(0,0);
        flush();
        auto r = reply();
        if (r.status != 0 || !r.count || r.count > 262144 || r.tick != 0)
            throw std::runtime_error("Invalid RF World pipe greeting");
        capacity_ = r.count;
    }
    WorldClient(const WorldClient&) = delete;
    WorldClient& operator=(const WorldClient&) = delete;

    std::uint32_t capacity() const noexcept { return capacity_; }
    std::uint64_t sample_tick() const noexcept { return tick_; }

    // All or nothing. A zero return leaves caller ownership of every sample.
    std::uint32_t send(const std::vector<IQ>& samples) {
        if (closed_ || samples.empty() || samples.size() > max_frame || samples.size() > capacity_)
            throw std::invalid_argument("Invalid RF World TX frame");
        for (auto v : samples) {
            if (!std::isfinite(v.real()) || !std::isfinite(v.imag()))
                throw std::invalid_argument("Nonfinite RF World TX IQ");
        }
        request(1, static_cast<std::uint32_t>(samples.size()));
        for (auto v : samples) { write_float(v.real()); write_float(v.imag()); }
        flush();
        auto r = reply();
        if (r.tick != tick_ || r.count > capacity_ - pending_
            || (r.status == 0 ? r.count != samples.size() : r.count != 0))
            throw std::runtime_error("Unexpected RF World TX acknowledgement");
        pending_ += r.count;
        return r.count;
    }

    // May return less than requested, including zero on backpressure.
    std::vector<IQ> receive(std::uint32_t count) {
        if (closed_ || !count || count > max_frame)
            throw std::invalid_argument("Invalid RF World RX request");
        request(2,count);
        flush();
        auto r = reply();
        if (r.count > count || r.count > pending_ || (r.status == 0 ? r.count == 0 : r.count != 0)
            || r.tick < tick_ || r.tick-tick_ != r.count)
            throw std::runtime_error("Unexpected RF World RX acknowledgement");
        std::vector<IQ> result;
        result.reserve(r.count);
        for (std::uint32_t i=0; i<r.count; ++i) {
            const float re=read_float(), im=read_float();
            if (!std::isfinite(re) || !std::isfinite(im))
                throw std::runtime_error("Nonfinite RF World RX IQ");
            result.emplace_back(re, im);
        }
        pending_ -= r.count;
        tick_=r.tick;
        return result;
    }

    // False means RX samples remain queued. Drain them and retry.
    bool stop() {
        if (closed_) return true;
        request(3,0);
        flush();
        auto r=reply();
        if (r.count || r.tick != tick_ || (r.status == 0) != (pending_ == 0))
            throw std::runtime_error("Invalid RF World stop acknowledgement");
        closed_=r.status == 0;
        return closed_;
    }

private:
    static_assert(sizeof(float)==4 && std::numeric_limits<float>::is_iec559,
                  "RF World pipe requires IEC 559 float32");
    std::istream& input_;
    std::ostream& output_;
    std::uint32_t capacity_=0, pending_=0;
    std::uint64_t tick_=0;
    bool closed_=false;

    struct Reply { std::uint32_t status,count; std::uint64_t tick; };
    void write_le(std::uint64_t value,int bytes) {
        for (int i=0;i<bytes;++i) {
            const unsigned char c=static_cast<unsigned char>(value>>(8*i));
            output_.write(reinterpret_cast<const char*>(&c),1);
        }
        if (!output_) throw std::runtime_error("RF World pipe write failed");
    }
    std::uint64_t read_le(int bytes) {
        std::uint64_t value=0;
        for(int i=0;i<bytes;++i) {
            const auto c=input_.get();
            if (c==std::istream::traits_type::eof())
                throw std::runtime_error("Incomplete RF World pipe response");
            value|=static_cast<std::uint64_t>(static_cast<unsigned char>(c))<<(8*i);
        }
        return value;
    }
    void flush() {
        output_.flush();
        if (!output_) throw std::runtime_error("RF World pipe flush failed");
    }
    void request(std::uint32_t op,std::uint32_t count) {
        output_.write("FBW1",4);
        write_le(op,4);write_le(count,4);
    }
    Reply reply() {
        char magic[4];
        if (!input_.read(magic,4) || std::memcmp(magic,"FBW1",4)!=0)
            throw std::runtime_error("Invalid RF World pipe response");
        Reply r{static_cast<std::uint32_t>(read_le(4)),static_cast<std::uint32_t>(read_le(4)),read_le(8)};
        if (r.status>1) throw std::runtime_error("Unknown RF World pipe status");
        return r;
    }
    void write_float(float v) {
        std::uint32_t bits;std::memcpy(&bits,&v,4);write_le(bits,4);
    }
    float read_float() {
        const auto bits=static_cast<std::uint32_t>(read_le(4));
        float v;std::memcpy(&v,&bits,4);return v;
    }
};

} // namespace fluxbench
