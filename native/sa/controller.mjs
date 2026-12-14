/** Run one isolated n78 experiment. Only the local operator can select images or configuration. */
import { spawn } from 'node:child_process';
import { access, constants, readFile, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { isAbsolute } from 'node:path';
import { format, profile, reviewTrace, schedule, slotRate } from '../../dist/studio/radio-session-core.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const core = ['mysql', 'oai-amf', 'oai-smf', 'oai-upf', 'oai-ext-dn'];
const observers = ['fluxbench-observer', 'oai-gnb'];
const ueNames = ['oai-nr-ue', 'oai-nr-ue2', 'oai-nr-ue3'];
const roles = [...core, ...observers, ...ueNames];
const socket = 'unix:///var/run/docker.sock';
const error = (message) => {
  throw Error(message);
};
const pinned = /^[a-zA-Z0-9._:/-]+@sha256:[a-f0-9]{64}$/;
export function validateTopology(spec) {
  if (
    !spec?.services ||
    Object.keys(spec.services).length !== roles.length ||
    !spec.networks ||
    !Object.keys(spec.networks).length ||
    spec.include ||
    spec.configs ||
    spec.secrets
  )
    error('Expected the dedicated ten-service RFsimulator topology.');
  for (const net of Object.values(spec.networks))
    if (net?.internal !== true || net.external || net.name || (net.driver && net.driver !== 'bridge'))
      error('Use private internal bridge networks only.');
  for (const volume of Object.values(spec.volumes ?? {}))
    if (volume?.external || volume?.name || volume?.driver_opts) error('Use project-scoped volumes only.');
  for (const name of roles) {
    const s = spec.services[name];
    if (!s || typeof s.image !== 'string' || !pinned.test(s.image))
      error('Pin the ' + name + ' image by SHA-256.');
    if (
      Array.isArray(s.environment) ||
      s.privileged ||
      s.ports ||
      s.external_links ||
      s.network_mode ||
      s.build ||
      s.extends ||
      s.profiles ||
      s.pid ||
      s.ipc ||
      s.container_name ||
      s.env_file ||
      s.volumes_from ||
      s.extra_hosts ||
      s.post_start ||
      s.pre_stop ||
      s.device_cgroup_rules ||
      s.provider ||
      s.use_api_socket ||
      s.develop ||
      s.gpus ||
      s.deploy ||
      (s.restart && s.restart !== 'no') ||
      !s.networks ||
      !Object.keys(s.networks).length
    )
      error(
        'Use isolated, project-owned services without published ports, external access or restart policies.',
      );
    const networks = Array.isArray(s.networks) ? s.networks : Object.keys(s.networks);
    if (networks.some((key) => !Object.hasOwn(spec.networks, key))) error('Unexpected network.');
    for (const device of s.devices ?? [])
      if (device !== '/dev/net/tun:/dev/net/tun') error('Only a virtual TUN device is supported.');
    for (const cap of s.cap_add ?? [])
      if (!['NET_ADMIN', 'NET_RAW', 'SYS_NICE'].includes(cap)) error('Unsupported container capability.');
    for (const mount of s.volumes ?? []) {
      if (mount?.type === 'volume' && Object.hasOwn(spec.volumes ?? {}, mount.source)) continue;
      if (
        mount?.type !== 'bind' ||
        mount.read_only !== true ||
        !isAbsolute(mount.source) ||
        !/\.(conf|ya?ml|sql|json|sh)$/.test(mount.source)
      )
        error('Use only named volumes and read-only configuration files.');
    }
    if ([...ueNames, 'oai-gnb'].includes(name)) {
      const flags = s.environment?.USE_ADDITIONAL_OPTIONS;
      if (typeof flags !== 'string' || !/(^|\s)--rfsim(\s|$)/.test(flags))
        error('All radio services must explicitly use RFsimulator.');
    }
  }
  return spec;
}
async function smallJSON(path) {
  if (!isAbsolute(path) || (await stat(path)).size > 1024 * 1024)
    error('Use an absolute manifest path of at most 1 MiB.');
  return readFile(path, 'utf8');
}
export async function configuration() {
  const path = process.env.FLUXBENCH_OAI_CONFIG;
  if (!path) error('Set FLUXBENCH_OAI_CONFIG on an isolated Linux RFsimulator host.');
  if (process.platform !== 'linux') error('The local OAI runtime requires Linux.');
  const config = JSON.parse(await smallJSON(path));
  if (config?.format !== 'fluxbench.sa.config.v1' || !isAbsolute(config.archiveRoot))
    error('Check the local OAI manifest.');
  const raw = await smallJSON(config.composeFile);
  if (sha256(raw) !== config.composeSha256) error('OAI topology differs from the commissioned digest.');
  const spec = validateTopology(JSON.parse(raw));
  await access(config.archiveRoot, constants.W_OK);
  if (!(await stat('/dev/net/tun').catch(() => null))?.isCharacterDevice())
    error('The RFsimulator runtime needs a Linux TUN device.');
  await access('/var/run/docker.sock', constants.W_OK);
  return { ...config, spec };
}

// Never trust, log or return raw container stderr. Compose logs can contain subscriber data.
function docker(args, { signal, input, timeout = 60000, ready, lines } = {}) {
  return new Promise((resolve, reject) => {
    const operation =
      args.find((v) =>
        ['up', 'down', 'ps', 'start', 'stop', 'logs', 'exec', 'version', 'inspect'].includes(v),
      ) || 'operation';
    const child = spawn('docker', ['--host', socket, ...args], {
      stdio: ['pipe', 'pipe', 'ignore'],
      signal,
      timeout,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, COMPOSE_DISABLE_ENV_FILE: '1' },
    });
    let text = '',
      failure;
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    let partial = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (failure) return;
      try {
        if (lines || ready) {
          const rows = (partial + chunk).split('\n');
          partial = rows.pop();
          if (partial.length > 65536) error('Oversized observer message.');
          for (const row of rows) {
            if (lines) lines(row);
            else if (row.trim() === 'ready') ready();
            else text += row;
          }
        } else text += chunk;
        if (text.length > 1024 * 1024) error('Unexpected runtime response size.');
      } catch (e) {
        failure = e;
        child.kill('SIGKILL');
      }
    });
    child.on('error', () => {
      failure = Error('Cannot execute Docker ' + operation + '.');
    });
    child.once('close', (code) => {
      if (failure || code !== 0)
        return reject(
          failure ||
            Error('Docker ' + operation + ' failed. Check the isolated host and pinned OAI services.'),
        );
      resolve(text.trim());
    });
  });
}
export async function preflight(config) {
  await docker(['compose', 'version'], { timeout: 5000 });
  await docker(
    [
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      ...new Set(Object.values(config.spec.services).map((s) => s.image)),
    ],
    { timeout: 5000 },
  );
}

