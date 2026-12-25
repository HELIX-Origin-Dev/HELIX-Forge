#!/usr/bin/env node
/**
 * HELIX Origin complete branding kit generator.
 *
 * Usage:
 *   node generate.mjs <repoName|repoDir> [--engine auto|magick|wasm|gdi] [--spec path]
 *       [--only logo,banners,social,avatars,dmg,icons,dropins,readme]
 *       [--variant dark|light|both]
 *
 * Targeted generation: --only restricts the run to the named sections
 * (default: all). Dependencies are auto-included with a log note
 * (dropins needs logo+social; icons needs the dark logo), so a targeted
 * run never crashes on a missing intermediate. --variant restricts the
 * per-variant asset loop (default: both). The spec opt-ins still govern:
 * dmg requires spec.dmg. App icon bundles are not generated here — Tauri owns those.
 *
 * Brand specs live with the toolkit — `specs/<repoName>.json` next to this
 * script — never inside the target repo, so the toolkit stays a single
 * portable tool for every project. A bare name resolves the repo as
 * `<org>/repos/<repoName>` relative to this file (org root = two levels
 * up); an existing directory path is used directly. `--spec` overrides
 * the spec location explicitly. Each spec also declares `brandingDir`
 * (the repo's `.github/branding` folder, relative to this toolkit); the
 * generator derives the target repo from it and refuses any CLI target
 * that resolves elsewhere, so kits cannot land in the wrong repo.
 *
 * Writes the **complete** kit into the toolkit's own staging area
 * (`out/<repoName>/.github/branding/`); only on successful completion is
 * the finished kit copied into the repo's branding folder — a failed or
 * interrupted run never touches external repos. `--no-copy` stops after
 * staging. Kit contents:
 *
 *   - logos in dark only; banners/social cards/avatars/dmg backgrounds in both variants (-dark/-light)
 *   - canonical drop-ins (.github/social-preview.png, logo/favicon.ico)
 *   - app icon bundles are NOT generated: Tauri's icon tooling (`tauri icon`) owns platform app icons
 *
 * Engine policy: an installed ImageMagick first, then @imagemagick/magick-wasm,
 * then System.Drawing (final fallback). No system paths are hardcoded —
 * everything derives from this file's location, the repo argument, or PATH.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  VARIANTS, bannerScene, socialScene, avatarScene, dmgScene,
  logoAt, paletteOf,
} from './src/scene.mjs';
import { sceneToSvg } from './src/render-svg.mjs';
import { rasterize, resizePngSquare, buildIcoBuffer } from './src/engines.mjs';

const log = (msg) => process.stdout.write(`[branding] ${msg}\n`);

const PNG_SIZES = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256, 512];

const BANNERS = [
  { file: 'readme-banner-1280x320', width: 1280, height: 320 },
  { file: 'twitter-x-header-1500x500', width: 1500, height: 500 },
  { file: 'linkedin-banner-1584x396', width: 1584, height: 396 },
  { file: 'discord-banner-960x540', width: 960, height: 540 },
  { file: 'youtube-banner-2560x1440', width: 2560, height: 1440 },
];

const SOCIALS = [
  { file: 'github-social-preview-1280x640', width: 1280, height: 640 },
  { file: 'og-card-1200x630', width: 1200, height: 630 },
  { file: 'twitter-card-1200x675', width: 1200, height: 675 },
];

// macOS .iconset slots: [pixel size, file name]
const MACOS_ICONSET = [
  [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'],
  [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
  [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'],
  [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
  [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
];

// iOS AppIcon.appiconset slots: [file name, pixel size]
const IOS_SLOTS = [
  ['Icon-App-20x20@1x.png', 20], ['Icon-App-20x20@2x.png', 40], ['Icon-App-20x20@3x.png', 60],
  ['Icon-App-29x29@1x.png', 29], ['Icon-App-29x29@2x.png', 58], ['Icon-App-29x29@3x.png', 87],
  ['Icon-App-40x40@1x.png', 40], ['Icon-App-40x40@2x.png', 80], ['Icon-App-40x40@3x.png', 120],
  ['Icon-App-60x60@2x.png', 120], ['Icon-App-60x60@3x.png', 180],
  ['Icon-App-1024x1024@1x.png', 1024],
];

// Android densities: legacy launcher 48dp, adaptive canvas 108dp.
const ANDROID_LEGACY = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const ANDROID_ADAPTIVE = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };

function parseArgs(argv) {
  const args = [...argv];
  const noCopyIdx = args.indexOf('--no-copy');
  const noCopy = noCopyIdx !== -1;
  if (noCopy) args.splice(noCopyIdx, 1);
  const take = (flag) => {
    const i = args.indexOf(flag);
    return i === -1 ? null : args.splice(i, 2)[1];
  };
  const engine = take('--engine') ?? 'auto';
  const specOverride = take('--spec');
  const onlyRaw = take('--only');
  const variantRaw = take('--variant') ?? 'both';
  const target = args[0] ?? null;
  if (!target) {
    process.stderr.write('usage: node generate.mjs <repoName|repoDir> [--engine auto|magick|wasm|gdi] [--spec path] [--only section,...] [--variant dark|light|both]\n');
    process.exit(2);
  }

  const ALL_SECTIONS = ['logo', 'banners', 'social', 'avatars', 'dmg', 'dropins', 'readme'];
  const SECTION_ALIASES = { logos: 'logo', banner: 'banners', socials: 'social', avatar: 'avatars' };
  let sections;
  if (onlyRaw) {
    sections = new Set();
    for (const part of onlyRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
      const name = SECTION_ALIASES[part] ?? part;
      if (!ALL_SECTIONS.includes(name)) {
        process.stderr.write(`[branding] ERROR: unknown --only section "${part}" (valid: ${ALL_SECTIONS.join(', ')})\n`);
        process.exit(2);
      }
      sections.add(name);
      if (part === 'socials') sections.add('avatars');
    }
  } else {
    sections = new Set(ALL_SECTIONS);
  }
  if (!['dark', 'light', 'both'].includes(variantRaw)) {
    process.stderr.write(`[branding] ERROR: --variant must be dark, light, or both (got "${variantRaw}")\n`);
    process.exit(2);
  }
  const variants = variantRaw === 'both' ? [...VARIANTS] : [variantRaw];

  // Dependency resolution: targeted sections pull in what they consume.
  const need = (section, why) => {
    if (!sections.has(section)) {
      sections.add(section);
      process.stdout.write(`[branding] note: --only auto-includes "${section}" (${why})\n`);
    }
  };
  if (sections.has('dropins')) {
    need('logo', 'drop-ins copy the dark favicon.ico');
    need('social', 'drop-ins copy the dark GitHub social preview');
  }
  if (sections.has('dropins') && !variants.includes('dark')) {
    variants.push('dark');
    process.stdout.write('[branding] note: --variant auto-includes "dark" (drop-ins are dark-canonical)\n');
  }
  const toolkitDir = path.dirname(fileURLToPath(import.meta.url));
  // Abbreviation fetch: a bare target matching a spec's `abbreviation`
  // (case-insensitive) resolves that spec, so projects can be fetched by
  // shorthand (e.g. DDCM, LZL, R34VP) instead of full name or slug.
  const defaultSpecPath = path.join(toolkitDir, 'specs', `${path.basename(target)}.json`);
  let specByAbbreviation = false;
  let specPath = specOverride ? path.resolve(specOverride) : defaultSpecPath;
  if (!specOverride && !fs.existsSync(defaultSpecPath)) {
    const specsDir = path.join(toolkitDir, 'specs');
    if (fs.existsSync(specsDir)) {
      const wanted = path.basename(target).toLowerCase();
      for (const f of fs.readdirSync(specsDir).filter((f) => f.endsWith('.json'))) {
        try {
          const s = JSON.parse(fs.readFileSync(path.join(specsDir, f), 'utf8'));
          if (s.abbreviation && s.abbreviation.toLowerCase() === wanted) {
            specPath = path.join(specsDir, f);
            specByAbbreviation = true;
            break;
          }
        } catch { /* skip unreadable spec */ }
      }
    }
  }
  return { target, toolkitDir, specPath, engine, noCopy, sections, variants, specByAbbreviation };
}

