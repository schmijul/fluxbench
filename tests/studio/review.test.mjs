import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, unpack, readCode, pipe } from '../../dist/studio/review.mjs';
import { create, encode, decode } from '../../dist/studio/project.mjs';

test('Review invitation is bound to the selected tool and to a data-only session', () => {
  const offer = {
    type: 'offer',
    tool: 'signal',
    version: 'fluxbench-review-v1',
    sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
  };
  const read = (opts = {}) => readCode(JSON.stringify({ ...offer, ...opts }), 'offer', 'signal');
  assert.equal(read().sdp, offer.sdp);
  for (const opts of [
    { type: 'answer' },
    { tool: 'network' },
    { version: 'other' },
    { sdp: offer.sdp + 'm=audio 9 RTP/AVP 0\r\n' },
  ])
    assert.throws(() => read(opts));
  assert.throws(() => readCode('bad', 'offer', 'signal'));
});

test('Single-tool snapshots never restore Lab wiring or other tool settings', () => {
  const raw = snapshot('signal', { snr: 21 });
  assert.deepEqual(unpack('signal', raw), { snr: 21 });
  assert.throws(() => decode(new TextDecoder().decode(raw)));
  assert.throws(() => unpack('circuit', raw));
  const full = { ...create(), modules: { signal: {}, network: {} } };
  assert.throws(() => unpack('signal', new TextEncoder().encode(encode(full))));
  assert.throws(() => snapshot('signal', JSON.parse('{"__proto__":{}}')));
});

test('Large reviews respect backpressure, preserve Unicode, and coalesce obsolete pending edits', () => {
  const received = [],
    errors = [];
  const socket = {
    readyState: 'open',
    bufferedAmount: 0,
    send(value) {
      this.bufferedAmount += value.byteLength ?? value.length;
      this.onmessage({ data: typeof value === 'string' ? value : value.slice().buffer });
    },
  };
  const send = pipe(
    socket,
    'network',
    (data) => received.push(data),
    (e) => errors.push(e.message),
  );
  const data = { note: 'πµΩ'.repeat(80000) };
  send(data);
  assert.equal(received.length, 0);
  send({ marker: 900 });
  send({ marker: 910 });
  while (socket.bufferedAmount) {
    socket.bufferedAmount = 0;
    socket.onbufferedamountlow();
  }
  assert.deepEqual(received, [data, { marker: 910 }]);
  assert.deepEqual(errors, []);
  socket.onmessage({ data: 'size 12000001' });
  socket.onmessage({ data: new ArrayBuffer(16) });
  assert.equal(errors.length, 2);
});
