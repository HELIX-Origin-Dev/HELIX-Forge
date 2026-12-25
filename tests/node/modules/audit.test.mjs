import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const LAB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SUITE = path.join(LAB, 'tests', 'shared', 'core', 'audit.mjs');

function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-global-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}

function runSuite(root, extraArgs = []) {
  const res = spawnSync(process.execPath, [SUITE, '--root', root, '--json', ...extraArgs], {
    encoding: 'utf8',
  });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

const STANDARD = {
  'README.md': '# x\n',
  LICENSE: 'MIT\n',
  'SECURITY.md': '# security\n',
  'CODE_OF_CONDUCT.md': '# conduct\n',
  '.gitignore': 'node_modules\n',
  '.gitattributes': '* text=auto eol=lf\n*.exe filter=lfs diff=lfs merge=lfs -text\n',
  'scripts/format-md.mjs': '// locally callable formatter copy\n',
};

describe('repo audit', () => {
  it('lab ships the canonical release-failure issue template with placeholders', () => {
    const tplPath = path.join(LAB, 'templates', 'release-failure-issue.md');
    assert.ok(fs.existsSync(tplPath), 'templates/release-failure-issue.md missing');
    const tpl = fs.readFileSync(tplPath, 'utf8');
    for (const ph of ['{{TAG}}', '{{RUN_URL}}', '{{FAILED_LINES}}']) assert.ok(tpl.includes(ph), 'missing placeholder ' + ph);
  });

  it('passes a coherent Node repo', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({ name: 'demo', version: '1.2.3', license: 'MIT' }),
      'package-lock.json': '{}\n',
      VERSION: '1.2.3\n',
      '.github/workflows/ci.yml': 'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\non: [push]\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails hard-wrapped markdown prose', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({ name: 'demo', version: '1.2.3', license: 'MIT' }),
      'package-lock.json': '{}\n',
      VERSION: '1.2.3\n',
      'docs/guide.md': '# Guide\n\nThis paragraph is hard\nwrapped across lines.\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.ok(out.includes('hard-wrapped prose'), out);
  });

  it('passes front-matter markdown (YAML block untouched)', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({ name: 'demo', version: '1.2.3', license: 'MIT' }),
      'package-lock.json': '{}\n',
      VERSION: '1.2.3\n',
      'docs/page.md': '---\ntitle: "Page"\ndescription: "desc"\nslug: "x"\n---\n\n# Page\n\nSingle line prose.\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails a VERSION file with no package.json (node ecosystem)', () => {
    const root = makeRepo({ ...STANDARD, VERSION: '0.1.0\n', 'src/index.mjs': 'export {}\n' });
    const { status, out } = runSuite(root, ['--ecosystem', 'node']);
    assert.equal(status, 1, out);
    assert.match(out, /no package\.json/);
  });

  it('allows VERSION without package.json for powershell repos', () => {
    const root = makeRepo({ ...STANDARD, VERSION: '0.1.0\n', 'Start-Thing.ps1': '# launch\n' });
    const { status, out } = runSuite(root, ['--ecosystem', 'powershell']);
    assert.equal(status, 0, out);
  });

  it('fails when VERSION and package.json disagree', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({ name: 'demo', version: '1.0.0' }),
      VERSION: '2.0.0\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /does not match/);
  });

  it('fails on tab indentation in workflow YAML', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/workflows/ci.yml': 'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\njobs:\n\tbad: true\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /tab indentation/);
  });

  it('flags possible secrets without printing the value', () => {
    const token = ['ghp_', '1234567890', 'abcdefghij'].join('');
    const root = makeRepo({
      ...STANDARD,
      'src/x.mjs': `export const k = "${token}";\n`,
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /possible github-token/);
    assert.ok(!out.includes(token), 'secret value must never be printed');
  });

  it('does not flag namespaced identifier constants as secrets', () => {
    const root = makeRepo({
      ...STANDARD,
      'src/ipc.ts': "export const C = { loginApiKey: 'auth:loginApiKey' };\n",
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('does not flag shell variable expansions as assigned secrets', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/workflows/ci.yml':
        'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\njobs:\n  t:\n    steps:\n      - run: GH_TOKEN="$TAG_PUSH_TOKEN" gh api user\n      - run: GH_TOKEN="${TAG_PUSH_TOKEN}" gh api user\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails stale tests/run.mjs lane references in workflows', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/workflows/ci.yml': 'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\njobs:\n  t:\n    steps:\n      - run: node tests/run.mjs --lane=unit\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /stale test-lane reference/);
  });

  it('allows prose mentions of retired suites in comments', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/workflows/ci.yml':
        'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\n# the retired vitest suites are not migrated; tests/run.mjs is gone\njobs:\n  t:\n    steps:\n      - run: node scripts/check/lint.mjs\n',
      'scripts/check/lint.mjs': '// lint lane; never shell: true here\n',
      'scripts/check/typecheck.mjs': 'export {}\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails package.json scripts that reference missing files', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        scripts: { 'check:cdp': 'node scripts/check/cdp-smoke.mjs' },
      }),
      'package-lock.json': '{}\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /references missing file: scripts\/check\/cdp-smoke\.mjs/);
  });

  it('fails shell:true spawns in scripts', () => {
    const root = makeRepo({
      ...STANDARD,
      'scripts/run.mjs': "import { spawnSync } from 'node:child_process';\nspawnSync('x', [], { shell: true });\n",
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /shell:true/);
  });

  it('fails electron apps branching on process.platform outside the platform layer', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        devDependencies: { electron: '^40.0.0' },
      }),
      'package-lock.json': '{}\n',
      'src/main/services/thing.ts': "if (process.platform === 'win32') {}\n",
      'src/main/platform/index.ts': "const id = process.platform === 'win32' ? 'windows' : 'linux';\n",
      'src/shared/report.ts': 'export const platform = process.platform;\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /branches on process\.platform/);
    assert.ok(out.includes('src/main/services/thing.ts'), out);
    assert.ok(!out.includes('src/main/platform/index.ts'), out);
  });

  const electronPkg = JSON.stringify({
    name: 'demo',
    version: '1.0.0',
    devDependencies: { electron: '^40.0.0' },
  });
  const scanWorkflow = (extraCode = '') => [
    'name: Release Scan',
    'run-name: "Release Scan · ${{ github.event_name }} · ${{ github.ref_name }}"',
    'on:',
    '  schedule:',
    "    - cron: '17 5 * * *'",
    'jobs:',
    '  check:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: grep -q -- \'-macos-arm64.dmg$\' a.txt && grep -q -- \'-macos-x64.dmg$\' a.txt && grep -q -- \'-arm64\\.exe$\' a.txt && grep -q -- \'setup\\.exe$\' a.txt && grep -q -- \'_amd64\\.deb$\' a.txt && grep -q -- \'x86_64\\.AppImage$\' a.txt',
    '  build:',
    '    runs-on: ${{ matrix.os }}',
    '    steps:',
    '      - run: echo building',
    '  attach:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo slot >> notes.md',
    '      - run: fill_arch windows-x64 windows-arm64 linux-x64 linux-arm64 macos-x64 macos-arm64 >> notes.md',
    '      - run: echo "## 🪟 Windows builds ## 🐧 Linux builds ## 🍎 macOS builds" >> notes.md',
    '      - run: |',
    '          gh release view "$TAG"',
    '          gh release upload "$TAG" asset --clobber',
    extraCode,
    '',
  ].join('\n');
  const releaseWorkflow = (extra = '') => [
    'name: Release',
    'run-name: "Release · ${{ github.event_name }} · ${{ github.ref_name }}"',
    'on: [push]',
    'jobs:',
    '  publish:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo "<!-- slot:windows-x64 --> <!-- slot:windows-arm64 --> <!-- slot:linux-x64 --> <!-- slot:linux-arm64 --> <!-- slot:macos-x64 --> <!-- slot:macos-arm64 -->" >> notes.md',
    '      - run: gh release create "$TAG" --latest --notes-file notes.md',
    '  build-windows:',
    '    runs-on: windows-latest',
    '    steps: [{ run: echo b }]',
    '  build-linux:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ run: echo b }]',
    '  build-macos:',
    '    runs-on: macos-15',
    '    steps: [{ run: echo b }]',
    '  attach-windows:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ run: echo a }]',
    '  attach-linux:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ run: echo a }]',
    '  attach-macos:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ run: echo a }]',
    '  report:',
    '    runs-on: ubuntu-latest',
    '    steps: [{ run: echo r }]',
    extra,
    '',
  ].join('\n');

  it('passes an Electron repo with combined release workflow + release scan', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow(),
      '.github/workflows/release.yml': releaseWorkflow(),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  const webEngineFiles = {
    'API-CATALOGUE.md': '# catalogue\n',
    'src/main/services/browserApiEngine.ts':
      'export class BrowserAPIEngine { async loadPageData(url) { return []; } open() { return { show: false }; } }\n',
  };

  it('passes a compliant web-engine content app', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow(),
      '.github/workflows/release.yml': releaseWorkflow(),
      ...webEngineFiles,
      // Retired-endpoint mentions in comments, and the deferred Android
      // bridge (parity is a later native section), must not fail desktop rules.
      'src/main/services/notes.ts': '/** legacy *_json.php endpoints retired */\nexport {};\n',
      'src/renderer/platform/capacitorBridge.ts': "export const endpoints = { tags: 'tags_json.php' };\n",
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails web-engine apps missing the endpoint catalogue', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow(),
      '.github/workflows/release.yml': releaseWorkflow(),
      'src/main/services/browserApiEngine.ts': webEngineFiles['src/main/services/browserApiEngine.ts'],
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /API-CATALOGUE\.md: web-engine content apps must carry/);
  });

  it('fails web-engine apps carrying retired AdShield or *_json.php surfaces', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow(),
      '.github/workflows/release.yml': releaseWorkflow(),
      ...webEngineFiles,
      'src/main/services/client.ts':
        'const enabled = settings.adBlockEnabled;\nconst url = "https://example.com/index_json.php";\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /retired AdShield surface/);
    assert.match(out, /\*_json\.php content API retired/);
  });

  it('fails Electron repos missing the release scan backup workflow', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release.yml': releaseWorkflow(),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /release-scan\.yml: Electron apps must carry/);
  });

  it('fails scan workflows that create a release instead of attaching', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow('          gh release create "$TAG" a.exe'),
      '.github/workflows/release.yml': releaseWorkflow(),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /attach-only violated/);
  });

  it('fails release workflows that still search CI packaging artifacts', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow(),
      '.github/workflows/release.yml': releaseWorkflow('      - run: gh workflow run ci.yml --ref $TAG'),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /must not search CI packaging artifacts/);
  });
  it('fails Electron repos still carrying smart-queue priority gates', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': electronPkg,
      'package-lock.json': '{}\n',
      '.github/workflows/release-scan.yml': scanWorkflow('          WAIT_REPOS: "HELIX-Origin-Dev/LZ-Launcher"'),
      '.github/workflows/release.yml': releaseWorkflow(),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /queue gates\/priority order retired/);
  });

  const capacitorAndroidPkg = JSON.stringify({
    name: 'demo',
    version: '1.0.0',
    devDependencies: { electron: '^40.0.0', '@capacitor/android': '^9.0.0' },
  });
  const androidManifest = (extraAttr = '') => [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    `    <application android:allowBackup="false" android:usesCleartextTraffic="false" ${extraAttr}>`,
    '    </application>',
    '</manifest>',
    '',
  ].join('\n');
  const scanWorkflowAndroid = () => [
    scanWorkflow(),
    '  build-android:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo -android\\.apk$',
    '  attach-android:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo "## 🤖 Android builds" android-apk',
    '',
  ].join('\n');
  const releaseWorkflowAndroid = () => [
    releaseWorkflow(),
    '  build-android:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo "<!-- slot:android-apk --> ## 🤖 Android builds"',
    '  attach-android:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo attach',
    '',
  ].join('\n');

  it('passes an Electron + Capacitor Android repo with hardened manifest and APK workflow wiring', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': capacitorAndroidPkg,
      'package-lock.json': '{}\n',
      'scripts/build/android.mjs': 'console.log("ok");\n',
      'android/app/src/main/AndroidManifest.xml': androidManifest(),
      '.github/workflows/release-scan.yml': scanWorkflowAndroid(),
      '.github/workflows/release.yml': releaseWorkflowAndroid(),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails Capacitor Android repos enabling cleartext traffic or missing android build script', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': capacitorAndroidPkg,
      'package-lock.json': '{}\n',
      'android/app/src/main/AndroidManifest.xml': androidManifest('android:usesCleartextTraffic="true"'),
      '.github/workflows/release-scan.yml': scanWorkflowAndroid(),
      '.github/workflows/release.yml': releaseWorkflowAndroid(),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /Capacitor Android projects must carry a build orchestrator script/);
    assert.match(out, /cleartext traffic must stay disabled/);
  });

  it('fails per-repo cleanup-runs workflows (lab owns the org sweep)', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/workflows/cleanup-runs.yml': [
        'name: Cleanup Runs',
        'run-name: "Cleanup Runs · ${{ github.event_name }} · ${{ github.ref_name }}"',
        'on: [schedule]',
        'jobs:',
        '  cleanup:',
        '    runs-on: ubuntu-latest',
        '    steps: [{ run: echo x }]',
        '',
      ].join('\n'),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /retired per-repo — org cleanup is owned by the helix-test-lab/);
  });

  it('fails gate calls naming an unknown profile', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/workflows/ci.yml': [
        'name: CI',
        'run-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"',
        'jobs:',
        '  cross-platform:',
        '    uses: HELIX-Origin-Dev/HELIX-Forge/.github/workflows/test-matrix.yml@main',
        '    with:',
        '      repository: HELIX-Origin-Dev/demo',
        '      profile: bogus-profile',
        '',
      ].join('\n'),
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /unknown profile/);
    assert.match(out, /bogus-profile/);
  });

  // Check 9 needs a PowerShell host; skip gracefully where none exists
  // (CI windows legs always have one; ubuntu legs may not).
  const hasPsShell = ['pwsh', 'powershell'].some((exe) => {
    try {
      return spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', '$null'], { encoding: 'utf8' }).status === 0;
    } catch {
      return false;
    }
  });

  it(
    'fails PowerShell files with parse errors or PS7-only operators',
    { skip: !hasPsShell },
    () => {
      const root = makeRepo({
        ...STANDARD,
        'src/bad.ps1': 'if ($true) { && }\n',
        'src/op.ps1': '$x = $null ?? 1\n',
      });
      const { status, out } = runSuite(root);
      assert.equal(status, 1, out);
      assert.ok(out.includes('src/bad.ps1'), out);
      assert.ok(/PS7-only/.test(out), out);
    }
  );

  it(
    'fails src modules that do not import',
    { skip: !hasPsShell },
    () => {
      const root = makeRepo({
        ...STANDARD,
        'package.json': JSON.stringify({ name: 'demo', version: '1.0.0' }),
        'package-lock.json': '{}\n',
        'src/Broken.psm1': 'throw "boom on import"\n',
      });
      const { status, out } = runSuite(root);
      assert.equal(status, 1, out);
      assert.match(out, /module import failed/);
    }
  );

  it('fails on non-ASCII PowerShell without a UTF-8 BOM (no shell needed)', () => {
    const root = makeRepo({
      ...STANDARD,
      'src/glyphs.ps1': '# caf' + String.fromCharCode(0xe9) + ' arrow ' + String.fromCharCode(0x2192) + '\n',
    });
    const { status, out } = runSuite(root, ['--json']);
    const parsed = JSON.parse(out);
    assert.equal(status, 1, out);
    assert.ok(
      parsed.failures.some((f) => f.area === 'powershell' && /BOM/.test(f.message)),
      out
    );
  });

  it('fails credential filenames anywhere in the tree', () => {
    const root = makeRepo({
      ...STANDARD,
      '.env': 'HARMLESS=1\n',
      'config/server.key': 'not-a-real-key\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /credential file/);
    assert.equal((out.match(/credential file must not live/g) ?? []).length, 4, out);
  });

  it('skips credential files that .gitignore excludes (local-only material)', () => {
    const root = makeRepo({
      ...STANDARD,
      '.gitignore': 'node_modules\n.env\nsigning/\n',
      '.env': 'LOCAL_ONLY=1\n',
      'signing/certs/dev.pfx': 'not-a-real-pfx',
    });
    const init = spawnSync('git', ['init', '-q', root], { encoding: 'utf8' });
    assert.equal(init.status, 0, `${init.stderr ?? ''}`);
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('fails weakened electron webPreferences in src', () => {
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        devDependencies: { electron: '^40.0.0' },
      }),
      'package-lock.json': '{}\n',
      'src/main/window.ts': 'export const prefs = { webSecurity: false };\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /weakened webPreferences/);
  });

  it('warns (not fails) on CRLF in source files', () => {
    const root = makeRepo({
      ...STANDARD,
      'src/x.ts': 'export const a = 1;\r\n',
    });
    const { status, out } = runSuite(root, ['--json']);
    const parsed = JSON.parse(out);
    assert.equal(status, 0, out);
    assert.ok(parsed.warnings.some((w) => /CRLF/.test(w.message)), out);
  });

  it('fails invalid .github/hub.json and missing image sources', () => {
    const bad = makeRepo({ ...STANDARD, '.github/hub.json': '{not json\n' });
    const badRun = runSuite(bad);
    assert.equal(badRun.status, 1, badRun.out);
    assert.match(badRun.out, /hub\.json: invalid JSON/);

    const missing = makeRepo({
      ...STANDARD,
      '.github/hub.json': JSON.stringify({ exclude: false, category: 'Developer Tools', icon: '.github/branding/nope.png' }),
    });
    const missingRun = runSuite(missing);
    assert.equal(missingRun.status, 1, missingRun.out);
    assert.match(missingRun.out, /hub\.json: icon source not found/);

    const noCat = makeRepo({
      ...STANDARD,
      '.github/hub.json': JSON.stringify({ exclude: true, display_name: 'Demo' }),
    });
    const noCatRun = runSuite(noCat);
    assert.equal(noCatRun.status, 1, noCatRun.out);
    assert.match(noCatRun.out, /category.*is required and must be a non-empty string/);

    const badTopic = makeRepo({
      ...STANDARD,
      '.github/hub.json': JSON.stringify({ exclude: false, category: 'Developer Tools', topics: ['helix-origin', 'helix-cat-node'] }),
    });
    const badTopicRun = runSuite(badTopic);
    assert.equal(badTopicRun.status, 1, badTopicRun.out);
    assert.match(badTopicRun.out, /retired category topic/);

    const badHost = makeRepo({
      ...STANDARD,
      '.github/hub.json': JSON.stringify({ exclude: false, category: 'Developer Tools', host: 'example.com', path: 'no-slash' }),
    });
    const badHostRun = runSuite(badHost);
    assert.equal(badHostRun.status, 1, badHostRun.out);
    assert.match(badHostRun.out, /host.*must be a string ending in .*helix-origin\.club/);
    assert.match(badHostRun.out, /path.*must be a string starting with .*\//);
  });

  it('passes a valid .github/hub.json with exclude and existing sources', () => {
    const root = makeRepo({
      ...STANDARD,
      '.github/hub.json': JSON.stringify({
        $schema: 'https://health.helix-origin.club/hub.schema.json',
        exclude: true,
        display_name: 'Demo',
        category: 'Developer Tools',
        host: 'demo.helix-origin.club',
        path: '/',
        icon: '.github/branding/icon.png',
        topics: ['helix-origin', 'nodejs'],
      }),
      '.github/branding/icon.png': 'not-really-a-png',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
  });

  it('passes the lab repo itself (gate runner shell exemption)', () => {
    const { status, out } = runSuite(LAB);
    assert.equal(status, 0, out);
  });

  it('exempts a byte-identical gate runner in a sibling checkout', () => {
    // CI gates the lab with lab/ and target/ as separate checkouts of
    // the same commit; the resolved-path exemption alone missed this
    // layout and failed every lab CI run on the runner's own spawns.
    const gateSrc = fs.readFileSync(path.join(LAB, 'tests', 'shared', 'core', 'gate.mjs'), 'utf8');
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({ name: 'demo', version: '1.2.3', license: 'MIT' }),
      'package-lock.json': '{}\n',
      VERSION: '1.2.3\n',
      '.github/workflows/ci.yml': 'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\non: [push]\n',
      'tests/shared/core/gate.mjs': gateSrc,
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 0, out);
    assert.ok(!/shell:true/.test(out), out);
  });

  it('does not exempt a same-named script with altered content', () => {
    const gateSrc = fs.readFileSync(path.join(LAB, 'tests', 'shared', 'core', 'gate.mjs'), 'utf8');
    const root = makeRepo({
      ...STANDARD,
      'package.json': JSON.stringify({ name: 'demo', version: '1.2.3', license: 'MIT' }),
      'package-lock.json': '{}\n',
      VERSION: '1.2.3\n',
      '.github/workflows/ci.yml': 'name: CI\nrun-name: "CI · ${{ github.event_name }} · ${{ github.ref_name }}"\non: [push]\n',
      'tests/shared/core/gate.mjs': gateSrc + '\n// altered copy\n',
    });
    const { status, out } = runSuite(root);
    assert.equal(status, 1, out);
    assert.match(out, /shell:true spawn/);
  });

  it('lenient mode downgrades missing standard files to warnings', () => {
    const root = makeRepo({ 'src/index.mjs': 'export {}\n' });
    const strict = runSuite(root);
    assert.equal(strict.status, 1, strict.out);
    const lenientRun = runSuite(root, ['--lenient']);
    assert.equal(lenientRun.status, 0, lenientRun.out);
    assert.match(lenientRun.out, /missing standard file/);
  });
});
