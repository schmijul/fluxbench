// Display the host graph's samples; no simulation or fitting happens here.
export function makeStockUhdObservation() {
  const wires=new Map();
  let end=0,phase='running',result;
  return {
    snapshot:()=>({state:phase,cursor:end,total:2048,simulationSeconds:end/1e6,native:true,result}),
    stop(){phase='stopped';},
    accept(frame) {
      if(frame.kind==='error')throw new Error(frame.error||'Local virtual UHD failed.');
      if(frame.kind==='done'){
        if(end!==2048||frame.txPairs!==2048||!Number.isInteger(frame.rxPairs)||frame.rxPairs<0||
          frame.rxPairs>2048||!/^[a-f0-9]{64}$/.test(frame.rxSha256))throw new Error('Invalid UHD run result.');
        result=frame;phase='ended';return;
      }
      if(phase!=='running'||frame.kind!=='frame'||frame.first!==end||!Number.isInteger(frame.end)||
        frame.end<=end||frame.end>2048||frame.end-end>256||frame.sampleRate!==1e6||
        frame.carrierHz!==915e6||!Array.isArray(frame.wires)||frame.wires.length>16)
        throw new Error('Invalid Workbench signal packet.');
      const count=frame.end-end, seen=new Set();
      for(const row of frame.wires){
        if(typeof row.id!=='string'||seen.has(row.id)||typeof row.iq!=='string'||row.iq.length>5500||
          !Number.isFinite(row.lengthM)||!Number.isFinite(row.lossDb))throw new Error('Invalid cable observation.');
        seen.add(row.id);
        const data=Uint8Array.from(atob(row.iq),c=>c.charCodeAt(0));
        if(data.length!==16*count)throw new Error('Invalid cable sample length.');
        const bytes=new DataView(data.buffer);
        const prior=wires.get(row.id);
        if((end&&!prior)||(prior&&(prior.lengthM!==row.lengthM||prior.lossDb!==row.lossDb)))
          throw new Error('Cable changed during a live run.');
        const samples=prior?.samples??[];
        for(let i=0;i<count;i++){
          const a=bytes.getFloat64(i*16,true),b=bytes.getFloat64(i*16+8,true);
          if(!Number.isFinite(a)||!Number.isFinite(b))throw new Error('Invalid cable sample.');
          samples.push([a,b]);
        }
        wires.set(row.id,{samples,lengthM:row.lengthM,lossDb:row.lossDb});
      }
      if(seen.size!==wires.size)throw new Error('Missing cable observation.');
      end=frame.end;
    },
    read(point,size=256){
      const wire=point?.kind==='wire'&&wires.get(point.wire.id);
      if(!wire||!end)return null;
      const fraction=Math.max(0,Math.min(1,Number.isFinite(point.fraction)?point.fraction:.5));
      const lossDb=wire.lossDb*fraction,gain=10**(-lossDb/20);
      const firstSample=Math.max(0,end-size);
      const samples=wire.samples.slice(firstSample).map(([i,q])=>[i*gain,q*gain]);
      return {wireId:point.wire.id,carrierHz:915e6,sampleRate:1e6,samples,firstSample,
        endExclusive:end,distanceM:wire.lengthM*fraction,lossDb};
    },
  };
}

export async function readStockUhdFrames(response,accept) {
  if(!response.ok||!response.body||!response.headers.get('content-type')?.includes('application/x-ndjson')){
    let detail;try{detail=(await response.json()).error;}catch{}
    throw new Error(detail||'Local virtual UHD did not start.');
  }
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let pending='',total=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.length;
      if(total>1024*1024)throw new Error('Local virtual UHD response exceeded its limit.');
      pending+=decoder.decode(value,{stream:true});
      const lines=pending.split('\n');pending=lines.pop();
      for(const line of lines)accept(JSON.parse(line));
    }
    if(pending||decoder.decode())throw new Error('Incomplete Workbench signal response.');
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
