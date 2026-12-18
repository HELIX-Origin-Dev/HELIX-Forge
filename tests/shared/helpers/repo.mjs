import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Create a shared repo-audit context carrying helpers, caches, and collectors
 * across modular check units.
 */
export function createContext({ root, ecosystem = null, lenient = false }) {
  const results = [];
  let gitIgnoredCache = null;

  const exists = (rel) => fs.existsSync(path.join(root, rel));
  const readText = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const isCommentLine = (line) => /^\s*(#|\/\/|\*)/.test(line);

  function* walk(dir, rel = '') {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name), childRel);
      } else if (entry.isFile()) {
        yield childRel;
      }
    }
  }

  function gitIgnoredSet() {
    if (gitIgnoredCache) return gitIgnoredCache;
    gitIgnoredCache = new Set();
    try {
      const all = [...walk(root)];
      if (all.length) {
        const res = spawnSync('git', ['-C', root, 'check-ignore', '--stdin'], {
          input: all.join('\n'),
          encoding: 'utf8',
          maxBuffer: 16 * 1024 * 1024,
        });
        if (res.status === 0 || res.status === 1) {
          for (const line of String(res.stdout ?? '').split(/\r?\n/).filter(Boolean)) {
            gitIgnoredCache.add(line.replaceAll('\\', '/'));
          }
        }
      }
    } catch {
      // Not a git working tree — nothing is ignored.
    }
    return gitIgnoredCache;
  }

  function inferEcosystem() {
    if (exists('package.json')) return 'node';
    if (fs.existsSync(root)) {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      if (entries.some((e) => e.isFile() && e.name.endsWith('.ps1'))) return 'powershell';
    }
    return 'none';
  }

  function record(level, area, message) {
    const effective = level === 'fail' && lenient ? 'warn' : level;
    results.push({ level: effective, area, message });
  }

  const resolvedEco = ecosystem ?? inferEcosystem();

  const ctx = {
    root,
    ecosystem: resolvedEco,
    lenient: Boolean(lenient),
    results,
    pkg: null,
    parseYaml: null,
    hubCfg: null,
    exists,
    readText,
    walk,
    gitIgnoredSet,
    isCommentLine,
    record,
    fail: (area, message) => record('fail', area, message),
    warn: (area, message) => record('warn', area, message),
    async loadYamlParser() {
      if (ctx.parseYaml) return ctx.parseYaml;
      try {
        ({ parse: ctx.parseYaml } = await import('yaml'));
      } catch {
        ctx.warn('workflows', 'yaml parser unavailable — workflow parse check skipped (tab check still applied)');
      }
      return ctx.parseYaml;
    },
    loadPackageJson() {
      if (ctx.pkg !== null) return ctx.pkg;
      if (exists('package.json')) {
        try {
          ctx.pkg = JSON.parse(readText('package.json'));
          if (readText('package.json').includes('\r\n')) {
            ctx.warn('metadata', 'package.json has CRLF line endings (repo convention is LF)');
          }
        } catch (err) {
          ctx.fail('metadata', `package.json is not valid JSON: ${err.message}`);
        }
      }
      return ctx.pkg;
    },
  };

  return ctx;
}

export const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'build', 'dist', 'dist-electron', '.cache', 'coverage', 'out',
]);

export const TEXT_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|ps1|psm1|sh|bat|cmd|json|yml|yaml|md|toml|ini|txt|html|scss|css)$/i;
