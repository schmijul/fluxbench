import {execFile,spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const runner=fileURLToPath(new URL('../native/usrp/run.py',import.meta.url));
const liveRunner=fileURLToPath(new URL('../native/usrp/stock_workbench.py',import.meta.url));
const runFile=promisify(execFile);

// Explicit local-server opt-in for the fixed local stock-UHD workflow.
export function createUsrpWorkbenchHandler(runtime) {
  let active;
  function response(res,status,payload) {
    if(res.destroyed||res.headersSent)return;
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(payload));
  }
  async function live(req,res,controller) {
    const length=Number(req.headers['content-length']);
    if(!Number.isSafeInteger(length)||length<1||length>65536) {
      response(res,413,{available:false,error:'The Workbench project is limited to 64 KiB.'});
      return;
    }
    const chunks=[];
    let size=0;
    const uploadTimer=setTimeout(()=>req.destroy(),3000);
    try {
      for await(const block of req) {
        size+=block.length;
        if(size>length){response(res,400,{available:false,error:'Invalid project size.'});return;}
        chunks.push(block);
      }
    } finally {clearTimeout(uploadTimer);}
    let input;
    try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{}
    if(!input||typeof input.project!=='string'||typeof input.txId!=='string'||!input.txId||input.txId.length>100) {
      response(res,400,{available:false,error:'Expected a saved Workbench project and a selected TX.'});
      return;
    }
    if(controller.signal.aborted)return;
    const job=spawn('python3',[liveRunner,'--runtime',runtime,'--tx='+input.txId],
      {signal:controller.signal,stdio:['pipe','pipe','ignore']});
    // AbortSignal reports an error immediately, but the child may still be
    // cleaning up its jailed process tree. Keep the one-run lock until close.
    job.on('error',()=>{});
    const ended=new Promise(resolve=>job.once('close',resolve));
    job.stdin.on('error',()=>{});
    job.stdin.end(input.project);
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.flushHeaders();
    let bytes=0;
    const timer=setTimeout(()=>controller.abort(),16_000);
    try {
      // Only a bounded eight-frame transcript is retained by the local HTTP
      // socket. Never block the simulation on UI paint or browser reads.
      for await(const block of job.stdout) {
        bytes+=block.length;
        if(bytes>1024*1024){controller.abort();break;}
        if(!res.destroyed)res.write(block);
      }
      const code=await ended;
      if(!res.destroyed){
        if(code!==0 || bytes>1024*1024)res.write(JSON.stringify({kind:'error',error:'The fixed local UHD run did not complete.'})+'\n');
        res.end();
      }
    } finally {
      clearTimeout(timer);
      if(job.exitCode===null && job.signalCode===null)controller.abort();
      await ended;
    }
  }
  return async (req,res,pathname,origin) => {
    if(!['/__usrp_virtual/status','/__usrp_virtual/run'].includes(pathname))return false;
    const action=pathname.endsWith('/run')?'run':'status';
    const jsonRequest=/^application\/json(?:$|\s*;)/i.test(req.headers['content-type']||'');
    if(req.socket.remoteAddress!=='127.0.0.1' ||
       (action==='run' && (req.method!=='POST'||req.headers.origin!==origin||
        req.headers['transfer-encoding']||!jsonRequest)) ||
       (action==='status'&&req.method!=='GET')) {
      response(res,403,{available:false,error:'Use the same-origin local Workbench.'});
      return true;
    }
    if(active) {
      response(res,409,{available:false,error:'A virtual UHD request is already in progress.'});
      return true;
    }
    const controller=new AbortController();
    active=controller;
    const abort=()=>{if(!res.writableEnded)controller.abort();};
    res.once('close',abort);
    try {
      if(action==='run'){await live(req,res,controller);return true;}
      const {stdout}=await runFile('python3',[runner,'--runtime',runtime,action],
        {timeout:45_000,maxBuffer:128*1024,signal:controller.signal});
      const result=JSON.parse(stdout);
      if(result.schemaVersion!==1||result.virtualOnly!==true||result.available!==true)
        throw new Error('Invalid virtual UHD response.');
      response(res,200,result);
    } catch (error) {
      let detail='Local virtual UHD unavailable. Verify the prepared runtime and its isolation prerequisites.';
      try{const failure=JSON.parse(error.stdout??'');if(typeof failure.error==='string')detail=failure.error.slice(0,400);}catch{}
      if(res.headersSent&&!res.destroyed)res.end(JSON.stringify({kind:'error',error:detail})+'\n');
      else response(res,503,{available:false,error:detail});
    } finally {res.off('close',abort);if(active===controller)active=undefined;}
    return true;
  };
}
