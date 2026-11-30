'use strict';

const { getLanguageInfo } = require('./languages');

const DEFAULT_MODEL_CANDIDATES = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
];

let discoveredModelsCache = { ts: 0, models: [] };

function hasValidKey(key) {
  const k = String(key || '').trim();
  return Boolean(k && !k.startsWith('LOCAL_KEY_') && !k.startsWith('PASTE_') && k !== 'your-key');
}

function plainText(value) {
  return String(value || '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.*?)\*\*/gs, '$1')
    .replace(/\*(.*?)\*/gs, '$1')
    .replace(/^\s*[-*•]\s*/gm, '')
    .replace(/[`_~]/g, '')
    .trim();
}

async function discoverFlashModels(apiKey) {
  if (Date.now() - discoveredModelsCache.ts < 30 * 60 * 1000 && discoveredModelsCache.models.length) {
    return discoveredModelsCache.models;
  }
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=50', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    const models = (data.models || [])
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map(m => String(m.name || '').replace(/^models\//, ''))
      .filter(name => /flash/i.test(name) && !/tts|image|thinking|live|audio/i.test(name));
    if (models.length) {
      discoveredModelsCache = { ts: Date.now(), models };
    }
    return models;
  } catch {
    return [];
  }
}

async function callGenerateContent({ contents, systemInstruction, apiKey, responseMimeType = '' }) {
  if (!hasValidKey(apiKey)) {
    throw Object.assign(new Error('GEMINI_API_KEY is not configured.'), { status: 503, code: 'NO_KEY' });
  }

  const preferred = String(process.env.GEMINI_MODEL || '').trim();
  const candidates = [...new Set([
    ...(preferred ? [preferred] : []),
    ...DEFAULT_MODEL_CANDIDATES,
  ])];

  const body = {
    contents,
    ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
    generationConfig: {
      temperature: responseMimeType ? 0.25 : 0.45,
      maxOutputTokens: 750,
      ...(responseMimeType ? { responseMimeType } : {}),
    },
  };

  let lastError = null;
  let triedModels = [...candidates];

  for (let i = 0; i < triedModels.length; i++) {
    const model = triedModels[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(40000),
        });
        const data = await response.json().catch(() => ({}));

        if (response.ok) {
          const text = (data.candidates?.[0]?.content?.parts || [])
            .map(p => p.text || '')
            .join('\n')
            .trim();
          if (text) return { text, model };
          lastError = Object.assign(new Error('Gemini returned empty output.'), { status: 502 });
          break;
        }

        const errMsg = data.error?.message || `Gemini HTTP ${response.status}`;
        if ([400, 404].includes(response.status) && /model|not found|unsupported/i.test(errMsg)) {
          // Discover active free-tier flash models dynamically once
          if (i === candidates.length - 1) {
            const discovered = await discoverFlashModels(apiKey);
            for (const m of discovered) {
              if (!triedModels.includes(m)) triedModels.push(m);
            }
          }
          lastError = Object.assign(new Error(errMsg), { status: response.status });
          break;
        }

        if (response.status === 401 || response.status === 403) {
          throw Object.assign(new Error(errMsg), { status: response.status });
        }

        lastError = Object.assign(new Error(errMsg), { status: response.status === 429 ? 429 : 502 });
        if (![429, 503].includes(response.status) || attempt === 1) break;
        await new Promise(r => setTimeout(r, 600));
      } catch (err) {
        if (err.status === 401 || err.status === 403) throw err;
        lastError = err.status ? err : Object.assign(new Error('AI service timed out or is unreachable.'), { status: 502 });
        if (attempt === 1) break;
      }
    }
  }

  throw lastError || Object.assign(new Error('Gemini service unavailable.'), { status: 502 });
}

function buildFallbackChatAnswer({ text, language, dialectHint }) {
  const lang = getLanguageInfo(language, dialectHint);
  const q = String(text || '').toLowerCase();
  let advice = 'Check leaf undersides, soil moisture, and drainage first. Keep irrigation balanced in the morning and avoid spraying pesticides during windy or rainy hours.';
  if (/water|irrigat|dry|moisture|सिंच|पाणी|पानी/.test(q)) {
    advice = 'Irrigate early morning or late evening when topsoil (2–3 inches deep) feels dry. Avoid waterlogging around roots and skip watering if rain is forecast within 48 hours.';
  } else if (/yellow|leaf|spot|blight|curl|pest|worm|insect|कीड|रोग|पत्त/.test(q)) {
    advice = 'Remove heavily affected leaves, avoid overhead watering, and inspect undersides for sucking pests or fungal spots. Start with neem-based spray (azadirachtin) only as labeled, and confirm before using chemical pesticides at your local KVK.';
  } else if (/fertiliz|urea|npk|dap|manure|खाद|खत/.test(q)) {
    advice = 'Base nitrogen/phosphorus/potassium top-dressing on a recent soil health card and crop stage. Prefer split doses with organic compost rather than heavy single urea applications.';
  } else if (/price|mandi|sell|market|भाव|मंडी|बाजार/.test(q)) {
    advice = 'Compare modal prices across nearby mandis in the Markets tab, grade and dry produce properly before transport, and check arrivals before dispatching.';
  }

  return {
    transcript: text,
    normalizedQuestion: text,
    answer: `${advice} (Offline guidance in ${lang.name}: add a valid GEMINI_API_KEY in functions/.secret.local for live multilingual AI answers.)`,
    isFallback: true,
    provider: 'local-fallback',
    notice: 'Live AI unavailable; showing safe local farming guidance.',
  };
}

function buildFallbackDiagnosis({ crop, symptoms, language }) {
  const lang = getLanguageInfo(language);
  const s = `${crop} ${symptoms}`.toLowerCase();
  let likelyIssue = `Stress or foliar symptom on ${crop} (visual confirmation needed)`;
  if (/yellow|chlorosis/.test(s)) {
    likelyIssue = `Possible nutrient deficiency (nitrogen/iron), water stress, or early viral/sucking-pest stress on ${crop}`;
  } else if (/spot|blight|brown|black|rust|mildew|fung/.test(s)) {
    likelyIssue = `Possible fungal or bacterial leaf spot / blight on ${crop}`;
  } else if (/curl|aphid|thrips|whitefly|mite|borer|hole|chew/.test(s)) {
    likelyIssue = `Possible sucking pest or caterpillar damage on ${crop}`;
  }

  return {
    crop,
    symptoms,
    structured: {
      likelyIssue,
      confidenceNote: `Offline heuristic assessment (Low confidence — live Gemini Vision is unavailable for ${lang.name}). Do not treat this as a confirmed diagnosis.`,
      visibleClues: [
        symptoms ? `Reported symptoms: ${symptoms}` : 'Photo uploaded; visual inspection by AI was skipped offline.',
        'Check both upper and lower leaf surfaces, stem base, and soil moisture.',
      ],
      organicSteps: [
        'Prune and safely dispose of severely damaged leaves away from the field.',
        'Use yellow/blue sticky traps or neem oil (azadirachtin per bottle label) during cool evening hours if sucking pests are visible.',
        'Ensure proper drainage and avoid evening overhead irrigation.',
      ],
      chemicalSteps: [
        'Do not apply chemical fungicides or insecticides without confirming the exact pest/disease and crop stage.',
        'Follow only state agriculture university / CIBRC-approved label rates after KVK verification.',
      ],
      consultOfficerWhen: [
        'If symptoms spread rapidly across >15% of the plot within 2–3 days.',
        'If stem rot, wilting, or severe fruit/pod damage appears — carry a fresh sample to your nearest Krishi Vigyan Kendra (KVK) or agriculture officer.',
      ],
      summary: `${likelyIssue}. Take clear close-up photos in daylight and consult your local KVK before spraying.`,
    },
    analysis: `${likelyIssue}. Offline guidance only — configure GEMINI_API_KEY for live photo analysis.`,
    isFallback: true,
    provider: 'local-fallback',
    notice: 'Live Gemini Vision unavailable; showing safe local fallback checklist.',
    createdAt: new Date().toISOString(),
  };
}

async function assistantChat({
  text = '',
  audioBase64 = '',
  mimeType = 'audio/webm',
  language = 'en',
  dialectHint = '',
  history = [],
  farmContext = {},
  apiKey = '',
  bhashiniTranscribeFn = null,
}) {
  const lang = getLanguageInfo(language, dialectHint);
  let transcript = String(text || '').trim();
  let sttProvider = 'text';

  if (!transcript && audioBase64) {
    if (bhashiniTranscribeFn) {
      const bhashiniResult = await bhashiniTranscribeFn({
        audioBase64,
        audioFormat: mimeType.includes('wav') ? 'wav' : mimeType.includes('mp3') ? 'mp3' : 'webm',
        language: lang.code,
      }).catch(() => null);
      if (bhashiniResult?.transcript) {
        transcript = bhashiniResult.transcript;
        sttProvider = 'bhashini';
      }
    }
    if (!transcript && hasValidKey(apiKey)) {
      const safeMime = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|mp3)(;.*)?$/i.test(mimeType)
        ? mimeType.split(';')[0]
        : 'audio/webm';
      const sttRes = await callGenerateContent({
        apiKey,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: safeMime, data: audioBase64 } },
              {
                text: `Transcribe the farmer's speech faithfully. Target language: ${lang.name}${lang.dialectHint ? ` (dialect/style: ${lang.dialectHint})` : ''}. Preserve spoken regional crop terms or code-mixed Indian words accurately. Return only the spoken text, or empty string if silent.`,
              },
            ],
          },
        ],
      });
      transcript = sttRes.text.trim();
      sttProvider = 'gemini-audio';
    }
  }

  if (!transcript) {
    if (!hasValidKey(apiKey) && audioBase64) {
      return {
        ...buildFallbackChatAnswer({ text: 'Voice question', language, dialectHint }),
        transcript: 'Voice recording received (configure Bhashini or Gemini key for audio transcription, or use browser mic / text).',
      };
    }
    throw Object.assign(new Error('No speech or question text was provided.'), { status: 400 });
  }

  if (!hasValidKey(apiKey)) {
    return buildFallbackChatAnswer({ text: transcript, language, dialectHint });
  }

  const dialectGuidance = lang.dialectHint
    ? `The farmer may be speaking or typing in the ${lang.dialectHint} dialect or code-mixed Indian speech (e.g., Hinglish/regional mix). Normalize any dialect/colloquial farming terms into clear meaning internally, then reply naturally in ${lang.name} (incorporating gentle ${lang.dialectHint} warmth if helpful, while keeping the script readable).`
    : `Understand code-mixed or regional Indian phrasing naturally and reply in ${lang.name} (${lang.nativeName}).`;

  const contextParts = [];
  if (farmContext?.district) contextParts.push(`District/Location: ${String(farmContext.district).slice(0, 80)}`);
  if (farmContext?.crop) contextParts.push(`Main crop: ${String(farmContext.crop).slice(0, 80)}`);
  if (farmContext?.land) contextParts.push(`Farm size: ${String(farmContext.land).slice(0, 40)}`);

  const systemInstruction = [
    'You are FARMA-FRIENDLY, a practical, trustworthy Indian agriculture assistant.',
    dialectGuidance,
    'Keep answers concise (2 to 5 short sentences, under 110 words), plain text only (no markdown asterisks or # headings).',
    'Give immediate safe steps first. Never invent exact chemical pesticide doses, banned mixtures, or guaranteed yields.',
    'If a dose depends on soil test, crop stage, or state package of practices, state what detail is needed and advise consulting the local KVK or agriculture officer for chemical prescriptions.',
    contextParts.length ? `Farmer profile context: ${contextParts.join(' | ')}` : '',
  ].filter(Boolean).join(' ');

  const sanitizedHistory = Array.isArray(history)
    ? history
        .slice(-8)
        .filter(item => item && (item.role === 'user' || item.role === 'model') && typeof item.text === 'string' && item.text.trim())
        .map(item => ({
          role: item.role,
          parts: [{ text: item.text.trim().slice(0, 1200) }],
        }))
    : [];

  const contents = [
    ...sanitizedHistory,
    { role: 'user', parts: [{ text: transcript.slice(0, 4000) }] },
  ];

  try {
    const res = await callGenerateContent({ contents, systemInstruction, apiKey });
    return {
      transcript,
      normalizedQuestion: transcript,
      answer: plainText(res.text),
      model: res.model,
      sttProvider,
      isFallback: false,
      provider: 'gemini',
      notice: '',
    };
  } catch (err) {
    const fallback = buildFallbackChatAnswer({ text: transcript, language, dialectHint });
    fallback.notice = `Live Gemini AI unavailable (${err.message}); showing safe local guidance.`;
    return fallback;
  }
}

