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
#include <stdexcept>
using namespace SoapySDR;
namespace {
struct State{int dir; std::FILE *f{}; bool active=false; size_t pos=0; ~State(){if(f)std::fclose(f);}};
State& S(Stream*s){return *reinterpret_cast<State*>(s);}
class Bench final:public Device{
 double freq[2]={915e6,915e6};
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
 int activateStream(Stream*s,int flags,long long,size_t)override{if(flags&SOAPY_SDR_HAS_TIME)return SOAPY_SDR_NOT_SUPPORTED;S(s).active=true;return 0;}
 int deactivateStream(Stream*s,int,long long)override{S(s).active=false;return 0;}
 int writeStream(Stream*s,const void*const*b,size_t n,int&flags,long long,long)override{
  auto&v=S(s);if(v.dir!=SOAPY_SDR_TX)return SOAPY_SDR_STREAM_ERROR;
  if(flags&SOAPY_SDR_HAS_TIME)return SOAPY_SDR_TIME_ERROR;
  if(n==0)return 0;
  n=std::min(n,size_t(512));if(n>2048-v.pos)return SOAPY_SDR_STREAM_ERROR;
  size_t m=std::fwrite(b[0],4,n,v.f);v.pos+=m;return m==n?int(m):SOAPY_SDR_STREAM_ERROR;
 }
 int readStream(Stream*s,void*const*b,size_t n,int&flags,long long&t,long timeout)override{
  auto&v=S(s);if(v.dir!=SOAPY_SDR_RX||!v.active)return SOAPY_SDR_STREAM_ERROR;
  size_t m=std::fread(b[0],4,std::min(n,size_t(512)),v.f);
  if(!m){if(std::ferror(v.f))return SOAPY_SDR_STREAM_ERROR;std::this_thread::sleep_for(std::chrono::microseconds(std::max<long>(0,timeout)));return SOAPY_SDR_TIMEOUT;}
  flags=SOAPY_SDR_HAS_TIME;t=1000LL*v.pos;v.pos+=m;return int(m);
 }
};
KwargsList findBench(const Kwargs&k){
 auto it=k.find("driver"); if(it==k.end()||it->second!="fluxbench")return {};
 auto serial=k.find("serial"); if(serial!=k.end()&&serial->second!="FLUXBENCH-VIRTUAL-1")return {};
 return {{{"driver","fluxbench"},{"serial","FLUXBENCH-VIRTUAL-1"},{"label","FluxBench virtual file link"}}};}
Device*makeBench(const Kwargs&){return new Bench;}
Registry reg("fluxbench",&findBench,&makeBench,SOAPY_SDR_ABI_VERSION);
}
