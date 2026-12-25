/**
 * Markdown hard-wrap fixer — CANONICAL org implementation.
 *
 * Org rule: no hard-wrapped prose in any repo markdown (paragraphs and
 * list items are single lines). This formatter joins wrapped prose
 * lines and list-item continuations while leaving untouched:
 *   - YAML front matter (leading --- block)
 *   - fenced code blocks (``` / ~~~)
 *   - headings, tables, blockquotes, HTML blocks, hrules
 *   - indented code blocks
 *
 * Every project carries a locally callable copy of this script
 * (`scripts/format-md.mjs` + `npm run format:md`) so contributors can
 * run it in-repo; the lab audit (`tests/shared/modules/markdown.mjs`)
 * imports `unwrapMarkdown` from here and fails any repo whose markdown
 * would change under it, and the per-repo format-fix workflow opens +
 * auto-merges formatter-only PRs.
 *
 * Usage: node scripts/format-md.mjs [file|dir ...]
 * Defaults to every *.md in the repo root (the cwd's repo when run
 * from lab scripts is the lab itself; per-repo copies default to
 * their own root). Skips node_modules, .git, dist, target, out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'target', 'out']);

function isProse(line) {
  const t = line.trim();
  if (!t) return false;
  if (/^(#|>|```|~~~|\||<|<!--|---|\*\*\*|___|\d+[.)]\s)/.test(t)) return false;
  if (/^\s{4,}\S/.test(line) && !/^\s+[-*+]/.test(line)) return false;
  return true;
}

function isListStart(line) {
  return /^\s*[-*+]\s+/.test(line);
}

/** Join hard-wrapped prose in one markdown document. Pure. */
export function unwrapMarkdown(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const out = [];
  let inFence = false;
  let inFrontMatter = lines[0]?.trim() === '---';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (inFrontMatter) {
      out.push(line);
      i++;
      if (i > 1 && line.trim() === '---') inFrontMatter = false;
      continue;
    }
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      out.push(line);
      i++;
      continue;
    }
    if (inFence) {
      out.push(line);
      i++;
      continue;
    }
    if (isListStart(line)) {
      let joined = line.trimEnd();
      i++;
      while (i < lines.length && !isListStart(lines[i]) && /^\s+\S/.test(lines[i]) && isProse(lines[i])) {
        joined += ' ' + lines[i].trim();
        i++;
      }
      out.push(joined);
      continue;
    }
    if (isProse(line)) {
      let joined = line.trimEnd();
      i++;
      while (i < lines.length && isProse(lines[i]) && !isListStart(lines[i])) {
        joined += ' ' + lines[i].trim();
        i++;
      }
      out.push(joined);
      continue;
    }
    out.push(line);
    i++;
  }
  return out.join(eol);
}

function collect(target, out) {
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (target.toLowerCase().endsWith('.md')) out.push(target);
    return;
  }
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collect(full, out);
    } else if (entry.name.toLowerCase().endsWith('.md')) {
      out.push(full);
    }
  }
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  // Per-repo copies live in <repo>/scripts/, so the repo root is one
  // level up; the lab canonical copy lives in <lab>/scripts/ likewise.
  const repoRoot = path.resolve(scriptDir, '..');
  const targets = process.argv.slice(2).map((arg) => path.resolve(repoRoot, arg));
  const files = [];
  for (const target of targets.length ? targets : [repoRoot]) collect(target, files);

  let changed = 0;
  for (const file of files) {
    const before = fs.readFileSync(file, 'utf8');
    const after = unwrapMarkdown(before);
    if (after !== before) {
      fs.writeFileSync(file, after);
      changed++;
      console.log(`unwrapped ${path.relative(repoRoot, file)}`);
    }
  }
  console.log(`format-md: ${changed}/${files.length} files updated`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
