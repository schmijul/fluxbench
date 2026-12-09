/** Fixed-topology virtual BPSK link. Power is represented in mW by |I+jQ|².
 * This is a deterministic educational complex-baseband model, not UHD or a
 * standards-compliant radio. Both receivers assume perfect sample timing and
 * initial carrier phase, but do not estimate or correct frequency offset. */
const SAMPLE_RATE = 80000;
const SAMPLES_PER_BIT = 8;
const NOISE_DBM = -90;
export const RF_LINK_DEFAULTS = Object.freeze({
  payload: 'Hello FluxBench', txDbm: -25, ampGainDb: 15,
  attenuationDb: 35, returnAttenuationDb: 0, frequencyOffsetHz: 0, filterCutoffHz: 18000, seed: 2026,
});
export const RF_LINK_PRESETS = Object.freeze({
  nominal: Object.freeze({}),
  weakSignal: Object.freeze({ attenuationDb: 100 }),
  frequencyOffset: Object.freeze({ frequencyOffsetHz: 2500 }),
  lostAck: Object.freeze({ returnAttenuationDb: 65 }),
});

const round = x => Math.round(x * 100) / 100;
const powerDbm = samples => {
  const power = samples.reduce((s, z) => s + z[0]*z[0] + z[1]*z[1], 0) / samples.length;
  return round(10 * Math.log10(Math.max(power, 1e-30)));
};
const stage = (id, values) => ({ id, powerDbm: powerDbm(values) });
const scale = (values, amplitude) => values.map(([i,q]) => [i*amplitude,q*amplitude]);

