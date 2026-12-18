import { spawnSync } from 'node:child_process';

export function resolvePowerShellExe(preferred = null) {
  const candidates = preferred
    ? [preferred]
    : process.platform === 'win32'
      ? ['powershell', 'pwsh']
      : ['pwsh', 'powershell'];

  for (const exe of candidates) {
    const res = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (!res.error) return exe;
  }
  return candidates[0];
}
