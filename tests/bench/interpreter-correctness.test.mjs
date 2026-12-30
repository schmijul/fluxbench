import test from 'node:test';
import assert from 'node:assert/strict';
import {compileSketch} from '../../dist/runtime.js';
import {readInput, solve} from '../../dist/data.js';
import {spawnSync} from 'node:child_process';

test('Uno integer division truncates toward zero, floats retain fractional values', () => {
  const m=compileSketch('const int half=5/2; void setup(){ int a=5; float b=5.0; Serial.println(half); Serial.println(-a/2); Serial.println(b/2); Serial.println((5/2)*2); Serial.println(5.0/2); } void loop(){}');
  m.advance(0);
  assert.deepEqual(m.serialLines(),['2','-2','2.5','4','2.5']);
  assert.throws(()=>compileSketch('void setup(){ int a=40000; } void loop(){}').advance(0),/overflow/i);
});
test('signed int overflow and unsupported literals are explicitly rejected', () => {
  for (const expression of ['20000+20000','32767*2','2147483648','1/0','-32767-2']) {
    assert.throws(() => compileSketch('void setup(){ Serial.println('+expression+'); } void loop(){}').advance(0), /Line 1:.*(?:overflow|unsupported|zero)/i);
  }
});
test('digital GPIO validates Uno range and reports a source line', () => {
  for (const expr of ['digitalWrite(99,HIGH);','pinMode(99,OUTPUT);','Serial.println(digitalRead(99));']) {
    assert.throws(()=>compileSketch('void setup(){\n'+expr+'\n} void loop(){}').advance(0), /Line 2:.*pin/i);
  }
});
test('pull-up reads HIGH only for open input, explicit LOW wins', () => {
  const sketch='void setup(){ pinMode(2,INPUT_PULLUP); Serial.println(digitalRead(2)); } void loop(){}';
  for(const [sample,expected] of [[undefined,'1'],[0,'0'],[1,'1']]){
    const m=compileSketch(sketch); m.advance(0,()=>sample); assert.deepEqual(m.serialLines(),[expected]);
  }
  const m=compileSketch(sketch); m.advance(0); assert.deepEqual(m.serialLines(),['1']);
  const p={parts:[{id:'uno',type:'arduino'}],wires:[]};
  assert.equal(readInput(p,'uno',2,'digital',{floating:true}),undefined);
  assert.equal(readInput(p,'uno',2),0);
  p.parts.push({id:'button',type:'button'});
  p.wires.push({from:['button','OUT'],to:['uno','D2']});
  p.inputs={button:false};
  const wired=compileSketch(sketch);
  wired.advance(0,(pin,_,kind)=>readInput(p,'uno',pin,kind,{floating:true}));
  assert.deepEqual(wired.serialLines(),['0']);
});
test('unsupported cross-controller runtime wire emits warning',()=>{
  const state={parts:[{id:'uno',type:'arduino'},{id:'esp',type:'esp32'}],wires:[{from:['uno','D4'],to:['esp','GPIO4']}]};
  assert.match(solve(state,{uno:{4:1}}).warnings.join('\n'),/unsupported.*controller|controller.*unsupported/i);
});
test('robot CLI rejects unknown options before opening a file',()=>{
  const result=spawnSync(process.execPath,['experiments/electronics-robotics/uno-robot.mjs','nonexistent.hex','--surface=ice'],{encoding:'utf8'});
  assert.equal(result.status,2); assert.match(result.stderr,/unsupported|unknown option/i);
  assert.doesNotMatch(result.stderr,/ENOENT/);
});

test('ESP32 preview accepts its listed GPIO without claiming Uno analog semantics',()=>{
  const machine=compileSketch('void setup(){ pinMode(21,OUTPUT); digitalWrite(21,HIGH); Serial.println(20000+20000); } void loop(){}',{board:'esp32'});
  assert.deepEqual(machine.advance(0),{21:1});
  assert.deepEqual(machine.serialLines(),['40000']);
  assert.throws(()=>compileSketch('void setup(){ Serial.println(analogRead(2)); } void loop(){}',{board:'esp32'}).advance(0),/ESP32 analogRead is unsupported/);
});
