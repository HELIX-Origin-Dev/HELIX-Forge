#!/usr/bin/env node
import { runPowerShellSuite } from './core/runner.mjs';

const code = await runPowerShellSuite(process.argv.slice(2));
process.exit(code);
