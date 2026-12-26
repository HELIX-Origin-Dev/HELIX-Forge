import assert from 'node:assert/strict';
import test from 'node:test';
import { renderReleaseNotes } from '../../scripts/render-release-notes.mjs';

const SAMPLE_CHANGELOG = `# Changelog

## [0.2.0] - 2026-12-25

Release summary line.

### Added
- Shared renderer support.

### Fixed
- Eliminated duplicate workflow scripts.

## [0.1.0] - 2026-12-20

### Added
- Initial release.
`;

test('renders no-asset stable notes with comparison link and no slots', () => {
  const out = renderReleaseNotes({
    config: { displayName: 'Taurifier Crates', slug: 'taurifier-crates', ecosystem: 'none' },
    changelog: SAMPLE_CHANGELOG,
    tag: 'v0.2.0',
    repo: 'HELIX-Origin-Dev/Taurifier-Crates',
  });
  assert.match(out, /^# 🎉 Taurifier Crates v0\.2\.0/m);
  assert.match(out, /> Release summary line\./);
  assert.match(out, /### 🆕 Added/);
  assert.match(out, /### 🛠 Fixed/);
  assert.match(out, /`v0\.1\.0\.\.\.v0\.2\.0`/);
  assert.match(out, /No-asset release by design/);
  assert.doesNotMatch(out, /<!-- slot:/);
  assert.doesNotMatch(out, /## ⚠️ Pre-release/);
});

test('renders PowerShell -rc.N pre-release notes with windows-x64 slot', () => {
  const out = renderReleaseNotes({
    config: { displayName: 'HELIX TUI', slug: 'helix-tui', ecosystem: 'powershell' },
    changelog: SAMPLE_CHANGELOG,
    tag: 'v0.2.0-rc.1',
    repo: 'HELIX-Origin-Dev/HELIX-TUI',
  });
  assert.match(out, /## ⚠️ Pre-release/);
  assert.match(out, /Release Candidate/);
  assert.match(out, /<!-- slot:windows-x64 -->/);
  assert.doesNotMatch(out, /<!-- slot:linux-x64 -->/);
});

test('renders scoped Tauri platform slots and honors requireIos=false', () => {
  const out = renderReleaseNotes({
    config: { displayName: 'Demo App', slug: 'demo-app', ecosystem: 'tauri', requireIos: false },
    changelog: SAMPLE_CHANGELOG,
    tag: 'v0.2.0',
    repo: 'HELIX-Origin-Dev/Demo-App',
    platforms: 'windows,mobile',
  });
  assert.match(out, /<!-- slot:windows-x64 -->/);
  assert.match(out, /<!-- slot:android -->/);
  assert.doesNotMatch(out, /<!-- slot:ios -->/);
  assert.doesNotMatch(out, /<!-- slot:macos-arm64 -->/);
});
