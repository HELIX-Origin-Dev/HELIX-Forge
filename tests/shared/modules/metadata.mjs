import fs from 'node:fs';
import path from 'node:path';
import { TEXT_EXT } from '../helpers/repo.mjs';

/**
 * Verify VERSION, package.json, lockfile coherence, and src/ TODO/FIXME advisories.
 */
export function checkMetadata(ctx) {
  const { exists, readText, walk, root, pkg, ecosystem, fail, warn } = ctx;

  const versionFile = exists('VERSION') ? readText('VERSION').trim().replace(/^v/, '') : null;
  if (versionFile !== null && pkg?.version && versionFile !== String(pkg.version)) {
    fail(
      'metadata',
      `VERSION (${versionFile}) does not match package.json version (${pkg.version})`
    );
  }
  if (ecosystem === 'node' && versionFile !== null && pkg === null && exists('package.json') === false) {
    fail(
      'metadata',
      'VERSION file present but no package.json — a versioned Node repo without a manifest must not ship'
    );
  }
  if (pkg) {
    if (!pkg.name) warn('metadata', 'package.json has no name field');
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    if (Object.keys(deps).length > 0 && !exists('package-lock.json')) {
      fail('metadata', 'package.json declares dependencies but no package-lock.json (npm ci impossible)');
    }
  }

  if (fs.existsSync(path.join(root, 'src'))) {
    const todoFiles = [];
    for (const rel of walk(path.join(root, 'src'), 'src')) {
      if (!TEXT_EXT.test(rel)) continue;
      try {
        if (/(^|\s)(TODO|FIXME|XXX|HACK)\b/.test(readText(rel))) {
          todoFiles.push(rel);
        }
      } catch {
        // Unreadable file — advisory only.
      }
    }
    for (const rel of todoFiles) warn('todos', `${rel}: contains TODO/FIXME/HACK marker(s)`);
  }
}