export function telemetry(trace) {
  let clock = -1;
  return {
    get slot() {
      return clock;
    },
    read(line) {
      // The trusted collector unrolls frame numbers and correlates MAC feedback by RNTI + HARQ.
      if (!line.startsWith('FB5G ')) return;
      let e;
      try {
        e = JSON.parse(line.slice(5));
      } catch {
        error('Unreadable 5G telemetry.');
      }
      if (e?.runId !== trace.runId) error('Mismatched 5G observer run.');
      if (trace.end) error('Evidence arrived after final receipt.');
      if (!trace.observedProfile && e.type !== 'cell') error('Missing observed radio profile.');
      switch (e.type) {
        case 'cell':
          if (trace.observedProfile || e.profile !== profile) error('Unexpected cell profile.');
          trace.observedProfile = e.profile;
          break;
        case 'armed':
          if (trace.armed || e.firstSlot !== trace.firstSlot || clock >= trace.firstSlot)
            error('Observer failed to arm the requested interval.');
          trace.armed = true;
          break;
        case 'clock':
          if (!Number.isSafeInteger(e.slot) || e.slot < clock || (clock >= 0 && e.slot - clock > 100))
            error('Observer clock moved backwards.');
          clock = e.slot;
          break;
        case 'event':
          if (trace.events.length >= 256) error('Session event limit exceeded.');
          trace.events.push(e.value);
          break;
        case 'grant':
          if (!trace.armed) error('Data grant outside the armed interval.');
          if (trace.grants.length >= 320000) error('Session grant limit exceeded.');
          trace.grants.push(e.value);
          break;
        case 'impairment':
          if (trace.impairment) error('Multiple unplanned impairment intervals.');
          trace.impairment = e.value;
          break;
        case 'end':
          if (trace.end || !Number.isSafeInteger(e.rows) || e.rows !== trace.grants.length)
            error('Incomplete scheduler trace.');
          trace.end = true;
          break;
        default:
          error('Unexpected 5G telemetry record.');
      }
    },
  };
}

