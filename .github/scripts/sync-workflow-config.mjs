#!/usr/bin/env node
/**
 * Sync static GitHub Actions workflow cron triggers from .github/workflows/config.json.
 * Supports either a single cron string or an array of cron strings per workflow.
 *
 * Flags:
 *   --dry-run   Report changes without modifying workflow files.
 *   --check     Fail with exit code 1 if any workflow cron drifts from config.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKFLOWS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../workflows');
const CONFIG_FILE = path.join(WORKFLOWS_DIR, 'config.json');

const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run');
const isCheck = args.has('--check');

const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
const schedules = config.schedules || {};
const cronLineRe = /^(\s*-\s*cron:\s*)(["']?)([^"'\n]+)\2(\s*)$/;

let drifted = 0;
let updated = 0;
let missing = 0;

for (const [filename, rawExpected] of Object.entries(schedules).sort()) {
  const expectedList = Array.isArray(rawExpected) ? rawExpected : [rawExpected];
  const target = path.join(WORKFLOWS_DIR, filename);
  if (!fs.existsSync(target)) {
    console.error(`MISSING  ${filename} (declared in config.json schedules)`);
    missing++;
    continue;
  }
  const raw = fs.readFileSync(target, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  let cronIdx = 0;
  let changed = false;

  const nextLines = lines.map((line) => {
    const match = line.match(cronLineRe);
    if (!match) return line;
    const expectedCron = expectedList[cronIdx++];
    if (!expectedCron) return line;
    const currentCron = match[3].trim();
    if (currentCron === expectedCron) return line;
    changed = true;
    const quote = match[2] || '"';
    console.log(`DRIFT    ${filename}[${cronIdx - 1}]: "${currentCron}" -> "${expectedCron}"`);
    return `${match[1]}${quote}${expectedCron}${quote}${match[4]}`;
  });

  if (cronIdx < expectedList.length) {
    console.error(`NO_CRON  ${filename} has ${cronIdx} cron entry(ies), expected ${expectedList.length}`);
    missing++;
    continue;
  }

  if (changed) {
    drifted++;
    if (!isCheck && !isDryRun) {
      fs.writeFileSync(target, nextLines.join(eol), 'utf8');
      updated++;
    }
  }
}

if (isCheck) {
  if (drifted > 0 || missing > 0) {
    console.error(`Workflow schedule check FAILED: drifted=${drifted}, missing=${missing}`);
    process.exit(1);
  }
  console.log(`Workflow schedules match config.json (${Object.keys(schedules).length} workflows).`);
  process.exit(0);
}

console.log(
  `${isDryRun ? '[dry-run] ' : ''}Synced ${Object.keys(schedules).length} schedule entries (drifted=${drifted}, updated=${updated}, missing=${missing}).`,
);
