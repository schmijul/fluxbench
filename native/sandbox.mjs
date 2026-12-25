import path from 'node:path';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const base = () => [
  '--unshare-all', '--disable-userns', '--die-with-parent', '--new-session',
  '--cap-drop', 'ALL', '--clearenv',
  ...['/usr', '/bin', '/lib', '/lib64'].filter(existsSync).flatMap(dir=>['--ro-bind',dir,dir]),
  ...['/etc/ld.so.cache'].filter(existsSync).flatMap(file=>['--ro-bind',file,file]),
  '--proc','/proc','--dev','/dev','--size','268435456','--tmpfs','/tmp',
  '--dir','/home','--dir','/home/fluxbench',
  '--setenv','HOME','/home/fluxbench','--setenv','PATH','/usr/bin:/bin',
  '--setenv','LANG','C.UTF-8','--setenv','LC_ALL','C.UTF-8','--setenv','TMPDIR','/tmp',
];
export function sandboxAvailable() {
  if (process.platform !== 'linux' || !existsSync('/usr/bin/bwrap') || !existsSync('/usr/bin/prlimit')) return false;
  const result=spawnSync('/usr/bin/bwrap',[...base(),'--','/usr/bin/true'],{env:{},timeout:3000,stdio:'ignore'});
  return result.status===0;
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
