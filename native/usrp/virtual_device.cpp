// FluxBench deterministic, offline, one-channel SC16 virtual endpoint.
#include <SoapySDR/Device.hpp>
#include <SoapySDR/Registry.hpp>
#include <SoapySDR/Constants.h>
#include <SoapySDR/Errors.h>
#include <SoapySDR/Version.hpp>
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <algorithm>
#include <chrono>
#include <thread>
#include <memory>
#include <mutex>
#include <stdexcept>
using namespace SoapySDR;
namespace {
constexpr size_t MAX_PAIRS = 2048;
constexpr long long SAMPLE_NS = 1000;
constexpr long long MAX_TIME_NS = 9'000'000'000'000'000LL;
struct State {
 int dir;
 std::FILE *f{};
 bool active=false, lateRx=false, finiteRx=false, endRx=false, droppingTx=false;
 size_t pos=0, remaining=0, discarded=0;
 long long next=0;
 int status=SOAPY_SDR_TIMEOUT, statusFlags=0;
 long long statusTime=0;
 ~State(){if(f)std::fclose(f);}
};
bool validTime(long long t) { return t>=0 && t<=MAX_TIME_NS; }
State& S(Stream*s){return *reinterpret_cast<State*>(s);}
class Bench final:public Device{
 double freq[2]={915e6,915e6};
 mutable std::mutex mutex;
 long long now=0;
 static void status(State& v,int code,int flags,long long time){
  v.status=code;v.statusFlags=flags;v.statusTime=time;
 }
public:
 std::string getHardwareKey()const override{return "FluxBench SC16 offline endpoint";}
 std::string getDriverKey()const override{return "fluxbench";}
 size_t getNumChannels(int)const override{return 1;}
 std::vector<std::string> getStreamFormats(int,size_t)const override{return {"CS16"};}
 std::string getNativeStreamFormat(int,size_t,double&scale)const override{scale=32768;return "CS16";}
 std::vector<double> listSampleRates(int,size_t)const override{return {1e6};}
 RangeList getSampleRateRange(int,size_t)const override{return {Range(1e6,1e6)};}
 double getSampleRate(int,size_t)const override{return 1e6;}
 void setSampleRate(int,size_t,double hz) override{if(hz!=1e6)throw std::runtime_error("FluxBench supports 1 MS/s only");}
 std::vector<std::string> listFrequencies(int,size_t)const override{return {"RF"};}
 void setFrequency(int d,size_t,const std::string&,double hz,const Kwargs&)override{if(hz!=915e6)throw std::runtime_error("FluxBench supports 915 MHz metadata only");freq[d]=hz;}
 double getFrequency(int d,size_t,const std::string&)const override{return freq[d];}
 RangeList getFrequencyRange(int,size_t,const std::string&)const override{return {Range(915e6,915e6)};}
 std::string getClockSource()const override{return "internal";}
 std::vector<std::string>listClockSources()const override{return {"internal"};}
 void setClockSource(const std::string&s) override{if(s!="internal") throw std::runtime_error("internal clock only");}
 std::string getAntenna(int,size_t)const override{return "VIRTUAL";}
 std::vector<std::string>listAntennas(int,size_t)const override{return {"VIRTUAL"};}
 double getMasterClockRate()const override{return 1e6;}
 bool hasHardwareTime(const std::string& what)const override{return what.empty();}
 long long getHardwareTime(const std::string& what)const override{
  if(!what.empty())throw std::runtime_error("FluxBench has no PPS or timed tuning clock");
  const std::lock_guard<std::mutex> guard(mutex);
  return now;
 }
 void setHardwareTime(long long value,const std::string& what)override{
  if(!what.empty()||!validTime(value))throw std::runtime_error("Unsupported FluxBench clock setting");
  const std::lock_guard<std::mutex> guard(mutex);
  now=value;
 }
 Stream* setupStream(int d,const std::string&fmt,const std::vector<size_t>&ch,const Kwargs&)override{
  if(fmt!="CS16"||ch.size()>1||(!ch.empty()&&ch[0]!=0))throw std::runtime_error("FluxBench supports only SC16 on channel 0");
  if(d!=SOAPY_SDR_RX&&d!=SOAPY_SDR_TX)throw std::runtime_error("invalid direction");
  const char*dir=std::getenv("FLUXBENCH_RUN_DIR");if(!dir||!*dir)throw std::runtime_error("set private FLUXBENCH_RUN_DIR");
  auto st=std::make_unique<State>();st->dir=d;
  const std::string path=std::string(dir)+(d==SOAPY_SDR_TX?"/tx-wire.sc16":"/rx-wire.sc16");
  st->f=std::fopen(path.c_str(),d==SOAPY_SDR_TX?"wb":"rb");if(!st->f)throw std::runtime_error("missing virtual wire file");
  return reinterpret_cast<Stream*>(st.release());
 }
 void closeStream(Stream*s)override{delete &S(s);}
 size_t getStreamMTU(Stream*)const override{return 512;}
 int activateStream(Stream*s,int flags,long long t,size_t n)override{
  const std::lock_guard<std::mutex> guard(mutex);
  auto& v=S(s);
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
  S(s).active=false;
  return 0;
 }
 int writeStream(Stream*s,const void*const*b,size_t n,int&flags,long long t,long)override{
  const std::lock_guard<std::mutex> guard(mutex);
  auto&v=S(s);if(v.dir!=SOAPY_SDR_TX||!v.active)return SOAPY_SDR_STREAM_ERROR;
  if(n==0)return 0;
  n=std::min(n,size_t(512));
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
  if(v.next>MAX_TIME_NS-SAMPLE_NS*static_cast<long long>(n))return SOAPY_SDR_TIME_ERROR;
  size_t m=std::fwrite(b[0],4,n,v.f);
  v.pos+=m;v.next+=SAMPLE_NS*static_cast<long long>(m);now=v.next;
  return m==n?int(m):SOAPY_SDR_STREAM_ERROR;
 }
 int readStream(Stream*s,void*const*b,size_t n,int&flags,long long&t,long timeout)override{
  std::unique_lock<std::mutex> guard(mutex);
  auto&v=S(s);if(v.dir!=SOAPY_SDR_RX)return SOAPY_SDR_STREAM_ERROR;
  if(v.lateRx){
   v.lateRx=false;v.active=false;
   return SOAPY_SDR_TIME_ERROR;
  }
  size_t count=std::min({n,size_t(512),MAX_PAIRS-v.pos});
  if(v.finiteRx)count=std::min(count,v.remaining);
  if(!v.active)count=0;
  v.next=std::max(v.next,now);
  if(v.next>MAX_TIME_NS-SAMPLE_NS*static_cast<long long>(count))return SOAPY_SDR_TIME_ERROR;
  size_t m=count?std::fread(b[0],4,count,v.f):0;
  if(!m){
   if(std::ferror(v.f))return SOAPY_SDR_STREAM_ERROR;
   guard.unlock();
   std::this_thread::sleep_for(std::chrono::microseconds(std::clamp<long>(timeout,0,100'000)));
   return SOAPY_SDR_TIMEOUT;
  }
  flags=SOAPY_SDR_HAS_TIME;t=v.next;v.pos+=m;
  v.next+=SAMPLE_NS*static_cast<long long>(m);now=v.next;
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
