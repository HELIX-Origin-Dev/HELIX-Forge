import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function findInstallerExe(root) {
  const relDir = path.join(root, 'build', 'installer', 'release');
  if (!fs.existsSync(relDir)) return null;
  const hit = fs.readdirSync(relDir).find((f) => /-setup(?:-arm64)?\.exe$/i.test(f));
  return hit ? path.join(relDir, hit) : null;
}

export function resolveMakensis() {
  if (process.env.MAKENSIS && fs.existsSync(process.env.MAKENSIS)) {
    return process.env.MAKENSIS;
  }
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const tool = process.platform === 'win32' ? 'makensis.exe' : 'makensis';
  const onPath = spawnSync(finder, [tool], { encoding: 'utf8', windowsHide: true });
  if (onPath.status === 0) {
    const first = String(onPath.stdout ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (first && fs.existsSync(first)) return first;
  }
  if (process.platform === 'win32') {
    for (const dir of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)) {
      const candidate = path.join(dir, 'NSIS', 'makensis.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}
