import fs from 'node:fs';
import path from 'node:path';
import { INSTALLER_CONTRACT_FILES } from '../shared/constants.mjs';

export function checkSplitInstallerContract(root) {
  const launcher = fs.readFileSync(path.join(root, INSTALLER_CONTRACT_FILES.launcher), 'utf8');
  const mainCjs = fs.readFileSync(path.join(root, INSTALLER_CONTRACT_FILES.main), 'utf8');
  const appJs = fs.readFileSync(path.join(root, INSTALLER_CONTRACT_FILES.rendererApp), 'utf8');
  return (
    launcher.includes('--extract-engine') &&
    launcher.includes('runtime-') &&
    mainCjs.includes('engine-status') &&
    appJs.includes('updateWelcomePrep')
  );
}
