import { runNodeScript } from '../../shared/helpers/process.mjs';
import { sharedDir } from '../../shared/utilities/paths.mjs';

export async function runPowerShellSuite(argv = []) {
  const hasProfile = argv.includes('--profile') || argv.includes('--custom-command');
  const forward = hasProfile ? argv : ['--profile', 'powershell', ...argv];
  return runNodeScript(sharedDir('core', 'gate.mjs'), forward, process.cwd());
}
