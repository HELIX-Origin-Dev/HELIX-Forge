#!/usr/bin/env node
/**
 * Bundle Site-Content (Markdown pages, client scripts, and modular ITCSS CSS)
 * and upload it to Cloudflare KV under `site_content:v1` so Edge Services
 * Workers serve live updates without redeploying Worker code.
 *
 * Flags:
 *   --source <dir>   Path to Site-Content checkout (default: cwd)
 *   --dry-run        Build and validate the JSON payload without uploading.
 *   --out <file>     Optional path to write the generated bundle JSON.
 */
import fs from 'node:fs';
import path from 'node:path';

const KV_KEY = 'site_content:v1';

function parseArgs(argv) {
  let sourceDir = process.cwd();
  let dryRun = false;
  let outFile = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--source' && argv[i + 1]) sourceDir = path.resolve(argv[++i]);
    else if (arg === '--out' && argv[i + 1]) outFile = path.resolve(argv[++i]);
  }
  return { sourceDir, dryRun, outFile };
}

function walkFiles(dir, extension) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkFiles(full, extension));
    else if (entry.isFile() && entry.name.endsWith(extension)) results.push(full);
  }
  return results.sort();
}

function readOptionalText(filePath) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n') : '';
}

function parseOrder(rawMarkdown) {
  const match = rawMarkdown.match(/^order:\s*(\d+)\s*$/m);
  return match ? Number(match[1]) : 999;
}

function buildBundle(sourceDir) {
  const contentDir = path.join(sourceDir, 'content');
  const docsDir = path.join(contentDir, 'docs');
  const scriptsDir = path.join(sourceDir, 'scripts');
  const stylesDir = path.join(sourceDir, 'styles');

  const docs = walkFiles(docsDir, '.md')
    .map((filePath) => {
      const source = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
      return {
        file: path.relative(contentDir, filePath).replaceAll('\\', '/'),
        order: parseOrder(source),
        source,
      };
    })
    .sort((a, b) => a.order - b.order || a.file.localeCompare(b.file))
    .map(({ file, source }) => ({ file, source }));

  const hub = readOptionalText(path.join(contentDir, 'hub/index.md'));
  const store = readOptionalText(path.join(contentDir, 'store/index.md'));
  const miruYomi = readOptionalText(path.join(contentDir, 'apps/miru-yomi/index.md'));

  const scripts = {};
  for (const filePath of walkFiles(scriptsDir, '.js')) {
    scripts[path.basename(filePath, '.js')] = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  }

  const styles = {
    settings: readOptionalText(path.join(stylesDir, '00-settings.css')),
    generic: readOptionalText(path.join(stylesDir, '01-generic.css')),
    elements: readOptionalText(path.join(stylesDir, '02-elements.css')),
    objects: readOptionalText(path.join(stylesDir, '03-objects.css')),
    utilities: readOptionalText(path.join(stylesDir, '05-utilities.css')),
    components: {
      docs: readOptionalText(path.join(stylesDir, '04-components/docs.css')),
      hub: readOptionalText(path.join(stylesDir, '04-components/hub.css')),
      store: readOptionalText(path.join(stylesDir, '04-components/store.css')),
      miruYomi: readOptionalText(path.join(stylesDir, '04-components/miru-yomi.css')),
    },
  };

  if (!docs.length || !hub || !store) {
    throw new Error(
      `Incomplete Site-Content bundle: docs=${docs.length}, hub=${hub.length}B, store=${store.length}B`,
    );
  }

  return {
    version: process.env.CONTENT_VERSION || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    docs,
    hub,
    store,
    miruYomi,
    scripts,
    styles,
  };
}

async function uploadToKv(payload) {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const namespaceId = (process.env.UPTIME_KV_NAMESPACE_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !namespaceId || !apiToken) {
    throw new Error(
      'CLOUDFLARE_ACCOUNT_ID, UPTIME_KV_NAMESPACE_ID, and CLOUDFLARE_API_TOKEN are required.',
    );
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces/${encodeURIComponent(namespaceId)}/values/${encodeURIComponent(KV_KEY)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${apiToken}`,
      'content-type': 'application/json',
    },
    body: payload,
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Cloudflare KV PUT failed (HTTP ${res.status}): ${detail.slice(0, 400)}`);
  }
}

async function main() {
  const { sourceDir, dryRun, outFile } = parseArgs(process.argv.slice(2));
  const bundle = buildBundle(sourceDir);
  const payload = JSON.stringify(bundle);
  const bytes = Buffer.byteLength(payload, 'utf8');

  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, payload, 'utf8');
  }

  console.log(
    `Prepared ${KV_KEY}: docs=${bundle.docs.length}, scripts=${Object.keys(bundle.scripts).length}, bytes=${bytes}`,
  );

  if (dryRun) {
    console.log('[dry-run] Skipping Cloudflare KV upload.');
    return;
  }

  await uploadToKv(payload);
  console.log(`Uploaded ${KV_KEY} to Cloudflare KV (${bytes} bytes).`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