function crc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i=0; i<8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
function packet(bytes) {
  const content = [0xa5,0x5a,bytes.length,...bytes];
  const crc = crc16(content);
  return [...content,crc >>> 8,crc & 255];
}
function modulate(bytes, txDbm) {
  const amplitude = Math.sqrt(10 ** (txDbm / 10));
  const out=[];
  for (const byte of bytes) for (let bit=7;bit>=0;bit--) {
    const level = ((byte >>> bit)&1) ? amplitude : -amplitude;
    for (let k=0;k<SAMPLES_PER_BIT;k++) out.push([level,0]);
  }
  return out;
}
function lowpass(values, cutoff) {
  const n=9, mid=(n-1)/2, fc=cutoff/SAMPLE_RATE;
  const taps=Array.from({length:n},(_,i)=>{
    const x=i-mid;
    const sinc=x===0 ? 2*fc : Math.sin(2*Math.PI*fc*x)/(Math.PI*x);
    return sinc*(0.54-0.46*Math.cos(2*Math.PI*i/(n-1)));
  });
  const norm=taps.reduce((a,b)=>a+b,0);
  // Append filter tail; the receiver samples after the group delay.
  const out=Array.from({length:values.length+mid},()=>[0,0]);
  for(let i=0;i<out.length;i++) for(let j=0;j<n;j++) {
    const s=values[i-j]; if(s){out[i][0]+=s[0]*taps[j]/norm;out[i][1]+=s[1]*taps[j]/norm;}
  }
  return {samples:out,delay:mid};
}
function generator(seed) {
  let x=seed>>>0 || 0x9e3779b9;
  return () => {x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x>>>0)+0.5)/4294967296;};
}
function channel(values, offsetHz, seed) {
  const random=generator(seed), sigma=Math.sqrt(10**(NOISE_DBM/10)/2);
  const noisy=[], clean=[];
  for(let n=0;n<values.length;n++) {
    const [i,q]=values[n], phase=2*Math.PI*offsetHz*n/SAMPLE_RATE;
    const c=Math.cos(phase),s=Math.sin(phase), z=[i*c-q*s,i*s+q*c];
    const r=Math.sqrt(-2*Math.log(random())), a=2*Math.PI*random();
    clean.push(z); noisy.push([z[0]+sigma*r*Math.cos(a),z[1]+sigma*r*Math.sin(a)]);
  }
  return {clean,noisy};
}
function decode(samples,delay) {
  const bytes=[];
  const available=Math.floor((samples.length-delay)/(SAMPLES_PER_BIT*8));
  if(available<5) return {decoded:false,reason:'invalid_header',bytes:null};
  const readByte=(b) => {
    let byte=0;
    for(let bit=0;bit<8;bit++) {
      let sum=0; const start=delay+(b*8+bit)*SAMPLES_PER_BIT;
      for(let j=0;j<SAMPLES_PER_BIT;j++) sum+=samples[start+j]?.[0] ?? 0;
      byte=(byte<<1)|(sum>=0?1:0);
    }
    return byte;
  };
  for(let b=0;b<3;b++) bytes.push(readByte(b));
  const byteCount=bytes[2]+5;
  if(bytes[0]!==0xa5 || bytes[1]!==0x5a || bytes[2]>64 || byteCount>available) return {decoded:false,reason:'invalid_header',bytes:null};
  for(let b=3;b<byteCount;b++) bytes.push(readByte(b));
  const expected=(bytes.at(-2)<<8)|bytes.at(-1), actual=crc16(bytes.slice(0,-2));
  if(expected!==actual) return {decoded:false,reason:'crc_mismatch',bytes:null};
  return {decoded:true,reason:'ok',bytes:bytes.slice(3,-2)};
}
function validate(options) {
  if(!options || typeof options!=='object' || Array.isArray(options)) throw new TypeError('options must be an object');
  for(const key of Object.keys(options)) if(!Object.hasOwn(RF_LINK_DEFAULTS,key)) throw new TypeError(`Unknown option: ${key}`);
  const settings={...RF_LINK_DEFAULTS,...options};
  if(typeof settings.payload!=='string' || new TextEncoder().encode(settings.payload).length>64 || new TextDecoder().decode(new TextEncoder().encode(settings.payload))!==settings.payload) throw new RangeError('payload must be a valid UTF-8 string of at most 64 bytes');
  const limits={txDbm:[-80,10],ampGainDb:[0,40],attenuationDb:[0,140],returnAttenuationDb:[0,140],frequencyOffsetHz:[-20000,20000],filterCutoffHz:[3000,35000],seed:[1,4294967295]};
  for(const [key,[lo,hi]] of Object.entries(limits)) {
    const n=settings[key]; if(typeof n!=='number'||!Number.isFinite(n)||n<lo||n>hi||(key==='seed'&&!Number.isInteger(n))) throw new RangeError(`${key} must be ${lo}..${hi}`);
  }
  return settings;
}
function transmit(bytes,s,seed) {
  const tx=modulate(packet(bytes),s.txDbm), filtered=lowpass(tx,s.filterCutoffHz);
  const amp=scale(filtered.samples,10**(s.ampGainDb/20));
  const faded=scale(amp,10**(-s.attenuationDb/20));
  const {clean,noisy}=channel(faded,s.frequencyOffsetHz,seed);
  const result=decode(noisy,filtered.delay);
  const signalDbm=powerDbm(clean);
  return {summary:{stages:[stage('tx',tx),stage('filter',filtered.samples),stage('amp',amp),stage('channel',clean),stage('rx',noisy)],rxPowerDbm:signalDbm,snrDb:round(signalDbm-NOISE_DBM),decoded:result.decoded,reason:result.reason,payload:result.decoded?new TextDecoder().decode(Uint8Array.from(result.bytes)):null},bytes:result.bytes};
}
export function runRfLink(options={}) {
  const settings=validate(options), payloadBytes=new TextEncoder().encode(settings.payload);
  const received=transmit(payloadBytes,settings,settings.seed), forward=received.summary;
  let reverse=null,ackReceived=false;
  if(forward.decoded) {
    // Receiver computes the token from decoded bytes; sender checks its own copy.
    const token=bytes=>`ACK:${crc16(bytes).toString(16).padStart(4,'0')}`;
    const response=token(received.bytes);
    reverse=transmit(new TextEncoder().encode(response),{...settings,attenuationDb:settings.attenuationDb+settings.returnAttenuationDb},(settings.seed^0xa5a5a5a5)>>>0).summary;
    ackReceived=reverse.decoded && reverse.payload===token(payloadBytes);
    if(reverse.decoded&&!ackReceived) reverse.reason='ack_token_mismatch';
  }
  return {schemaVersion:1,settings,forward,reverse,ackReceived};
}
