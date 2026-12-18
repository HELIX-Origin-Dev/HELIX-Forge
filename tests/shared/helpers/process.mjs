import { spawn, spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export function parseArgVal(argv, name, fallback = undefined) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

export function hasFlag(argv, name) {
  return argv.includes(name);
}

export function runTimed(cmd, args, options = {}) {
  const start = performance.now();
  const res = spawnSync(cmd, args, {
    cwd: options.cwd,
    encoding: 'utf8',
    timeout: options.timeout ?? 180_000,
    maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
    windowsHide: true,
    env: options.env ?? process.env,
  });
  const ms = Math.round((performance.now() - start) * 100) / 100;
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    ms,
    error: res.error,
  };
}

export function runNodeScript(scriptAbs, extraArgs, cwd, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptAbs, ...extraArgs], {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, ...extraEnv },
    });
    child.on('error', (err) => {
      console.error(`runner: failed to spawn node: ${err.message}`);
      resolve(1);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}
