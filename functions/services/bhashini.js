'use strict';

const { getLanguageInfo } = require('./languages');

const pipelineCache = new Map();
const PIPELINE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_PIPELINE_ID = '64392f96daac500b55c543cd';

function getBhashiniCredentials() {
  const userID = (process.env.BHASHINI_USER_ID || '').trim();
  const ulcaApiKey = (process.env.BHASHINI_ULCA_API_KEY || '').trim();
  const inferenceApiKey = (process.env.BHASHINI_INFERENCE_API_KEY || '').trim();
  const pipelineId = (process.env.BHASHINI_PIPELINE_ID || DEFAULT_PIPELINE_ID).trim();
  const configured = Boolean(userID && ulcaApiKey);
  return { configured, userID, ulcaApiKey, inferenceApiKey, pipelineId };
}

async function getPipelineConfig(taskType, bhashiniLang) {
  const creds = getBhashiniCredentials();
  if (!creds.configured) return null;

  const cacheKey = `${taskType}:${bhashiniLang}`;
  const cached = pipelineCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < PIPELINE_TTL_MS) return cached.value;

  const response = await fetch('https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      userID: creds.userID,
      ulcaApiKey: creds.ulcaApiKey,
    },
    body: JSON.stringify({
      pipelineTasks: [
        {
          taskType,
          config: {
            language: { sourceLanguage: bhashiniLang },
          },
        },
      ],
      pipelineRequestConfig: {
        pipelineId: creds.pipelineId,
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  if (!data) return null;

  const taskConfig = (data.pipelineResponseConfig || []).find(t => t.taskType === taskType);
  const serviceId = taskConfig?.config?.[0]?.serviceId;
  const endpoint = data.pipelineInferenceAPIEndPoint?.callbackUrl || 'https://dhruva-api.bhashini.gov.in/services/inference/pipeline';
  const authHeaderName = data.pipelineInferenceAPIEndPoint?.inferenceApiKey?.name || 'Authorization';
  const authHeaderValue = creds.inferenceApiKey || data.pipelineInferenceAPIEndPoint?.inferenceApiKey?.value || '';

  if (!serviceId || !authHeaderValue) return null;

  const value = { serviceId, endpoint, authHeaderName, authHeaderValue };
  pipelineCache.set(cacheKey, { ts: Date.now(), value });
  return value;
}

/**
 * Transcribes spoken audio using Bhashini ASR if configured. Returns null when unavailable.
 */
async function bhashiniASR({ audioBase64, audioFormat = 'wav', language = 'hi' }) {
  const lang = getLanguageInfo(language);
  const cfg = await getPipelineConfig('asr', lang.bhashiniCode).catch(() => null);
  if (!cfg) return null;

  const payload = {
    pipelineTasks: [
      {
        taskType: 'asr',
        config: {
          language: { sourceLanguage: lang.bhashiniCode },
          serviceId: cfg.serviceId,
          audioFormat,
          samplingRate: 16000,
        },
      },
    ],
    inputData: {
      audio: [{ audioContent: audioBase64 }],
    },
  };

  const response = await fetch(cfg.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [cfg.authHeaderName]: cfg.authHeaderValue,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const transcript = data?.pipelineResponse?.[0]?.output?.[0]?.source?.trim() || '';
  if (!transcript) return null;
  return { transcript, provider: 'bhashini', language: lang.bhashiniCode };
}

/**
 * Synthesizes speech using Bhashini TTS if configured. Returns null when unavailable.
 */
async function bhashiniTTS({ text, language = 'hi', gender = 'female' }) {
  const lang = getLanguageInfo(language);
  const cfg = await getPipelineConfig('tts', lang.bhashiniCode).catch(() => null);
  if (!cfg) return null;

  const payload = {
    pipelineTasks: [
      {
        taskType: 'tts',
        config: {
          language: { sourceLanguage: lang.bhashiniCode },
          serviceId: cfg.serviceId,
          gender,
          samplingRate: 16000,
          audioFormat: 'wav',
        },
      },
    ],
    inputData: {
      input: [{ source: String(text || '').slice(0, 900) }],
    },
  };

  const response = await fetch(cfg.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      [cfg.authHeaderName]: cfg.authHeaderValue,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const audioBase64 = data?.pipelineResponse?.[0]?.audio?.[0]?.audioContent || '';
  if (!audioBase64) return null;
  return {
    audioBase64,
    mimeType: 'audio/wav',
    provider: 'bhashini',
    language: lang.bhashiniCode,
  };
}

module.exports = {
  getBhashiniCredentials,
  bhashiniASR,
  bhashiniTTS,
};
