import test from 'node:test';
import assert from 'node:assert/strict';
import {solveWiredWorkbench,workbenchNetlist} from '../../dist/bench/wired-circuit.mjs';
import {connectionError} from '../../dist/data.js';

const part=(id,type,value)=>({id,type,props:value===undefined?{}:{value}});
const wire=(id,pin,id2,pin2)=>({from:[id,pin],to:[id2,pin2]});
const key=(id,pin)=>JSON.stringify([id,pin]);
const r1=part('r1','resistor',10000),r2=part('r2','resistor',10000);
const source=part('v','dcSource',5);
const divider={
  parts:[source,r1,r2],
  wires:[wire('v','P1','r1','P1'),wire('r1','P2','r2','P1'),wire('v','P2','r2','P2')],
};
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,`${x} ≈ ${y}`);

test('actual divider wires drive solver, including loading and common return',()=>{
  let result=solveWiredWorkbench(divider);
  near(result.terminalVolts[key('r2','P1')],2.5);
  near(result.branchAmps.r2,0.00025);
  result=solveWiredWorkbench({
    parts:[...divider.parts,part('load','resistor',10000)],
    wires:[...divider.wires,wire('load','P1','r2','P1'),wire('load','P2','r2','P2')],
  });
  near(result.terminalVolts[key('r2','P1')],5/3);
  near(result.branchAmps.load,1/6000);
});

test('D5 connection and grounded-input fault are distinguishable from topology',()=>{
  const circuit={
    parts:[part('uno','arduino'),part('r','resistor',1000),part('c','capacitor',1e-6)],
    wires:[wire('r','P2','uno','A0'),wire('r','P2','c','P1'),wire('c','P2','uno','GND')],
  };
  const n=workbenchNetlist({...circuit,wires:[...circuit.wires,wire('uno','D5','r','P1')]});
  assert.equal(n.endpointNets[key('uno','D5')],n.endpointNets[key('r','P1')]);
  assert.equal(n.endpointNets[key('uno','A0')],n.endpointNets[key('c','P1')]);
  const fault=solveWiredWorkbench({...circuit,wires:[...circuit.wires,wire('uno','GND','r','P1')]});
  assert.equal(fault.terminalVolts[key('uno','A0')],0);
  assert.ok(!(key('uno','D5') in fault.endpointNets));
});

test('circuit rejects shorts and unsupported contacts; Workbench accepts passive wiring',()=>{
  assert.throws(()=>solveWiredWorkbench({...divider,wires:[...divider.wires,wire('r1','P1','r2','P2')]}),/both ends/);
  const state={parts:[r1,part('uno','arduino'),part('rf','usrp')],wires:[]};
  assert.equal(connectionError(state,['r1','P1'],['uno','GND']),null);
  assert.match(connectionError(state,['r1','P1'],['rf','TX']),/Use circuit/);
  assert.throws(()=>workbenchNetlist({...state,wires:[wire('r1','P1','rf','TX')]}),/Unsupported/);
});
