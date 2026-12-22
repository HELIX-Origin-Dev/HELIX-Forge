import fs from 'node:fs';
import path from 'node:path';

/**
 * Audit Electron platform adapter isolation, combined release/scan workflows,
 * Capacitor Android hardening, and — for web-engine content apps — hidden-
 * browser extraction with no site content APIs, ad-block services, or manual
 * verification windows, when Electron is declared in package.json.
 */
export function checkElectron(ctx) {
  const { root, exists, readText, walk, isCommentLine, pkg, fail } = ctx;
  const allDeps = pkg ? { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) } : {};
  if (!allDeps.electron) return;

  if (fs.existsSync(path.join(root, 'src'))) {
    const branchShapes = [
      /process\.platform\s*(?:===|!==|==|!=)/,
      /switch\s*\(\s*process\.platform\b/,
    ];
    for (const rel of walk(path.join(root, 'src'), 'src')) {
      if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(rel)) continue;
      if (rel.startsWith('src/main/platform/')) continue;
      let text;
      try {
        text = readText(rel);
      } catch {
        continue;
      }
      const weakened = /nodeIntegration:\s*true|contextIsolation:\s*false|webSecurity:\s*false|sandbox:\s*false/;
      text.split('\n').forEach((line, index) => {
        if (isCommentLine(line)) return;
        for (const pattern of branchShapes) {
          if (pattern.test(line)) {
            fail('platform', `${rel}:${index + 1}: branches on process.platform outside src/main/platform/ (call getPlatform() instead)`);
            break;
          }
        }
        const weakHit = line.match(weakened);
        if (weakHit) {
          fail('security', `${rel}:${index + 1}: weakened webPreferences (${weakHit[0]}) — renderers stay sandboxed with context isolation`);
        }
      });
    }
  }

  // Web-engine content apps (endpoint catalogue and/or BrowserAPIEngine
  // present): content comes from hidden-browser page extraction, never site
  // content APIs, ad-block services, or manual verification windows. The
  // AdShield service and manual Cloudflare-verify flows were retired
  // org-wide in Phase 1 — extraction bypasses ad routes entirely, and
  // challenges surface only as extraction errors with retry.
  const webEngineApp = exists('API-CATALOGUE.md') || exists('src/main/services/browserApiEngine.ts');
  if (webEngineApp) {
    if (!exists('API-CATALOGUE.md')) {
      fail('web-engine', 'API-CATALOGUE.md: web-engine content apps must carry an endpoint inventory (WEB / LOCAL / AUTH-SYNC / FALLBACK / REMOVED)');
    }
    const engineRel = 'src/main/services/browserApiEngine.ts';
    if (!exists(engineRel)) {
      fail('web-engine', engineRel + ': web-engine content apps must navigate real pages via BrowserAPIEngine');
    } else {
      const engineText = readText(engineRel);
      if (!/loadPageData\s*\(/.test(engineText)) {
        fail('web-engine', engineRel + ': must expose loadPageData() page navigation + extraction');
      }
      if (!/show:\s*false/.test(engineText)) {
        fail('web-engine', engineRel + ': hidden browser window must stay hidden (show: false)');
      }
    }
    if (allDeps['@ghostery/adblocker-electron']) {
      fail('web-engine', 'package.json: @ghostery/adblocker-electron is retired — extraction bypasses ad routes, no blocklist service');
    }
    if (exists('src/main/services/adblocker.ts')) {
      fail('web-engine', 'src/main/services/adblocker.ts: AdShield service retired — delete it (extraction needs no blocker)');
    }
    const retired = [
      [/@ghostery\/adblocker/, '@ghostery/adblocker import retired — extraction bypasses ad routes, no blocklist service'],
      [/\bAdShield\b|\badBlockEnabled\b|\bAdBlockStats\b|\bhardenWindowAgainstAds\b/, 'retired AdShield surface — own-UI extraction needs no blocker (setting/stats/IPC/UI all removed)'],
      [/openCloudflareVerify|cf:verifyWindow|cloudflareRequired/, 'manual Cloudflare verify surface retired — challenges are extraction errors with retry only'],
      [/_json\.php\b/, 'site *_json.php content API retired — taxonomy/catalog data comes from web extraction + local catalogue'],
      [/requestJson\(\s*['`][^'`]*\/(?:galleries\/(?:popular|tagged)|search|tags\/|random)\b/, 'content API via requestJson retired — load the page via the web engine (requestJson is AUTH/SYNC only)'],
    ];
    if (fs.existsSync(path.join(root, 'src'))) {
      for (const rel of walk(path.join(root, 'src'), 'src')) {
        if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(rel)) continue;
        // Android bridge parity is a deferred native section (needs a device
        // toolchain); desktop rules bind src/main + desktop renderer/shared.
        if (rel === 'src/renderer/platform/capacitorBridge.ts') continue;
        let text;
        try {
          text = readText(rel);
        } catch {
          continue;
        }
        text.split('\n').forEach((line, index) => {
          if (isCommentLine(line) || /^\s*\/\*/.test(line)) return;
          for (const [pattern, message] of retired) {
            const hit = line.match(pattern);
            if (hit) {
              fail('web-engine', `${rel}:${index + 1}: ${message} (found: ${hit[0]})`);
              break;
            }
          }
        });
      }
    }
  }

  const scanRel = '.github/workflows/release-scan.yml';
  if (exists('.github/workflows/packaging-build.yml')) {
    fail('workflows', '.github/workflows/packaging-build.yml: superseded — packaging lives in release.yml jobs with release-scan.yml as the daily backup');
  }
  if (!exists(scanRel)) {
    fail('workflows', scanRel + ': Electron apps must carry the hourly release-scan backup workflow (schedule-only, check latest release, attach missing assets)');
  } else {
    const text = readText(scanRel);
    const code = text.split('\n').filter((line) => !isCommentLine(line));
    if (code.some((line) => /(^|\s)gh\s+release\s+create\b/.test(line))) {
      fail('workflows', scanRel + ': attach-only violated — scan workflow must never create a release');
    }
    if (!code.some((line) => /gh\s+release\s+upload\b/.test(line))) {
      fail('workflows', scanRel + ': must attach built assets to the checked release via gh release upload');
    }
    if (!text.includes('schedule:') || !text.includes('cron:')) {
      fail('workflows', scanRel + ': must run on a daily schedule (check latest release, skip present assets)');
    }
    if (text.includes('workflow_dispatch:')) {
      fail('workflows', scanRel + ': schedule-only backup — manual trigger belongs to release.yml, remove workflow_dispatch');
    }
    if (text.includes('WAIT_REPOS') || /^\s*queue-(windows|linux|macos)-/m.test(text)) {
      fail('workflows', scanRel + ': queue gates/priority order retired — platforms build and attach in parallel and the daily scan recovers capacity misses; remove WAIT_REPOS gate jobs');
    }
    if (text.includes('build-linux, attach-windows') || text.includes('build-macos, attach-linux')) {
      fail('workflows', scanRel + ': attaches must not chain across platforms (attach-as-built: each platform attaches when its own builds finish)');
    }
    for (const pat of ['-macos-arm64', '-macos-x64', '-arm64\\.exe', 'setup\\.exe', '_amd64\\.deb', 'x86_64\\.AppImage']) {
      if (!text.includes(pat)) {
        fail('workflows', scanRel + ': must check the target release for existing assets (pattern ' + pat + ') and skip present legs');
      }
    }
    for (const slot of ['windows-x64', 'windows-arm64', 'linux-x64', 'linux-arm64', 'macos-x64', 'macos-arm64']) {
      const marker = '<!-- slot:' + slot + ' -->';
      if (!text.includes(marker) && !(text.includes('fill_arch') && text.includes(slot))) {
        fail('workflows', scanRel + ': must fill its comment-marked per-arch notes slot (' + marker + ')');
      }
    }
    for (const heading of ['## 🪟 Windows builds', '## 🐧 Linux builds', '## 🍎 macOS builds']) {
      if (!text.includes(heading)) {
        fail('workflows', scanRel + ': must fill its notes slot section (' + heading + ')');
      }
    }
  }

  const relRel = '.github/workflows/release.yml';
  if (exists(relRel)) {
    const relText = readText(relRel);
    if (!/gh\s+release\s+create\b/.test(relText)) {
      fail('workflows', relRel + ': Electron release workflow must create the release (notes-only publish first)');
    }
    for (const marker of ['<!-- slot:windows-x64 -->', '<!-- slot:windows-arm64 -->', '<!-- slot:linux-x64 -->', '<!-- slot:linux-arm64 -->', '<!-- slot:macos-x64 -->', '<!-- slot:macos-arm64 -->']) {
      if (!relText.includes(marker)) {
        fail('workflows', relRel + ': must pre-append the ' + marker + ' packaging slot to the main notes');
      }
    }
    for (const jobName of ['build-windows:', 'build-linux:', 'build-macos:', 'attach-windows:', 'attach-linux:', 'attach-macos:', 'report:']) {
      if (!relText.includes(jobName)) {
        fail('workflows', relRel + ': must carry in-workflow packaging jobs after publish (missing ' + jobName + ')');
      }
    }
    if (relText.includes('WAIT_REPOS') || /^\s*queue-(windows|linux|macos)-/m.test(relText)) {
      fail('workflows', relRel + ': queue gates/priority order retired — platforms build and attach in parallel and the daily scan recovers capacity misses; remove WAIT_REPOS gate jobs');
    }
    if (relText.includes('build-linux, attach-windows') || relText.includes('build-macos, attach-linux')) {
      fail('workflows', relRel + ': attaches must not chain across platforms (attach-as-built: each platform attaches when its own builds finish)');
    }
    for (const banned of ['gh workflow run ci.yml', 'electron-package', 'Download CI packaging artifacts']) {
      if (relText.includes(banned)) {
        fail('workflows', relRel + ': release workflow must not search CI packaging artifacts (its own packaging jobs + release-scan backup own assets; found: ' + banned + ')');
      }
    }
  }

  if (allDeps['@capacitor/android']) {
    if (!exists('scripts/build/android.mjs')) {
      fail('android', 'scripts/build/android.mjs: Capacitor Android projects must carry a build orchestrator script');
    }
    const manifestRel = 'android/app/src/main/AndroidManifest.xml';
    if (!exists(manifestRel)) {
      fail('android', manifestRel + ': Capacitor Android manifest is missing');
    } else {
      const mf = readText(manifestRel);
      if (/android:usesCleartextTraffic\s*=\s*"true"/i.test(mf)) {
        fail('security', manifestRel + ': cleartext traffic must stay disabled (android:usesCleartextTraffic="false")');
      }
      if (/android:allowBackup\s*=\s*"true"/i.test(mf)) {
        fail('security', manifestRel + ': backup must stay disabled (android:allowBackup="false")');
      }
    }
    if (exists(scanRel)) {
      const scanText = readText(scanRel);
      if (!scanText.includes('-android\\.apk$')) {
        fail('workflows', scanRel + ': Capacitor Android apps must check for -android\\.apk$ assets');
      }
      for (const req of ['## 🤖 Android builds', 'android-apk', 'build-android:', 'attach-android:']) {
        if (!scanText.includes(req)) {
          fail('workflows', scanRel + ': missing Android backfill wiring (' + req + ')');
        }
      }
    }
    if (exists(relRel)) {
      const relText = readText(relRel);
      for (const req of ['<!-- slot:android-apk -->', '## 🤖 Android builds', 'build-android:', 'attach-android:']) {
        if (!relText.includes(req)) {
          fail('workflows', relRel + ': missing Android release wiring (' + req + ')');
        }
      }
    }
  }
}
