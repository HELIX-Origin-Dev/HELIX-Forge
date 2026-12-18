import { runNodeScript } from '../../shared/helpers/process.mjs';
import { sharedDir } from '../../shared/utilities/paths.mjs';

export async function runElectronSuite(argv = []) {
  if (argv.includes('--bench')) {
    const filtered = argv.filter((a) => a !== '--bench');
    return runNodeScript(sharedDir('modules', 'bench.mjs'), filtered, process.cwd());
  }
  const hasProfile = argv.includes('--profile') || argv.includes('--custom-command');
  const forward = hasProfile ? argv : ['--profile', 'electron', ...argv];
  return runNodeScript(sharedDir('core', 'gate.mjs'), forward, process.cwd());
}
