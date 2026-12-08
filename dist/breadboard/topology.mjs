// Private digital proof: connectivity only, not voltage/current simulation.
export function netKey(hole) {
  const match = /^(GND|[A-J])(1[0-4]|[1-9])$/.exec(String(hole));
  if (!match) return null;
  const n = Number(match[2]), row = match[1];
  return row === 'GND' ? `rail:${n <= 7 ? 1 : 2}` : `${row <= 'E' ? 'top' : 'bottom'}:${n}`;
}

export function resolveBoard(state) {
  const wires = Array.isArray(state?.wires) ? state.wires : [];
  const parts = Array.isArray(state?.parts) ? state.parts : [];
  const byId = new Map(parts.map(p => [p.id, p]));
  const warnings = [], parent = new Map(), attachments = [];
  const find = k => {
    if (!parent.has(k)) parent.set(k, k);
    if (parent.get(k) !== k) parent.set(k, find(parent.get(k)));
    return parent.get(k);
  };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(b, a); };
  const direct = [];
  for (const w of wires) {
    const a = w?.from, b = w?.to;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 2 || b.length !== 2) {
      warnings.push('Malformed wire ignored.'); continue;
    }
    const aBoard = a[0] === 'breadboard', bBoard = b[0] === 'breadboard';
    if (!aBoard && !bBoard) { direct.push(w); continue; }
    const ak = aBoard ? netKey(a[1]) : null, bk = bBoard ? netKey(b[1]) : null;
    if ((aBoard && !ak) || (bBoard && !bk)) { warnings.push('Invalid breadboard hole ignored.'); continue; }
    if (aBoard && bBoard) { union(ak, bk); continue; }
    const endpoint = aBoard ? b : a, k = aBoard ? ak : bk;
    const p = byId.get(endpoint[0]);
    if (!p) { warnings.push('Unknown part attached to breadboard.'); continue; }
    attachments.push({k, endpoint, p});
  }
  const groups = new Map();
  for (const item of attachments) {
    const key = find(item.k);
    if (!groups.has(key)) groups.set(key, []);
    if (!groups.get(key).some(x => x.endpoint[0] === item.endpoint[0] && x.endpoint[1] === item.endpoint[1]))
      groups.get(key).push(item);
  }
  const synthesized = [];
  for (const [net, items] of groups) {
    const classified = items.map(item => {
      const pin = item.endpoint[1], type = item.p.type;
      const role = type === 'button' && pin === 'OUT' ? 'button'
        : type === 'arduino' && pin === 'D2' ? 'input'
        : type === 'arduino' && pin === 'D13' ? 'output'
        : type === 'arduino' && pin === 'GND' ? 'ground'
        : type === 'led' && pin === 'A' ? 'anode'
        : type === 'led' && pin === 'K' ? 'cathode' : 'unknown';
      return {...item, role};
    });
    const sources = classified.filter(x => ['button','output','ground'].includes(x.role));
    const sinks = classified.filter(x => ['input','anode','cathode'].includes(x.role));
    if (classified.some(x => x.role === 'unknown')) {
      warnings.push(`Net ${net}: unsupported endpoint; no signal inferred.`); continue;
    }
    if (sources.length > 1) {
      warnings.push(`Net ${net}: multiple sources; no signal inferred.`); continue;
    }
    if (!sources.length) {
      if (sinks.length) warnings.push(`Net ${net}: no supported source.`);
      continue;
    }
    const source = sources[0];
    const compatible = {button:'input', output:'anode', ground:'cathode'}[source.role];
    if (sinks.some(x => x.role !== compatible)) {
      warnings.push(`Net ${net}: incompatible endpoints; no signal inferred.`); continue;
    }
    for (const sink of sinks)
      synthesized.push({from: [...source.endpoint], to: [...sink.endpoint], color:'#667788', syntheticBreadboardNet: net});
  }
  return {...state, parts: parts.filter(p => p.id !== 'breadboard'), wires: [...direct, ...synthesized], boardWarnings:warnings};
}