function parseStructuredDiagnosis(rawText, crop) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === 'object') {
      const toList = (v) => (Array.isArray(v) ? v.map(x => plainText(x)).filter(Boolean) : v ? [plainText(v)] : []);
      return {
        likelyIssue: plainText(obj.likelyIssue || obj.issue || `Possible condition on ${crop}`),
        confidenceNote: plainText(obj.confidenceNote || obj.confidence || 'Visual photo assessment only — confirm locally before treatment.'),
        visibleClues: toList(obj.visibleClues || obj.clues),
        organicSteps: toList(obj.organicSteps || obj.organic),
        chemicalSteps: toList(obj.chemicalSteps || obj.chemical),
        consultOfficerWhen: toList(obj.consultOfficerWhen || obj.consultOfficer),
        summary: plainText(obj.summary || ''),
      };
    }
  } catch {
    // Fallback if model returned plain prose
  }
  return {
    likelyIssue: `Visual check for ${crop}`,
    confidenceNote: 'Cautious AI assessment from photo; confirm with local agriculture officer.',
    visibleClues: [],
    organicSteps: [plainText(cleaned)],
    chemicalSteps: ['Verify any chemical input and exact label dose with your KVK or agriculture officer.'],
    consultOfficerWhen: ['If symptoms spread rapidly or affect stems/roots/fruit.'],
    summary: plainText(cleaned),
  };
}

