import {normalize, solve} from '../studio/circuit-solver.mjs';

export const wiredTypes = Object.freeze({resistor:'R', capacitor:'C', dcSource:'V'});
export const isWiredPart = (type) => Object.hasOwn(wiredTypes, type);
export function isCircuitTerminal(type, pin) {
  return isWiredPart(type) ? ['P1','P2'].includes(pin)
    : type === 'arduino' && /^(5V|3V3|GND|D5|A[0-5])$/.test(pin);
}

export function workbenchNetlist({parts, wires}) {
  const elements = parts.filter(p => isWiredPart(p.type));
  if (!elements.length) throw Error('Add a resistor, capacitor or DC source to measure a wired circuit.');
  const devices = new Map(parts.map(p => [p.id, p]));
  if (devices.size !== parts.length) throw Error('Duplicate component ID.');
  const parent = new Map();
  const key = (id, pin) => JSON.stringify([id, pin]);
  function find(k) {
    if (!parent.has(k)) parent.set(k, k);
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r);
    let x = k;
    while (x !== r) { const next = parent.get(x); parent.set(x, r); x = next; }
    return r;
  }

  for (const p of elements) for (const pin of ['P1','P2']) find(key(p.id,pin));
  for (const {from,to} of wires) {
    const source = devices.get(from[0]), target = devices.get(to[0]);
    if (!isWiredPart(source?.type) && !isWiredPart(target?.type)) continue;
    if (!isCircuitTerminal(source?.type,from[1]) || !isCircuitTerminal(target?.type,to[1]))
      throw Error('Unsupported device pin on a wired circuit.');
    parent.set(find(key(...from)), find(key(...to)));
  }

  const unos = parts.filter(p => p.type === 'arduino' &&
    ['5V','3V3','GND','D5','A0','A1','A2','A3','A4','A5'].some(pin => parent.has(key(p.id,pin))));
  if (unos.length > 1) throw Error('Wired circuit supports only one Uno reference.');

  const firstSource = elements.find(p => p.type === 'dcSource');
  const uno = unos[0];
  const groundKey = uno ? key(uno.id,'GND') : firstSource && key(firstSource.id,'P2');
  if (!groundKey || !parent.has(groundKey)) throw Error('Wire a DC source reference or connect Uno GND.');
  const ground = find(groundKey);
  const names = new Map([[ground,'0']]);
  function net(k) {
    const root = find(k);
    if (!names.has(root)) names.set(root, 'n'+names.size);
    return names.get(root);
  }

  const appParts = new Map();
  const models = elements.map((p,i) => {
    const id = wiredTypes[p.type] + (i+1);
    appParts.set(p.id,id);
    return {id,a:net(key(p.id,'P1')),b:net(key(p.id,'P2')),value:p.props?.value};
  });
  for (const [pin,value] of [['5V',5],['3V3',3.3]]) {
    if (uno && parent.has(key(uno.id,pin))) models.push({id:'Vuno'+pin,a:net(key(uno.id,pin)),b:'0',value});
  }
  const normalized = normalize(models);
  return {parts:normalized, endpointNets:Object.fromEntries([...parent.keys()].map(k => [k,net(k)])), componentModels:Object.fromEntries(appParts)};
}

export function solveWiredWorkbench(project) {
  const netlist = workbenchNetlist(project);
  const result = solve(netlist.parts);
  return {
    ...netlist,
    terminalVolts:Object.fromEntries(Object.entries(netlist.endpointNets).map(([k,n])=>[k,n==='0'?0:result.voltages[n]??null])),
    branchAmps:Object.fromEntries(Object.entries(netlist.componentModels).map(([id,model])=>[id,result.currents[model]])),
  };
}

export function renderCircuitMeasurements(panel, state) {
  function add(tag, text, parent=panel) {
    const element = document.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  }
  panel.replaceChildren();
  add('p','Operating point · ideal sources, steady-state DC. Capacitors are open at DC; Uno GPIO is undriven in this analysis.');
  try {
    const {terminalVolts,branchAmps} = solveWiredWorkbench(state);
    const list = add('ul','');
    for (const [endpoint, volts] of Object.entries(terminalVolts)) {
      const [id,pin] = JSON.parse(endpoint);
      add('li',id+'.'+pin+': '+(volts===null?'unmeasured':volts.toFixed(3)+' V'),list);
    }
    for (const [id,amps] of Object.entries(branchAmps)) add('li',id+' (P1 → P2): '+(amps*1000).toFixed(3)+' mA',list);
  } catch (e) { add('p', e.message); }
}
