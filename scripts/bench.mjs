#!/usr/bin/env node
/**
 * Cross-project benchmark & behavioral stress harness for HELIX Origin repos.
 *
 * No app code lives in the lab: this runner inspects `--root <dir>`, discovers
 * applicable benchmarks (build/check timings, portal assembly + CSS checks,
 * split-installer cold/warm dry-run latency, PowerShell AST/import checks, and
 * domain micro-benchmarks), and reports metrics in human-readable or `--json`
 * form without mutating the target repo or user profile.
 *
 * Usage:
 *   node scripts/bench.mjs --root <dir> [--only a,b] [--list] [--json]
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LAB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argVal = (name, fallback = undefined) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(name);

const root = path.resolve(argVal('--root', process.cwd()));
const only = argVal('--only', null)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
const listOnly = has('--list');
const asJson = has('--json');

if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error(`bench: target root is not a directory: ${root}`);
  process.exit(2);
}

const exists = (rel) => fs.existsSync(path.join(root, rel));

function runTimed(cmd, args, options = {}) {
  const start = performance.now();
  const res = spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: options.timeout ?? 180_000,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: options.env ?? process.env,
  });
  const ms = Math.round((performance.now() - start) * 100) / 100;
  return { status: res.status ?? 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '', ms, error: res.error };
}

function findInstallerExe() {
  const relDir = path.join(root, 'build', 'installer', 'release');
  if (!fs.existsSync(relDir)) return null;
  const hit = fs.readdirSync(relDir).find((f) => /-setup(?:-arm64)?\.exe$/i.test(f));
  return hit ? path.join(relDir, hit) : null;
}

function resolveMakensis() {
  if (process.env.MAKENSIS && fs.existsSync(process.env.MAKENSIS)) {
    return process.env.MAKENSIS;
  }
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const tool = process.platform === 'win32' ? 'makensis.exe' : 'makensis';
  const onPath = spawnSync(finder, [tool], { encoding: 'utf8', windowsHide: true });
  if (onPath.status === 0) {
    const first = String(onPath.stdout ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (first && fs.existsSync(first)) return first;
  }
  if (process.platform === 'win32') {
    for (const dir of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)) {
      const candidate = path.join(dir, 'NSIS', 'makensis.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function findPsLauncher() {
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const hit = entries.find((e) => e.isFile() && (/^Start-.*\.ps1$/i.test(e.name) || e.name === 'app.ps1'));
  return hit ? path.join(root, hit.name) : null;
}

function discoverBenches() {
  const benches = [];

  if (exists('portal/scripts/build-pages.mjs')) {
    benches.push({
      id: 'portal-build',
      name: 'Portal build & table CSS check',
      run: () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-bench-portal-'));
        try {
          const r = runTimed(process.execPath, [path.join(root, 'portal', 'scripts', 'build-pages.mjs'), tmp]);
          if (r.status !== 0) {
            return { ok: false, ms: r.ms, detail: (r.stderr || r.stdout).trim().slice(0, 240) };
          }
          const cssPath = path.join(tmp, 'assets', 'css', 'obsidian.css');
          const css = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf8') : '';
          const hasWrap = css.includes('.prose-table-wrap');
          const badCiRule = /\.ci-table td\s*\{[^}]*overflow-wrap:\s*anywhere/i.test(css);
          let htmlCount = 0;
          const walk = (d) => {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
              const p = path.join(d, e.name);
              if (e.isDirectory()) walk(p);
              else if (e.name.endsWith('.html')) htmlCount++;
            }
          };
          walk(tmp);
          const ok = hasWrap && !badCiRule;
          return {
            ok,
            ms: r.ms,
            metrics: { htmlPages: htmlCount, cssBytes: css.length, hasProseTableWrap: hasWrap, badCiTableWrap: badCiRule },
            detail: ok ? `${htmlCount} pages, ${css.length} B CSS` : 'table wrapping guard failed in obsidian.css',
          };
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      },
    });
  }

  if (exists('scripts/check/typecheck.mjs')) {
    benches.push({
      id: 'typecheck',
      name: 'TypeScript check timing',
      run: () => {
        const r = runTimed(process.execPath, [path.join(root, 'scripts', 'check', 'typecheck.mjs')]);
        return {
          ok: r.status === 0,
          ms: r.ms,
          detail: r.status === 0 ? `clean in ${r.ms} ms` : (r.stderr || r.stdout).trim().slice(0, 240),
        };
      },
    });
  }

  if (exists('scripts/check/lint.mjs')) {
    benches.push({
      id: 'lint',
      name: 'ESLint check timing',
      run: () => {
        const r = runTimed(process.execPath, [path.join(root, 'scripts', 'check', 'lint.mjs')]);
        return {
          ok: r.status === 0,
          ms: r.ms,
          detail: r.status === 0 ? `clean in ${r.ms} ms` : (r.stderr || r.stdout).trim().slice(0, 240),
        };
      },
    });
  }

  if (exists('src/renderer/app/feedPaging.ts') && exists('src/shared/filterEngine.ts')) {
    benches.push({
      id: 'feed-backfill',
      name: 'Feed backfill cursor pagination & filter throughput',
      run: async () => {
        const tsPkg = path.join(root, 'node_modules', 'typescript', 'lib', 'typescript.js');
        if (!fs.existsSync(tsPkg)) {
          return { ok: true, skipped: true, ms: 0, detail: 'skipped (target node_modules/typescript missing)' };
        }
        const tsMod = await import(pathToFileURL(tsPkg).href);
        const ts = tsMod.default ?? tsMod;
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-bench-feed-'));
        try {
          const transpile = (srcRel, outName, rewriteShared = false) => {
            let code = fs.readFileSync(path.join(root, srcRel), 'utf8');
            if (rewriteShared) code = code.replaceAll("'@shared/filterEngine'", "'./filterEngine.mjs'");
            const out = ts.transpileModule(code, {
              compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
            }).outputText;
            fs.writeFileSync(path.join(tmp, outName), out, 'utf8');
          };
          transpile('src/shared/filterEngine.ts', 'filterEngine.mjs', false);
          transpile('src/renderer/app/feedPaging.ts', 'feedPaging.mjs', true);
          const { DEFAULT_FILTER_SETTINGS } = await import(pathToFileURL(path.join(tmp, 'filterEngine.mjs')).href);
          const { collectVisiblePage, buildFeedScopeKey, getFeedPageInput, recordFeedPageResult } = await import(
            pathToFileURL(path.join(tmp, 'feedPaging.mjs')).href
          );

          const filters = {
            ...DEFAULT_FILTER_SETTINGS,
            excludedTags: [{ id: 999, type: 'tag', name: 'blocked' }],
          };
          // 120 server pages × 25 items; 72% blocked so heavy backfill is exercised.
          const totalServerPages = 120;
          const serverPages = new Map();
          for (let p = 1; p <= totalServerPages; p++) {
            const result = [];
            for (let i = 0; i < 25; i++) {
              const id = (p - 1) * 25 + i + 1;
              const blocked = id % 4 !== 0;
              result.push({
                id,
                media_id: String(id),
                english_title: `Gallery ${id}`,
                japanese_title: null,
                thumbnail: '',
                thumbnail_width: 250,
                thumbnail_height: 350,
                num_pages: 20,
                num_favorites: 10,
                tag_ids: blocked ? [999] : [1],
              });
            }
            serverPages.set(p, { result, num_pages: totalServerPages, per_page: 25 });
          }

          let fetchCalls = 0;
          const scopeKey = buildFeedScopeKey('bench-latest', filters, [], 28);
          const seenAll = new Set();
          let duplicates = 0;
          let raggedPages = 0;
          let maxFetchesPerPage = 0;
          const virtualPages = 15;

          const start = performance.now();
          for (let vp = 1; vp <= virtualPages; vp++) {
            const beforeFetches = fetchCalls;
            const { startCursor, excludeIds } = getFeedPageInput(scopeKey, vp);
            if (!startCursor) break;
            const res = await collectVisiblePage({
              startPage: startCursor.serverPage,
              startOffset: startCursor.offset,
              excludeIds,
              fetchPage: async (p) => {
                fetchCalls++;
                return serverPages.get(p) ?? { result: [], num_pages: totalServerPages, per_page: 25 };
              },
              filters,
              accountBlacklistIds: [],
              targetCount: 28,
              rowSize: 7,
            });
            recordFeedPageResult(scopeKey, vp, res.visible, res.nextCursor);
            maxFetchesPerPage = Math.max(maxFetchesPerPage, fetchCalls - beforeFetches);
            if (res.nextCursor !== null && res.visible.length % 7 !== 0) raggedPages++;
            for (const item of res.visible) {
              if (seenAll.has(item.id)) duplicates++;
              seenAll.add(item.id);
            }
          }
          const ms = Math.round((performance.now() - start) * 100) / 100;
          const ok = duplicates === 0 && raggedPages === 0 && maxFetchesPerPage <= 6 && seenAll.size >= virtualPages * 21;
          return {
            ok,
            ms,
            metrics: {
              virtualPages,
              uniqueItems: seenAll.size,
              duplicates,
              raggedPages,
              fetchCalls,
              maxFetchesPerPage,
            },
            detail: `${seenAll.size} unique items across ${virtualPages} pages (${duplicates} dupes, ${raggedPages} ragged, max ${maxFetchesPerPage} fetches/page) in ${ms} ms`,
          };
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      },
    });
  }

  if (exists('scripts/build/installer.mjs') && exists('src/installer/launcher/Launcher.cs')) {
    benches.push({
      id: 'installer-split',
      name: 'Split installer contract & cold/warm dry-run latency',
      run: () => {
        const makensisPath = resolveMakensis();
        const dry = makensisPath
          ? runTimed(process.execPath, [path.join(root, 'scripts', 'build', 'installer.mjs'), '--dry-run'], {
              env: { ...process.env, MAKENSIS: makensisPath },
            })
          : { status: 0, ms: 0 };
        const launcher = fs.readFileSync(path.join(root, 'src', 'installer', 'launcher', 'Launcher.cs'), 'utf8');
        const mainCjs = fs.readFileSync(path.join(root, 'src', 'installer', 'main.cjs'), 'utf8');
        const appJs = fs.readFileSync(path.join(root, 'src', 'installer', 'renderer', 'app.js'), 'utf8');
        const contractOk =
          launcher.includes('--extract-engine') &&
          launcher.includes('runtime-') &&
          mainCjs.includes('engine-status') &&
          appJs.includes('updateWelcomePrep');

        const exe = findInstallerExe();
        if (!exe || process.platform !== 'win32') {
          return {
            ok: dry.status === 0 && contractOk,
            ms: dry.ms,
            metrics: { contractOk, installerBuilt: false },
            detail: contractOk ? `dry-run OK (${dry.ms} ms); exe not built locally` : 'split-installer contract check failed',
          };
        }
        const isoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-bench-inst-'));
        const isoLocal = path.join(isoRoot, 'local');
        const isoRoaming = path.join(isoRoot, 'roaming');
        fs.mkdirSync(isoLocal, { recursive: true });
        fs.mkdirSync(isoRoaming, { recursive: true });
        try {
          const env = {
            ...process.env,
            LOCALAPPDATA: isoLocal,
            APPDATA: isoRoaming,
            HELIX_INSTALL_DRYRUN: '1',
          };
          const cold = runTimed(exe, ['/S'], { env, timeout: 420_000 });
          const warm = runTimed(exe, ['/S'], { env, timeout: 120_000 });
          const ok = dry.status === 0 && contractOk && cold.status === 0 && warm.status === 0;
          const failInfo = ok
            ? ''
            : ` (dry=${dry.status}, contract=${contractOk}, cold=${cold.status}${cold.error ? `/${cold.error.code}` : ''}, warm=${warm.status}${warm.error ? `/${warm.error.code}` : ''})`;
          return {
            ok,
            ms: Math.round((cold.ms + warm.ms) * 100) / 100,
            metrics: { contractOk, coldMs: cold.ms, warmMs: warm.ms, speedupX: warm.ms > 0 ? Math.round((cold.ms / warm.ms) * 10) / 10 : null },
            detail: `cold ${cold.ms} ms, warm ${warm.ms} ms${failInfo}`,
          };
        } finally {
          fs.rmSync(isoRoot, { recursive: true, force: true });
        }
      },
    });
  }

  const psLauncher = findPsLauncher();
  if (psLauncher) {
    benches.push({
      id: 'powershell-bench',
      name: 'PowerShell AST/import & headless launcher latency',
      run: () => {
        const psHelper = path.join(LAB_ROOT, 'scripts', 'ps-check.ps1');
        const exe = process.platform === 'win32' ? 'powershell' : 'pwsh';
        const ast = runTimed(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psHelper, '-Root', root, '-Mode', 'Ast']);
        const smoke = runTimed(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', psLauncher, '-List', '-Json']);
        const ok = ast.status === 0 && smoke.status === 0;
        return {
          ok,
          ms: Math.round((ast.ms + smoke.ms) * 100) / 100,
          metrics: { astMs: ast.ms, smokeMs: smoke.ms },
          detail: `AST ${ast.ms} ms, launcher ${smoke.ms} ms`,
        };
      },
    });
  }

  return benches;
}

const discovered = discoverBenches();
const selected = discovered.map((b) => ({
  ...b,
  skippedByFilter: Boolean(only && !only.includes(b.id)),
}));

if (listOnly) {
  console.log(
    JSON.stringify(
      {
        root,
        benchmarks: selected.map(({ id, name, skippedByFilter }) => ({ id, name, skipped: skippedByFilter })),
      },
      null,
      2
    )
  );
  process.exit(0);
}

const results = [];
let failed = 0;

for (const b of selected) {
  if (b.skippedByFilter) continue;
  const res = await b.run();
  results.push({ id: b.id, name: b.name, ...res });
  if (!res.ok) failed++;
}

if (asJson) {
  console.log(JSON.stringify({ root, failed, results }, null, 2));
} else {
  console.log(`bench — ${root}`);
  for (const r of results) {
    const tag = r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL';
    console.log(`  [${tag}] ${r.id} (${r.ms} ms): ${r.detail ?? ''}`);
  }
  console.log(`bench: ${results.length} run, ${failed} failure(s)`);
}

process.exit(failed === 0 ? 0 : 1);
