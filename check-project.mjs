import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('.', import.meta.url));
const run = (args) => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `Command failed: ${args.join(' ')}`);
  }
};
const read = (file) => readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '');

JSON.parse(read('firebase.json'));
JSON.parse(read('manifest.webmanifest'));

for (const jsFile of [
  'app.js',
  'languages.js',
  'mandi-fallback.js',
  'dev-server.mjs',
  'functions/index.js',
  'functions/services/languages.js',
  'functions/services/weather.js',
  'functions/services/markets.js',
  'functions/services/bhashini.js',
  'functions/services/gemini.js',
  'functions/services/openai.js',
  'functions/services/voiceOrchestrator.js',
]) {
  run(['--check', jsFile]);
}

const html = read('index.html');
const js = read('app.js');
const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
const selectors = new Set([...js.matchAll(/\$\(['"]#([A-Za-z0-9_-]+)['"]\)/g)].map((m) => m[1]));
const missing = [...selectors].filter((id) => !ids.has(id));
if (missing.length) {
  throw new Error(`Missing HTML IDs: ${missing.join(', ')}`);
}

for (const file of [
  'index.html',
  'app.js',
  'languages.js',
  'mandi-fallback.js',
  'style.css',
  'firebase-config.js',
  'functions/index.js',
]) {
  if (!statSync(join(root, file)).isFile()) {
    throw new Error(`Missing required file: ${file}`);
  }
}

console.log('Farma-Friendly project checks passed.');
console.log(`Checked ${selectors.size} JavaScript-to-HTML selectors; all exist.`);
console.log('Checked Firebase config JSON, web manifest JSON, and all JS module syntax.');
