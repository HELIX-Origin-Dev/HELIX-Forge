import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runNodeScript } from '../../shared/helpers/process.mjs';
import { frameworkDir, LAB_ROOT, sharedDir } from '../../shared/utilities/paths.mjs';
import { parseNodeCli } from '../utilities/cli.mjs';

export async function runNodeSuite(argv = []) {
  const { self, forwardArgs } = parseNodeCli(argv);
  if (self) {
    const modulesDir = frameworkDir('node', 'modules');
    const files = fs
      .readdirSync(modulesDir)
      .filter((f) => f.endsWith('.test.mjs'))
      .sort()
      .map((f) => path.join(modulesDir, f));
    const res = spawnSync(process.execPath, ['--test', ...files], {
      cwd: LAB_ROOT,
      stdio: 'inherit',
      windowsHide: true,
    });
    return res.status ?? 1;
  }
  const hasProfile = forwardArgs.includes('--profile') || forwardArgs.includes('--custom-command');
  const forward = hasProfile ? forwardArgs : ['--profile', 'node', ...forwardArgs];
  return runNodeScript(sharedDir('core', 'gate.mjs'), forward, process.cwd());
}
