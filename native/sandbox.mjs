import path from 'node:path';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const base = () => [
  '--unshare-all', '--unshare-user', '--disable-userns', '--die-with-parent', '--new-session',
  '--cap-drop', 'ALL', '--clearenv',
  ...['/usr', '/bin', '/lib', '/lib64'].filter(existsSync).flatMap(dir=>['--ro-bind',dir,dir]),
  ...['/etc/ld.so.cache', '/etc/alternatives'].filter(existsSync).flatMap(file=>['--ro-bind',file,file]),
  '--proc','/proc','--dev','/dev','--size','268435456','--tmpfs','/tmp',
  '--dir','/home','--dir','/home/fluxbench',
  '--setenv','HOME','/home/fluxbench','--setenv','PATH','/usr/bin:/bin',
  '--setenv','LANG','C.UTF-8','--setenv','LC_ALL','C.UTF-8','--setenv','TMPDIR','/tmp',
];
// A successful launch alone is not evidence that the required containment
// works. Probe only an isolated, synthetic workspace, never user home/data.
export function sandboxAvailable() {
  if (process.platform !== 'linux' || !['/usr/bin/bwrap','/usr/bin/prlimit','/usr/bin/python3'].every(existsSync)) return false;
  let probeRoot;
  try {
    probeRoot=mkdtempSync(path.join(tmpdir(),'fluxbench-sandbox-probe-'));
    const work=path.join(probeRoot,'work');
    const canary=path.join(probeRoot,'outside-canary');
    mkdirSync(work,{mode:0o700});
    writeFileSync(canary,'untouched',{mode:0o600});
    const namespaces=['mnt','net','pid','user'].map(name=>readlinkSync('/proc/self/ns/'+name));
    const code=[
      'import os, pathlib, resource, sys',
      'canary=pathlib.Path(sys.argv[1])',
      'assert "CI_SECRET" not in os.environ',
      'assert os.environ["HOME"]=="/home/fluxbench"',
      'assert not canary.exists()',
      'try: canary.write_text("changed")',
      'except OSError: pass',
      'else: raise RuntimeError("sibling path writable")',
      'for i, name in enumerate(("mnt","net","pid","user")):',
      ' assert os.readlink("/proc/self/ns/"+name) != sys.argv[i+2]',
      'assert resource.getrlimit(resource.RLIMIT_AS) == (2147483648,2147483648)',
      'assert resource.getrlimit(resource.RLIMIT_FSIZE) == (67108864,67108864)',
      'assert resource.getrlimit(resource.RLIMIT_NPROC) == (128,128)',
      'assert resource.getrlimit(resource.RLIMIT_CPU) == (60,60)',
      'assert resource.getrlimit(resource.RLIMIT_CORE) == (0,0)',
      'pathlib.Path("probe-ok").write_text("ok")'
    ].join('\n');
    const invocation=sandboxInvocation('/usr/bin/python3',['-I','-c',code,canary,...namespaces],work);
    const result=spawnSync(invocation.command,invocation.args,{
      env:{CI_SECRET:'synthetic-nonsecret'},timeout:5000,stdio:'ignore'
    });
    return result.status===0 && readFileSync(canary,'utf8')==='untouched' &&
      readFileSync(path.join(work,'probe-ok'),'utf8')==='ok';
  } catch {
    return false;
  } finally {
    if (probeRoot) try { rmSync(probeRoot,{recursive:true,force:true}); } catch {}
  }
}
export function sandboxInvocation(command,args,root,cwd=root, settings={}, executable=null) {
  const relative=path.relative(root,cwd);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid sandbox working directory.');
  const mapped = path.isAbsolute(command) && command.startsWith(root+path.sep) ? '/work/'+path.relative(root,command) : command;
  if (executable !== null && command !== '/run/fluxbench-sim') throw new Error('Invalid sandbox executable mapping.');
  if (path.isAbsolute(mapped) && !(executable !== null && mapped === '/run/fluxbench-sim') && !mapped.startsWith('/usr/bin/') && !mapped.startsWith('/bin/') && !mapped.startsWith('/work/')) throw new Error('Unsupported executable outside sandbox system paths.');
  const options=[...base(),'--bind',root,'/work',...(executable===null?[]:['--dir','/run','--ro-bind',executable,'/run/fluxbench-sim']),'--chdir',path.join('/work',relative),
    ...Object.entries(settings).flatMap(([key,value])=>{if (!['FLUXBENCH_DEADLINE_US','FLUXBENCH_POLL_US','PYTHONDONTWRITEBYTECODE','PYTHONPATH'].includes(key)) throw new Error('Unsupported sandbox setting.'); return ['--setenv',key,String(value)];}), '--',
    '/usr/bin/prlimit','--as=2147483648','--cpu=60','--fsize=67108864','--nproc=128','--core=0','--',mapped,...args];
  return {command:'/usr/bin/bwrap',args:options,env:{}};
}

// No Arduino configuration, sketchbook, caches or board credentials from HOME.
// Only the CLI, official platform, tool packages and public indexes are inputs.
export function arduinoInvocation(cli, data, root, args) {
  const invocation = sandboxInvocation('/work/arduino-cli', args, root);
  const target = '/home/fluxbench/.arduino15';
  const inputs = [
    'packages/arduino/hardware/avr/1.8.6', 'packages/arduino/tools', 'packages/builtin/tools',
    'package_index.json', 'package_index.json.sig', 'library_index.json', 'library_index.json.sig',
  ];
  invocation.args.splice(invocation.args.indexOf('--'), 0,
    '--ro-bind', cli, '/work/arduino-cli',
    ...inputs.flatMap(file => ['--ro-bind', path.join(data, file), path.join(target, file)]),
    '--setenv', 'GOMAXPROCS', '2');
  return invocation;
}
