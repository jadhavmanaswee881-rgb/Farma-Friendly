'use strict';

const { getLanguageInfo } = require('./languages');
const { hasValidKey, plainText, parseStructuredDiagnosis } = require('./gemini');

function getOpenAIConfig() {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  return {
    apiKey,
    configured: hasValidKey(apiKey),
    chatModel: (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
    sttModel: (process.env.OPENAI_STT_MODEL || 'whisper-1').trim(),
    ttsModel: (process.env.OPENAI_TTS_MODEL || 'tts-1').trim(),
    ttsVoice: (process.env.OPENAI_TTS_VOICE || 'alloy').trim(),
  };
}

/**
 * Transcribes spoken audio using OpenAI Whisper / Audio Transcriptions API.
 */
async function openaiTranscribe({ audioBase64, mimeType = 'audio/webm', language = 'en', apiKey = '' }) {
  const cfg = getOpenAIConfig();
  const key = (apiKey || cfg.apiKey || '').trim();
  if (!hasValidKey(key) || !audioBase64) return null;

  const cleanMime = String(mimeType || 'audio/webm').split(';')[0];
  const ext = cleanMime.includes('wav')
    ? 'wav'
    : cleanMime.includes('mp3') || cleanMime.includes('mpeg')
      ? 'mp3'
      : cleanMime.includes('mp4')
        ? 'mp4'
        : cleanMime.includes('ogg')
          ? 'ogg'
          : 'webm';

  const bytes = Buffer.from(audioBase64, 'base64');
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: cleanMime }), `voice.${ext}`);
  form.append('model', cfg.sttModel);

  const lang = getLanguageInfo(language);
  const iso2 = (lang.bhashiniCode || 'en').slice(0, 2);
  // Whisper accepts standard ISO-639-1 codes for major languages
  if (/^[a-z]{2}$/.test(iso2) && !['br', 'do', 'ko', 'ma', 'mn', 'sa'].includes(iso2)) {
    form.append('language', iso2);
  }

  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
    },
    body: form,
    signal: AbortSignal.timeout(25000),
  });

  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const transcript = String(data?.text || '').trim();
  if (!transcript) return null;
  return { transcript, provider: 'openai-whisper' };
}

/**
 * Answers farming voice/text questions via ChatGPT (OpenAI Chat Completions)
 * with dialect & code-mixed Indian speech normalization and multi-turn history.
 */
async function openaiChat({
  text,
  language = 'en',
  dialectHint = '',
  history = [],
  farmContext = {},
  apiKey = '',
}) {
  const cfg = getOpenAIConfig();
  const key = (apiKey || cfg.apiKey || '').trim();
  if (!hasValidKey(key)) {
    throw Object.assign(new Error('OPENAI_API_KEY is not configured.'), { status: 503, code: 'NO_KEY' });
  }

  const lang = getLanguageInfo(language, dialectHint);
  const dialectNote = lang.dialectHint
    ? `Understand regional dialect (${lang.dialectHint}) or code-mixed Indian speech, normalize intent internally, and respond in ${lang.name}.`
    : `Understand code-mixed or regional phrasing naturally and reply in ${lang.name} (${lang.nativeName}).`;

  const ctx = [];
  if (farmContext?.district) ctx.push(`District: ${String(farmContext.district).slice(0, 80)}`);
  if (farmContext?.crop) ctx.push(`Crop: ${String(farmContext.crop).slice(0, 80)}`);
  if (farmContext?.land) ctx.push(`Area: ${String(farmContext.land).slice(0, 40)}`);

  const systemPrompt = [
    'You are FARMA-FRIENDLY, a practical Indian farming assistant.',
    dialectNote,
    'Answer in 2 to 5 short sentences (under 110 words), plain text only without markdown asterisks or headings.',
    'Never invent exact pesticide/fertilizer chemical doses; advise verifying labels and doses with the local KVK or agriculture officer.',
    ctx.length ? `Farmer context: ${ctx.join(' | ')}` : '',
  ].filter(Boolean).join(' ');

  const messages = [
    { role: 'system', content: systemPrompt },
    ...((Array.isArray(history) ? history : [])
      .slice(-8)
      .filter(m => m && (m.role === 'user' || m.role === 'model' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
      .map(m => ({
        role: m.role === 'model' ? 'assistant' : m.role,
        content: m.text.trim().slice(0, 1200),
      }))),
    { role: 'user', content: String(text || '').trim().slice(0, 4000) },
  ];

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: cfg.chatModel,
      messages,
      temperature: 0.45,
      max_tokens: 450,
    }),
    signal: AbortSignal.timeout(30000),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(data.error?.message || `OpenAI HTTP ${response.status}`), {
      status: response.status === 429 ? 429 : 502,
    });
  }

  const answer = plainText(data.choices?.[0]?.message?.content || '');
  if (!answer) throw Object.assign(new Error('ChatGPT returned empty output.'), { status: 502 });

  return {
    answer,
    model: data.model || cfg.chatModel,
    provider: 'chatgpt',
  };
}

/**
 * Generates spoken audio using OpenAI TTS API. Returns null if unconfigured or failed.
 */
async function openaiTTS({ text, apiKey = '' }) {
  const cfg = getOpenAIConfig();
  const key = (apiKey || cfg.apiKey || '').trim();
  if (!hasValidKey(key)) return null;

  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: cfg.ttsModel,
      input: String(text || '').slice(0, 900),
      voice: cfg.ttsVoice,
      response_format: 'mp3',
    }),
    signal: AbortSignal.timeout(25000),
  });

  if (!response.ok) return null;
  const buf = Buffer.from(await response.arrayBuffer());
  if (!buf.length) return null;

  return {
    audioBase64: buf.toString('base64'),
    mimeType: 'audio/mpeg',
    provider: 'openai-tts',
  };
}

/**
 * Multimodal crop photo analysis fallback using ChatGPT Vision when Gemini is unavailable.
 */
async function openaiDiagnoseCrop({
  crop,
  symptoms = '',
  imageBase64,
  mimeType = 'image/jpeg',
  language = 'en',
  dialectHint = '',
  apiKey = '',
}) {
  const cfg = getOpenAIConfig();
  const key = (apiKey || cfg.apiKey || '').trim();
  if (!hasValidKey(key)) return null;

  const lang = getLanguageInfo(language, dialectHint);
  const prompt = [
    `Analyze this ${crop} crop photo and symptoms cautiously for an Indian farmer.`,
    `Reply in ${lang.name}${lang.dialectHint ? ` (dialect hint: ${lang.dialectHint})` : ''}.`,
    `Symptoms: ${symptoms || 'Not provided'}.`,
    'Return ONLY valid JSON with keys: likelyIssue, confidenceNote, visibleClues (array), organicSteps (array), chemicalSteps (array, never invent unverified doses), consultOfficerWhen (array), summary.',
  ].join('\n');

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: cfg.chatModel,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
          ],
        },
      ],
      temperature: 0.25,
      max_tokens: 650,
    }),
    signal: AbortSignal.timeout(35000),
  });

  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return null;

  const structured = parseStructuredDiagnosis(content, crop);
  return {
    crop,
    symptoms,
    structured,
    analysis: structured.summary || structured.likelyIssue,
    model: data.model || cfg.chatModel,
    isFallback: false,
    provider: 'chatgpt',
    notice: '',
    createdAt: new Date().toISOString(),
  };
}

module.exports = {
  getOpenAIConfig,
  openaiTranscribe,
  openaiChat,
  openaiTTS,
  openaiDiagnoseCrop,
};