async function diagnoseCrop({
  crop,
  symptoms = '',
  imageBase64,
  mimeType = 'image/jpeg',
  language = 'en',
  dialectHint = '',
  apiKey = '',
}) {
  const lang = getLanguageInfo(language, dialectHint);

  if (!hasValidKey(apiKey)) {
    return buildFallbackDiagnosis({ crop, symptoms, language });
  }

  const prompt = [
    `Analyze this ${crop} crop photo and symptoms cautiously for an Indian farmer.`,
    `Reply in ${lang.name}${lang.dialectHint ? ` (dialect hint: ${lang.dialectHint})` : ''}.`,
    `Farmer symptoms: ${symptoms || 'Not provided'}.`,
    'Return valid JSON with exact keys:',
    '{',
    '  "likelyIssue": "Short likely issue/disease/pest or abiotic stress name",',
    '  "confidenceNote": "Confidence level (Low/Medium) and caution note that photo alone is not definitive",',
    '  "visibleClues": ["1-3 short observations visible or missing in the photo"],',
    '  "organicSteps": ["2-3 practical organic / cultural / physical next steps"],',
    '  "chemicalSteps": ["1-2 cautious chemical guidance notes without inventing illegal/unverified exact doses; mention checking CIBRC label & crop stage"],',
    '  "consultOfficerWhen": ["1-2 clear signs for when to visit the local KVK / agriculture officer"],',
    '  "summary": "2-sentence plain summary in target language"',
    '}',
  ].join('\n');

  try {
    const res = await callGenerateContent({
      apiKey,
      responseMimeType: 'application/json',
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType, data: imageBase64 } },
          ],
        },
      ],
    });
    const structured = parseStructuredDiagnosis(res.text, crop);
    return {
      crop,
      symptoms,
      structured,
      analysis: structured.summary || structured.likelyIssue,
      model: res.model,
      isFallback: false,
      provider: 'gemini',
      notice: '',
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    const fallback = buildFallbackDiagnosis({ crop, symptoms, language });
    fallback.notice = `Live Gemini Vision unavailable (${err.message}); showing safe local checklist.`;
    return fallback;
  }
}

