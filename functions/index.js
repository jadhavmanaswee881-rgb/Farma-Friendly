'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { onRequest } = require('firebase-functions/v2/https');

function loadRootEnvLocal() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!process.env[k] && v) process.env[k] = v;
  }
}
loadRootEnvLocal();
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getAppCheck } = require('firebase-admin/app-check');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { logger } = require('firebase-functions');

const { getRegionalWeather } = require('./services/weather');
const { getMandiPrices } = require('./services/markets');
const { getBhashiniCredentials } = require('./services/bhashini');
const { hasValidKey } = require('./services/gemini');
const { getOpenAIConfig } = require('./services/openai');
const { runVoiceAssistant, runTextToSpeech, runCropDiagnosis } = require('./services/voiceOrchestrator');

initializeApp({
  projectId: process.env.GCLOUD_PROJECT || process.env.GCLOUD_PROJECT_ID || 'farma-friendly',
});

const geminiKey = defineSecret('GEMINI_API_KEY');
const openaiKey = defineSecret('OPENAI_API_KEY');
const dataGovKey = defineSecret('DATA_GOV_IN_API_KEY');
const region = 'asia-south1';
const firestore = getFirestore();

const allowedOrigins = new Set([
  'https://farma-friendly.web.app',
  'https://farma-friendly.firebaseapp.com',
  'http://localhost:5000',
  'http://127.0.0.1:5000',
]);
const localDailyCounts = new Map();

function readSecretSafe(secret, envName) {
  try {
    const val = secret.value();
    if (val) return val.trim();
  } catch {
    // Secret may be unset during local runs
  }
  return (process.env[envName] || '').trim();
}

function isLocalhostOrigin(req) {
  const origin = req.get('origin') || '';
  const host = req.get('host') || '';
  return origin === 'http://localhost:5000'
    || origin === 'http://127.0.0.1:5000'
    || (!origin && (host.startsWith('localhost:') || host.startsWith('127.0.0.1:')));
}

function isLocalEmulatorRequest(req) {
  return process.env.FUNCTIONS_EMULATOR === 'true' && isLocalhostOrigin(req);
}

async function enforceDailyLimit(req, uid, service, maximum) {
  if (isLocalEmulatorRequest(req) || uid.startsWith('guest-')) {
    const date = new Date().toISOString().slice(0, 10);
    const key = `${date}_${uid}_${service}`;
    const count = localDailyCounts.get(key) || 0;
    if (count >= maximum) {
      throw Object.assign(new Error('Daily demo limit reached. Wait or restart the local server to reset.'), { status: 429 });
    }
    localDailyCounts.set(key, count + 1);
    return;
  }
  const date = new Date().toISOString().slice(0, 10);
  const ref = firestore.doc(`serviceLimits/${uid}_${service}`);
  await firestore.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const count = snap.data()?.date === date ? Number(snap.data()?.count || 0) : 0;
    if (count >= maximum) {
      throw Object.assign(new Error('Daily service limit reached. Please try again tomorrow.'), { status: 429 });
    }
    tx.set(ref, { count: count + 1, service, uid, date, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}

function send(res, status, data) {
  res.status(status).set('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify(data));
}

function applyCors(req, res) {
  const origin = req.get('origin');
  if (origin && (allowedOrigins.has(origin) || /^https:\/\/[a-z0-9-]+--farma-friendly\.web\.app$/.test(origin))) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
  }
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Firebase-AppCheck, X-Farma-Local-Test, X-Farma-Guest-Mode');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return true;
  }
  return false;
}

async function authenticatedUid(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer (.+)$/.exec(header);

  if (match) {
    const attestation = req.get('x-firebase-appcheck');
    if (attestation) {
      await getAppCheck().verifyToken(attestation);
    } else if (process.env.REQUIRE_APP_CHECK === 'true' && !isLocalEmulatorRequest(req)) {
      throw Object.assign(new Error('App Check verification required'), { status: 401 });
    }
    const decoded = await getAuth().verifyIdToken(match[1]);
    return decoded.uid;
  }

  if (isLocalEmulatorRequest(req) && (req.get('x-farma-local-test') === '1' || req.get('x-farma-guest-mode') === '1')) {
    return 'guest-local-user';
  }
  if (req.get('x-farma-guest-mode') === '1') {
    return 'guest-demo-user';
  }

  throw Object.assign(new Error('Sign in required (or enable Demo / Guest Farmer Mode).'), { status: 401 });
}

function requirePost(req) {
  if (req.method !== 'POST') {
    throw Object.assign(new Error('Use POST for this endpoint'), { status: 405 });
  }
}

function requireString(value, name, max = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw Object.assign(new Error(`${name} is required`), { status: 400 });
  }
  return value.trim();
}

