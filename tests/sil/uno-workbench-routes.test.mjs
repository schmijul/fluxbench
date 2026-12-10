import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createUnoWorkbenchHandler } from '../../native/sil/uno-workbench-routes.mjs';

async function server(t) {
  const uno = createUnoWorkbenchHandler();
  const server = createServer(async (req,res) => {
    if (!await uno(req,res)) {res.writeHead(404);res.end('outer');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve=>server.close(resolve)));
  return 'http://127.0.0.1:'+server.address().port;
}
const post = (base, origin=base, body) => ({method:'POST',headers:{Origin:origin},body});
const prefix = '/__uno_firmware';

test('Uno route advertises only bounded known examples and rejects forged origins and source submissions',async t=>{
  const base=await server(t);
  const a=await fetch(base+prefix+'/examples');
  assert.equal(a.status,200);
  assert.equal(a.headers.get('x-content-type-options'),'nosniff');
  const src=await a.json();
  assert.deepEqual(Object.keys(src),['interrupt','wrong-pin','compile-error']);
  assert.match(src.interrupt,/outputPin = 13/);
  assert.match(src['wrong-pin'],/outputPin = 12/);
  for(const [suffix,opts,expected] of [
    ['/run/custom',post(base),404],
    ['/run/interrupt',post(base,'http://not-local.example'),403],
    ['/run/interrupt',post(base,base,'void setup(){}'),403],
    ['/run/interrupt',undefined,403],
    ['/examples',{headers:{Origin:'https://not-local.example'}},403],
  ]) assert.equal((await fetch(base+prefix+suffix,opts)).status,expected,suffix);
  assert.equal(await (await fetch(base+'/outside')).text(),'outer');
});

test('pinned real Uno compile + virtual GPIO changes pins; broken source gives a compiler diagnostic',
  {skip: process.env.FLUXBENCH_RUN_SIL_INTEGRATION!=='1',timeout:145_000},async t=>{
  const base=await server(t);
  const run=async name=>{
    const a=await fetch(base+prefix+'/run/'+name,post(base));
    const data=await a.json();assert.equal(a.status,200,data.error);
    return data;
  };
  const clean=await run('interrupt'), moved=await run('wrong-pin');
  assert.equal(clean.target,'arduino:avr:uno');
  assert.equal(clean.hardwareCompared,false);
  assert.equal(clean.outcome,'D13_MATCH');assert.equal(clean.observedPin,'D13');
  assert.equal(moved.outcome,'D13_MISMATCH');assert.equal(moved.observedPin,'D12');
  assert.notEqual(clean.hexSha256,moved.hexSha256);
  assert.deepEqual(clean.trace.outputs.map(e=>e.pin),Array(4).fill('D13'));
  assert.deepEqual(moved.trace.outputs.map(e=>e.pin),Array(4).fill('D12'));
  const failure=await run('compile-error');
  assert.equal(failure.outcome,'COMPILE_FAILED');assert.match(failure.diagnostic,/digitalWrte/);
  assert.equal(failure.trace,undefined);
});
