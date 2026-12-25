/**
 * Repo audit — org-wide standards checks applied to every project,
 * whatever its profile. This is part of the gate, not an optional
 * extra: a repo that cannot pass the audit does not pass.
 *
 * Usage:
 *   node tests/shared/core/audit.mjs [--root <dir>] [--ecosystem node|powershell|none]
 *                                    [--lenient] [--json]
 */
import path from 'node:path';
import { hasFlag, parseArgVal } from '../helpers/process.mjs';
import { createContext } from '../helpers/repo.mjs';
import { checkStandards } from '../modules/standards.mjs';
import { checkMetadata } from '../modules/metadata.mjs';
import { checkWorkflows } from '../modules/workflows.mjs';
import { checkSecrets } from '../modules/secrets.mjs';
import { checkScripts } from '../modules/scripts.mjs';
import { checkHub } from '../modules/hub.mjs';
import { checkMarkdown } from '../modules/markdown.mjs';
import { checkElectron } from '../../electron/modules/audit.mjs';
import { checkPowerShell } from '../../powershell/modules/audit.mjs';
import { checkTauri } from '../../tauri/modules/audit.mjs';

const argv = process.argv.slice(2);
const root = path.resolve(parseArgVal(argv, '--root', process.cwd()));
const lenient = hasFlag(argv, '--lenient');
const asJson = hasFlag(argv, '--json');
const ecosystemArg = parseArgVal(argv, '--ecosystem', null);

const ctx = createContext({ root, ecosystem: ecosystemArg, lenient });
ctx.loadPackageJson();
await ctx.loadYamlParser();

checkStandards(ctx);
checkMetadata(ctx);
checkWorkflows(ctx);
checkSecrets(ctx);
checkScripts(ctx);
checkHub(ctx);
checkMarkdown(ctx);
checkElectron(ctx);
checkPowerShell(ctx);
checkTauri(ctx);

const failures = ctx.results.filter((r) => r.level === 'fail');
const warnings = ctx.results.filter((r) => r.level === 'warn');

if (asJson) {
  console.log(
    JSON.stringify(
      { root: ctx.root, ecosystem: ctx.ecosystem, lenient: ctx.lenient, failures, warnings, results: ctx.results },
      null,
      2
    )
  );
} else {
  console.log(`audit — ${ctx.root} (ecosystem: ${ctx.ecosystem}${ctx.lenient ? ', lenient' : ''})`);
  for (const r of ctx.results) {
    const tag = r.level === 'fail' ? 'FAIL' : 'warn';
    console.log(`  [${tag}] ${r.area}: ${r.message}`);
  }
  console.log(
    `audit: ${failures.length} failure(s), ${warnings.length} warning(s) — ` +
      (failures.length === 0 ? 'PASS' : 'FAIL')
  );
}
process.exit(failures.length === 0 ? 0 : 1);
