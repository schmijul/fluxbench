import { runRfLink, RF_LINK_DEFAULTS, RF_LINK_PRESETS } from './model.mjs';

const mounts = new WeakMap();
const fields = ['payload','txDbm','ampGainDb','filterCutoffHz','attenuationDb','returnAttenuationDb','frequencyOffsetHz','seed'];
const bounds = {
  txDbm: [-80,10], ampGainDb: [0,40], attenuationDb: [0,140],
  returnAttenuationDb: [0,140], frequencyOffsetHz: [-20000,20000],
  filterCutoffHz: [3000,35000], seed: [1,4294967295],
};

/** Mount a self-contained fixed-topology simulation without altering the Workbench project. */
export function mountRfLink(host) {
  if (mounts.has(host)) return mounts.get(host);
  const pending = initialize(host);
  mounts.set(host, pending);
  pending.catch(() => { if (mounts.get(host) === pending) mounts.delete(host); });
  return pending;
}

async function initialize(host) {
  const [htmlResponse, cssResponse] = await Promise.all([
    fetch(new URL('./experiment.html', import.meta.url)),
    fetch(new URL('./styles.css', import.meta.url)),
  ]);
  if (!htmlResponse.ok || !cssResponse.ok) throw new Error('Unable to load radio experiment.');
  const [html, css] = await Promise.all([htmlResponse.text(), cssResponse.text()]);
  const shadow = host.shadowRoot ?? host.attachShadow({mode:'open'});
  const style = document.createElement('style'); style.textContent = css;
  const wrapper = document.createElement('div'); wrapper.innerHTML = html;
  shadow.replaceChildren(style, wrapper);
  const $ = id => shadow.getElementById(id);
  for (const [field, [min,max]] of Object.entries(bounds)) {
    const el = $('rf-' + field); el.min = String(min); el.max = String(max);
  }
  const stages = [...shadow.querySelectorAll('[data-stage]')];
  const stat = (id, value, state) => {
    const el = $(id); el.textContent = value; el.classList.remove('good','bad');
    if (state !== undefined) el.classList.add(state ? 'good' : 'bad');
  };
  const clear = () => {
    host.dataset.rfAck = 'pending'; host.dataset.rfForward = 'pending';
    $('rfLinkSummary').textContent = 'Send a packet to see what the receiver detects.';
    $('rfDetail').textContent = ''; $('rfReturnMetrics').hidden = true; $('rfDecodedPayload').hidden = true; $('rfDecodedPayload').textContent = ''; $('rfError').hidden = true; $('rfError').textContent = '';
    for (const id of ['rfForwardStatus','rfAckStatus','rfRxPower','rfSnr']) stat(id,'—');
    for (const el of stages) el.textContent = '— dBm';
  };
  const load = name => {
    const values = {...RF_LINK_DEFAULTS,...(RF_LINK_PRESETS[name] ?? {})};
    for (const field of fields) $('rf-' + field).value = String(values[field]);
    clear();
  };
  const settings = () => Object.fromEntries(fields.map(key => {
    const el = $('rf-' + key);
    if (key !== 'payload' && el.value.trim() === '') throw new RangeError(`${el.closest('label').textContent.trim()} is required`);
    return [key,key === 'payload' ? el.value : Number(el.value)];
  }));
  for (const card of shadow.querySelectorAll('[data-edit]')) {
    const edit = () => {
      shadow.querySelector('.rf-advanced').open = true;
      $('rf-' + card.dataset.edit).focus({preventScroll:true});
      $('rf-' + card.dataset.edit).scrollIntoView({block:'nearest'});
    };
    card.addEventListener('click', edit);
    card.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); edit(); }
    });
  }
  $('rfLinkPreset').addEventListener('change', event => load(event.currentTarget.value));
  for (const field of fields) $('rf-' + field).addEventListener('input', () => { $('rfLinkPreset').value = 'custom'; clear(); });
  $('rfLinkSend').addEventListener('click', () => {
    clear();
    try {
      const result = runRfLink(settings());
      const {forward, reverse, ackReceived} = result;
      host.dataset.rfAck = String(ackReceived);
      host.dataset.rfForward = String(forward.decoded);
      const displayDb = n => Number.isFinite(n) ? `${n.toFixed(2)} dBm` : '—';
      for (const stage of forward.stages) {
        const node = stages.find(el => el.dataset.stage === stage.id);
        if (node) node.textContent = displayDb(stage.powerDbm);
      }
      stat('rfForwardStatus', forward.decoded ? 'Decoded' : 'Failed', forward.decoded);
      stat('rfAckStatus', reverse ? (ackReceived ? 'Received' : 'Failed') : 'Not sent', !!ackReceived);
      stat('rfRxPower',displayDb(forward.rxPowerDbm));
      stat('rfSnr',Number.isFinite(forward.snrDb) ? `${forward.snrDb.toFixed(2)} dB` : '—');
      $('rfLinkSummary').textContent = ackReceived ? 'DATA and ACK decoded successfully.' : forward.decoded ? 'DATA arrived, but the return ACK was not received.' : 'DATA failed to decode, so no ACK was sent.';
      const reasons = {ok: 'decoded', invalid_header: 'invalid packet header', crc_mismatch: 'checksum mismatch', ack_token_mismatch: 'ACK did not match the data packet'};
      const describe = value => reasons[value] ?? 'decoding failed';
      $('rfDetail').textContent = `DATA: ${describe(forward.reason)}${reverse ? ` · ACK: ${describe(reverse.reason)}` : ''}.`;
      if (forward.decoded) {
        $('rfDecodedPayload').hidden = false;
        $('rfDecodedPayload').textContent = `Decoded DATA: ${forward.payload}`;
      }
      if (reverse) {
        $('rfReturnMetrics').hidden = false;
        $('rfAckRxPower').textContent = displayDb(reverse.rxPowerDbm);
        $('rfAckSnr').textContent = Number.isFinite(reverse.snrDb) ? `${reverse.snrDb.toFixed(2)} dB` : '—';
      }
    } catch (error) {
      $('rfError').hidden = false;
      $('rfError').textContent = error instanceof Error ? error.message : 'Could not run simulation.';
    }
  });
  load('nominal');
  return {shadow};
}
