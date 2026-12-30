import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCase} from '../../cli/verification.mjs';
import {exitCode, junit} from '../../cli/reports.mjs';
import {simulateFpga} from '../../native/fpga/simulate.mjs';

test('unchecked FPGA smoke cannot pass verification or exit green', () => {
  const report = {status:'completed', checks:[]};
  assert.notEqual(evaluateCase({status:'completed'}, report).status, 'passed');
  assert.notEqual(exitCode(report), 0);
  assert.match(junit(report), /errors="1"/);
});

test('native HDL escape is rejected before touching the toolchain', async () => {
  const report = await simulateFpga({source:'module fluxbench_top; initial $c("/* test */"); endmodule'}, {verilatorPath:'/nonexistent/tool'});
  assert.equal(report.status,'error');
  assert.match(report.diagnostics[0], /system task \$c/);
});

import { compareFpgaReference } from '../../cli/fpga-reference.mjs';
import { sandboxAvailable, sandboxInvocation } from '../../native/sandbox.mjs';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

test('1000 independent signed I/Q expectations compare exactly, wrong coefficient fails', () => {
  const samples = Array.from({length:1000},(_,i)=>[i-500,500-i]);
  const pairs = samples.map(([i,q])=>[i*2,q*2]);
  const cycles = [null,null,null,...pairs,null].map((output,cycle)=>({cycle,output}));
  const config={pairs,latency:1,tolerance:0};
  assert.equal(compareFpgaReference(samples,cycles,2,config).compared,1000);
  assert.equal(compareFpgaReference(samples,cycles,2,config).passed,true);
  cycles[402].output=[0,0];
  const result=compareFpgaReference(samples,cycles,2,config);
  assert.equal(result.passed,false);
  assert.equal(result.firstMismatch.cycle,402);
  assert.equal(result.firstMismatch.expected,pairs[399][0]);
  assert.equal(result.firstMismatch.actual,0);
  assert.equal(compareFpgaReference(samples.slice(1),cycles,2,config).passed,false);
  assert.equal(compareFpgaReference([],[],2,{pairs:[],latency:0,tolerance:0}).passed,false);
});

test('namespace sandbox cannot see dummy ambient environment or sibling file', {skip:!process.env.CI && !sandboxAvailable()}, async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'fluxbench-sandbox-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const work=path.join(root,'work'), sibling=path.join(root,'canary');
  await mkdir(work);
  await writeFile(sibling,'dummy');
  const code='import os,sys,pathlib; p=pathlib.Path(sys.argv[1]); assert not p.exists(); assert "CI_SECRET" not in os.environ; pathlib.Path("ok").write_text("ok")';
  const invocation=sandboxInvocation('/usr/bin/python3',['-c',code,sibling],work);
  const result=spawnSync(invocation.command,invocation.args,{env:{CI_SECRET:'dummy-nonsecret'},encoding:'utf8',timeout:5000});
  assert.equal(result.status,0,result.stderr);
  assert.equal(await readFile(sibling,'utf8'),'dummy');
  assert.equal(await readFile(path.join(work,'ok'),'utf8'),'ok');
});

test('CSV reference must be listed, relative and signed int16; SC16 matches the same pairs', async t=>{
  const {readFpgaReference}=await import('../../cli/fpga-reference.mjs');
  const root=await mkdtemp(path.join(tmpdir(),'fluxbench-fpga-reference-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(path.join(root,'expected.csv'),'12,-34\n-32768,32767\n');
  const buf=Buffer.alloc(8); [12,-34,-32768,32767].forEach((v,i)=>buf.writeInt16LE(v,2*i));
  await writeFile(path.join(root,'expected.sc16'),buf);
  const project={backends:{fpga:{inputs:['expected.csv','expected.sc16','../outside.csv']}}};
  assert.deepEqual((await readFpgaReference({reference:'expected.csv'},project,root)).pairs,[[12,-34],[-32768,32767]]);
  assert.deepEqual(await readFpgaReference({reference:'expected.csv'},project,root),await readFpgaReference({reference:'expected.sc16'},project,root));
  await assert.rejects(readFpgaReference({reference:'not-listed.csv'},project,root),/explicitly listed/);
  await assert.rejects(readFpgaReference({reference:'../outside.csv'},project,root),/outside/);
  await writeFile(path.join(root,'expected.csv'),'32768,0');
  await assert.rejects(readFpgaReference({reference:'expected.csv'},project,root),/16-bit/);
});

test('unconfined firmware compilation fails closed before invoking a tool', async ()=>{
  const {compileUno}=await import('../../native/sil/toolchain.mjs');
  await assert.rejects(compileUno({command:'/definitely/nonexistent'}),error=>error.code==='UNSUPPORTED_SANDBOX');
});

test('model artifact must be a regular, bounded executable under the real build directory', async t=>{
  const {confinedModelArtifact}=await import('../../native/fpga/simulate.mjs');
  const {symlink,unlink,chmod,truncate,rename}=await import('node:fs/promises');
  const root=await mkdtemp(path.join(tmpdir(),'fluxbench-model-check-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const model=path.join(root,'obj_dir','fluxbench-sim');
  const canary=path.join(root,'canary');
  await mkdir(path.dirname(model));
  await writeFile(canary,'dummy');
  await symlink(canary,model);
  await assert.rejects(confinedModelArtifact(root),/Unsupported/);
  await unlink(model);
  await mkdir(model);
  await assert.rejects(confinedModelArtifact(root),/Unsupported/);
  await rm(model,{recursive:true});
  await writeFile(model,'dummy');
  await chmod(model,0o700);
  assert.equal(await confinedModelArtifact(root),model);
  await truncate(model,64*1024*1024+1);
  await assert.rejects(confinedModelArtifact(root),/Unsupported/);
  const old=path.join(root,'obj_dir');
  const moved=path.join(root,'moved');
  await rename(old,moved);
  await symlink(moved,old);
  await assert.rejects(confinedModelArtifact(root),/Unsupported/);
  assert.equal(await readFile(canary,'utf8'),'dummy');
});