export function expectedDigest(runId, ue, period) {
  const hash = createHash('sha256');
  for (let i = 0; i < 128; i++) {
    const header = Buffer.alloc(4);
    header.writeUInt32BE(i);
    const packet = createHash('shake256', { outputLength: 996 })
      .update([runId, ue, period, i].join('-'))
      .digest();
    hash.update(header).update(packet);
  }
  return hash.digest('hex');
}

export async function trial(config, signal, progress) {
  const runId = randomUUID(),
    project = 'fbsa-' + runId;
  const trace = {
    format,
    profile,
    source: 'oai',
    runId,
    cleanStart: false,
    cleanStop: false,
    events: [],
    grants: [],
    payloads: [],
  };
  const source = structuredClone(config.spec);
  for (const service of Object.values(source.services)) {
    service.environment = { ...service.environment, FLUXBENCH_RUN_ID: runId };
  }
  // Feed the validated in-memory configuration on stdin. No project controls a file path.
  const input = JSON.stringify(source).replaceAll('$', '$$$$');
  const compose = (args, options = {}) =>
    docker(['compose', '--project-name', project, '-f', '-', ...args], { input, signal, ...options });
  const exec = (service, ...args) => compose(['exec', '-T', service, ...args]);
  const start = (...names) =>
    compose(
      [
        'up',
        '--detach',
        '--pull',
        'never',
        '--no-build',
        '--no-deps',
        '--wait',
        '--wait-timeout',
        '90',
        ...names,
      ],
      { timeout: 100000 },
    );
  const clock = telemetry(trace);
  const logs = new AbortController();
  const running = AbortSignal.any([signal, logs.signal]);
  let fault, processLog;
  const wait = async (condition, limit, detail) => {
    const end = Date.now() + limit;
    while (!condition()) {
      signal.throwIfAborted();
      if (fault) throw fault;
      if (Date.now() > end)
        error('Timed out waiting for ' + detail + '. Check telemetry and the RFsimulator clock.');
      await pause(40, null, { signal });
    }
    if (fault) throw fault;
  };
  const attached = () => trace.events.filter((e) => e.kind === 'pdu-session' && ['A', 'B'].includes(e.ue));
  const released = () => trace.events.filter((e) => e.kind === 'release' && ['A', 'B'].includes(e.ue)).length;
  const payload = await readFile(new URL('./payload.py', import.meta.url), 'utf8');

  async function exchange(period, ue) {
    const ueRole = ueNames[ue === 'A' ? 0 : 1];
    const ueIP = attached().find((e) => e.ue === ue)?.ip;
    const remote = '192.168.72.135',
      dn = 'oai-ext-dn';
    if (typeof ueIP !== 'string' || !/^12\.1\.1\.[0-9]{1,3}$/.test(ueIP))
      error('The subscriber is outside the isolated 12.1.1.0/24 data network.');
    const route = JSON.parse(await exec(ueRole, 'ip', '-j', 'addr', 'show', 'oaitun_ue1'));
    if (!route[0]?.addr_info.some((a) => a.local === ueIP))
      error('No matching RFsimulator PDU session interface.');
    const port = String(42000 + period.index * 2 + (ue === 'A' ? 0 : 1));
    const [sender, receiver, tx, rx] =
      period.direction === 'UL' ? [ueRole, dn, ueIP, remote] : [dn, ueRole, remote, ueIP];
    const daemon = new AbortController();
    const probe = (service, action, local, peer, ready) =>
      compose(
        [
          'exec',
          '-T',
          service,
          'python3',
          '-u',
          '-c',
          payload,
          action,
          local,
          peer,
          port,
          runId,
          ue + '-' + period.index,
        ],
        { ready, signal: AbortSignal.any([signal, daemon.signal]), timeout: 20000 },
      );
    let ready = false,
      failure;
    const receipt = probe(receiver, 'receive', rx, tx, () => {
      ready = true;
    }).catch((e) => {
      failure = e;
    });
    try {
      await wait(() => ready || failure, 5000, 'the data endpoint');
      if (failure) throw failure;
      const sent = JSON.parse(await probe(sender, 'send', tx, rx));
      const data = await receipt;
      if (failure) throw failure;
      const received = JSON.parse(data);
      if (sent.bytes !== 128000 || sent.sha256 !== expectedDigest(runId, ue, period.index))
        error('Unexpected endpoint payload.');
      trace.payloads.push({
        period: period.index,
        ue,
        direction: period.direction,
        txBytes: sent.bytes,
        rxBytes: received.bytes,
        txSha256: sent.sha256,
        rxSha256: received.sha256,
      });
    } finally {
      daemon.abort();
    }
  }
  const empty = async (options = {}) => !(await compose(['ps', '--all', '--quiet'], options));
  if (!(await empty())) error('Refusing to reuse a live OAI deployment.');
  trace.cleanStart = true;
  try {
    await start(...core);
    await start(...observers);
    processLog = compose(['logs', '--no-color', '--no-log-prefix', '-f', 'fluxbench-observer'], {
      signal: running,
      timeout: 1200000,
      lines: (line) => clock.read(line),
    }).then(
      () => {
        fault = Error('5G observer stopped unexpectedly.');
      },
      (e) => {
        fault = e;
      },
    );
    await start(...ueNames.slice(0, 2));
    await wait(() => attached().length === 2 && clock.slot >= 0, 90000, 'two PDU sessions');
    trace.firstSlot = clock.slot + slotRate * 2;
    const observer = (...args) => exec('fluxbench-observer', '/opt/observer/control', ...args);
    await observer('arm', String(trace.firstSlot));
    await wait(() => trace.armed, 8000, 'observer confirmation');
    for (const period of schedule()) {
      await wait(() => clock.slot >= trace.firstSlot + period.start, 45000, 'the next interval');
      await Promise.all([...period.active].map((ue) => exchange(period, ue)));
      if (clock.slot >= trace.firstSlot + period.end) error('Traffic exceeded its allocated interval.');
      progress((period.index + 1) / 10);
    }
    await wait(() => clock.slot >= trace.firstSlot + 160000, 45000, 'the end of the idle interval');
    await compose(['stop', ...ueNames.slice(0, 2)]);
    await wait(() => released() === 2, 25000, 'the first clean release');
    await start(ueNames[2]);
    await wait(
      () => trace.events.some((e) => e.ue === 'X' && e.kind === 'registration-rejected'),
      25000,
      'the rejected unknown subscriber',
    );
    await compose(['stop', ueNames[2]]);
    await start(...ueNames.slice(0, 2));
    await wait(() => attached().length === 4, 60000, 'reconnection');
    await compose(['stop', ...ueNames.slice(0, 2)]);
    await wait(() => released() === 4, 25000, 'the second clean release');
    await observer('finish');
    await wait(() => trace.end, 10000, 'the final scheduler receipt');
    if (fault) throw fault;
    trace.grants.sort((a, b) => a[0] - b[0]);
    trace.events.sort((a, b) => a.slot - b.slot);
  } finally {
    logs.abort();
    await processLog;
    await compose(['down', '--timeout', '1', '--volumes', '--remove-orphans'], {
      signal: undefined,
      timeout: 7500,
    });
    trace.cleanStop = await empty({ signal: undefined, timeout: 1500 });
  }
  return { trace, summary: reviewTrace(trace) };
}