function loadSpec(specPath) {
  if (!fs.existsSync(specPath)) {
    throw new Error(`missing brand spec: ${specPath} (specs live in the toolkit's specs/ folder, or pass --spec)`);
  }
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  for (const key of ['name', 'tagline', 'footer', 'logoOps']) {
    if (!spec[key]) throw new Error(`brand spec: "${key}" is required`);
  }
  if (!spec.logoOps.dark) throw new Error('brand spec: logoOps.dark is required');
  return spec;
}

const mkdirp = (p) => fs.mkdirSync(p, { recursive: true });
const copy = (src, dst) => {
  mkdirp(path.dirname(dst));
  fs.copyFileSync(src, dst);
};

async function main() {
  const { target, toolkitDir, specPath, engine, noCopy, sections, variants, specByAbbreviation } = parseArgs(process.argv.slice(2));
  const spec = loadSpec(specPath);

  // brandingDir guard: each spec declares its repo's branding folder as a
  // path relative to this toolkit. The repo derives from it, and the CLI
  // target must resolve to that same repo — otherwise we refuse to run,
  // so a kit can never be generated into the wrong project.
  const specBrandingDir = spec.brandingDir ? path.resolve(toolkitDir, spec.brandingDir) : null;
  const derivedRepoDir = specBrandingDir ? path.resolve(specBrandingDir, '..', '..') : null;
  const targetIsPath = fs.existsSync(target) && fs.statSync(target).isDirectory();
  const targetRepoDir = targetIsPath
    ? path.resolve(target)
    : [
        path.resolve(toolkitDir, '..', '..', 'repos', target),
        // Hub-copy layout: portal/scripts/branding inside the hub repo,
        // which itself lives under the org repos/ tree (4 levels up).
        path.resolve(toolkitDir, '..', '..', '..', '..', '..', 'repos', target),
      ].find((p) => fs.existsSync(p)) ?? path.resolve(toolkitDir, '..', '..', 'repos', target);
  let repoDir;
  if (derivedRepoDir) {
    if (specByAbbreviation) {
      log(`note: target "${target}" resolved by abbreviation via spec "${spec.name}"`);
    } else if (path.resolve(targetRepoDir) !== path.resolve(derivedRepoDir)) {
      throw new Error(
        `brandingDir mismatch: spec "${spec.name}" targets ${derivedRepoDir} but the argument resolved to ${targetRepoDir} — refusing to generate into the wrong repo`
      );
    }
    repoDir = derivedRepoDir;
  } else {
    repoDir = targetRepoDir;
    log(`note: spec "${spec.name}" has no brandingDir — deriving repo from the argument`);
  }
  if (!fs.existsSync(repoDir)) throw new Error(`repo not found: ${repoDir}`);
  const repoName = path.basename(repoDir);
  if (spec.name !== repoName) {
    log(`note: spec name "${spec.name}" != repo folder "${repoName}"`);
  }
  const finalKit = specBrandingDir ?? path.join(repoDir, '.github', 'branding');
  // Stage everything inside the toolkit first; the repo is only touched
  // by the copy at the end, after a fully successful generation.
  const stageRoot = path.join(toolkitDir, 'out', repoName);
  fs.rmSync(stageRoot, { recursive: true, force: true });
  const kit = path.join(stageRoot, '.github', 'branding');
  const logoDir = path.join(kit, 'logo');
  const pngDir = path.join(logoDir, 'png');
  const bannerDir = path.join(kit, 'banners');
  const socialDir = path.join(kit, 'social');
  const dmgDir = path.join(kit, 'dmg');
  for (const d of [pngDir, bannerDir, socialDir, dmgDir]) mkdirp(d);
  // Kit images are tracked in Git LFS (the kit folder itself is
  // never gitignored; the staged kit under out/ is tracked in
  // this repo as the recovery copy).
  fs.writeFileSync(path.join(kit, '.gitattributes'), [
    '*.png filter=lfs diff=lfs merge=lfs -text',
    '*.jpg filter=lfs diff=lfs merge=lfs -text',
    '*.jpeg filter=lfs diff=lfs merge=lfs -text',
    '*.ico filter=lfs diff=lfs merge=lfs -text',
    '*.webp filter=lfs diff=lfs merge=lfs -text',
    '',
  ].join('\n'));


  log(`targeted sections: ${[...sections].join(', ')} | variants: ${variants.join(', ')}`);

  // ── 1. assets: dark-only logos; per-variant banners/socials ───────────
  // Logos and icons are dark-only (canonical). Dark/light variants
  // exist only for banners, social images, avatars and DMG art,
  // which portals select by theme.
  if (sections.has('logo')) {
    if (!variants.includes('dark')) {
      log('note: --variant light requested; logos are dark-only, generating the dark logo set');
    }
    const suffix = ''; // single-variant logos carry no -dark suffix
    fs.writeFileSync(
      path.join(logoDir, `${spec.name}-logo${suffix}.svg`),
      sceneToSvg({ w: 512, h: 512, ops: logoAt(512, 0, 0, spec.logoOps.dark) })
    );
    const master = path.join(logoDir, `${spec.name}-master${suffix}.png`);
    await rasterize(avatarScene(1024, spec, 'dark'), master, engine);
    for (const size of PNG_SIZES) {
      await resizePngSquare(master, path.join(pngDir, `${spec.name}-${size}x${size}${suffix}.png`), size, engine);
    }
    const frames = ICO_SIZES.map((size) => ({
      size,
      data: fs.readFileSync(path.join(pngDir, `${spec.name}-${size}x${size}${suffix}.png`)),
    }));
    const ico = buildIcoBuffer(frames);
    fs.writeFileSync(path.join(logoDir, `${spec.name}${suffix}.ico`), ico);
    fs.writeFileSync(path.join(logoDir, `favicon${suffix}.ico`), ico);
  }

  // Avatars are single upscaled copies of the master logo —
  // they never get dark/light variants.
  if (sections.has('avatars')) for (const size of [512, 1024]) {
    await rasterize(avatarScene(size, spec, 'dark'), path.join(socialDir, `avatar-${size}x${size}.png`), engine);
  }

  for (const variant of variants) {
    const suffix = `-${variant}`;
    log(`── ${variant} variant ──`);

    if (sections.has('banners')) for (const t of BANNERS) {
      await rasterize(bannerScene(t.width, t.height, spec, variant), path.join(bannerDir, `${t.file}${suffix}.png`), engine);
    }
    if (sections.has('social')) for (const t of SOCIALS) {
      await rasterize(socialScene(t.width, t.height, spec, variant), path.join(socialDir, `${t.file}${suffix}.png`), engine);
    }

    if (sections.has('dmg') && spec.dmg === true) {
      await rasterize(dmgScene(540, 380, spec, variant), path.join(dmgDir, `dmg-background${suffix}.png`), engine);
    } else if (sections.has('dmg') && spec.dmg !== true) {
      log(`⊘ ${variant} dmg skipped (spec.dmg not true)`);
    }
  }
  log('✓ logo (dark) / banner / social / dmg variants');

  // ── 2. canonical dark drop-ins ─────────────────────────────────────────
  if (sections.has('dropins')) {
    copy(path.join(socialDir, 'github-social-preview-1280x640-dark.png'), path.join(stageRoot, '.github', 'social-preview.png'));
    log('✓ drop-ins (.github/social-preview.png, logo/favicon.ico)');
  } else {
    log('⊘ drop-ins skipped (not in --only sections)');
  }


  // ── 4. generated kit README ────────────────────────────────────────────
  if (sections.has('readme')) {
    fs.writeFileSync(path.join(kit, 'README.md'), kitReadme(spec));
    if (!sections.has('banners')) log('note: kit README references banners/ assets that were not generated in this targeted run');
  } else {
    log('⊘ kit README skipped (not in --only sections)');
  }

  // ── 5. copy the finished kit into the repo (only now do we touch it) ──
  if (noCopy) {
    log(`staged only (--no-copy) → ${stageRoot}`);
  } else {
    mkdirp(path.dirname(finalKit));
    fs.cpSync(kit, finalKit, { recursive: true });
    const stagedSocial = path.join(stageRoot, '.github', 'social-preview.png');
    if (fs.existsSync(stagedSocial)) {
      fs.copyFileSync(stagedSocial, path.join(path.dirname(finalKit), 'social-preview.png'));
    } else {
      log('note: no drop-in social preview generated in this targeted run — existing repo social-preview.png untouched');
    }
    log(`copied → ${finalKit}`);
    // The staged kit under out/<repo>/ is tracked in this repo
    // (LFS images) as the recovery backup — out/ is not ignored.
  }
  log(`done → staging ${stageRoot}`);
}

