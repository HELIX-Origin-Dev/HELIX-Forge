import { unwrapMarkdown } from '../../../scripts/format-md.mjs';

/**
 * Markdown hygiene (org rule): no hard-wrapped prose anywhere, and
 * every repo carries its own locally callable copy of the formatter
 * (`scripts/format-md.mjs`). Detection reuses the canonical
 * formatter from scripts/format-md.mjs — a file fails when the
 * formatter would change it. The per-repo format-fix workflow turns
 * failures into auto-merged formatter-only PRs.
 */
export function checkMarkdown(ctx) {
  const { exists, readText, walk, root, fail, gitIgnoredSet } = ctx;

  if (!exists('scripts/format-md.mjs')) {
    fail('markdown', 'missing scripts/format-md.mjs (locally callable formatter copy is mandatory in every repo)');
  }

  const ignored = gitIgnoredSet();
  for (const rel of walk(root)) {
    if (!rel.toLowerCase().endsWith('.md')) continue;
    if (ignored.has(rel)) continue;
    let text;
    try {
      text = readText(rel);
    } catch {
      continue;
    }
    if (unwrapMarkdown(text) !== text) {
      fail('markdown', `${rel}: hard-wrapped prose (run npm run format:md)`);
    }
  }
}