async function handleAssistant(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'assistant', 60);

  const body = req.body || {};
  const language = typeof body.language === 'string' ? body.language.slice(0, 30) : 'en';
  const dialectHint = typeof body.dialectHint === 'string' ? body.dialectHint.slice(0, 80) : '';
  const history = Array.isArray(body.history) ? body.history : [];
  const farmContext = body.farmContext && typeof body.farmContext === 'object' ? body.farmContext : {};
  const preferredProvider = typeof body.provider === 'string' ? body.provider.slice(0, 20) : 'auto';

  let text = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : '';
  let audioBase64 = '';
  let mimeType = 'audio/webm';

  if (!text && typeof body.audioBase64 === 'string') {
    if (body.audioBase64.length > 7_000_000) {
      throw Object.assign(new Error('Audio is too large; record a shorter question.'), { status: 413 });
    }
    audioBase64 = body.audioBase64;
    mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm';
  }

  const result = await runVoiceAssistant({
    text,
    audioBase64,
    mimeType,
    language,
    dialectHint,
    history,
    farmContext,
    preferredProvider,
    geminiKey: readSecretSafe(geminiKey, 'GEMINI_API_KEY'),
    openaiKey: readSecretSafe(openaiKey, 'OPENAI_API_KEY'),
  });

  return { uid, ...result };
}

async function handleTts(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'tts', 60);

  const body = req.body || {};
  const text = requireString(body.text, 'Text', 1000);
  const language = typeof body.language === 'string' ? body.language.slice(0, 30) : 'en';
  const preferredProvider = typeof body.provider === 'string' ? body.provider.slice(0, 20) : 'auto';

  const result = await runTextToSpeech({
    text,
    language,
    preferredProvider,
    geminiKey: readSecretSafe(geminiKey, 'GEMINI_API_KEY'),
    openaiKey: readSecretSafe(openaiKey, 'OPENAI_API_KEY'),
  });

  return { uid, ...result };
}

async function handleDiagnose(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'diagnose', 20);

  const body = req.body || {};
  const crop = requireString(body.crop, 'Crop', 120);
  const symptoms = typeof body.symptoms === 'string' ? body.symptoms.slice(0, 3000) : '';
  const language = typeof body.language === 'string' ? body.language.slice(0, 30) : 'en';
  const dialectHint = typeof body.dialectHint === 'string' ? body.dialectHint.slice(0, 80) : '';
  const imageBase64 = requireString(body.imageBase64, 'Crop photo', 6_000_000);

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64) || imageBase64.length % 4 !== 0) {
    throw Object.assign(new Error('Crop photo encoding is invalid'), { status: 400 });
  }
  const bytes = Buffer.from(imageBase64, 'base64');
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) {
    throw Object.assign(new Error('Image must be under 4 MB after compression'), { status: 413 });
  }

  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const mimeType = allowedMimes.has(body.mimeType) ? body.mimeType : 'image/jpeg';

  const result = await runCropDiagnosis({
    crop,
    symptoms,
    imageBase64: bytes.toString('base64'),
    mimeType,
    language,
    dialectHint,
    geminiKey: readSecretSafe(geminiKey, 'GEMINI_API_KEY'),
    openaiKey: readSecretSafe(openaiKey, 'OPENAI_API_KEY'),
  });

  return { uid, ...result };
}

async function handleWeather(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'weather', 60);

  const body = req.body || {};
  const result = await getRegionalWeather({
    latitude: body.latitude,
    longitude: body.longitude,
    query: body.query || body.district || body.pincode || '',
    crop: typeof body.crop === 'string' ? body.crop.slice(0, 100) : '',
  });

  return { uid, ...result };
}

async function handleMarkets(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'markets', 60);

  const body = req.body || {};
  const result = await getMandiPrices({
    commodity: body.commodity,
    state: body.state || '',
    district: body.district || '',
    apiKey: readSecretSafe(dataGovKey, 'DATA_GOV_IN_API_KEY'),
  });

  return { uid, ...result };
}

function handleHealth() {
  return {
    ok: true,
    providers: {
      openMeteo: true,
      gemini: hasValidKey(readSecretSafe(geminiKey, 'GEMINI_API_KEY')),
      openai: hasValidKey(readSecretSafe(openaiKey, 'OPENAI_API_KEY')),
      dataGovIn: hasValidKey(readSecretSafe(dataGovKey, 'DATA_GOV_IN_API_KEY')),
      bhashini: getBhashiniCredentials().configured,
    },
    timestamp: new Date().toISOString(),
  };
}

exports.api = onRequest(
  { region, timeoutSeconds: 60, memory: '512MiB', maxInstances: 5, cors: false, secrets: [geminiKey, openaiKey, dataGovKey] },
  async (req, res) => {
    if (applyCors(req, res)) return;
    try {
      const path = req.path.replace(/\/$/, '');
      if (req.method === 'GET' && path.endsWith('/health')) {
        return send(res, 200, handleHealth());
      }
      requirePost(req);
      if (path.endsWith('/assistant')) return send(res, 200, await handleAssistant(req));
      if (path.endsWith('/tts')) return send(res, 200, await handleTts(req));
      if (path.endsWith('/diagnose')) return send(res, 200, await handleDiagnose(req));
      if (path.endsWith('/weather')) return send(res, 200, await handleWeather(req));
      if (path.endsWith('/markets')) return send(res, 200, await handleMarkets(req));
      return send(res, 404, { error: 'Service route not found' });
    } catch (error) {
      const status = Number(error.status) || 500;
      logger.error('Farma API request failed', { status, message: error.message, path: req.path });
      return send(res, status, {
        error: status >= 500 && status !== 503 ? 'Service error. Please retry shortly.' : error.message,
      });
    }
  }
);
