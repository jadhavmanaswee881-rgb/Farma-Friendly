const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getAppCheck } = require('firebase-admin/app-check');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { logger } = require('firebase-functions');

initializeApp({
  projectId: process.env.GCLOUD_PROJECT || process.env.GCLOUD_PROJECT_ID || 'farma-friendly',
});
const geminiKey = defineSecret('GEMINI_API_KEY');
const dataGovKey = defineSecret('DATA_GOV_IN_API_KEY');
const region = 'asia-south1';
const firestore = getFirestore();
const model = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
const allowedOrigins = new Set([
  'https://farma-friendly.web.app',
  'https://farma-friendly.firebaseapp.com',
  'http://localhost:5000',
  'http://127.0.0.1:5000'
]);
const localDailyCounts = new Map();

function configuredSecret(secret, provider) {
  const value = secret.value();
  if (!value || value === 'LOCAL_KEY_NOT_CONFIGURED') {
    throw Object.assign(new Error(provider + ' key is not set. Add a valid key to functions/.secret.local and restart the emulator.'), { status: 503 });
  }
  return value;
}

function isLocalEmulatorRequest(req) {
  const origin = req.get('origin') || '';
  return process.env.FUNCTIONS_EMULATOR === 'true'
    && req.get('x-farma-local-test') === '1'
    && (origin === 'http://localhost:5000' || origin === 'http://127.0.0.1:5000');
}

async function enforceDailyLimit(req, uid, service, maximum) {
  if (isLocalEmulatorRequest(req)) {
    const key = uid + '_' + service;
    const count = localDailyCounts.get(key) || 0;
    if (count >= maximum) throw Object.assign(new Error('Local testing limit reached. Restart the Functions Emulator to reset it.'), { status: 429 });
    localDailyCounts.set(key, count + 1);
    return;
  }
  const date = new Date().toISOString().slice(0, 10);
  const ref = firestore.doc('serviceLimits/' + uid + '_' + service);
  await firestore.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const count = snap.data()?.date === date ? Number(snap.data()?.count || 0) : 0;
    if (count >= maximum) throw Object.assign(new Error('Daily service limit reached. Please try again tomorrow.'), { status: 429 });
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
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Firebase-AppCheck, X-Farma-Local-Test');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).send(''); return true; }
  return false;
}

async function authenticatedUid(req) {
  if (isLocalEmulatorRequest(req)) return 'local-test-user';
  const header = req.get('authorization') || '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) throw Object.assign(new Error('Sign in required'), { status: 401 });
  const attestation = req.get('x-firebase-appcheck');
  if (!attestation) throw Object.assign(new Error('App Check verification required'), { status: 401 });
  await getAppCheck().verifyToken(attestation);
  const decoded = await getAuth().verifyIdToken(match[1]);
  return decoded.uid;
}

function requirePost(req) {
  if (req.method !== 'POST') throw Object.assign(new Error('Use POST for this endpoint'), { status: 405 });
}

async function gemini(parts, key) {
  const input = parts.map(part => {
    if (typeof part.text === 'string') return { type: 'text', text: part.text };
    const media = part.inline_data;
    if (media) return {
      type: media.mime_type.startsWith('audio/') ? 'audio' : 'image',
      mime_type: media.mime_type,
      data: media.data
    };
    throw new Error('Unsupported Gemini input part');
  });
  const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const options = {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' },
    body: JSON.stringify({ model, input, store: false }),
    signal: AbortSignal.timeout(45000)
  };
  let response, data = {};
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(url, options);
      data = await response.json().catch(() => ({}));
      if (response.ok) break;
      if (![429, 503].includes(response.status) || attempt === 2) {
        logger.error('Gemini request failed', { status: response.status, message: data.error?.message });
        throw Object.assign(new Error(data.error?.message || 'AI service request failed'), { status: response.status === 429 ? 429 : 502 });
      }
    } catch (error) {
      if (error.status || attempt === 2) throw error.status ? error : Object.assign(new Error('AI service timed out. Please retry.'), { status: 502 });
    }
    await new Promise(resolve => setTimeout(resolve, 500 * (2 ** attempt)));
  }
  const text = data.output_text || (data.steps || [])
    .filter(step => step.type === 'model_output')
    .flatMap(step => step.content || [])
    .filter(item => item.type === 'text')
    .map(item => item.text || '')
    .join('\n').trim();
  if (!text) throw Object.assign(new Error('AI returned no text. Please retry.'), { status: 502 });
  return text;
}

