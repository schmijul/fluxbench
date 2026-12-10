import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const runner=fileURLToPath(new URL('../native/usrp/run.py',import.meta.url));
const runFile=promisify(execFile);

// Explicit local-server opt-in for one fixed offline stock-UHD workflow.
export function createUsrpWorkbenchHandler(runtime) {
  let active;
  function response(res,status,payload) {
    if(res.destroyed||res.headersSent)return;
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(JSON.stringify(payload));
  }
  return async (req,res,pathname,origin) => {
    if(!['/__usrp_virtual/status','/__usrp_virtual/run'].includes(pathname))return false;
    const action=pathname.endsWith('/run')?'run':'status';
    if(req.socket.remoteAddress!=='127.0.0.1' ||
       (action==='run' && (req.method!=='POST'||req.headers.origin!==origin||
        req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0)) ||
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
      const {stdout}=await runFile('python3',[runner,'--runtime',runtime,action],
        {timeout:45_000,maxBuffer:128*1024,signal:controller.signal});
      const result=JSON.parse(stdout);
      if(result.schemaVersion!==1||result.virtualOnly!==true||result.available!==true)
        throw new Error('Invalid virtual UHD response.');
      response(res,200,result);
    } catch (error) {
      let detail='Local virtual UHD unavailable. Verify the prepared runtime and its isolation prerequisites.';
      try{const failure=JSON.parse(error.stdout??'');if(typeof failure.error==='string')detail=failure.error.slice(0,400);}catch{}
      response(res,503,{available:false,error:detail});
    } finally {res.off('close',abort);if(active===controller)active=undefined;}
    return true;
  };
}
