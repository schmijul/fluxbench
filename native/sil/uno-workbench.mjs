import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { compileUno } from "./toolchain.mjs";
import { UnoEmulator, loadAvr8js } from "./avr-emulator.mjs";
import { parseIntelHex } from "./intel-hex.mjs";
const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
export const names = Object.freeze(["interrupt", "wrong-pin", "compile-error"]);
export async function reviewSource(c) {
  if (!names.includes(c)) throw Error("Unknown fixture");
  let s = await readFile(new URL("../../examples/uno-interrupt/InterruptProbe/InterruptProbe.ino",import.meta.url),"utf8");
  if (c === "wrong-pin") s = s.replace("outputPin = 13;", "outputPin = 12;");
  if (c === "compile-error") s = s.replace("digitalWrite(outputPin", "digitalWrte(outputPin");
  return s;
}
const hash = data => createHash("sha256").update(data).digest("hex");
// Reference thresholds are acceptance criteria for this deterministic digital model ONLY.
export const pulsesUs = Object.freeze([2000, 2375, 3145, 4820]);
export function probeImage(image) {
  const edges = [], inputs = [], pinEvents = [];
  const { PinState } = loadAvr8js();
  const levels = {D12:0,D13:0};
  const emu = new UnoEmulator(image, ({port,bit,state,cycles})=>{
    if (port!=="B" || ![4,5].includes(bit)) return;
    const pin=bit===4?"D12":"D13";
    pinEvents.push({pin,mode:PinState[state],cycle:cycles});
    if (![PinState.High,PinState.Low].includes(state)) return;
    const level=Number(state===PinState.High);
    if (level!==levels[pin]) edges.push({pin,level,cycle:cycles});
    levels[pin]=level;
  });
  const until=time=>emu.advanceCycles(time*16-emu.cycles);
  emu.setInput("D2",false);
  for (const t of pulsesUs) {
    for (const [at,high] of [[t,true],[t+80,false]]) {
      until(at); inputs.push({pin:"D2",level:+high,cycle:emu.cycles}); emu.setInput("D2",high);
    }
  }
  until(5300);
  return {clockHz:16000000,cycles:emu.cycles,inputs,outputs:edges,pinEvents};
}
export function matches(trace,pin) {
  const input = trace.inputs.filter(x=>x.level), out = trace.outputs.filter(x=>x.pin===pin);
  return out.length===input.length && input.every((x,i)=>out[i].level===Number(i%2===0)&&out[i].cycle>=x.cycle&&out[i].cycle<=x.cycle+512);
}
export async function runReview(c, options) {
  return runSource(await reviewSource(c), c, options);
}
async function runSource(source, c, {command=process.env.FLUXBENCH_ARDUINO_CLI||"arduino-cli",signal} = {}) {
  const manifest=JSON.parse(await readFile(new URL("./tools-manifest.json",import.meta.url),"utf8"));
  const dir=await mkdtemp(path.join(tmpdir(),"uno-review-"));
  const base={fixture:c,source,sourceSha256:hash(source),target:manifest.board.fqbn,hardwareCompared:false};
  try {
    const sketch=path.join(dir,"InterruptProbe");
    await mkdir(sketch); await writeFile(path.join(sketch,"InterruptProbe.ino"),source);
    let built; try {built = await compileUno({command,sketchPath:sketch,outDir:path.join(dir,"out"),manifest,cwd:projectRoot,signal});}
    catch(e) { if(e.code!=="COMPILE_FAILED") throw e;
      // The exact diagnostic is preserved; strip machine-specific absolute paths from the public review.
      const diagnostic=e.message.split("\n").filter(l=>l.includes("error:")||l.includes("suggested alternative")).slice(0,4).join("\n").replaceAll(sketch+"/","");
      return {...base,outcome:"COMPILE_FAILED",diagnostic};
    }
    const image=parseIntelHex(built.hex), trace=probeImage(image);
    return {...base,tools:{...built.tools,avr8js:manifest.tools.avr8js},hexSha256:hash(built.hex),imageBytes:image.length,
      outcome:matches(trace,"D13")?"D13_MATCH":"D13_MISMATCH",observedPin:matches(trace,"D13")?"D13":matches(trace,"D12")?"D12":null,trace};
  } finally {await rm(dir,{recursive:true,force:true});}
}