function requireString(value, name, max = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Object.assign(new Error(name + ' is required'), { status: 400 });
  return value.trim();
}

async function assistant(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'assistant', 30);
  const lang = typeof req.body.language === 'string' ? req.body.language.slice(0, 30) : 'en';
  let transcript = '';
  if (typeof req.body.audioBase64 === 'string') {
    if (req.body.audioBase64.length > 7_000_000) throw Object.assign(new Error('Audio is too large; record a shorter question'), { status: 413 });
    const mimeType = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|mp3)(;.*)?$/i.test(req.body.mimeType || '') ? req.body.mimeType.split(';')[0] : 'audio/webm';
    transcript = (await gemini([
      { inline_data: { mime_type: mimeType, data: req.body.audioBase64 } },
      { text: 'Transcribe the spoken words exactly in the language spoken. Return only the transcription. If no speech is understandable, return an empty string.' }
    ], configuredSecret(geminiKey, 'Gemini'))).trim();
  } else {
    transcript = requireString(req.body.text, 'Question', 4000);
  }
  if (!transcript) throw Object.assign(new Error('No speech was detected. Try again closer to the microphone.'), { status: 400 });
  const prompt = 'You are FARMA-FRIENDLY, an Indian farming information assistant. Reply in the user language (' + lang + '); preserve regional crop terms. Give concise, practical guidance. State uncertainty. Do not diagnose definitively from limited information, prescribe pesticide doses or chemical mixtures, or guarantee outcomes. For high-risk crop treatment, direct the farmer to their local KVK/agriculture officer. User question: ' + transcript;
  const answer = await gemini([{ text: prompt }], configuredSecret(geminiKey, 'Gemini'));
  return { uid, transcript, answer };
}

async function cropDiagnosis(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'diagnose', 10);
  const crop = requireString(req.body.crop, 'Crop', 120);
  const symptoms = typeof req.body.symptoms === 'string' ? req.body.symptoms.slice(0, 3000) : '';
  const imageBase64 = requireString(req.body.imageBase64, 'Crop photo', 5_600_000);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64) || imageBase64.length % 4 !== 0) throw Object.assign(new Error('Crop photo encoding is invalid'), { status: 400 });
  const bytes = Buffer.from(imageBase64, 'base64');
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw Object.assign(new Error('Image must be under 4 MB after compression'), { status: 413 });
  const mimeType = req.body.mimeType === 'image/jpeg' ? 'image/jpeg' : '';
  if (!mimeType || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw Object.assign(new Error('Crop photo must be a valid JPEG image'), { status: 400 });
  const prompt = 'Crop: ' + crop + '\nFarmer symptoms: ' + (symptoms || 'Not provided') + '\n\nAssess the visible plant condition cautiously. Return: (1) possible causes ranked with confidence/uncertainty, (2) visible evidence and what cannot be seen, (3) safe immediate steps, (4) questions/photos needed for confirmation. Do not provide pesticide product names, doses, chemical mixtures, fertilizer quantities, or definitive diagnosis. Recommend confirming with a KVK/agriculture officer before treatment.';
  const analysis = await gemini([
    { text: prompt },
    { inline_data: { mime_type: mimeType, data: bytes.toString('base64') } }
  ], configuredSecret(geminiKey, 'Gemini'));
  return { uid, crop, symptoms, analysis, createdAt: new Date().toISOString() };
}

