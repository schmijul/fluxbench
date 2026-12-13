import { create, encode, maxBytes } from './project.mjs';

// Invitations are exchanged out of band. The peer can only propose settings
// for the explicitly selected tool. Lab scripts are outside this protocol.
const version = 'fluxbench-review-v1';
export function readCode(text, type, tool) {
  if (typeof text !== 'string' || text.length > 64000) throw Error('Invalid connection code.');
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw Error('Paste a complete connection code.');
  }
  if (
    value?.version !== version ||
    value.type !== type ||
    typeof value.sdp !== 'string' ||
    !/^v=0\r?\n/.test(value.sdp) ||
    !/^m=application /m.test(value.sdp) ||
    /^m=(?!application )/m.test(value.sdp)
  )
    throw Error('Expected a Fluxbench ' + type + ' code.');
  if (value.tool !== tool) throw Error('Both people must open the same tool.');
  return { type, sdp: value.sdp };
}
function checked(tool, settings) {
  if (!settings || Array.isArray(settings) || typeof settings !== 'object')
    throw Error('Expected tool settings.');
  // Enforce the workspace's depth, key and size limits before accepting a proposal.
  encode({ ...create(), modules: { [tool]: settings } });
  return settings;
}
export function snapshot(tool, settings) {
  const data = { format: version, tool, settings: checked(tool, settings) };
  return new TextEncoder().encode(JSON.stringify(data));
}
export function unpack(tool, bytes) {
  if (bytes.byteLength > maxBytes) throw Error('Review exceeds the project size limit.');
  const doc = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (doc?.format !== version || doc.tool !== tool) throw Error('Choose a review file for this tool.');
  return checked(tool, doc.settings);
}

// Reliable, ordered data channel. Coalesce pending snapshots while preserving
// boundaries, even when a large network measurement spans many messages.
export function pipe(channel, tool, receive, fail) {
  const chunkSize = 16384;
  let sending = null,
    pending = null,
    offset = 0,
    incoming = null,
    filled = 0;
  channel.binaryType = 'arraybuffer';
  channel.bufferedAmountLowThreshold = 65536;
  function pump() {
    if (channel.readyState !== 'open') return;
    try {
      while (channel.bufferedAmount < 262144) {
        if (!sending) {
          if (!pending) return;
          sending = pending;
          pending = null;
          offset = 0;
          channel.send('size ' + sending.length);
        }
        const end = Math.min(sending.length, offset + chunkSize);
        channel.send(sending.subarray(offset, end));
        offset = end;
        if (offset === sending.length) sending = null;
      }
    } catch (e) {
      fail(e);
    }
  }
  channel.onbufferedamountlow = pump;
  channel.onmessage = ({ data }) => {
    try {
      if (!incoming && typeof data === 'string' && /^size [1-9]\d{0,7}$/.test(data)) {
        const size = Number(data.slice(5));
        if (size > maxBytes) throw Error('Review exceeds 12 MB.');
        incoming = new Uint8Array(size);
        filled = 0;
        return;
      }
      if (
        !incoming ||
        !(data instanceof ArrayBuffer) ||
        !data.byteLength ||
        data.byteLength > chunkSize ||
        filled + data.byteLength > incoming.length
      )
        throw Error('Malformed review message.');
      incoming.set(new Uint8Array(data), filled);
      filled += data.byteLength;
      if (filled === incoming.length) {
        const settings = unpack(tool, incoming);
        incoming = null;
        receive(settings);
      }
    } catch (e) {
      fail(e);
    }
  };
  return (settings) => {
    pending = snapshot(tool, settings);
    pump();
  };
}

async function connectionCode(peer, tool) {
  if (peer.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      const timer = setTimeout(done, 5000);
      function done() {
        clearTimeout(timer);
        peer.removeEventListener('icegatheringstatechange', changed);
        resolve();
      }
      function changed() {
        if (peer.iceGatheringState === 'complete') done();
      }
      peer.addEventListener('icegatheringstatechange', changed);
    });
  }
  if (!peer.localDescription?.sdp.includes('a=candidate:'))
    throw Error('No direct connection available. Use a tool file below.');
  const { sdp, type } = peer.localDescription;
  return JSON.stringify({ version, tool, type, sdp });
}

