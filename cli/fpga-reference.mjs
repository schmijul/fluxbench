import { readFile, stat } from 'node:fs/promises';
import { resolveInput } from './workspace.mjs';

export async function readFpgaReference(board, project, workspace) {
  const descriptor = board.reference ?? board.props?.reference;
  if (!descriptor || descriptor === 'fir5') return null;
  if (typeof descriptor !== 'string' || !/\.(?:csv|sc16)$/i.test(descriptor)) throw new Error('Unsupported HDL reference format; select workspace-relative CSV or SC16.');
  if (!workspace || !project.backends?.fpga?.inputs?.includes(descriptor)) throw new Error('HDL reference must be explicitly listed in backends.fpga.inputs.');
  const file = await resolveInput(workspace, descriptor);
  const info = await stat(file);
  if (!info.isFile() || info.size === 0 || info.size > 256 * 1024) throw new Error('HDL reference must be a non-empty file up to 256 KiB.');
  const data = await readFile(file);
  if (data.length !== info.size || data.length > 256 * 1024) throw new Error('HDL reference changed while reading.');
  const pairs = [];
  if (/\.sc16$/i.test(file)) {
    if (data.length % 4) throw new Error('SC16 reference must contain complete little-endian I/Q pairs.');
    for (let i=0;i<data.length;i+=4) pairs.push([data.readInt16LE(i),data.readInt16LE(i+2)]);
  } else {
    for (const [index,line] of data.toString('utf8').trim().split(/\r?\n/).entries()) {
      if (!/^[+-]?\d+\s*,\s*[+-]?\d+$/.test(line.trim())) throw new Error('Malformed I/Q CSV at line ' + (index+1));
      const pair=line.split(',').map(Number);
      if (pair.some(v=>!Number.isInteger(v)||v < -32768||v>32767)) throw new Error('CSV reference must use signed 16-bit integers.');
      pairs.push(pair);
    }
  }
  const latency = board.props?.referenceLatency ?? 0;
  const tolerance = board.props?.referenceToleranceLsb ?? 0;
  if (!Number.isInteger(latency)||latency<0||latency>256||!Number.isInteger(tolerance)||tolerance<0||tolerance>32767) throw new Error('Invalid reference latency or LSB tolerance.');
  if (!pairs.length||pairs.length>8192) throw new Error('Reference must contain 1–8192 I/Q pairs.');
  return { pairs, latency, tolerance };
}

export function compareFpgaReference(samples, cycles, resetCycles, {pairs,latency,tolerance}) {
  const bad = (message, compared=0, firstMismatch=null) => ({passed:false, compared, message, firstMismatch});
  if (!samples.length || pairs.length !== samples.length) return bad('Reference not checked: stimulus and reference lengths must be equal and nonzero.');
  const start = resetCycles + latency;
  if (cycles.length < start + pairs.length) return bad('Reference not checked: trace ends before all expected samples.');
  let compared=0;
  for (let cycle=0;cycle<cycles.length;cycle++) {
    const expected=pairs[cycle-start] ?? null;
    const actual=cycles[cycle]?.output ?? null;
    if (cycles[cycle]?.cycle !== cycle || (!!expected !== !!actual)) return bad('Output validity or cycle mismatch at cycle '+cycle, compared, {cycle,expected,actual,field:'output'});
    if (expected) {
      compared++;
      for (let k=0;k<2;k++) {
        if (!Number.isInteger(actual[k]) || Math.abs(actual[k]-expected[k])>tolerance) {
          const field = k ? 'output.q' : 'output.i';
          return bad(`Reference mismatch at cycle ${cycle}, ${field}: expected ${expected[k]}, actual ${actual[k]}`,
            compared, {cycle, field, expected:expected[k], actual:actual[k]});
        }
      }
    }
  }
  return {passed:true,compared,message:'Matched '+compared+' reference samples.',firstMismatch:null};
}
