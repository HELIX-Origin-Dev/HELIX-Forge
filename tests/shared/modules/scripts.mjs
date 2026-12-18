import fs from 'node:fs';
import path from 'node:path';
import { FRAMEWORKS, LAB_ROOT } from '../utilities/paths.mjs';

const SHELL_SCAN_EXEMPT_FILES = [
  'tests/shared/core/gate.mjs',
  'tests/shared/modules/scripts.mjs',
];
const SHELL_SCAN_EXEMPT = new Set(
  SHELL_SCAN_EXEMPT_FILES.map((rel) => path.join(LAB_ROOT, ...rel.split('/')))
);
const SHELL_SCAN_EXEMPT_REL = new Map();
for (const rel of SHELL_SCAN_EXEMPT_FILES) {
  try {
    SHELL_SCAN_EXEMPT_REL.set(rel, fs.readFileSync(path.join(LAB_ROOT, ...rel.split('/')), 'utf8'));
  } catch {
    // Runner copy unreadable: relative exemption stays unavailable.
  }
}

function isShellScanExempt(root, rel) {
  if (SHELL_SCAN_EXEMPT.has(path.resolve(root, rel))) return true;
  const mine = SHELL_SCAN_EXEMPT_REL.get(rel);
  if (mine === undefined) return false;
  try {
    return fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') === mine;
  } catch {
    return false;
  }
}

const STALE_LANE_PATTERNS = [
  /tests\/run\.mjs/,
  /\bnode\s+(?:\.\/)?tests\/(?!shared\/|(?:node|electron|powershell)\/test\.mjs\b)/,
  /vitest\.mjs\s+run/,
  /--lane=(?:typecheck|lint|unit|scripts)\b/,
];

/**
 * Scan workflows, scripts, and package.json scripts for stale test-lane
 * references, disallowed shell spawns, and broken script targets.
 */
export function checkScripts(ctx) {
  const { root, exists, readText, walk, isCommentLine, pkg, fail } = ctx;
  const workflowsDir = path.join(root, '.github', 'workflows');
  const scanSurface = [];

  if (fs.existsSync(workflowsDir)) {
    for (const f of fs.readdirSync(workflowsDir).sort()) {
      if (/\.(yml|yaml)$/.test(f)) scanSurface.push(`.github/workflows/${f}`);
    }
  }
  if (fs.existsSync(path.join(root, 'scripts'))) {
    for (const rel of walk(path.join(root, 'scripts'), 'scripts')) {
      if (/\.(mjs|js|cjs|sh|bat|cmd|ps1)$/i.test(rel)) scanSurface.push(rel);
    }
  }
  if (fs.existsSync(path.join(root, 'tests', 'shared'))) {
    for (const rel of walk(path.join(root, 'tests', 'shared'), 'tests/shared')) {
      if (/\.(mjs|js|cjs|sh|bat|cmd|ps1)$/i.test(rel)) scanSurface.push(rel);
    }
  }
  for (const fw of FRAMEWORKS) {
    const fwDir = path.join(root, 'tests', fw);
    if (fs.existsSync(fwDir)) {
      for (const rel of walk(fwDir, `tests/${fw}`)) {
        if (/\.(mjs|js|cjs|sh|bat|cmd|ps1)$/i.test(rel) && !/\.test\.mjs$/i.test(rel)) {
          scanSurface.push(rel);
        }
      }
    }
  }

  for (const rel of scanSurface) {
    let text;
    try {
      text = readText(rel);
    } catch {
      continue;
    }
    text.split('\n').forEach((line, index) => {
      if (isCommentLine(line)) return;
      for (const pattern of STALE_LANE_PATTERNS) {
        if (pattern.test(line)) {
          fail('scripts', `${rel}:${index + 1}: stale test-lane reference (retired per-repo suites; use scripts/check/* lanes or the lab gate)`);
          break;
        }
      }
      if (
        (rel.startsWith('scripts/') || rel.startsWith('tests/')) &&
        !isShellScanExempt(root, rel) &&
        /shell:\s*true/.test(line)
      ) {
        fail('scripts', `${rel}:${index + 1}: shell:true spawn (resolve the tool entrypoint instead)`);
      }
    });
  }

  if (pkg?.scripts) {
    for (const [name, value] of Object.entries(pkg.scripts)) {
      if (typeof value !== 'string') continue;
      for (const match of value.matchAll(/\b(?:scripts|tests)\/[\w./-]+\.mjs\b/g)) {
        const rel = match[0].replace(/^\.\//, '');
        if (!exists(rel)) {
          fail('scripts', `package.json script "${name}" references missing file: ${rel}`);
        }
      }
    }
  }
}
