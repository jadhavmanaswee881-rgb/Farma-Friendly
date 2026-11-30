'use strict';

/**
 * Metadata for all 22 official Indian Scheduled Languages, Indian English,
 * and common regional farming dialects.
 */
const LANGUAGE_META = {
  en: { code: 'en', name: 'English (India)', nativeName: 'English', speechLocale: 'en-IN', bhashiniCode: 'en', rtl: false },
  as: { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', speechLocale: 'as-IN', bhashiniCode: 'as', rtl: false },
  bn: { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', speechLocale: 'bn-IN', bhashiniCode: 'bn', rtl: false },
  brx: { code: 'brx', name: 'Bodo', nativeName: 'बड़ो', speechLocale: 'brx-IN', bhashiniCode: 'brx', rtl: false },
  doi: { code: 'doi', name: 'Dogri', nativeName: 'डोगरी', speechLocale: 'doi-IN', bhashiniCode: 'doi', rtl: false },
  gu: { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', speechLocale: 'gu-IN', bhashiniCode: 'gu', rtl: false },
  hi: { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', speechLocale: 'hi-IN', bhashiniCode: 'hi', rtl: false },
  kn: { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', speechLocale: 'kn-IN', bhashiniCode: 'kn', rtl: false },
  ks: { code: 'ks', name: 'Kashmiri', nativeName: 'कॉशुर', speechLocale: 'ks-IN', bhashiniCode: 'ks', rtl: true },
  kok: { code: 'kok', name: 'Konkani', nativeName: 'कोंकणी', speechLocale: 'kok-IN', bhashiniCode: 'kok', rtl: false },
  mai: { code: 'mai', name: 'Maithili', nativeName: 'मैथिली', speechLocale: 'mai-IN', bhashiniCode: 'mai', rtl: false },
  ml: { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', speechLocale: 'ml-IN', bhashiniCode: 'ml', rtl: false },
  mni: { code: 'mni', name: 'Manipuri (Meitei)', nativeName: 'মেইতেই', speechLocale: 'mni-IN', bhashiniCode: 'mni', rtl: false },
  mr: { code: 'mr', name: 'Marathi', nativeName: 'मराठी', speechLocale: 'mr-IN', bhashiniCode: 'mr', rtl: false },
  ne: { code: 'ne', name: 'Nepali', nativeName: 'नेपाली', speechLocale: 'ne-NP', bhashiniCode: 'ne', rtl: false },
  or: { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', speechLocale: 'or-IN', bhashiniCode: 'or', rtl: false },
  pa: { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', speechLocale: 'pa-IN', bhashiniCode: 'pa', rtl: false },
  sa: { code: 'sa', name: 'Sanskrit', nativeName: 'संस्कृतम्', speechLocale: 'sa-IN', bhashiniCode: 'sa', rtl: false },
  sat: { code: 'sat', name: 'Santali', nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ', speechLocale: 'sat-IN', bhashiniCode: 'sat', rtl: false },
  sd: { code: 'sd', name: 'Sindhi', nativeName: 'سنڌي', speechLocale: 'sd-IN', bhashiniCode: 'sd', rtl: true },
  ta: { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', speechLocale: 'ta-IN', bhashiniCode: 'ta', rtl: false },
  te: { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', speechLocale: 'te-IN', bhashiniCode: 'te', rtl: false },
  ur: { code: 'ur', name: 'Urdu', nativeName: 'اردو', speechLocale: 'ur-IN', bhashiniCode: 'ur', rtl: true },
  // Regional dialects mapped to closest official language for speech APIs, while preserving dialect instruction for Gemini
  ahirani: { code: 'ahirani', name: 'Ahirani (Khandeshi)', nativeName: 'अहिराणी', speechLocale: 'mr-IN', bhashiniCode: 'mr', dialectParent: 'mr', rtl: false },
  awadhi: { code: 'awadhi', name: 'Awadhi', nativeName: 'अवधी', speechLocale: 'hi-IN', bhashiniCode: 'hi', dialectParent: 'hi', rtl: false },
  bhojpuri: { code: 'bhojpuri', name: 'Bhojpuri', nativeName: 'भोजपुरी', speechLocale: 'hi-IN', bhashiniCode: 'hi', dialectParent: 'hi', rtl: false },
  braj: { code: 'braj', name: 'Braj Bhasha', nativeName: 'ब्रज', speechLocale: 'hi-IN', bhashiniCode: 'hi', dialectParent: 'hi', rtl: false },
  haryanvi: { code: 'haryanvi', name: 'Haryanvi', nativeName: 'हरियाणवी', speechLocale: 'hi-IN', bhashiniCode: 'hi', dialectParent: 'hi', rtl: false },
  malvani: { code: 'malvani', name: 'Malvani', nativeName: 'मालवणी', speechLocale: 'mr-IN', bhashiniCode: 'mr', dialectParent: 'mr', rtl: false },
  marwari: { code: 'marwari', name: 'Marwari', nativeName: 'मारवाड़ी', speechLocale: 'hi-IN', bhashiniCode: 'hi', dialectParent: 'hi', rtl: false },
  mewari: { code: 'mewari', name: 'Mewari', nativeName: 'मेवाड़ी', speechLocale: 'hi-IN', bhashiniCode: 'hi', dialectParent: 'hi', rtl: false },
  tulu: { code: 'tulu', name: 'Tulu', nativeName: 'ತುಳು', speechLocale: 'kn-IN', bhashiniCode: 'kn', dialectParent: 'kn', rtl: false },
  varhadi: { code: 'varhadi', name: 'Varhadi', nativeName: 'वऱ्हाडी', speechLocale: 'mr-IN', bhashiniCode: 'mr', dialectParent: 'mr', rtl: false },
};

function getLanguageInfo(code, dialectHint = '') {
  const safeCode = typeof code === 'string' ? code.trim().slice(0, 30) : 'en';
  const meta = LANGUAGE_META[safeCode] || LANGUAGE_META.en;
  const cleanHint = typeof dialectHint === 'string' ? dialectHint.trim().slice(0, 80) : '';
  return {
    ...meta,
    dialectHint: cleanHint || (meta.dialectParent ? meta.name : ''),
  };
}

module.exports = {
  LANGUAGE_META,
  getLanguageInfo,
};
