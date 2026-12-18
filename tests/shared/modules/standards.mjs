const STANDARD_FILES = [
  ['README.md', ['README.md']],
  ['LICENSE', ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']],
  ['SECURITY.md', ['SECURITY.md']],
  ['CODE_OF_CONDUCT.md', ['CODE_OF_CONDUCT.md']],
  ['.gitignore', ['.gitignore']],
];

/**
 * Verify standard repository root files, .gitattributes rules, and LF hygiene.
 */
export function checkStandards(ctx) {
  const { exists, readText, walk, root, fail, warn } = ctx;

  for (const [label, candidates] of STANDARD_FILES) {
    if (!candidates.some((c) => exists(c))) {
      fail('standards', `missing standard file: ${label}`);
    }
  }

  if (!exists('.gitattributes')) {
    fail('standards', 'missing .gitattributes (LF normalization + Git LFS configuration)');
  } else {
    const attrs = readText('.gitattributes');
    if (!/^\*\s+text=auto\s+eol=lf\s*$/m.test(attrs)) {
      fail('standards', '.gitattributes must declare "* text=auto eol=lf" (LF everywhere, OS-independent)');
    }
    if (!/^\*\.exe\s+filter=lfs\s+diff=lfs\s+merge=lfs\s+-text\s*$/m.test(attrs)) {
      fail('standards', '.gitattributes must track *.exe via Git LFS (filter=lfs diff=lfs merge=lfs -text)');
    }
  }

  for (const rel of walk(root)) {
    if (/^(src|scripts|tests|\.github)\//.test(rel) && /\.(ts|tsx|js|jsx|mjs|cjs|json|yml|yaml|md|scss|css|html|ftl)$/i.test(rel)) {
      try {
        if (readText(rel).includes('\r\n')) {
          warn('standards', `${rel}: CRLF line endings (repo convention is LF)`);
        }
      } catch {
        // Unreadable — advisory only.
      }
    }
  }
}
