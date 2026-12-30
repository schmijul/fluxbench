import { study, studies } from '../dist/studio/circuit-study.mjs';
import { inspect } from '../dist/studio/circuit-models.mjs';
import { stimulus } from '../dist/studio/circuit-drive.mjs';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { normalize, nets, deck, parseDeck, requireAC } from '../dist/studio/circuit-solver.mjs';
import { readPlots } from './circuit-raw.mjs';

const run = promisify(execFile);
let busy = false;

function check(condition, message) {
  if (!condition) throw Error(message);
}

// This is the only web-facing deck builder. Only normalized devices, finite
// numbers in bounded ranges and names from that exact schematic are emitted.
function prepare({
  parts: input,
  mode = 'op',
  probe,
  source,
  start = 10,
  stop = 1e6,
  duration = 0.001,
  waveform,
  frequency,
  low = 0,
  high = 5,
  ppm = 100,
  temperature_c = 27,
}) {
  const parts = normalize(input);
  const names = nets(parts);
  check(parts.length && names.length, 'Connect a source and a measurement net.');
  check(mode === 'op' || names.includes(probe), 'Select a measurement net.');
  const { errors } = inspect(parts, mode);
  if (errors.length) throw Error(errors.slice(0, 3).join(' '));
  let circuit = deck(parts);
  const commands = ['.options reltol=1e-8 abstol=1e-14 vntol=1e-10'];
  check(Number.isFinite(temperature_c) && temperature_c >= -100 && temperature_c <= 200,
    'Use a temperature between −100 and 200 °C.');
  if (mode !== 'temp' && temperature_c !== 27) commands.push('.temp ' + temperature_c);
  const trace = 'v(' + probe + ')';
  let axis = 'Hz',
    unit = 'V',
    note,
    expected;
  if (mode !== 'op' && mode !== 'noise') commands.push('.save ' + trace);
  switch (mode) {
    case 'op':
      commands.push('.op');
      break;
    case 'point':
      requireAC(parts);
      check(Number.isFinite(start) && start >= 1e-6 && start <= 1e15, 'Invalid AC frequency.');
      commands.push('.ac lin 1 ' + start + ' ' + start);
      break;
    case 'ac':
    case 'noise': {
      check(
        Number.isFinite(start) &&
          Number.isFinite(stop) &&
          start >= 1e-6 &&
          stop <= 1e15 &&
          stop / start >= 1.01,
        'Choose 1 µHz–1 PHz with at least 1% span.',
      );
      const density = Math.min(4096, Math.ceil(180 / Math.log10(stop / start)));
      const range = ' dec ' + density + ' ' + start + ' ' + stop;
      if (mode === 'noise') {
        const ref = parts.find((p) => 'VI'.includes(p.id[0]));
        check(ref, 'Noise analysis needs an independent source.');
        commands.push('.noise ' + trace + ' ' + ref.id + range);
        note = 'Output noise including semiconductor models at ' + temperature_c + ' °C.';
        unit = 'V/√Hz';
      } else {
        requireAC(parts);
        commands.push('.ac' + range);
        note = 'AC response at DC bias, using independent signed AC amplitudes.';
      }
      break;
    }
    case 'transient':
    case 'step': {
      const input = mode === 'transient' ? stimulus({ parts, source, waveform, frequency, duration }) : null;
      if (input)
        circuit = circuit
          .split('\n')
          .map((line) => (line.startsWith(source + ' ') ? input.card : line))
          .join('\n');
      check(
        Number.isFinite(duration) && duration >= 1e-12 && duration <= 60,
        'Use a duration between 1 ps and 60 s.',
      );
      const dt = duration / 512;
      commands.push('.options interp', '.tran ' + dt + ' ' + duration + ' 0 ' + dt + ' uic');
      note =
        (input ? input.note + ' ' : '') +
        'Zero initial storage. Adaptive transient sampled every 1/512 span.';
      axis = 's';
      expected = duration;
      break;
    }
    case 'dc':
      check(
        parts.some((p) => p.id === source && 'VI'.includes(p.id[0])),
        'Choose a voltage or current source.',
      );
      check(
        Number.isFinite(low) && Number.isFinite(high) && low >= -1e6 && high <= 1e6 && high - low >= 1e-7,
        'Use increasing limits within ±1meg and at least 100n apart.',
      );
      commands.push('.dc ' + source + ' ' + low + ' ' + high + ' ' + (high - low) / 100);
      note = 'DC sweep of ' + source + ' with other sources fixed.';
      axis = source[0] === 'V' ? 'V' : 'A';
      expected = high;
      break;
    case 'temp':
      check(Number.isFinite(ppm) && Math.abs(ppm) <= 10000, 'Use a drift between −10000 and 10000 ppm/°C.');
      circuit = circuit.replace(/^R\w+ .+$/gm, (line) => line + ' TC=' + ppm * 1e-6);
      commands.push('.dc temp -40 125 1.65');
      note = 'DC sweep with resistor drift relative to 27 °C and device temperature models.';
      axis = '°C';
      expected = 125;
      break;
    default:
      throw Error('Unsupported ngspice analysis.');
  }
  return {
    mode,
    names,
    trace,
    axis,
    unit,
    note,
    expected,
    circuit: circuit.replace('\n.op\n', '\n' + commands.join('\n') + '\n'),
  };
}

