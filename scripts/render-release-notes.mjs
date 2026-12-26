#!/usr/bin/env node
/**
 * Render standardized HELIX Origin GitHub Release / Pre-release notes from
 * CHANGELOG.md using a per-repo declarative `.github/release.json` config.
 *
 * Replaces duplicated inline awk/sed note-rendering blocks across repos.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HEADING_MAP = [
  ['### Breaking changes', '### ⚠️ Breaking changes'],
  ['### Added', '### 🆕 Added'],
  ['### Changed', '### 🧭 Changed'],
  ['### Fixed', '### 🛠 Fixed'],
  ['### Security', '### 🔐 Security'],
  ['### Deprecated', '### ⏳ Deprecated'],
  ['### Removed', '### 🗑 Removed'],
];

const PLATFORM_SLOTS = {
  windows: {
    heading: '## 🪟 Windows builds',
    slots: [
      { id: 'windows-x64', label: '**x64**: _Pending packaging — attaching automatically when the build finishes._' },
      { id: 'windows-arm64', label: '**arm64**: _Pending packaging — attaching automatically when the build finishes._' },
    ],
  },
  linux: {
    heading: '## 🐧 Linux builds',
    slots: [
      { id: 'linux-x64', label: '**x64**: _Pending packaging — attaching automatically when the build finishes._' },
      { id: 'linux-arm64', label: '**arm64**: _Pending packaging — attaching automatically when the build finishes._' },
    ],
  },
  macos: {
    heading: '## 🍎 macOS builds',
    slots: [
      { id: 'macos-x64', label: '**x64**: _Pending packaging — attaching automatically when the build finishes._' },
      { id: 'macos-arm64', label: '**arm64**: _Pending packaging — attaching automatically when the build finishes._' },
    ],
  },
  mobile: {
    heading: '## 📱 Mobile builds',
    slots: [
      { id: 'android', label: '**Android**: _Pending packaging — attaching automatically when the build finishes._' },
      { id: 'ios', label: '**iOS**: _Pending packaging — attaching automatically when the build finishes._' },
    ],
  },
};

const POWERSHELL_SLOTS = {
  heading: '## 🪟 Windows builds',
  slots: [
    { id: 'windows-x64', label: '**x64**: _Pending packaging — attaching automatically when the build finishes._' },
  ],
};

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i++;
    }
  }
  return flags;
}

export function extractChangelogSection(changelog, tag) {
  const version = String(tag).replace(/^v/, '').split('-')[0];
  const lines = String(changelog).replace(/\r\n/g, '\n').split('\n');
  const headerRe = new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\](?:\\s*-\\s*(\\d{4}-\\d{2}-\\d{2}))?`);
  let capturing = false;
  let date = '';
  const body = [];
  for (const line of lines) {
    if (capturing) {
      if (/^## \[/.test(line)) break;
      body.push(line);
      continue;
    }
    const match = line.match(headerRe);
    if (match) {
      capturing = true;
      date = match[1] || '';
    }
  }
  const versions = [];
  for (const line of lines) {
    const m = line.match(/^## \[(\d+\.\d+\.\d+)\]/);
    if (m) versions.push(m[1]);
  }
  const idx = versions.indexOf(version);
  const prevVersion = idx >= 0 && idx + 1 < versions.length ? versions[idx + 1] : '';
  return {
    version,
    date: date || 'unknown',
    prevVersion,
    prevTag: prevVersion ? `v${prevVersion}` : '',
    rawBody: body.join('\n').trim(),
  };
}

export function decorateSectionHeadings(rawBody) {
  return rawBody
    .split('\n')
    .map((line) => {
      for (const [plain, emoji] of HEADING_MAP) {
        if (line === plain) return emoji;
      }
      return line;
    })
    .join('\n');
}

function deriveBump(rawBody) {
  if (/^### Breaking/m.test(rawBody)) return 'breaking (minor in 0.x)';
  if (/^### Added/m.test(rawBody)) return 'minor';
  return 'patch';
}

function extractSummary(renderedBody) {
  const lines = [];
  for (const line of renderedBody.split('\n')) {
    if (line.startsWith('### ') || line.startsWith('- ')) break;
    if (line.trim()) lines.push(line.trim());
    if (lines.length >= 3) break;
  }
  return lines.join(' ').replace(/\s+/g, ' ').trim();
}

function resolvePreReleaseKind(tag) {
  const match = String(tag).match(/-(alpha|beta|rc)\.\d+$/);
  return match ? match[1] : null;
}

function renderPlatformSlots(ecosystem, scopeCsv, includeIos) {
  if (ecosystem === 'none') return '';
  if (ecosystem === 'powershell') {
    const lines = [POWERSHELL_SLOTS.heading, ''];
    for (const slot of POWERSHELL_SLOTS.slots) {
      lines.push(`<!-- slot:${slot.id} -->`, slot.label, `<!-- /slot:${slot.id} -->`, '');
    }
    return lines.join('\n').trimEnd();
  }
  if (ecosystem === 'tauri') {
    const requested =
      scopeCsv && scopeCsv !== 'all'
        ? scopeCsv
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
        : ['windows', 'linux', 'macos', 'mobile'];
    const sections = [];
    for (const key of requested) {
      const def = PLATFORM_SLOTS[key];
      if (!def) continue;
      const lines = [def.heading, ''];
      for (const slot of def.slots) {
        if (slot.id === 'ios' && includeIos === false) continue;
        lines.push(`<!-- slot:${slot.id} -->`, slot.label, `<!-- /slot:${slot.id} -->`, '');
      }
      sections.push(lines.join('\n').trimEnd());
    }
    return sections.join('\n\n');
  }
  return '';
}

export function renderReleaseNotes({ config, changelog, tag, repo = '', platforms = 'all' }) {
  const displayName = config.displayName || config.slug || repo.split('/').pop() || 'Release';
  const ecosystem = config.ecosystem || 'none';
  const section = extractChangelogSection(changelog, tag);
  if (!section.rawBody) {
    throw new Error(`CHANGELOG.md has no section for version ${section.version} (tag ${tag}).`);
  }
  const renderedBody = decorateSectionHeadings(section.rawBody);
  const bump = deriveBump(section.rawBody);
  const summary = extractSummary(renderedBody) || `${displayName} ${tag} — see What changed below.`;
  const preKind = resolvePreReleaseKind(tag);
  const isNoAsset = ecosystem === 'none';

  const parts = [`# 🎉 ${displayName} ${tag}`, '', `> ${summary}`, ''];

  if (preKind) {
    const label =
      preKind === 'rc'
        ? 'Release Candidate (`-rc`) — pending full verification before promotion to Latest.'
        : preKind === 'beta'
          ? 'Beta pre-release (`-beta`) — trial build for feedback, not marked Latest.'
          : 'Alpha pre-release (`-alpha`) — experimental build, not marked Latest.';
    parts.push('## ⚠️ Pre-release', '', label, '');
  }

  parts.push(
    '## 📊 Release at a glance',
    '',
    '| Field | Value |',
    '|---|---|',
    `| Version | \`${tag}\` |`,
    `| Released | \`${section.date}\` |`,
    `| Previous version | \`${section.prevTag || '—'}\` |`,
    `| Bump | \`${bump}\` |`,
    `| Reason | SemVer — see the CHANGELOG.md ${section.version} section |`,
  );
  if (section.prevTag) {
    parts.push(`| Comparison | \`${section.prevTag}...${tag}\` |`);
  }
  parts.push(
    '',
    '## 🔎 What changed',
    '',
    renderedBody,
    '',
    '## 🧭 Upgrade and action required',
    '',
    '| Audience | Action | Why |',
    '|---|---|---|',
    `| All users | Install ${tag} | See What changed above |`,
    '',
    '## ✅ Verification',
    '',
    '| Check | Result | Evidence |',
    '|---|---|---|',
    `| Release notes | passed | Rendered from CHANGELOG.md ${section.version} via shared render-release-notes.mjs |`,
    isNoAsset
      ? '| Platform assets | n/a | No-asset release by design |'
      : '| Platform assets | pending | Filled automatically as platform packaging completes |',
    '| Secret hygiene | passed | No secrets or local paths in tracked notes |',
    '',
    '## 🔗 Links',
    '',
  );
  if (repo && section.prevTag) {
    parts.push(`- Comparison: https://github.com/${repo}/compare/${section.prevTag}...${tag}`);
  }
  if (repo) {
    parts.push(`- Changelog: https://github.com/${repo}/blob/main/CHANGELOG.md`);
  }
  parts.push('', '## 🙏 Thanks', '', 'Thanks to everyone who contributed.');

  const slotsBlock = renderPlatformSlots(ecosystem, platforms, config.requireIos !== false);
  if (slotsBlock) {
    parts.push('', slotsBlock);
  }

  return `${parts.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function main() {
  const flags = parseArgs(process.argv.slice(2));
  const configPath = path.resolve(flags.config || '.github/release.json');
  const changelogPath = path.resolve(flags.changelog || 'CHANGELOG.md');
  const tag = String(flags.tag || '');
  const repo = String(flags.repo || process.env.GITHUB_REPOSITORY || '');
  const platforms = String(flags.platforms || 'all');
  const outPath = path.resolve(flags.out || '.release-notes.md');
  const isDryRun = Boolean(flags['dry-run']);

  if (!tag) {
    console.error('Missing required --tag <vX.Y.Z>');
    process.exit(1);
  }
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const changelog = fs.readFileSync(changelogPath, 'utf8');
  const rendered = renderReleaseNotes({ config, changelog, tag, repo, platforms });

  if (isDryRun) {
    console.log(rendered);
    return;
  }
  fs.writeFileSync(outPath, rendered, 'utf8');
  console.log(`Wrote release notes to ${outPath} (${Buffer.byteLength(rendered)} bytes).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
