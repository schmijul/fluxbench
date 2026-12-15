// FluxBench deterministic one-channel SC16 virtual endpoint.
#include <SoapySDR/Device.hpp>
#include <SoapySDR/Registry.hpp>
#include <SoapySDR/Constants.h>
#include <SoapySDR/Errors.h>
#include <SoapySDR/Version.hpp>
#include <cstdio>
#include <cstdlib>
#include <cerrno>
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <cmath>
#include <array>
#include <condition_variable>
#include <cstdint>
#include <cstring>
#include <algorithm>
#include <chrono>
#include <charconv>
#include <thread>
#include <memory>
#include <mutex>
#include <stdexcept>
using namespace SoapySDR;
namespace {
constexpr size_t MAX_PAIRS = 2048;
constexpr size_t LIVE_CAPACITY = 4096;
constexpr size_t STREAM_MTU = 512;
long long configuredPairRate() {
 const char* rate=std::getenv("FLUXBENCH_PAIR_SAMPLE_RATE");
 return rate && std::strcmp(rate,"2000000")==0 ? 2000000 : 1000000;
}
constexpr long long MAX_TIME_NS = 9'000'000'000'000'000LL;
struct State {
 int dir;
 bool floatHost=false;
 std::FILE *f{};
 bool active=false, lateRx=false, finiteRx=false, endRx=false, droppingTx=false;
 size_t pos=0, remaining=0, discarded=0;
 long long next=0;
 int status=SOAPY_SDR_TIMEOUT, statusFlags=0;
 long long statusTime=0;
 int peer=-1;
 std::array<uint32_t,STREAM_MTU> peerPacket{};
 size_t peerOffset=0, peerSize=0;
 bool peerStarted=false;
 long long peerRxGate=-1;
 ~State(){if(f)std::fclose(f);}
};
struct Window {
 size_t first=0, count=0;
};
Window expectedWindow(){
 const char* text=std::getenv("FLUXBENCH_RX_WINDOW");
 if(!text)return {};
 const char* end=text+std::strlen(text);
 const char* colon=std::find(text,end,':');
 Window w;
 if(colon!=end){
  const auto a=std::from_chars(text,colon,w.first);
  const auto b=std::from_chars(colon+1,end,w.count);
  if(a.ec==std::errc{} && a.ptr==colon && b.ec==std::errc{} && b.ptr==end &&
     w.first<MAX_PAIRS && w.count>0 && w.count<=MAX_PAIRS-w.first)return w;
 }
 throw std::runtime_error("Invalid FluxBench Workbench RX window");
}
bool validTime(long long t) { return t>=0 && t<=MAX_TIME_NS; }
int waitPeer(int fd,short events,long timeout){
 const auto us=std::clamp<long>(timeout,0,100'000);
 pollfd p{fd,events,0};
 const int r=::poll(&p,1,int((us+999)/1000));
 if(r==0 || (r<0 && errno==EINTR))return SOAPY_SDR_TIMEOUT;
 if(r<0 || !(p.revents&events))return SOAPY_SDR_STREAM_ERROR;
 return 0;
}
State& S(Stream*s){return *reinterpret_cast<State*>(s);}
class Bench final:public Device{
 double freq[2]={915e6,915e6};
 mutable std::mutex mutex;
 const bool peer=std::getenv("FLUXBENCH_PAIR_ROLE")!=nullptr;
 const bool directPair=std::getenv("FLUXBENCH_DIRECT_PAIR")!=nullptr;
 const Window rxWindow=expectedWindow();
 const long long sampleRate=peer ? configuredPairRate() : 1000000;
 const long long sampleNs=1000000000/sampleRate;
 long long now=0;
 const bool live=[] {
  const char* mode=std::getenv("FLUXBENCH_LIVE_LOOPBACK");
  return mode && std::strcmp(mode,"1")==0;
 }();
 std::condition_variable streamChanged;
 std::array<uint32_t,LIVE_CAPACITY> queue{};
 State* liveRx=nullptr;
 State* liveTx=nullptr;
 bool peerClaimed=false;
 size_t head=0, depth=0;
 uint64_t rxEpoch=0;
 long long firstQueued=0;

 static void status(State& v,int code,int flags,long long time){
  v.status=code;v.statusFlags=flags;v.statusTime=time;
 }
public:
 std::string getHardwareKey()const override{return peer?"FluxBench SC16 isolated peer":live?"FluxBench SC16 live loopback":"FluxBench SC16 offline endpoint";}
 std::string getDriverKey()const override{return "fluxbench";}
 size_t getNumChannels(int)const override{return 1;}
 std::vector<std::string> getStreamFormats(int,size_t channel)const override{
  if(channel!=0)return {};
  if(peer)return {"CS16","CF32"};
  return {"CS16"};
 }
 std::string getNativeStreamFormat(int,size_t,double&scale)const override{scale=32768;return "CS16";}
 std::vector<double> listSampleRates(int,size_t)const override{return {double(sampleRate)};}
 RangeList getSampleRateRange(int,size_t)const override{return {Range(sampleRate,sampleRate)};}
 double getSampleRate(int,size_t)const override{return sampleRate;}
 void setSampleRate(int,size_t,double hz) override{if(hz!=sampleRate)throw std::runtime_error(sampleRate==1000000 ? "FluxBench supports 1 MS/s only" : "FluxBench requires the configured 2 MS/s rate");}
 std::vector<std::string> listFrequencies(int,size_t)const override{return {"RF"};}
 void setFrequency(int d,size_t,const std::string&,double hz,const Kwargs&)override{if(hz!=915e6)throw std::runtime_error("FluxBench supports 915 MHz metadata only");freq[d]=hz;}
 double getFrequency(int d,size_t,const std::string&)const override{return freq[d];}
 RangeList getFrequencyRange(int,size_t,const std::string&)const override{return {Range(915e6,915e6)};}
 std::string getClockSource()const override{return "internal";}
 std::vector<std::string>listClockSources()const override{return {"internal"};}
 void setClockSource(const std::string&s) override{if(s!="internal") throw std::runtime_error("internal clock only");}
 std::string getAntenna(int,size_t)const override{return "VIRTUAL";}
 void setAntenna(int,size_t,const std::string& name) override{
  if(name!="VIRTUAL")throw std::runtime_error("FluxBench supports the VIRTUAL antenna only");
 }
 std::vector<std::string>listAntennas(int,size_t)const override{return {"VIRTUAL"};}
 double getMasterClockRate()const override{return sampleRate;}
 bool hasHardwareTime(const std::string& what)const override{return what.empty();}
 long long getHardwareTime(const std::string& what)const override{
  if(!what.empty())throw std::runtime_error("FluxBench has no PPS or timed tuning clock");
  const std::lock_guard<std::mutex> guard(mutex);
  return now;
 }
 void setHardwareTime(long long value,const std::string& what)override{
  if(!what.empty()||!validTime(value))throw std::runtime_error("Unsupported FluxBench clock setting");
  const std::lock_guard<std::mutex> guard(mutex);
  if(live && ((liveRx && liveRx->active) || (liveTx && liveTx->active)))
   throw std::runtime_error("Live loopback clock must be set before streaming");
  now=value;
 }
 Stream* setupStream(int d,const std::string&fmt,const std::vector<size_t>&ch,const Kwargs&)override{
  if(d!=SOAPY_SDR_RX&&d!=SOAPY_SDR_TX)throw std::runtime_error("invalid direction");
  if(ch.size()>1||(!ch.empty()&&ch[0]!=0))throw std::runtime_error("FluxBench supports only channel 0");
  const bool floatHost=peer && fmt=="CF32";
  if(fmt!="CS16"&&!floatHost)
   throw std::runtime_error("FluxBench supports SC16, plus FC32 host samples on isolated peers");
  if(peer){
   const std::lock_guard<std::mutex> guard(mutex);
   if(peerClaimed)throw std::runtime_error("One streamer per local UHD peer");
   const char* role=std::getenv("FLUXBENCH_PAIR_ROLE");
   if(std::strcmp(role,d==SOAPY_SDR_RX?"rx":"tx")!=0)
    throw std::runtime_error("Wrong stream direction for the local peer");
   constexpr int descriptor=3;
   sockaddr_un addr{};
   socklen_t addressSize=sizeof(addr);
   int type=0;
   socklen_t typeSize=sizeof(type);
   if(::getpeername(descriptor,reinterpret_cast<sockaddr*>(&addr),&addressSize)!=0 ||
      addr.sun_family!=AF_UNIX || addressSize!=sizeof(sa_family_t) ||
      ::getsockopt(descriptor,SOL_SOCKET,SO_TYPE,&type,&typeSize)!=0 || type!=SOCK_SEQPACKET)
    throw std::runtime_error("Missing unnamed local seqpacket peer");
   auto st=std::make_unique<State>();st->dir=d;st->peer=descriptor;st->floatHost=floatHost;
   peerClaimed=true;
   return reinterpret_cast<Stream*>(st.release());
  }
  if(live){
   const std::lock_guard<std::mutex> guard(mutex);
   auto*& channel=(d==SOAPY_SDR_RX?liveRx:liveTx);
   if(channel)throw std::runtime_error("Live loopback supports one streamer per direction");
   auto st=std::make_unique<State>();st->dir=d;
   channel=st.release();
   return reinterpret_cast<Stream*>(channel);
  }
  const char*dir=std::getenv("FLUXBENCH_RUN_DIR");if(!dir||!*dir)throw std::runtime_error("set private FLUXBENCH_RUN_DIR");
  auto st=std::make_unique<State>();st->dir=d;
  const std::string path=std::string(dir)+(d==SOAPY_SDR_TX?"/tx-wire.sc16":"/rx-wire.sc16");
  st->f=std::fopen(path.c_str(),d==SOAPY_SDR_TX?"wb":"rb");if(!st->f)throw std::runtime_error("missing virtual wire file");
  return reinterpret_cast<Stream*>(st.release());
 }
 void closeStream(Stream*s)override{
  const std::lock_guard<std::mutex> guard(mutex);
  auto& v=S(s);
  if(live){
   if(v.dir==SOAPY_SDR_RX){liveRx=nullptr;head=depth=0;++rxEpoch;}
   else liveTx=nullptr;
   streamChanged.notify_all();
  }
  delete &v;
 }
 size_t getStreamMTU(Stream*)const override{return STREAM_MTU;}
 int activateStream(Stream*s,int flags,long long t,size_t n)override{
  const std::lock_guard<std::mutex> guard(mutex);
  auto& v=S(s);
  if(live || peer){
   const bool timed=flags&SOAPY_SDR_HAS_TIME;
   if((timed && (live || v.dir!=SOAPY_SDR_RX || v.active || v.peerStarted)) ||
      (n!=0 && (live || v.dir!=SOAPY_SDR_RX || n>MAX_PAIRS)))return SOAPY_SDR_NOT_SUPPORTED;
   if(peer && v.dir==SOAPY_SDR_RX && rxWindow.count && (!timed || n!=rxWindow.count))
    throw std::runtime_error("FluxBench Workbench RX window requires the declared timed sample count");
   if(timed && !validTime(t))return SOAPY_SDR_TIME_ERROR;
   v.active=true;
   if(peer && v.dir==SOAPY_SDR_RX){
    v.next=now;
    v.peerRxGate=timed?t:-1;
    v.lateRx=timed && t<now;
   }
   v.finiteRx=n>0;
   v.remaining=n;
   v.endRx=flags&SOAPY_SDR_END_BURST;
   return 0;
  }
  if(n>MAX_PAIRS)return SOAPY_SDR_NOT_SUPPORTED;
  const bool timed=flags&SOAPY_SDR_HAS_TIME;
  if(timed&&!validTime(t))return SOAPY_SDR_TIME_ERROR;
  v.active=true;
  v.next=timed?t:now;
  v.lateRx=timed&&t<now;
  v.finiteRx=n>0;
  v.endRx=flags&SOAPY_SDR_END_BURST;
  v.remaining=n;
  v.droppingTx=false;
  v.discarded=0;
  return 0;
 }
 int deactivateStream(Stream*s,int flags,long long)override{
  const std::lock_guard<std::mutex> guard(mutex);
  if(flags&SOAPY_SDR_HAS_TIME)return SOAPY_SDR_NOT_SUPPORTED;
  auto& v=S(s);
  v.active=false;
  if(live && v.dir==SOAPY_SDR_RX){head=depth=0;++rxEpoch;streamChanged.notify_all();}
  return 0;
 }
 int writeStream(Stream*s,const void*const*b,size_t n,int&flags,long long t,long timeout)override{
  std::unique_lock<std::mutex> guard(mutex);
  auto&v=S(s);if(v.dir!=SOAPY_SDR_TX||!v.active)return SOAPY_SDR_STREAM_ERROR;
  if(n==0)return 0;
  // The UHD bridge repeats EOB on each partial write of the same host buffer.
  const bool lastFragment=(flags&SOAPY_SDR_END_BURST) && n<=STREAM_MTU;
  n=std::min(n,STREAM_MTU);
  if(v.peer>=0){
   const bool timed=flags&SOAPY_SDR_HAS_TIME;
   if(timed && v.peerStarted)return SOAPY_SDR_NOT_SUPPORTED;
   if(timed && (!validTime(t) || t<now))return SOAPY_SDR_TIME_ERROR;
   const auto start=timed?t:now;
   const auto duration=sampleNs*static_cast<long long>(n);
   if(start>MAX_TIME_NS-duration)return SOAPY_SDR_TIME_ERROR;
   const int ready=waitPeer(v.peer,POLLOUT,timeout);
   if(ready<0)return ready;
   // The peer protocol and circuit remain SC16. Convert only at the host boundary.
   const void* payload=b[0];
   std::array<int16_t,2*STREAM_MTU> quantized;
   if(v.floatHost){
    const auto* raw=static_cast<const unsigned char*>(b[0]);
    for(size_t i=0;i<2*n;++i){
     float sample;
     std::memcpy(&sample,raw+i*sizeof(sample),sizeof(sample));
     if(!std::isfinite(sample))return SOAPY_SDR_STREAM_ERROR;
     const auto scaled=std::lround(32768.0*std::clamp(sample,-1.0f,1.0f));
     quantized[i]=static_cast<int16_t>(std::clamp(scaled,-32768L,32767L));
    }
    payload=quantized.data();
   }
   // An optional leading gap has a 9-byte prefix, so its datagram can
   // never be mistaken for an ordinary aligned SC16 payload.
   std::array<unsigned char,9+4*STREAM_MTU> packet;
   size_t length=n*4;
   if(start>now){
    packet[0]=1;
    const auto gap=static_cast<uint64_t>(start-now);
    for(size_t i=0;i<8;++i)packet[1+i]=static_cast<unsigned char>(gap>>(8*i));
    std::memcpy(packet.data()+9,payload,length);
    payload=packet.data();
    length+=9;
   }
   const auto bytes=::send(v.peer,payload,length,MSG_DONTWAIT|MSG_NOSIGNAL);
   if(bytes<0 && (errno==EAGAIN || errno==EINTR))return SOAPY_SDR_TIMEOUT;
   if(bytes!=static_cast<ssize_t>(length))return SOAPY_SDR_STREAM_ERROR;
   v.peerStarted=true;
   now=start+duration;
   // This is an acknowledgment from the virtual TX endpoint, not the RX
   // endpoint: the last nonempty fragment was accepted by the local wire.
   if(lastFragment)status(v,0,SOAPY_SDR_END_BURST|SOAPY_SDR_HAS_TIME,now);
   return int(n);
  }
  if(live){
   if(flags&SOAPY_SDR_HAS_TIME)return SOAPY_SDR_NOT_SUPPORTED;
   if(!liveRx || !liveRx->active)return SOAPY_SDR_STREAM_ERROR;
   const auto epoch=rxEpoch;
   if(!streamChanged.wait_for(guard,std::chrono::microseconds(std::clamp<long>(timeout,0,100'000)),
       [&]{return rxEpoch!=epoch || n<=LIVE_CAPACITY-depth;}))return SOAPY_SDR_TIMEOUT;
   if(rxEpoch!=epoch || !v.active)return SOAPY_SDR_STREAM_ERROR;
   if(now>MAX_TIME_NS-sampleNs*static_cast<long long>(n))return SOAPY_SDR_TIME_ERROR;
   if(depth==0)firstQueued=now;
   const auto* raw=static_cast<const unsigned char*>(b[0]);
   for(size_t i=0;i<n;++i)std::memcpy(&queue[(head+depth+i)%LIVE_CAPACITY],raw+4*i,4);
   depth+=n;now+=sampleNs*static_cast<long long>(n);
   streamChanged.notify_all();
   return int(n);
  }
  if(flags&SOAPY_SDR_HAS_TIME){
   if(!validTime(t))return SOAPY_SDR_TIME_ERROR;
   v.droppingTx=t<now;
   if(v.droppingTx)status(v,SOAPY_SDR_TIME_ERROR,SOAPY_SDR_HAS_TIME,t);
   else v.next=t;
  }
  // UHD's reverse bridge consumes samples at the host interface and polls
  // an async event for late bursts. Never write the dropped samples.
  if(v.droppingTx){
   if(n>MAX_PAIRS-v.discarded)return SOAPY_SDR_STREAM_ERROR;
   v.discarded+=n;
   return int(n);
  }
  if(n>MAX_PAIRS-v.pos)return SOAPY_SDR_STREAM_ERROR;
  v.next=std::max(v.next,now);
  if(v.next>MAX_TIME_NS-sampleNs*static_cast<long long>(n))return SOAPY_SDR_TIME_ERROR;
  size_t m=std::fwrite(b[0],4,n,v.f);
  v.pos+=m;v.next+=sampleNs*static_cast<long long>(m);now=v.next;
  return m==n?int(m):SOAPY_SDR_STREAM_ERROR;
 }
 int readStream(Stream*s,void*const*b,size_t n,int&flags,long long&t,long timeout)override{
  std::unique_lock<std::mutex> guard(mutex);
  auto&v=S(s);if(v.dir!=SOAPY_SDR_RX)return SOAPY_SDR_STREAM_ERROR;
  if(v.peer>=0){
   if(n==0)return 0;
   if(!v.active)return SOAPY_SDR_TIMEOUT;
   if(v.lateRx){
    v.lateRx=false;v.active=false;
    return SOAPY_SDR_TIME_ERROR;
   }
   const auto deadline=std::chrono::steady_clock::now()+
       std::chrono::microseconds(std::clamp<long>(timeout,0,100'000));
   long wait=timeout;
   while(v.peerOffset==v.peerSize){
    const int ready=waitPeer(v.peer,POLLIN,wait);
    if(ready<0)return ready;
    std::array<unsigned char,9+4*STREAM_MTU> packet;
    auto bytes=::recv(v.peer,packet.data(),packet.size(),MSG_TRUNC|MSG_DONTWAIT);
    if(bytes==0 || (bytes<0 && (errno==EAGAIN || errno==EINTR)))return SOAPY_SDR_TIMEOUT;
    if(bytes<0 || bytes>static_cast<ssize_t>(packet.size()))return SOAPY_SDR_STREAM_ERROR;
    size_t prefix=0;
    uint64_t gap=0;
    if(bytes%4==1 && bytes>9 && packet[0]==1 && !v.peerStarted){
     for(size_t i=0;i<8;++i)gap|=static_cast<uint64_t>(packet[1+i])<<(8*i);
     prefix=9;
    }
    bytes-=static_cast<ssize_t>(prefix);
    if(bytes%4 || bytes>static_cast<ssize_t>(sizeof(v.peerPacket)))return SOAPY_SDR_STREAM_ERROR;
    const auto span=sampleNs*(bytes/4);
    if(v.next>MAX_TIME_NS-span || gap>static_cast<uint64_t>(MAX_TIME_NS-span-v.next))return SOAPY_SDR_TIME_ERROR;
    const auto first=v.next+static_cast<long long>(gap);
    const auto skip=v.peerRxGate<=first?0:(v.peerRxGate-first+sampleNs-1)/sampleNs;
    // The Workbench graph is dense from its first sample. Verify the gate
    // against the independently declared offset before discarding any packet.
    if(!v.peerStarted && rxWindow.count && skip!=static_cast<long long>(rxWindow.first)){
     // The first datagram was consumed; never let a retry treat a later one as sample zero.
     v.active=false;
     v.peerStarted=true;
     throw std::runtime_error("FluxBench Workbench RX window differs from the declared start sample");
    }
    // Only finite direct receives or declared finite Workbench windows may skip actual samples.
    if(v.peerRxGate>first && (!v.finiteRx || (!directPair && !rxWindow.count))){
     v.active=false;
     v.peerStarted=true;
     // This UHD bridge treats NOT_SUPPORTED on read as a zero-sample timeout.
     throw std::runtime_error("FluxBench scheduled RX must arm no later than the first signal sample");
    }
    v.peerSize=static_cast<size_t>(bytes)/4;
    v.peerOffset=std::min(v.peerSize,static_cast<size_t>(skip));
    v.peerStarted=true;
    v.next=first+static_cast<long long>(v.peerOffset)*sampleNs;
    if(v.peerOffset<v.peerSize){
     v.peerRxGate=-1;
     std::memcpy(v.peerPacket.data(),packet.data()+prefix,static_cast<size_t>(bytes));
     break;
    }
    now=v.next;
    wait=static_cast<long>(std::chrono::duration_cast<std::chrono::microseconds>(
        deadline-std::chrono::steady_clock::now()).count());
    if(wait<=0 || timeout<=0)return SOAPY_SDR_TIMEOUT;
   }
   size_t count=std::min(n,v.peerSize-v.peerOffset);
   if(v.finiteRx)count=std::min(count,v.remaining);
   if(v.next>MAX_TIME_NS-sampleNs*static_cast<long long>(count))return SOAPY_SDR_TIME_ERROR;
   const auto* payload=v.peerPacket.data()+v.peerOffset;
   if(v.floatHost){
    const auto* raw=reinterpret_cast<const unsigned char*>(payload);
    auto* out=static_cast<unsigned char*>(b[0]);
    for(size_t i=0;i<2*count;++i){
     int16_t sample;
     std::memcpy(&sample,raw+i*sizeof(sample),sizeof(sample));
     const float normalized=sample/32768.0f;
     std::memcpy(out+i*sizeof(normalized),&normalized,sizeof(normalized));
    }
   }else std::memcpy(b[0],payload,count*4);
   flags=SOAPY_SDR_HAS_TIME;t=v.next;
   v.peerOffset+=count;v.next+=sampleNs*static_cast<long long>(count);now=v.next;
   if(v.finiteRx){
    v.remaining-=count;
    if(v.remaining==0){v.active=false;if(v.endRx)flags|=SOAPY_SDR_END_BURST;}
   }
   return int(count);
  }
  if(live){
   if(n==0)return 0;
   const auto epoch=rxEpoch;
   if(!streamChanged.wait_for(guard,std::chrono::microseconds(std::clamp<long>(timeout,0,100'000)),
       [&]{return !v.active || rxEpoch!=epoch || depth!=0;}) || !v.active || rxEpoch!=epoch)
    return SOAPY_SDR_TIMEOUT;
   const size_t count=std::min({n,size_t(512),depth});
   auto* raw=static_cast<unsigned char*>(b[0]);
   for(size_t i=0;i<count;++i)std::memcpy(raw+4*i,&queue[(head+i)%LIVE_CAPACITY],4);
   flags=SOAPY_SDR_HAS_TIME;t=firstQueued;
   head=(head+count)%LIVE_CAPACITY;depth-=count;
   firstQueued+=sampleNs*static_cast<long long>(count);
   streamChanged.notify_all();
   return int(count);
  }
  if(v.lateRx){
   v.lateRx=false;v.active=false;
   return SOAPY_SDR_TIME_ERROR;
  }
  size_t count=std::min({n,size_t(512),MAX_PAIRS-v.pos});
  if(v.finiteRx)count=std::min(count,v.remaining);
  if(!v.active)count=0;
  v.next=std::max(v.next,now);
  if(v.next>MAX_TIME_NS-sampleNs*static_cast<long long>(count))return SOAPY_SDR_TIME_ERROR;
  size_t m=count?std::fread(b[0],4,count,v.f):0;
  if(!m){
   if(std::ferror(v.f))return SOAPY_SDR_STREAM_ERROR;
   guard.unlock();
   std::this_thread::sleep_for(std::chrono::microseconds(std::clamp<long>(timeout,0,100'000)));
   return SOAPY_SDR_TIMEOUT;
  }
  flags=SOAPY_SDR_HAS_TIME;t=v.next;v.pos+=m;
  v.next+=sampleNs*static_cast<long long>(m);now=v.next;
  if(v.finiteRx){
   v.remaining-=m;
   if(v.remaining==0){v.active=false;if(v.endRx)flags|=SOAPY_SDR_END_BURST;}
  }
  return int(m);
 }
 int readStreamStatus(Stream*s,size_t&mask,int&flags,long long&t,long timeout)override{
  std::unique_lock<std::mutex> guard(mutex);
  auto& v=S(s);
  if(v.status==SOAPY_SDR_TIMEOUT){
   guard.unlock();
   std::this_thread::sleep_for(std::chrono::microseconds(std::clamp<long>(timeout,0,100'000)));
   return SOAPY_SDR_TIMEOUT;
  }
  const int code=v.status;mask=1;flags=v.statusFlags;t=v.statusTime;
  status(v,SOAPY_SDR_TIMEOUT,0,0);
  return code;
 }
};
KwargsList findBench(const Kwargs&k){
 auto it=k.find("driver"); if(it==k.end()||it->second!="fluxbench")return {};
 auto serial=k.find("serial"); if(serial!=k.end()&&serial->second!="FLUXBENCH-VIRTUAL-1")return {};
 return {{{"driver","fluxbench"},{"serial","FLUXBENCH-VIRTUAL-1"},{"label","FluxBench virtual file link"}}};}
Device*makeBench(const Kwargs&){return new Bench;}
Registry reg("fluxbench",&findBench,&makeBench,SOAPY_SDR_ABI_VERSION);
}
