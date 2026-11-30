'use strict';

const { bhashiniASR, bhashiniTTS } = require('./bhashini');
const {
  hasValidKey,
  assistantChat,
  diagnoseCrop,
  buildFallbackChatAnswer,
  buildFallbackDiagnosis,
  geminiTranscribe,
  geminiTTS,
} = require('./gemini');
const {
  openaiTranscribe,
  openaiChat,
  openaiTTS,
  openaiDiagnoseCrop,
} = require('./openai');

function normalizeProvider(raw) {
  const val = String(raw || process.env.AI_VOICE_PROVIDER || 'auto').trim().toLowerCase();
  if (val === 'openai' || val === 'chatgpt') return 'openai';
  if (val === 'gemini') return 'gemini';
  if (val === 'bhashini') return 'bhashini';
  return 'auto';
}

/**
 * Multi-provider Speech-to-Text + Chat + Dialect Normalization.
 * Supports Gemini, ChatGPT (OpenAI), Bhashini ASR, and safe offline fallback.
 */
async function runVoiceAssistant({
  text = '',
  audioBase64 = '',
  mimeType = 'audio/webm',
  language = 'en',
  dialectHint = '',
  history = [],
  farmContext = {},
  preferredProvider = 'auto',
  geminiKey = '',
  openaiKey = '',
}) {
  const mode = normalizeProvider(preferredProvider);
  let transcript = String(text || '').trim();
  let sttProvider = transcript ? 'text' : 'none';

  // 1) Speech-to-Text chain if audio was recorded
  if (!transcript && audioBase64) {
    const audioFormat = mimeType.includes('wav') ? 'wav' : mimeType.includes('mp3') ? 'mp3' : 'webm';
    const tryBhashini = () => bhashiniASR({ audioBase64, audioFormat, language }).catch(() => null);
    const tryGemini = () => geminiTranscribe({ audioBase64, mimeType, language, dialectHint, apiKey: geminiKey }).catch(() => null);
    const tryOpenAI = () => openaiTranscribe({ audioBase64, mimeType, language, apiKey: openaiKey }).catch(() => null);

    // Auto mode: OpenAI (ChatGPT Whisper) → Gemini → Bhashini
    const sttChain = mode === 'openai'
      ? [tryOpenAI, tryGemini, tryBhashini]
      : mode === 'gemini'
        ? [tryGemini, tryOpenAI, tryBhashini]
        : mode === 'bhashini'
          ? [tryBhashini, tryGemini, tryOpenAI]
          : [tryOpenAI, tryGemini, tryBhashini];

    for (const step of sttChain) {
      const res = await step();
      if (res?.transcript) {
        transcript = res.transcript;
        sttProvider = res.provider;
        break;
      }
    }
  }

  if (!transcript) {
    if (audioBase64) {
      return {
        ...buildFallbackChatAnswer({ text: 'Voice question', language, dialectHint }),
        transcript: 'Voice recording received (configure Bhashini, Gemini, or OpenAI key for audio transcription, or use browser mic / text).',
        sttProvider: 'fallback',
      };
    }
    throw Object.assign(new Error('No speech or question text was provided.'), { status: 400 });
  }

  // 2) Chat / Dialect Normalization chain
  const callGemini = async () => {
    if (!hasValidKey(geminiKey)) return null;
    const res = await assistantChat({
      text: transcript,
      language,
      dialectHint,
      history,
      farmContext,
      apiKey: geminiKey,
    });
    return res && !res.isFallback ? { ...res, sttProvider } : null;
  };

  const callOpenAI = async () => {
    if (!hasValidKey(openaiKey)) return null;
    const res = await openaiChat({
      text: transcript,
      language,
      dialectHint,
      history,
      farmContext,
      apiKey: openaiKey,
    });
    return res
      ? {
          transcript,
          normalizedQuestion: transcript,
          answer: res.answer,
          model: res.model,
          sttProvider,
          isFallback: false,
          provider: res.provider,
          notice: '',
        }
      : null;
  };

  const chatChain = mode === 'openai' ? [callOpenAI, callGemini] : [callGemini, callOpenAI];

  for (const run of chatChain) {
    try {
      const out = await run();
      if (out) return out;
    } catch {
      // Try next provider seamlessly
    }
  }

  return {
    ...buildFallbackChatAnswer({ text: transcript, language, dialectHint }),
    sttProvider,
  };
}

/**
 * Multi-provider Text-to-Speech chain: OpenAI TTS → Gemini TTS → Bhashini → browser Web Speech fallback.
 */
async function runTextToSpeech({
  text,
  language = 'en',
  preferredProvider = 'auto',
  geminiKey = '',
  openaiKey = '',
}) {
  const mode = normalizeProvider(preferredProvider);
  const tryBhashini = () => bhashiniTTS({ text, language }).catch(() => null);
  const tryGemini = () => geminiTTS({ text, language, apiKey: geminiKey }).catch(() => null);
  const tryOpenAI = () => openaiTTS({ text, apiKey: openaiKey }).catch(() => null);

  // Auto mode: OpenAI TTS → Gemini TTS → Bhashini TTS
  const ttsChain = mode === 'openai'
    ? [tryOpenAI, tryGemini, tryBhashini]
    : mode === 'gemini'
      ? [tryGemini, tryOpenAI, tryBhashini]
      : mode === 'bhashini'
        ? [tryBhashini, tryGemini, tryOpenAI]
        : [tryOpenAI, tryGemini, tryBhashini];

  for (const step of ttsChain) {
    const audio = await step();
    if (audio?.audioBase64) return audio;
  }

  return {
    provider: 'browser-fallback',
    audioBase64: '',
    mimeType: '',
  };
}

/**
 * Multimodal crop photo analysis chain: Gemini Vision -> ChatGPT Vision -> safe local checklist.
 */
async function runCropDiagnosis({
  crop,
  symptoms = '',
  imageBase64,
  mimeType = 'image/jpeg',
  language = 'en',
  dialectHint = '',
  geminiKey = '',
  openaiKey = '',
}) {
  if (hasValidKey(geminiKey)) {
    const gRes = await diagnoseCrop({
      crop,
      symptoms,
      imageBase64,
      mimeType,
      language,
      dialectHint,
      apiKey: geminiKey,
    });
    if (gRes && !gRes.isFallback) return gRes;
  }

  if (hasValidKey(openaiKey)) {
    const oRes = await openaiDiagnoseCrop({
      crop,
      symptoms,
      imageBase64,
      mimeType,
      language,
      dialectHint,
      apiKey: openaiKey,
    }).catch(() => null);
    if (oRes && !oRes.isFallback) return oRes;
  }

  return buildFallbackDiagnosis({ crop, symptoms, language });
}

module.exports = {
  normalizeProvider,
  runVoiceAssistant,
  runTextToSpeech,
  runCropDiagnosis,
};
