/**
 * Stamp Taurifier's official raster icon into a generated kit.
 *
 * The toolkit scenes draw layouts/text/backgrounds from the spec
 * (logoOps intentionally empty for Taurifier); this driver
 * composites the official icon master (spec.logoImage, resolved
 * relative to specs/) into the glyph boxes the scenes leave
 * empty, and derives the logo PNG/ICO set + avatars from the
 * master with the toolkit's own engines. Run after generate.mjs:
 *
 *   node stamp-taurifier-logo.mjs [--master <path>]
 *
 * Kit location derives from the spec's brandingDir.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resizePngSquare, buildIcoBuffer } from './src/engines.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// Optional positional spec path/name (defaults to taurifier.json):
//   node stamp-taurifier-logo.mjs [spec.json] [--master <path>]
const specArg = process.argv.find((a) => a.endsWith('.json'));
const specPath = specArg
  ? path.resolve(specArg)
  : path.join(here, 'specs', 'taurifier.json');
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const slug = spec.name;
const masterArgIdx = process.argv.indexOf('--master');
const master = masterArgIdx >= 0
  ? path.resolve(process.argv[masterArgIdx + 1])
  : path.resolve(path.dirname(specPath), spec.logoImage);
if (!fs.existsSync(master)) throw new Error(`official icon master not found: ${master}`);
const kit = path.resolve(here, spec.brandingDir);
const repoRoot = path.resolve(kit, '..', '..');
console.log(`master: ${master}`);
console.log(`kit:    ${kit}`);

const tmp = path.join(here, 'out', 'stamp-tmp');
fs.mkdirSync(tmp, { recursive: true });
function magick(args) { execFileSync('magick', args, { stdio: 'inherit' }); }

async function stampInto(file, box) {
  const { w, h } = box;
  const size = Math.round(box.size);
  const resized = path.join(tmp, `${slug}-icon-${size}.png`);
  if (!fs.existsSync(resized)) {
    magick([master, '-resize', `${size}x${size}`, resized]);
  }
  // Base files stay clean generator output (no raster icon);
  // the stamped final is the sibling `.stamped.png` file.
  const out = file.replace(/\.png$/, '.stamped.png');
  magick([
    file, '(', resized, ')',
    '-gravity', 'NorthWest', '-geometry', `+${Math.round(box.x)}+${Math.round(box.y)}`,
    '-composite', out,
  ]);
  console.log(`stamped ${path.basename(file)} box=${Math.round(box.x)},${Math.round(box.y)} ${size}x${size}`);
}

// Banners: centered layout, logo box 84u at ((w-84u)/2, 40u), u=h/320.
const BANNERS = [
  ['readme-banner-1280x320', 1280, 320],
  ['twitter-x-header-1500x500', 1500, 500],
  ['linkedin-banner-1584x396', 1584, 396],
  ['discord-banner-960x540', 960, 540],
  ['youtube-banner-2560x1440', 2560, 1440],
];
for (const [name, w, h] of BANNERS) {
  const u = h / 320;
  for (const v of ['dark', 'light']) {
    await stampInto(path.join(kit, 'banners', `${name}-${v}.png`), {
      x: (w - 84 * u) / 2, y: 40 * u, size: 84 * u,
    });
  }
}

// Social cards: split-panel layout, logo box 64u at (68u, oy+72u),
// u=w/1280, oy=(h-640u)/2.
const SOCIALS = [
  ['github-social-preview-1280x640', 1280, 640],
  ['og-card-1200x630', 1200, 630],
  ['twitter-card-1200x675', 1200, 675],
];
for (const [name, w, h] of SOCIALS) {
  const u = w / 1280;
  const oy = (h - 640 * u) / 2;
  for (const v of ['dark', 'light']) {
    await stampInto(path.join(kit, 'social', `${name}-${v}.png`), {
      x: 68 * u, y: oy + 72 * u, size: 64 * u,
    });
  }
}

// Avatars: single upscaled copies of the master (no variants).
for (const size of [512, 1024]) {
  const out = path.join(kit, 'social', `avatar-${size}x${size}.png`);
  magick([master, '-resize', `${size}x${size}`, out]);
  for (const v of ['dark', 'light']) {
    fs.rmSync(path.join(kit, 'social', `avatar-${size}x${size}-${v}.png`), { force: true });
  }
  console.log(`avatar ${size} stamped (single variant)`);
}

// Logo set from the master via the toolkit engines.
const logoDir = path.join(kit, 'logo');
const pngDir = path.join(logoDir, 'png');
fs.mkdirSync(pngDir, { recursive: true });
const masterDst = path.join(logoDir, `${slug}-master.png`);
fs.copyFileSync(master, masterDst);
for (const s of [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024]) {
  await resizePngSquare(masterDst, path.join(pngDir, `${slug}-${s}x${s}.png`), s);
}
const ico = buildIcoBuffer([16, 24, 32, 48, 64, 128, 256].map((size) => ({
  size,
  data: fs.readFileSync(path.join(pngDir, `${slug}-${size}x${size}.png`)),
})));
for (const name of [`${slug}.ico`, 'favicon.ico']) {
  fs.writeFileSync(path.join(logoDir, name), ico);
}
// Remove pre-rename -dark-suffixed logo files from earlier kits.
for (const f of fs.readdirSync(logoDir)) {
  if (f === `${slug}-master-dark.png` || f.endsWith('-dark.ico')) {
    fs.rmSync(path.join(logoDir, f), { force: true });
  }
}
for (const f of fs.readdirSync(pngDir)) {
  if (f.endsWith('-dark.png')) fs.rmSync(path.join(pngDir, f), { force: true });
}
console.log('logo set derived from official master');

// Drop-in social preview (dark variant stamped copy).
fs.copyFileSync(
  path.join(kit, 'social', 'github-social-preview-1280x640-dark.stamped.png'),
  path.join(repoRoot, '.github', 'social-preview.png'),
);
console.log('drop-in .github/social-preview.png updated');

// Kit README banner embed points at the stamped final.
{
  const readmePath = path.join(kit, 'README.md');
  let readme = fs.readFileSync(readmePath, 'utf8');
  readme = readme.replace(
    '(banners/readme-banner-1280x320-dark.png)',
    '(banners/readme-banner-1280x320-dark.stamped.png)',
  );
  fs.writeFileSync(readmePath, readme);
  console.log('kit README banner embed -> stamped');
}

// Remove legacy identical-duplicate strays from the earlier
// in-place stamping scheme (`<file>.png.stamped.png`).
for (const dir of ['banners', 'social']) {
  for (const f of fs.readdirSync(path.join(kit, dir))) {
    if (f.endsWith('.png.stamped.png')) {
      fs.rmSync(path.join(kit, dir, f), { force: true });
    }
  }
}
console.log('legacy .png.stamped.png strays removed');

// Mirror the stamped kit + drop-in social preview back into out/<repo>/
// so the preserved recovery copy in helix-test-lab matches the repo.
const stageGithub = path.join(here, 'out', path.basename(repoRoot), '.github');
const stageKit = path.join(stageGithub, 'branding');
fs.mkdirSync(stageGithub, { recursive: true });
fs.rmSync(stageKit, { recursive: true, force: true });
fs.cpSync(kit, stageKit, { recursive: true });
fs.copyFileSync(
  path.join(repoRoot, '.github', 'social-preview.png'),
  path.join(stageGithub, 'social-preview.png'),
);
console.log(`staged recovery copy synced -> ${stageGithub}`);

console.log('DONE');