async function weather(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'weather', 30);
  const latitude = Number(req.body.latitude), longitude = Number(req.body.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw Object.assign(new Error('Valid GPS coordinates are required'), { status: 400 });
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude),
    current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum',
    timezone: 'auto', forecast_days: '3'
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Object.assign(new Error('Weather provider is temporarily unavailable'), { status: 502 });
  const data = await response.json();
  let farmingAdvice = '';
  const crop = typeof req.body.crop === 'string' ? req.body.crop.slice(0, 100) : '';
  const language = typeof req.body.language === 'string' ? req.body.language.slice(0, 30) : 'en';
  if (crop) {
    const prompt = 'Give 2 short, cautious weather-aware field actions in language ' + language + ' for a farmer growing ' + crop + '. Use only this current weather data: ' + JSON.stringify(data.current) + ' and 3-day forecast: ' + JSON.stringify(data.daily) + '. Do not prescribe chemical doses or guarantee outcomes. Say when weather data may not reflect the farm microclimate.';
    try {
      farmingAdvice = await gemini([{ text: prompt }], configuredSecret(geminiKey, 'Gemini'));
    } catch (error) {
      logger.warn('Weather is available but farming advice could not be generated', { message: error.message });
    }
  }
  return { data, farmingAdvice, source: 'Open-Meteo', fetchedAt: new Date().toISOString() };
}

async function markets(req) {
  const uid = await authenticatedUid(req);
  await enforceDailyLimit(req, uid, 'markets', 50);
  const commodity = requireString(req.body.commodity, 'Crop', 100);
  const apiKey = configuredSecret(dataGovKey, 'data.gov.in');
  const requestedDistrict = typeof req.body.district === 'string' ? req.body.district.split(',')[0].trim().slice(0, 100) : '';
  async function query(district) {
    const url = new URL('https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070');
    url.searchParams.set('api-key', apiKey);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '1000');
    url.searchParams.set('filters[commodity]', commodity);
    if (district) url.searchParams.set('filters[district]', district);
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Object.assign(new Error('AGMARKNET price service is temporarily unavailable'), { status: 502 });
    return response.json();
  }
  let payload = await query(requestedDistrict);
  if (requestedDistrict && !(payload.records || []).length) payload = await query('');
  const records = (payload.records || []).map(row => ({
    state: row.state, district: row.district, market: row.market, commodity: row.commodity,
    variety: row.variety, grade: row.grade, arrivalDate: row.arrival_date,
    minPrice: Number(row.min_price), maxPrice: Number(row.max_price), modalPrice: Number(row.modal_price), unit: '₹/quintal'
  })).filter(r => Number.isFinite(r.modalPrice) && r.modalPrice > 0);
  function arrivalTime(value) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
    return match ? Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])) : (Date.parse(value || '') || 0);
  }
  records.sort((a, b) => arrivalTime(b.arrivalDate) - arrivalTime(a.arrivalDate));
  logger.info('AGMARKNET query complete', { uid, count: records.length, commodity });
  return { records: records.slice(0, 100), total: Number(payload.total) || records.length, source: 'AGMARKNET via data.gov.in', fetchedAt: new Date().toISOString() };
}

exports.api = onRequest({ region, timeoutSeconds: 60, memory: '512MiB', maxInstances: 5, cors: false, secrets: [geminiKey, dataGovKey] }, async (req, res) => {
  if (applyCors(req, res)) return;
  try {
    requirePost(req);
    const path = req.path.replace(/\/$/, '');
    if (path.endsWith('/assistant')) return send(res, 200, await assistant(req));
    if (path.endsWith('/diagnose')) return send(res, 200, await cropDiagnosis(req));
    if (path.endsWith('/weather')) return send(res, 200, await weather(req));
    if (path.endsWith('/markets')) return send(res, 200, await markets(req));
    return send(res, 404, { error: 'Service route not found' });
  } catch (error) {
    const status = Number(error.status) || 500;
    logger.error('Farma API request failed', { status, message: error.message, path: req.path });
    return send(res, status, { error: status === 503 ? error.message : status >= 500 ? 'Service error. Please retry shortly.' : error.message });
  }
});


