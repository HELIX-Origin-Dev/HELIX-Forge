import fs from 'node:fs';
import path from 'node:path';
import { TEXT_EXT } from '../helpers/repo.mjs';

const SECRET_PATTERNS = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['openai-style-key', /\bsk-[A-Za-z0-9]{20,}\b/],
  [
    'assigned-secret',
    /(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["']([^"'\n]{8,})["']/i,
  ],
];

/**
 * Scan non-ignored repository files for leaked secrets and tracked credential filenames.
 */
export function checkSecrets(ctx) {
  const { root, walk, gitIgnoredSet, fail } = ctx;
  const ignored = gitIgnoredSet();

  for (const rel of walk(root)) {
    const base = path.basename(rel);
    if (base === '.env' || /\.(pem|key|p12|pfx)$/i.test(base) || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(base)) {
      if (!ignored.has(rel)) {
        fail('secrets', `${rel}: credential file must not live in the repo (use .env.example + OS keychain/secure storage)`);
      }
    }

    if (rel === '.env.example' || rel.includes('fixtures/') || rel.endsWith('.lock')) continue;
    if (ignored.has(rel)) continue;
    if (!TEXT_EXT.test(rel) && !base.startsWith('.env')) continue;

    const abs = path.join(root, rel);
    let text;
    try {
      if (fs.statSync(abs).size > 1_000_000) continue;
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }

    const lines = text.split('\n');
    lines.forEach((line, index) => {
      const lowered = line.toLowerCase();
      const isExample =
        lowered.includes('example') ||
        line.includes('${{') ||
        line.includes('process.env') ||
        line.includes('secrets.');
      for (const [name, pattern] of SECRET_PATTERNS) {
        const match = pattern.exec(line);
        if (!match) continue;
        if (name === 'assigned-secret') {
          const value = match[1] ?? '';
          if (
            isExample ||
            /^(your[-_]|xxx|placeholder|changeme|<|\*)/i.test(value) ||
            /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(value) ||
            value.includes('example') ||
            value.includes(':') ||
            value.includes('/')
          ) {
            continue;
          }
        }
        fail('secrets', `${rel}:${index + 1}: possible ${name} (value not shown)`);
      }
    });
  }
}