async function geminiTranscribe({ audioBase64, mimeType = 'audio/webm', language = 'en', dialectHint = '', apiKey = '' }) {
  if (!hasValidKey(apiKey) || !audioBase64) return null;
  const lang = getLanguageInfo(language, dialectHint);
  const safeMime = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|mp3)(;.*)?$/i.test(mimeType)
    ? mimeType.split(';')[0]
    : 'audio/webm';
  try {
    const sttRes = await callGenerateContent({
      apiKey,
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: safeMime, data: audioBase64 } },
            {
              text: `Transcribe the farmer's speech faithfully. Target language: ${lang.name}${lang.dialectHint ? ` (dialect/style: ${lang.dialectHint})` : ''}. Preserve spoken regional crop terms or code-mixed Indian words accurately. Return only the spoken text, or empty string if silent.`,
            },
          ],
        },
      ],
    });
    const transcript = sttRes.text.trim();
    return transcript ? { transcript, provider: 'gemini-audio' } : null;
  } catch {
    return null;
  }
}

/**
 * Attempts speech synthesis using Gemini TTS models if available on the key.
 * Returns null cleanly when unsupported so downstream TTS providers can take over.
 */
async function geminiTTS({ text, language = 'en', apiKey = '' }) {
  if (!hasValidKey(apiKey)) return null;
  const clean = plainText(text).slice(0, 900);
  if (!clean) return null;
  const lang = getLanguageInfo(language);
  const ttsModels = [
    ...(process.env.GEMINI_TTS_MODEL ? [process.env.GEMINI_TTS_MODEL.trim()] : []),
    'gemini-2.5-flash-preview-tts',
  ];

  for (const ttsModel of ttsModels) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ttsModel)}:generateContent`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `Read aloud warmly and clearly in ${lang.name}: ${clean}` }],
            },
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Kore' },
              },
            },
          },
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) continue;
      const data = await response.json().catch(() => null);
      const inline = (data?.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data)?.inlineData;
      if (inline?.data) {
        return {
          audioBase64: inline.data,
          mimeType: inline.mimeType || 'audio/wav',
          provider: 'gemini-tts',
        };
      }
    } catch {
      // Try next or fall through to OpenAI / Bhashini / Browser TTS
    }
  }
  return null;
}

module.exports = {
  hasValidKey,
  plainText,
  callGenerateContent,
  buildFallbackChatAnswer,
  buildFallbackDiagnosis,
  assistantChat,
  diagnoseCrop,
  parseStructuredDiagnosis,
  geminiTranscribe,
  geminiTTS,
};
