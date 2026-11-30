import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { LANGUAGE_META, UI_TRANSLATIONS, getUiTranslation } from '../languages.js';
import { filterClientFallbackMarkets } from '../mandi-fallback.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const backendLangs = require('../functions/services/languages.js');
const weatherService = require('../functions/services/weather.js');
const marketsService = require('../functions/services/markets.js');
const geminiService = require('../functions/services/gemini.js');
const voiceOrchestrator = require('../functions/services/voiceOrchestrator.js');

const OFFICIAL_22 = [
  'as', 'bn', 'brx', 'doi', 'gu', 'hi', 'kn', 'ks', 'kok', 'mai', 'ml',
  'mni', 'mr', 'ne', 'or', 'pa', 'sa', 'sat', 'sd', 'ta', 'te', 'ur',
];

test('All 22 official Indian languages + English + dialects exist in HTML, frontend, and backend', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  for (const code of ['en', ...OFFICIAL_22]) {
    assert.ok(html.includes(`value="${code}"`), `Missing language option in index.html: ${code}`);
    assert.ok(LANGUAGE_META[code], `Missing frontend LANGUAGE_META: ${code}`);
    assert.ok(UI_TRANSLATIONS[code], `Missing frontend UI_TRANSLATIONS: ${code}`);
    assert.ok(backendLangs.LANGUAGE_META[code], `Missing backend LANGUAGE_META: ${code}`);
  }
  const ur = getUiTranslation('ur');
  assert.equal(ur.meta.rtl, true);
  const bhojpuri = getUiTranslation('bhojpuri');
  assert.equal(bhojpuri.strings.today, UI_TRANSLATIONS.hi.today);
});

test('Weather advisory formatter produces irrigation, spray, and rain alerts for 7-day forecast', () => {
  const sample = {
    current: { temperature_2m: 31, relative_humidity_2m: 72, wind_speed_10m: 22, weather_code: 61 },
    daily: {
      time: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
      weather_code: [61, 63, 2, 0, 0, 1, 82],
      temperature_2m_min: [20, 19, 18, 17, 18, 19, 20],
      temperature_2m_max: [29, 28, 30, 32, 33, 33, 27],
      precipitation_probability_max: [75, 65, 10, 5, 0, 10, 80],
      precipitation_sum: [12.4, 8.2, 0, 0, 0, 0, 24.5],
      wind_speed_10m_max: [24, 18, 10, 9, 8, 10, 20],
    },
  };
  const adv = weatherService.buildFarmerAdvisories(sample, 'Tomato');
  assert.equal(adv.days.length, 7);
  assert.match(adv.irrigation, /Skip or delay irrigation/i);
  assert.match(adv.spray, /Avoid spraying/i);
  assert.match(adv.rainAlert, /Rain alert/i);
});

test('Mandi prices service expands commodity aliases and returns labeled sample fallback without API key', async () => {
  assert.ok(marketsService.expandCommodityQueries('soybean').includes('Soyabean'));
  const res = await marketsService.getMandiPrices({
    commodity: 'soybean',
    state: 'Maharashtra',
    district: 'Latur',
    apiKey: '',
  });
  assert.equal(res.isFallback, true);
  assert.ok(res.records.length >= 1);
  assert.equal(res.records[0].commodity, 'Soyabean');
  assert.match(res.notice, /Sample fallback/i);

  const clientRows = filterClientFallbackMarkets('onion', 'Maharashtra', 'Nashik');
  assert.ok(clientRows.length >= 1);
  assert.equal(clientRows[0].market, 'Lasalgaon');
});

test('Gemini chat & crop diagnosis safely fall back without crashing when GEMINI_API_KEY is unset', async () => {
  const chatRes = await geminiService.assistantChat({
    text: 'Mere tamatar ke patte peele ho rahe hain',
    language: 'hi',
    dialectHint: 'Hinglish',
    history: [{ role: 'user', text: 'Namaste' }],
    apiKey: '',
  });
  assert.equal(chatRes.isFallback, true);
  assert.ok(chatRes.answer.length > 20);

  const diagRes = await geminiService.diagnoseCrop({
    crop: 'Tomato',
    symptoms: 'Brown spots on lower leaves',
    imageBase64: 'AAAA',
    mimeType: 'image/jpeg',
    language: 'mr',
    apiKey: '',
  });
  assert.equal(diagRes.isFallback, true);
  assert.ok(diagRes.structured.likelyIssue);
  assert.ok(Array.isArray(diagRes.structured.organicSteps) && diagRes.structured.organicSteps.length >= 1);
  assert.ok(Array.isArray(diagRes.structured.chemicalSteps) && diagRes.structured.chemicalSteps.length >= 1);
  assert.ok(Array.isArray(diagRes.structured.consultOfficerWhen) && diagRes.structured.consultOfficerWhen.length >= 1);
});

test('Gemini structured JSON parser handles fenced JSON and plain prose safely', () => {
  const fenced = '```json\n{"likelyIssue":"Early Blight","confidenceNote":"Medium","visibleClues":["Concentric rings"],"organicSteps":["Remove lower leaves"],"chemicalSteps":["Check KVK label"],"consultOfficerWhen":["Spreading fast"],"summary":"Suspected early blight"}\n```';
  const parsed = geminiService.parseStructuredDiagnosis(fenced, 'Tomato');
  assert.equal(parsed.likelyIssue, 'Early Blight');
  assert.deepEqual(parsed.organicSteps, ['Remove lower leaves']);

  const prose = geminiService.parseStructuredDiagnosis('Looks like leaf miner damage.', 'Tomato');
  assert.match(prose.summary, /leaf miner/i);
});

test('Voice orchestrator normalizes providers and falls back safely when keys are unset', async () => {
  assert.equal(voiceOrchestrator.normalizeProvider('chatgpt'), 'openai');
  assert.equal(voiceOrchestrator.normalizeProvider('gemini'), 'gemini');
  assert.equal(voiceOrchestrator.normalizeProvider('unknown'), 'auto');

  const chat = await voiceOrchestrator.runVoiceAssistant({
    text: 'Gehu mein paani kab dein',
    language: 'hi',
    preferredProvider: 'openai',
    geminiKey: '',
    openaiKey: '',
  });
  assert.equal(chat.isFallback, true);
  assert.ok(chat.answer.length > 20);

  const tts = await voiceOrchestrator.runTextToSpeech({
    text: 'Namaste kisan',
    language: 'hi',
    preferredProvider: 'openai',
    geminiKey: '',
    openaiKey: '',
  });
  assert.equal(tts.provider, 'browser-fallback');
});
