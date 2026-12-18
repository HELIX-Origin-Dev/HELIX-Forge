import { hasFlag } from '../../shared/helpers/process.mjs';

export function parseNodeCli(argv = []) {
  return {
    self: hasFlag(argv, '--self'),
    forwardArgs: argv.filter((a) => a !== '--self'),
  };
}