function kitReadme(spec) {
  const paletteTable = (variant, rows) => {
    const p = paletteOf(spec, variant);
    const body = rows
      .map(([name, key, role]) => `| ${name} | \`${p[key]}\` | ${role} |`)
      .join('\n');
    return `### ${variant} variant\n\n| Name | Hex | Role |\n| --- | --- | --- |\n${body}`;
  };
  const paletteGuide = [
    paletteTable('dark', [
      ['Deep Space', 'tileTo', 'Dark tile background & badge label color'],
      ['Elevated Card', 'tileFrom', 'Tile gradient start & card surface'],
      ['Backdrop Start', 'bgFrom', 'Banner/card backdrop gradient start'],
      ['Backdrop End', 'bgTo', 'Banner/card backdrop gradient end'],
      ['Helix Sky', 'accent', 'Primary accent'],
      ['Helix Indigo', 'accent2', 'Secondary accent'],
      ['Helix Crimson', 'accent3', 'Flagship accent & footer'],
      ['Passing Mint', 'mint', 'Feature strip & passing indicators'],
      ['Light Ink', 'text', 'Headings & primary text'],
      ['Muted Slate', 'muted', 'Secondary text'],
    ]),
    paletteTable('light', [
      ['Paper', 'bgFrom', 'Light backdrop gradient start'],
      ['Mist', 'bgTo', 'Light backdrop gradient end'],
      ['White Tile', 'tileFrom', 'Tile gradient start'],
      ['Fog', 'tileTo', 'Tile gradient end'],
      ['Helix Sky', 'accent', 'Primary accent'],
      ['Helix Indigo', 'accent2', 'Secondary accent'],
      ['Crimson Deep', 'accent3', 'Flagship accent (deepened for light surfaces)'],
      ['Mint Deep', 'mint', 'Feature strip (deepened for light surfaces)'],
      ['Ink', 'text', 'Headings & primary text'],
      ['Slate', 'muted', 'Secondary text'],
    ]),
  ].join('\n\n');

  return `# ${spec.name} — Brand Kit

Official branding assets for **${spec.name}** by **HELIX Origin**.

![${spec.name} Banner](banners/readme-banner-1280x320-dark.png)

Banners, social images and DMG backgrounds ship in **two variants** — \`-dark\` and \`-light\` —
for dark and light surfaces (the project portals select by theme). Logos and icons are
**dark only**. The drop-in files
\`.github/social-preview.png\` and \`logo/favicon.ico\` are the dark variant.

Social cards are **brand-only** (mark + feature panel) — no UI screenshots,
version numbers, or account claims, so they never go stale.

## Color Palette

${paletteGuide}

## Asset Inventory

### 1. Logos & Icons (\`logo/\`)

| File | Format / Sizes | Best Used For |
| --- | --- | --- |
| \`logo/${spec.name}-logo.svg\` | Scalable SVG (\`512x512\` viewBox) | Docs favicons, web headers, embeds |
| \`logo/${spec.name}-master.png\` | Lossless PNG (\`1024x1024\`) | Print, high-DPI press assets |
| \`logo/${spec.name}.ico\`, \`logo/favicon.ico\` | Multi-frame ICO (\`16\`–\`256\` px) | Windows shortcuts, browser favicons |
| \`logo/png/${spec.name}-{N}x{N}.png\` | \`16\`, \`24\`, \`32\`, \`48\`, \`64\`, \`128\`, \`180\`, \`192\`, \`256\`, \`512\`, \`1024\` px | App icons, Apple touch icon, web manifests |

### 2. Platform Banners (\`banners/\`)

| File (each in \`-dark\` / \`-light\`) | Dimensions | Aspect | Platform |
| --- | --- | --- | --- |
| \`readme-banner-1280x320\` | \`1280 x 320\` | \`4:1\` | GitHub README hero header |
| \`twitter-x-header-1500x500\` | \`1500 x 500\` | \`3:1\` | X / Twitter header |
| \`linkedin-banner-1584x396\` | \`1584 x 396\` | \`4:1\` | LinkedIn cover banner |
| \`discord-banner-960x540\` | \`960 x 540\` | \`16:9\` | Discord community banner |
| \`youtube-banner-2560x1440\` | \`2560 x 1440\` | \`16:9\` | YouTube channel / showcase art |

### 3. Social Previews & Avatars (\`social/\`)

| File (each in \`-dark\` / \`-light\`) | Dimensions | Aspect | Platform |
| --- | --- | --- | --- |
| \`github-social-preview-1280x640\` | \`1280 x 640\` | \`2:1\` | GitHub repository social preview *(dark copy also at \`.github/social-preview.png\`)* |
| \`og-card-1200x630\` | \`1200 x 630\` | \`1.91:1\` | OpenGraph (\`og:image\`), Discord embeds, LinkedIn |
| \`twitter-card-1200x675\` | \`1200 x 675\` | \`16:9\` | X / Twitter \`summary_large_image\` share card |
| \`avatar-512x512\` & \`avatar-1024x1024\` (single variant) | \`512 x 512\`, \`1024 x 1024\` | \`1:1\` | Circular-safe social & press avatars (upscaled master copies) |

### 4. Installer Art (\`dmg/\`)

| File (each in \`-dark\` / \`-light\`) | Dimensions | Wire into |
| --- | --- | --- |
| \`dmg-background-{dark,light}.png\` | \`540 x 380\` | macOS DMG Finder window background (packager copies to the installer assets) |
`;
}

main().catch((err) => {
  process.stderr.write(`[branding] ERROR: ${err?.message ?? err}\n`);
  process.exit(1);
});
