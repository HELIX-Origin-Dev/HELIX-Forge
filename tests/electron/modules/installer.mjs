import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTimed } from '../../shared/helpers/process.mjs';
import {
  INSTALLER_COLD_TIMEOUT_MS,
  INSTALLER_DRYRUN_ENV,
  INSTALLER_WARM_TIMEOUT_MS,
} from '../shared/constants.mjs';
import { checkSplitInstallerContract } from '../helpers/contract.mjs';
import { findInstallerExe, resolveMakensis } from '../utilities/makensis.mjs';

export function runInstallerSplitBench(root) {
  const makensisPath = resolveMakensis();
  const dry = makensisPath
    ? runTimed(process.execPath, [path.join(root, 'scripts', 'build', 'installer.mjs'), '--dry-run'], {
        cwd: root,
        env: { ...process.env, MAKENSIS: makensisPath },
      })
    : { status: 0, ms: 0 };
  const contractOk = checkSplitInstallerContract(root);

  const exe = findInstallerExe(root);
  if (!exe || process.platform !== 'win32') {
    return {
      ok: dry.status === 0 && contractOk,
      ms: dry.ms,
      metrics: { contractOk, installerBuilt: false },
      detail: contractOk ? `dry-run OK (${dry.ms} ms); exe not built locally` : 'split-installer contract check failed',
    };
  }

  const isoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-bench-inst-'));
  const isoLocal = path.join(isoRoot, 'local');
  const isoRoaming = path.join(isoRoot, 'roaming');
  fs.mkdirSync(isoLocal, { recursive: true });
  fs.mkdirSync(isoRoaming, { recursive: true });
  try {
    const env = {
      ...process.env,
      LOCALAPPDATA: isoLocal,
      APPDATA: isoRoaming,
      [INSTALLER_DRYRUN_ENV]: '1',
    };
    const cold = runTimed(exe, ['/S'], { cwd: root, env, timeout: INSTALLER_COLD_TIMEOUT_MS });
    const warm = runTimed(exe, ['/S'], { cwd: root, env, timeout: INSTALLER_WARM_TIMEOUT_MS });
    const ok = dry.status === 0 && contractOk && cold.status === 0 && warm.status === 0;
    const failInfo = ok
      ? ''
      : ` (dry=${dry.status}, contract=${contractOk}, cold=${cold.status}${cold.error ? `/${cold.error.code}` : ''}, warm=${warm.status}${warm.error ? `/${warm.error.code}` : ''})`;
    return {
      ok,
      ms: Math.round((cold.ms + warm.ms) * 100) / 100,
      metrics: {
        contractOk,
        coldMs: cold.ms,
        warmMs: warm.ms,
        speedupX: warm.ms > 0 ? Math.round((cold.ms / warm.ms) * 10) / 10 : null,
      },
      detail: `cold ${cold.ms} ms, warm ${warm.ms} ms${failInfo}`,
    };
  } finally {
    fs.rmSync(isoRoot, { recursive: true, force: true });
  }
}
