import fs from 'node:fs';
import path from 'node:path';

const HUB_KNOWN_KEYS = new Set([
  '$schema', 'exclude', 'display_name', 'category', 'fallback_description', 'featured',
  'docs_title', 'docs_url', 'host', 'path', 'icon', 'icon_light', 'preview_image',
  'preview_image_light', 'platforms', 'topics', 'abbreviation',
]);

const HUB_CANONICAL_CATEGORIES = new Set([
  'Apps', 'Windows Tools', 'Developer Tools', 'Organization',
]);

/**
 * Validate .github/hub.json schema alignment, portal identity coherence, and
 * in-app branding icon parity.
 */
export function checkHub(ctx) {
  const { root, exists, readText, fail, warn } = ctx;
  let hubCfg = null;

  if (exists('.github/hub.json')) {
    try {
      hubCfg = JSON.parse(readText('.github/hub.json'));
      ctx.hubCfg = hubCfg;
    } catch (err) {
      fail('hub', `.github/hub.json: invalid JSON: ${err.message.split('\n')[0]}`);
    }
    if (hubCfg && typeof hubCfg === 'object') {
      for (const key of Object.keys(hubCfg)) {
        if (!HUB_KNOWN_KEYS.has(key)) warn('hub', `.github/hub.json: unknown key "${key}"`);
      }
      if (hubCfg.exclude !== undefined && typeof hubCfg.exclude !== 'boolean') {
        fail('hub', '.github/hub.json: "exclude" must be a boolean');
      }
      if (hubCfg.featured !== undefined && typeof hubCfg.featured !== 'boolean') {
        fail('hub', '.github/hub.json: "featured" must be a boolean');
      }
      if (typeof hubCfg.category !== 'string' || !hubCfg.category.trim()) {
        fail(
          'hub',
          '.github/hub.json: "category" is required and must be a non-empty string (even when exclude=true; exclude hides from the portal catalog only, never health monitoring)'
        );
      } else if (!HUB_CANONICAL_CATEGORIES.has(hubCfg.category)) {
        warn(
          'hub',
          `.github/hub.json: non-standard "category" "${hubCfg.category}" (known values: ${[...HUB_CANONICAL_CATEGORIES].join(', ')})`
        );
      }
      if (hubCfg.docs_url !== undefined && (typeof hubCfg.docs_url !== 'string' || !/^https?:\/\//i.test(hubCfg.docs_url))) {
        fail('hub', '.github/hub.json: "docs_url" must be a valid HTTP(S) URI string');
      }
      if (hubCfg.host !== undefined && (typeof hubCfg.host !== 'string' || !/^(?:[a-z0-9-]+\.)*helix-origin\.club$/i.test(hubCfg.host))) {
        fail('hub', '.github/hub.json: "host" must be a string ending in "helix-origin.club"');
      }
      if (hubCfg.path !== undefined && (typeof hubCfg.path !== 'string' || !hubCfg.path.startsWith('/'))) {
        fail('hub', '.github/hub.json: "path" must be a string starting with "/"');
      }
      if (hubCfg.platforms !== undefined && (!Array.isArray(hubCfg.platforms) || hubCfg.platforms.some((p) => typeof p !== 'string'))) {
        fail('hub', '.github/hub.json: "platforms" must be an array of strings');
      }
      if (hubCfg.topics !== undefined) {
        if (!Array.isArray(hubCfg.topics) || hubCfg.topics.some((t) => typeof t !== 'string')) {
          fail('hub', '.github/hub.json: "topics" must be an array of strings');
        } else {
          for (const t of hubCfg.topics) {
            if (/^helix-cat-/i.test(t)) {
              fail('hub', `.github/hub.json: retired category topic "${t}" in topics — use top-level "category" instead (helix-cat-* topics are retired)`);
            }
          }
        }
      }
      for (const key of ['icon', 'icon_light', 'preview_image', 'preview_image_light']) {
        const v = hubCfg[key];
        if (typeof v !== 'string' || !v.trim() || v.startsWith('/') || /^https?:/i.test(v)) continue;
        if (!exists(v.replace(/^\.\//, ''))) {
          fail('hub', `.github/hub.json: ${key} source not found in repo: ${v}`);
        }
      }
    }
  }

  if (hubCfg?.display_name && !hubCfg?.exclude && exists('portal/_config.yml')) {
    const cfgText = readText('portal/_config.yml');
    for (const key of ['title', 'book_title', 'brand_label']) {
      const m = cfgText.match(new RegExp(`^\\s*${key}:\\s*"?([^"\\n]+)"?\\s*$`, 'm'));
      if (m && !m[1].includes(hubCfg.display_name)) {
        fail(
          'hub',
          `portal/_config.yml ${key} ${JSON.stringify(m[1].trim())} does not contain display_name ${JSON.stringify(hubCfg.display_name)} (slug-as-display violation)`
        );
      }
    }
  }

  const sameBytes = (a, b) =>
    fs.readFileSync(path.join(root, a)).equals(fs.readFileSync(path.join(root, b)));
  const driftPairs = [];
  const iconSrc = typeof hubCfg?.icon === 'string' ? hubCfg.icon.replace(/^\.\//, '') : '';
  if (iconSrc && exists(iconSrc) && exists('src/renderer/assets/app-icon.png')) {
    driftPairs.push(['src/renderer/assets/app-icon.png', iconSrc]);
  }
  for (const name of [
    'favicon-16x16.png',
    'favicon-32x32.png',
    'apple-touch-icon.png',
    'android-chrome-192x192.png',
    'android-chrome-512x512.png',
    'maskable-icon-512x512.png',
  ]) {
    const copy = `src/renderer/public/${name}`;
    const source = `.github/branding/icons/web/${name}`;
    if (exists(copy) && exists(source)) driftPairs.push([copy, source]);
  }
  for (const [copy, source] of driftPairs) {
    if (!sameBytes(copy, source)) {
      fail('hub', `${copy} does not match branding source ${source} (stale in-app icon — re-copy from the kit)`);
    }
  }
}