function result({ mode, names, trace, axis, unit, note, expected }, [plot, integrated]) {
  const { variables, rows, complex } = plot;
  if (mode === 'op') {
    const index = new Map(variables.map((v, i) => [v, i]));
    const voltages = Object.fromEntries(names.map((n) => [n, rows[0][index.get('v(' + n + ')')]]));
    if (!Object.values(voltages).every(Number.isFinite)) throw Error();
    return { ok: true, voltages };
  }
  const i = variables.indexOf(mode === 'noise' ? 'onoise_spectrum' : trace);
  if (mode === 'point') {
    if (i < 1 || rows.length !== 1 || !complex) throw Error();
    return Math.hypot(...rows[0][i]);
  }
  if (i < 1 || rows.length < 2 || complex !== (mode === 'ac')) throw Error();
  const points = rows.map((row) => {
    if (!complex) return [row[0], row[i]];
    const [re, im] = row[i];
    return [row[0][0], Math.hypot(re, im), (Math.atan2(im, re) * 180) / Math.PI];
  });
  const end = points.at(-1)[0];
  if (!points.every((p, j) => p.every(Number.isFinite) && (!j || p[0] > points[j - 1][0]))) throw Error();
  if (expected !== undefined && Math.abs(end - expected) > 1e-7 * Math.abs(expected - points[0][0]))
    throw Error();
  const output = { ok: true, axis, unit, points, note: 'ngspice · ' + note };
  if (mode === 'noise' && integrated) {
    const rms = integrated.rows[0][integrated.variables.indexOf('v(onoise_total)')];
    if (Number.isFinite(rms)) {
      output.rms = rms;
      output.note +=
        ' Integrated to ' + Number(end.toPrecision(5)) + ' Hz · ' + rms.toExponential(3) + ' V RMS.';
    }
  }
  return output;
}

async function execute(cwd, job, deadline) {
  const timeout = Math.min(15000, deadline - Date.now());
  if (timeout <= 0) throw Error('timeout');
  await writeFile(path.join(cwd, 'job.cir'), job.circuit);
  const { stderr } = await run(
    process.env.FLUXBENCH_NGSPICE || 'ngspice',
    ['-n', '-b', '-r', 'job.raw', 'job.cir'],
    {
      cwd,
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: 262144,
      env: { PATH: process.env.PATH, HOME: cwd, LC_ALL: 'C', SPICE_ASCIIRAWFILE: '1' },
    },
  );
  if (/singular|failed|fatal|gmin stepping|aborted/i.test(stderr)) throw Error();
  const file = path.join(cwd, 'job.raw');
  if ((await stat(file)).size > 8 * 1024 * 1024) throw Error();
  const plots = readPlots(await readFile(file, 'utf8'));
  await rm(file);
  return result(job, plots);
}

export async function ngspice(request = {}) {
  if (busy) return { ok: false, error: 'A local circuit check is already running.' };
  let cwd,
    executing = false;
  try {
    busy = true;
    const deadline = Date.now() + 45000;
    const parts = request.netlist === undefined ? normalize(request.parts) : parseDeck(request.netlist);
    const solve = async (job) => {
      executing = true;
      cwd ??= await mkdtemp(path.join(tmpdir(), 'fluxbench-circuit-'));
      const data = await execute(cwd, job, deadline);
      executing = false;
      return data;
    };
    if (studies.includes(request.mode)) {
      const it = study({ ...request, parts });
      let step = it.next();
      while (!step.done)
        step = it.next(
          await solve(prepare({ temperature_c: request.temperature_c, parts: step.value, mode: 'point', probe: request.probe, start: request.hz })),
        );
      return { ok: true, ...step.value, note: 'ngspice · ' + step.value.note };
    }
    check(request.mode !== 'point', 'Unsupported ngspice analysis.');
    return await solve(prepare({ ...request, parts }));
  } catch (e) {
    return {
      ok: false,
      error: !executing
        ? e.message
        : e.code === 'ENOENT' && e.syscall?.startsWith('spawn')
          ? 'Install ngspice locally or set FLUXBENCH_NGSPICE to its executable.'
          : 'ngspice analysis unavailable. Check models, ground, DC paths and sweep limits.',
    };
  } finally {
    busy = false;
    if (cwd) await rm(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (!process.argv[2])
      throw Error('Usage: node scripts/circuit-ngspice.mjs schematic.cir [mode] [probe] [source]');
    const [, , file, mode, probe, source] = process.argv;
    const result = await ngspice({ parts: parseDeck(await readFile(file, 'utf8')), mode, probe, source });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
