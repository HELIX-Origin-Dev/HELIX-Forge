import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { psCheckScriptPath } from '../../shared/utilities/paths.mjs';

/**
 * Audit PowerShell scripts and modules for UTF-8 BOMs on non-ASCII content,
 * syntax parse errors, PS 5.1 compatibility, and clean src/*.psm1 imports.
 */
export function checkPowerShell(ctx) {
  const { root, walk, fail, warn } = ctx;
  const psRels = [];

  for (const rel of walk(root)) {
    if (!/\.(ps1|psm1)$/i.test(rel)) continue;
    if (/(^|\/)docs(\/|$)/.test(rel)) continue;
    psRels.push(rel);
  }
  if (psRels.length === 0) return;

  for (const rel of psRels) {
    try {
      const bytes = fs.readFileSync(path.join(root, rel));
      const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      let hasNonAscii = false;
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] > 127) { hasNonAscii = true; break; }
      }
      if (hasNonAscii && !hasBom) {
        fail('powershell', `${rel}: non-ASCII without UTF-8 BOM (PS 5.1 misreads it; save with BOM or keep ASCII)`);
      }
    } catch {
      // Unreadable file — other checks will surface real problems.
    }
  }

  const helper = psCheckScriptPath();
  const runHelper = (mode) => {
    for (const exe of ['pwsh', 'powershell']) {
      const res = spawnSync(
        exe,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Root', root, '-Mode', mode],
        { encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
      );
      if (res.error && res.error.code === 'ENOENT') continue;
      if (res.error) {
        fail('powershell', `check (${mode}) via ${exe} failed: ${res.error.message}`);
        return null;
      }
      const lines = String(res.stdout ?? '').split(/\r?\n/).filter((l) => l.trim());
      try {
        return JSON.parse(lines[lines.length - 1]);
      } catch {
        const detail = (String(res.stderr ?? '').trim().split(/\r?\n/).pop() ?? '').slice(0, 160);
        fail('powershell', `check (${mode}) via ${exe} produced no JSON${detail ? `: ${detail}` : ''}`);
        return null;
      }
    }
    warn('powershell', 'no pwsh/powershell found — AST/import checks skipped');
    return null;
  };

  const ast = runHelper('Ast');
  if (ast) {
    for (const f of ast.Files ?? []) {
      if (f.ParseErrors?.length > 0) {
        fail('powershell', `${f.File}: parse error(s): ${f.ParseErrors[0]}`);
      }
      if (f.Ps7OnlyTokens > 0) {
        fail('powershell', `${f.File}: ${f.Ps7OnlyTokens} PS7-only operator token(s) (&&, ||, ??, ??=) break PS 5.1`);
      }
    }
  }

  const hasModules = psRels.some((r) => /^src\//.test(r) && /\.psm1$/i.test(r));
  if (hasModules) {
    const imp = runHelper('Import');
    if (imp) {
      for (const f of imp.Files ?? []) {
        if (f.Imported === false) {
          fail('powershell', `${f.File}: module import failed: ${String(f.ImportError ?? '').split(/\r?\n/)[0].slice(0, 160)}`);
        }
      }
    }
  }
}
