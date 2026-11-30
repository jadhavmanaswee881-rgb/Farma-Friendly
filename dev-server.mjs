import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire(import.meta.url);

function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!process.env[key] && val) process.env[key] = val;
  }
}

loadEnvFile(join(root, '.env'));
loadEnvFile(join(root, 'functions', '.secret.local'));

const { getRegionalWeather } = require('./functions/services/weather.js');
const { getMandiPrices } = require('./functions/services/markets.js');
const { getBhashiniCredentials } = require('./functions/services/bhashini.js');
const { hasValidKey } = require('./functions/services/gemini.js');
const { getOpenAIConfig } = require('./functions/services/openai.js');
const { runVoiceAssistant, runTextToSpeech, runCropDiagnosis } = require('./functions/services/voiceOrchestrator.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 10 * 1024 * 1024) {
        reject(Object.assign(new Error('Request payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const port = Number(process.env.PORT || 5000);

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${port}`);
  const pathname = url.pathname;

  if (pathname.startsWith('/api/')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          mode: 'local-dev-server',
          providers: {
            openMeteo: true,
            gemini: hasValidKey(process.env.GEMINI_API_KEY),
            openai: getOpenAIConfig().configured,
            dataGovIn: hasValidKey(process.env.DATA_GOV_IN_API_KEY),
            bhashini: getBhashiniCredentials().configured,
          },
        });
      }
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST for this endpoint' });

      const body = await readBody(req);
      if (pathname === '/api/weather') {
        return sendJson(res, 200, await getRegionalWeather({
          latitude: body.latitude,
          longitude: body.longitude,
          query: body.query || body.district || body.pincode || '',
          crop: body.crop || '',
        }));
      }
      if (pathname === '/api/markets') {
        return sendJson(res, 200, await getMandiPrices({
          commodity: body.commodity,
          state: body.state || '',
          district: body.district || '',
          apiKey: process.env.DATA_GOV_IN_API_KEY || '',
        }));
      }
      if (pathname === '/api/assistant') {
        return sendJson(res, 200, await runVoiceAssistant({
          text: body.text || '',
          audioBase64: body.audioBase64 || '',
          mimeType: body.mimeType || 'audio/webm',
          language: body.language || 'en',
          dialectHint: body.dialectHint || '',
          history: body.history || [],
          farmContext: body.farmContext || {},
          preferredProvider: body.provider || 'auto',
          geminiKey: process.env.GEMINI_API_KEY || '',
          openaiKey: process.env.OPENAI_API_KEY || '',
        }));
      }
      if (pathname === '/api/tts') {
        return sendJson(res, 200, await runTextToSpeech({
          text: body.text || '',
          language: body.language || 'en',
          preferredProvider: body.provider || 'auto',
          geminiKey: process.env.GEMINI_API_KEY || '',
          openaiKey: process.env.OPENAI_API_KEY || '',
        }));
      }
      if (pathname === '/api/diagnose') {
        return sendJson(res, 200, await runCropDiagnosis({
          crop: body.crop,
          symptoms: body.symptoms || '',
          imageBase64: body.imageBase64,
          mimeType: body.mimeType || 'image/jpeg',
          language: body.language || 'en',
          dialectHint: body.dialectHint || '',
          geminiKey: process.env.GEMINI_API_KEY || '',
          openaiKey: process.env.OPENAI_API_KEY || '',
        }));
      }
      return sendJson(res, 404, { error: 'Service route not found' });
    } catch (err) {
      return sendJson(res, Number(err.status) || 500, { error: err.message || 'Server error' });
    }
  }

  // Static files
  const safePath = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = join(root, safePath);
  if (!filePath.startsWith(root) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const mime = MIME_TYPES[extname(filePath)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime });
  res.end(readFileSync(filePath));
});

server.listen(port, () => {
  console.log(`FARMA-FRIENDLY local server running at http://localhost:${port}/?localTest=1`);
});
