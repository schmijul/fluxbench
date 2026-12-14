// The path belongs to the project, outside the settings shared by live tool review.
// Engine changes which affect numerical results must bump this identifier.
export const signalEngine = 'ofdm-2';
export const baseband = () => ({ engine: signalEngine, path: { kind: 'baseband' } });

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, names) {
  if (!record(value) || Object.keys(value).some((key) => !names.includes(key)))
    throw Error('Invalid OFDM experiment fields.');
}

export function checkPath(path) {
  switch (path?.kind) {
    case 'baseband':
    case 'network':
      fields(path, ['kind']);
      break;
    case 'lab':
      fields(path, ['kind', 'probe']);
      if (typeof path.probe !== 'string' || !/^[\w.:-]{1,128}\/[\w.:-]{1,128}$/.test(path.probe))
        throw Error('Expected a Lab probe in component/port form.');
      break;
    case 'capture':
      fields(path, ['kind', 'sha256', 'sampleRate']);
      if (
        typeof path.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(path.sha256) ||
        !Number.isFinite(path.sampleRate) ||
        path.sampleRate < 1 ||
        path.sampleRate > 1e9
      )
        throw Error('Expected a capture SHA-256 and sample rate.');
      break;
    default:
      throw Error('Unknown OFDM path.');
  }
}

// A pin keeps the exact circuit or network it measured, even when the user
// subsequently edits the active project. I/Q data is always an external file.
export function checkExperiment(value) {
  fields(value, ['engine', 'path', 'snrs', 'pinned']);
  function checkRun(run) {
    if (run.engine !== signalEngine) throw Error('Unsupported OFDM engine version.');
    checkPath(run.path);
    if (
      run.snrs !== undefined &&
      (run.path.kind === 'capture' ||
        !Array.isArray(run.snrs) ||
        run.snrs.length < 2 ||
        run.snrs.length > 128 ||
        run.snrs.some((v, i) => !Number.isFinite(v) || v < -30 || v > 180 || (i && run.snrs[i - 1] >= v)))
    )
      throw Error('Invalid OFDM sweep.');
  }
  checkRun(value);
  if (value.pinned !== undefined) {
    const pin = value.pinned;
    fields(pin, ['engine', 'path', 'snrs', 'config', 'lab', 'network']);
    checkRun(pin);
    if (
      !record(pin.config) ||
      (pin.path.kind === 'lab') !== (pin.lab !== undefined) ||
      (pin.path.kind === 'network') !== (pin.network !== undefined) ||
      (pin.network !== undefined && !record(pin.network))
    )
      throw Error('Invalid pinned run.');
    if (pin.lab !== undefined) {
      fields(pin.lab, ['parts', 'wires']);
      if (!Array.isArray(pin.lab.parts) || !Array.isArray(pin.lab.wires))
        throw Error('Invalid pinned Lab wiring.');
    }
  }
}

export function activeInputs(path, lab, network) {
  if (path.kind === 'lab') return { lab: { parts: lab.parts, wires: lab.wires } };
  if (path.kind === 'network') return { network };
  return {};
}
