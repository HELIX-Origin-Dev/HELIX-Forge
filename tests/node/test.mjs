#!/usr/bin/env node
import { runNodeSuite } from './core/runner.mjs';

const code = await runNodeSuite(process.argv.slice(2));
process.exit(code);
