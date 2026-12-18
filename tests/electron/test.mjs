#!/usr/bin/env node
import { runElectronSuite } from './core/runner.mjs';

const code = await runElectronSuite(process.argv.slice(2));
process.exit(code);
