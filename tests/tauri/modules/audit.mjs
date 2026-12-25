import fs from 'node:fs';
import path from 'node:path';

/**
 * Audit Tauri v2 apps: graduated standalone conf/Cargo identity, no Electron
 * remnants, publish-first Tauri release workflows present, and no
 * hidden-browser/CDP surfaces in the native shell. Applies when
 * @tauri-apps/* is declared in package.json or src-tauri/tauri.conf.json exists.
 */
export function checkTauri(ctx) {
  const { root, exists, readText, walk, isCommentLine, pkg, fail, warn } = ctx;
  const allDeps = pkg ? { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) } : {};
  const isTauriApp =
    allDeps['@tauri-apps/cli'] || allDeps['@tauri-apps/api'] || exists('src-tauri/tauri.conf.json');
  if (!isTauriApp) return;

  if (allDeps.electron) {
    fail('tauri', 'package.json: electron dependency present in a Tauri app — use the electron profile or remove Electron');
  }

  const confRel = 'src-tauri/tauri.conf.json';
  if (!exists(confRel)) {
    fail('tauri', `${confRel}: Tauri apps must ship a graduated tauri.conf.json (productName/version/identifier committed, not builder placeholders)`);
  } else {
    let conf = null;
    try {
      conf = JSON.parse(readText(confRel));
    } catch (err) {
      fail('tauri', `${confRel}: JSON parse error: ${err.message.split('\n')[0]}`);
    }
    if (conf) {
      if (conf.bundle?.active !== true) fail('tauri', `${confRel}: bundle.active must be true for release packaging`);
      if (!conf.productName || conf.productName === 'TaurifierApp') fail('tauri', `${confRel}: productName must be the app's real name`);
      let pkgVersion = null;
      if (exists('package.json')) {
        try { pkgVersion = JSON.parse(readText('package.json')).version ?? null; } catch { /* ignore */ }
      }
      if (!conf.version || (pkgVersion ? conf.version !== pkgVersion : conf.version === '0.1.0')) {
        fail('tauri', `${confRel}: version must be the app's declared version (match package.json/Cargo.toml)`);
      }
      if (!conf.identifier || conf.identifier === 'dev.helix.taurifier.placeholder') fail('tauri', `${confRel}: identifier must be the app's stable reverse-domain id`);
    }
  }

  const cargoRel = 'src-tauri/Cargo.toml';
  if (!exists(cargoRel)) {
    fail('tauri', `${cargoRel}: Tauri apps must ship Cargo.toml`);
  } else {
    const cargo = readText(cargoRel);
    if (!/\btauri\s*=\s*\{[^}]*version\s*=\s*"2/.test(cargo) && !/\btauri\s*=\s*"2/.test(cargo)) {
      fail('tauri', `${cargoRel}: tauri dependency must be v2`);
    }
    if (/^name\s*=\s*"taurifier-app"/m.test(cargo)) {
      fail('tauri', `${cargoRel}: package name is still the Taurifier placeholder — graduate it to the app name`);
    }
  }

  // Hourly staggered Tauri release workflows: pre-release.yml publishes
  // -{alpha,beta,rc}.N pre-releases (+ :17 backfill) and release.yml
  // promotes verified -rc.N tags to stable (+ :47 backfill). Accept the
  // legacy release.yml + release-scan.yml pair for unmigrated repos.
  const hasNewPair = exists('.github/workflows/pre-release.yml') && exists('.github/workflows/release.yml');
  const hasLegacyPair = exists('.github/workflows/release.yml') && exists('.github/workflows/release-scan.yml');
  if (!hasNewPair && !hasLegacyPair) {
    fail(
      'workflows',
      '.github/workflows/pre-release.yml: Tauri release flow requires pre-release.yml + release.yml (or legacy release.yml + release-scan.yml)',
    );
  } else {
    const pair = hasNewPair
      ? ['.github/workflows/pre-release.yml', '.github/workflows/release.yml']
      : ['.github/workflows/release.yml', '.github/workflows/release-scan.yml'];
    for (const rel of pair) {
      const text = readText(rel);
      if (/install-electron|electron_config_cache|@electron\//.test(text)) {
        fail('workflows', `${rel}: Electron packaging remnants found — Tauri releases build with the Tauri CLI (tauri build / tauri-action)`);
      }
      if (!/tauri\s+(build|android\s+build|ios\s+build)|tauri-action/.test(text)) {
        fail('workflows', `${rel}: must contain a Tauri bundle build (tauri build / tauri-action)`);
      }
    }
  }

  // Native-webview rule: no CDP/debug-port or hidden-browser surfaces.
  const rustDir = path.join(root, 'src-tauri', 'src');
  if (fs.existsSync(rustDir)) {
    for (const rel of walk(rustDir, 'src-tauri/src')) {
      if (!/\.(rs|toml)$/.test(rel)) continue;
      let text;
      try { text = readText(rel); } catch { continue; }
      text.split('\n').forEach((line, index) => {
        if (isCommentLine(line)) return;
        if (/remote-debugging-port|devtools.*attach|CDP/i.test(line)) {
          fail('security', `${rel}:${index + 1}: CDP/debug-port surface forbidden in Taurifier apps (native webview only)`);
        }
        if (/cfg\(target_os/.test(line) && !/platform/.test(rel)) {
          warn('platform', `${rel}:${index + 1}: cfg(target_os) outside a platform module — isolate OS behavior in platform/{windows,macos,linux} modules`);
        }
      });
    }
  }
}