export function mountReview({ active, title, read, apply, download }) {
  const panel = document.querySelector('#review'),
    button = document.querySelector('#reviewOpen'),
    badge = document.querySelector('#reviewBadge');
  const $ = (s) => panel.querySelector(s);
  let link, received, timer, deadline;
  const message = (text) => {
    $('[role=status]').textContent = text;
  };
  function show(stage) {
    for (const node of panel.querySelectorAll('[data-steps]'))
      node.hidden = !node.dataset.steps.split(' ').includes(stage);
    $('#reviewInput').value = '';
    $('#reviewOutput').value = '';
    $('#reviewTitle').textContent = title();
    badge.hidden = !link;
    badge.textContent = stage === 'connected' ? 'Live review' : 'Connecting…';
  }
  function stop(reason = '') {
    const old = link;
    link = null;
    clearTimeout(deadline);
    clearTimeout(timer);
    old?.peer.close();
    received = null;
    $('pre').textContent = '';
    show('start');
    message(reason);
  }
  function open() {
    document.querySelector('#files').close();
    $('#reviewTitle').textContent = title();
    panel.showModal();
  }
  const unavailable = typeof RTCPeerConnection === 'undefined';
  $('#reviewInvite').disabled = $('#reviewJoin').disabled = unavailable;
  if (unavailable) message('No direct connection available. Use a tool file below.');
  panel.addEventListener('close', () => {
    if (!link && received) stop();
  });
  $('#reviewSave').onclick = () => {
    try {
      download(active() + '.fluxbench-tool.json', snapshot(active(), read()), 'application/json');
    } catch (e) {
      message(e.message);
    }
  };
  $('#reviewLoad').onclick = () => $('#reviewFile').click();
  $('#reviewFile').onchange = async (e) => {
    const file = e.target.files[0],
      tool = active();
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > maxBytes) throw Error('Choose a tool file under 12 MB.');
      const input = await file.arrayBuffer();
      if (link || tool !== active() || !panel.open) return;
      received = unpack(tool, input);
      show('file');
      renderComparison();
    } catch (error) {
      message(error.message);
    }
  };
  button.onclick = badge.onclick = open;
  $('#reviewClose').onclick = () => panel.close();
  $('#reviewEnd').onclick = () => stop('Session ended.');
  $('#reviewCopy').onclick = async () => {
    $('#reviewOutput').select();
    try {
      await navigator.clipboard.writeText($('#reviewOutput').value);
      message('Code copied.');
    } catch {
      message('Copy the selected code and send it privately.');
    }
  };
  function renderComparison() {
    const local = read(),
      keys = new Set([...Object.keys(local), ...Object.keys(received)]);
    const diff = [...keys].filter((k) => JSON.stringify(local[k]) !== JSON.stringify(received[k]));
    $('pre').textContent =
      diff
        .slice(0, 100)
        .map((k) => {
          const format = (x) => {
            if (x === undefined) return 'default';
            const value = JSON.stringify(x);
            return value.length > 120 ? value.slice(0, 120) + '…' : value;
          };
          return k.slice(0, 100) + '  ' + format(local[k]) + ' → ' + format(received[k]);
        })
        .join('\n') || 'Both tools have the same settings.';
    $('#reviewApply').disabled = !diff.length;
    badge.textContent = diff.length ? 'Review changes' : 'Live review';
    message((link ? 'Connected' : 'Tool file') + ' · ' + diff.length + ' changed settings');
  }
  function send() {
    if (!link?.publish) return;
    try {
      link.publish(read());
      if (received) renderComparison();
    } catch (e) {
      stop(e.message);
    }
  }
  $('#reviewApply').onclick = () => {
    if (!received) return;
    apply(received);
    if (received) renderComparison();
    panel.close();
  };
  async function begin(host) {
    const tool = active();
    let session;
    try {
      const offer = host ? null : readCode($('#reviewInput').value, 'offer', tool);
      const peer = new RTCPeerConnection({ iceServers: [] });
      session = link = { peer, tool };
      const fail = (err) => {
        if (session === link) stop(err.message);
      };
      show('busy');
      message('Preparing a direct connection…');
      deadline = setTimeout(() => fail(Error('Connection timed out. Create a fresh invitation.')), 180000);
      peer.onconnectionstatechange = () => {
        if (['closed', 'failed', 'disconnected'].includes(peer.connectionState))
          fail(Error('Peer disconnected.'));
      };
      function attach(channel) {
        if (link !== session || session.channel || channel.label !== version) {
          channel.close();
          return;
        }
        session.channel = channel;
        channel.onclose = () => fail(Error('Review ended.'));
        channel.onerror = () => fail(Error('Connection failed.'));
        channel.onopen = () => {
          if (link !== session) return;
          clearTimeout(deadline);
          session.publish = pipe(
            channel,
            tool,
            (settings) => {
              if (link !== session) return;
              received = settings;
              renderComparison();
            },
            fail,
          );
          show('connected');
          message('Connected. Waiting for the other settings…');
          send();
        };
      }
      if (host) {
        attach(peer.createDataChannel(version));
        await peer.setLocalDescription(await peer.createOffer());
      } else {
        peer.ondatachannel = (e) => attach(e.channel);
        await peer.setRemoteDescription(offer);
        await peer.setLocalDescription(await peer.createAnswer());
      }
      const code = await connectionCode(peer, tool);
      if (link !== session || session.publish) return;
      show(host ? 'offer' : 'answer');
      $('#reviewOutput').value = code;
      message(
        host
          ? 'Send the invitation privately. Paste the reply below.'
          : 'Send the reply privately to complete the connection.',
      );
    } catch (e) {
      if (!session || link === session) stop(e.message);
    }
  }
  $('#reviewInvite').onclick = () => begin(true);
  $('#reviewJoin').onclick = () => begin(false);
  $('#reviewConnect').onclick = async () => {
    const session = link;
    try {
      const answer = readCode($('#reviewInput').value, 'answer', session.tool);
      await session.peer.setRemoteDescription(answer);
      if (link === session && !session.publish) {
        show('busy');
        message('Connecting…');
      }
    } catch (e) {
      message(e.message);
    }
  };
  window.addEventListener('pagehide', () => stop());
  return {
    stop: () => {
      if (link || received) stop('Session ended.');
    },
    changed: () => {
      if (link?.publish) {
        clearTimeout(timer);
        timer = setTimeout(send, 300);
      }
    },
  };
}
