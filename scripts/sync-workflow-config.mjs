#!/usr/bin/env node
/**
 * Sync static GitHub Actions workflow cron triggers from .github/workflows/config.json.
 * GitHub parses `on.schedule[].cron` before any runner starts, so expressions cannot
 * be used there; this script keeps YAML schedule lines locked to config.json.
 *
 * Flags:
 *   --dry-run   Report changes without modifying workflow files.
 *   --check     Fail with exit code 1 if any workflow cron drifts from config.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS_DIR = path.join(ROOT_DIR, '.github/workflows');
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

for (const [filename, expectedCron] of Object.entries(schedules).sort()) {
  const target = path.join(WORKFLOWS_DIR, filename);
  if (!fs.existsSync(target)) {
    console.error(`MISSING  ${filename} (declared in config.json schedules)`);
    missing++;
    continue;
  }
  const raw = fs.readFileSync(target, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  let foundCron = false;
  let changed = false;

  const nextLines = lines.map((line) => {
    const match = line.match(cronLineRe);
    if (!match || foundCron) return line;
    foundCron = true;
    const currentCron = match[3].trim();
    if (currentCron === expectedCron) return line;
    changed = true;
    const quote = match[2] || '"';
    console.log(`DRIFT    ${filename}: "${currentCron}" -> "${expectedCron}"`);
    return `${match[1]}${quote}${expectedCron}${quote}${match[4]}`;
  });

  if (!foundCron) {
    console.error(`NO_CRON  ${filename} has no "on.schedule[].cron" entry`);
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
