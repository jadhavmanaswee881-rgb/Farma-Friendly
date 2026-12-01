'use strict';

const marketCache = new Map();
const MARKET_CACHE_TTL_MS = 30 * 60 * 1000;

const COMMODITY_ALIASES = {
  soybean: ['Soyabean', 'Soybean'],
  soyabean: ['Soyabean', 'Soybean'],
  rice: ['Rice', 'Paddy(Dhan)(Common)', 'Paddy(Dhan)(Basmati)'],
  paddy: ['Paddy(Dhan)(Common)', 'Rice', 'Paddy(Dhan)(Basmati)'],
  wheat: ['Wheat'],
  cotton: ['Cotton'],
  onion: ['Onion'],
  tomato: ['Tomato'],
  potato: ['Potato'],
  maize: ['Maize'],
  mustard: ['Mustard'],
  tur: ['Arhar (Tur/Red Gram)(Whole)', 'Arhar Dal(Tur Dal)'],
  arhar: ['Arhar (Tur/Red Gram)(Whole)', 'Arhar Dal(Tur Dal)'],
  chana: ['Bengal Gram(Gram)(Whole)', 'Bengal Gram Dal (Chana Dal)'],
  gram: ['Bengal Gram(Gram)(Whole)', 'Bengal Gram Dal (Chana Dal)'],
  groundnut: ['Groundnut'],
  chilli: ['Green Chilli', 'Dry Chillies'],
  banana: ['Banana'],
  sugarcane: ['Sugarcane'],
  garlic: ['Garlic'],
  ginger: ['Ginger(Green)'],
};

/**
 * Curated realistic sample fallback dataset used when DATA_GOV_IN_API_KEY is missing
 * or when upstream AGMARKNET / data.gov.in is rate-limited/unreachable.
 */
const SAMPLE_MANDI_RECORDS = [
  { state: 'Maharashtra', district: 'Nashik', market: 'Lasalgaon', commodity: 'Onion', variety: 'Red', grade: 'FAQ', minPrice: 1450, maxPrice: 2350, modalPrice: 1980 },
  { state: 'Maharashtra', district: 'Nashik', market: 'Pimpalgaon', commodity: 'Onion', variety: 'Pole', grade: 'FAQ', minPrice: 1500, maxPrice: 2420, modalPrice: 2050 },
  { state: 'Maharashtra', district: 'Nashik', market: 'Nashik', commodity: 'Tomato', variety: 'Hybrid', grade: 'FAQ', minPrice: 900, maxPrice: 1650, modalPrice: 1320 },
  { state: 'Maharashtra', district: 'Latur', market: 'Latur', commodity: 'Soyabean', variety: 'Yellow', grade: 'FAQ', minPrice: 4250, maxPrice: 4680, modalPrice: 4520 },
  { state: 'Maharashtra', district: 'Amravati', market: 'Amravati', commodity: 'Cotton', variety: 'H-4(A)', grade: 'Medium', minPrice: 6850, maxPrice: 7350, modalPrice: 7120 },
  { state: 'Maharashtra', district: 'Pune', market: 'Pune', commodity: 'Tomato', variety: 'Local', grade: 'FAQ', minPrice: 1000, maxPrice: 1750, modalPrice: 1400 },
  { state: 'Maharashtra', district: 'Akola', market: 'Akola', commodity: 'Arhar (Tur/Red Gram)(Whole)', variety: 'Red', grade: 'FAQ', minPrice: 7100, maxPrice: 7850, modalPrice: 7520 },
  { state: 'Madhya Pradesh', district: 'Indore', market: 'Indore', commodity: 'Soyabean', variety: 'Yellow', grade: 'FAQ', minPrice: 4180, maxPrice: 4620, modalPrice: 4460 },
  { state: 'Madhya Pradesh', district: 'Ujjain', market: 'Ujjain', commodity: 'Wheat', variety: 'Lokwan', grade: 'FAQ', minPrice: 2420, maxPrice: 2780, modalPrice: 2610 },
  { state: 'Madhya Pradesh', district: 'Sehore', market: 'Sehore', commodity: 'Bengal Gram(Gram)(Whole)', variety: 'Desi', grade: 'FAQ', minPrice: 5450, maxPrice: 6150, modalPrice: 5840 },
  { state: 'Madhya Pradesh', district: 'Mandsaur', market: 'Mandsaur', commodity: 'Garlic', variety: 'Desi', grade: 'FAQ', minPrice: 5200, maxPrice: 8900, modalPrice: 7150 },
  { state: 'Punjab', district: 'Ludhiana', market: 'Khanna', commodity: 'Wheat', variety: 'Dara', grade: 'FAQ', minPrice: 2275, maxPrice: 2510, modalPrice: 2425 },
  { state: 'Punjab', district: 'Amritsar', market: 'Amritsar', commodity: 'Paddy(Dhan)(Common)', variety: 'Basmati 1121', grade: 'FAQ', minPrice: 3450, maxPrice: 3980, modalPrice: 3740 },
  { state: 'Haryana', district: 'Karnal', market: 'Karnal', commodity: 'Paddy(Dhan)(Common)', variety: 'PR-126', grade: 'FAQ', minPrice: 2300, maxPrice: 2480, modalPrice: 2390 },
  { state: 'Haryana', district: 'Hisar', market: 'Hisar', commodity: 'Mustard', variety: 'Black', grade: 'FAQ', minPrice: 5350, maxPrice: 5920, modalPrice: 5680 },
  { state: 'Uttar Pradesh', district: 'Agra', market: 'Agra', commodity: 'Potato', variety: '3797', grade: 'FAQ', minPrice: 1120, maxPrice: 1580, modalPrice: 1360 },
  { state: 'Uttar Pradesh', district: 'Varanasi', market: 'Varanasi', commodity: 'Rice', variety: 'Common', grade: 'FAQ', minPrice: 2850, maxPrice: 3320, modalPrice: 3080 },
  { state: 'Uttar Pradesh', district: 'Kanpur', market: 'Kanpur(Grain)', commodity: 'Wheat', variety: 'Dara', grade: 'FAQ', minPrice: 2340, maxPrice: 2560, modalPrice: 2455 },
  { state: 'Gujarat', district: 'Rajkot', market: 'Gondal', commodity: 'Groundnut', variety: 'Bold', grade: 'FAQ', minPrice: 5400, maxPrice: 6350, modalPrice: 5920 },
  { state: 'Gujarat', district: 'Rajkot', market: 'Rajkot', commodity: 'Cotton', variety: 'Shankar-6', grade: 'FAQ', minPrice: 7050, maxPrice: 7580, modalPrice: 7340 },
  { state: 'Gujarat', district: 'Banaskantha', market: 'Deesa', commodity: 'Potato', variety: 'Badshah', grade: 'FAQ', minPrice: 1050, maxPrice: 1490, modalPrice: 1280 },
  { state: 'Rajasthan', district: 'Kota', market: 'Kota', commodity: 'Mustard', variety: 'Yellow/Black', grade: 'FAQ', minPrice: 5400, maxPrice: 5890, modalPrice: 5640 },
  { state: 'Rajasthan', district: 'Jaipur', market: 'Jaipur(F&V)', commodity: 'Onion', variety: 'Desi', grade: 'FAQ', minPrice: 1380, maxPrice: 2100, modalPrice: 1790 },
  { state: 'Karnataka', district: 'Kolar', market: 'Kolar', commodity: 'Tomato', variety: 'Hybrid', grade: 'FAQ', minPrice: 850, maxPrice: 1520, modalPrice: 1210 },
  { state: 'Karnataka', district: 'Davangere', market: 'Davangere', commodity: 'Maize', variety: 'Hybrid', grade: 'FAQ', minPrice: 2050, maxPrice: 2380, modalPrice: 2220 },
  { state: 'Karnataka', district: 'Belagavi', market: 'Belagavi', commodity: 'Sugarcane', variety: 'Local', grade: 'FAQ', minPrice: 2950, maxPrice: 3350, modalPrice: 3150 },
  { state: 'Tamil Nadu', district: 'Madurai', market: 'Madurai', commodity: 'Banana', variety: 'Poovan', grade: 'FAQ', minPrice: 1900, maxPrice: 2800, modalPrice: 2350 },
  { state: 'Tamil Nadu', district: 'Erode', market: 'Erode', commodity: 'Paddy(Dhan)(Common)', variety: 'ADT-37', grade: 'FAQ', minPrice: 2180, maxPrice: 2520, modalPrice: 2360 },
  { state: 'Telangana', district: 'Khammam', market: 'Khammam', commodity: 'Green Chilli', variety: 'Teja', grade: 'FAQ', minPrice: 4100, maxPrice: 5600, modalPrice: 4850 },
  { state: 'Telangana', district: 'Warangal', market: 'Warangal', commodity: 'Cotton', variety: 'MCU-5', grade: 'FAQ', minPrice: 6900, maxPrice: 7420, modalPrice: 7180 },
  { state: 'Andhra Pradesh', district: 'Guntur', market: 'Guntur', commodity: 'Green Chilli', variety: '334', grade: 'FAQ', minPrice: 4200, maxPrice: 5850, modalPrice: 5050 },
  { state: 'Andhra Pradesh', district: 'Kurnool', market: 'Kurnool', commodity: 'Maize', variety: 'Yellow', grade: 'FAQ', minPrice: 2080, maxPrice: 2340, modalPrice: 2210 },
  { state: 'West Bengal', district: 'Hooghly', market: 'Champadanga', commodity: 'Potato', variety: 'Jyoti', grade: 'FAQ', minPrice: 1250, maxPrice: 1720, modalPrice: 1490 },
  { state: 'West Bengal', district: 'Burdwan', market: 'Kalna', commodity: 'Rice', variety: 'Swarna', grade: 'FAQ', minPrice: 2780, maxPrice: 3250, modalPrice: 3020 },
  { state: 'Bihar', district: 'Purnea', market: 'Gulabbagh', commodity: 'Maize', variety: 'Yellow', grade: 'FAQ', minPrice: 2120, maxPrice: 2410, modalPrice: 2260 },
  { state: 'Odisha', district: 'Cuttack', market: 'Cuttack', commodity: 'Paddy(Dhan)(Common)', variety: 'Common', grade: 'FAQ', minPrice: 2183, maxPrice: 2360, modalPrice: 2280 },
];

function formatSampleDate(daysAgo = 0) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function titleCase(str) {
  return String(str || '')
    .trim()
    .replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

function expandCommodityQueries(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return [];
  const lower = clean.toLowerCase();
  const candidates = new Set();
  if (COMMODITY_ALIASES[lower]) {
    for (const c of COMMODITY_ALIASES[lower]) candidates.add(c);
  }
  candidates.add(titleCase(clean));
  candidates.add(clean);
  return [...candidates];
}

function arrivalTime(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value || '');
  return match
    ? Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]))
    : Date.parse(value || '') || 0;
}

function normalizeRow(row) {
  const minPrice = Number(row.min_price ?? row.Min_x0020_Price ?? row.minPrice);
  const maxPrice = Number(row.max_price ?? row.Max_x0020_Price ?? row.maxPrice);
  const modalPrice = Number(row.modal_price ?? row.Modal_x0020_Price ?? row.modalPrice);
  return {
    state: String(row.state ?? row.State ?? '').trim(),
    district: String(row.district ?? row.District ?? '').trim(),
    market: String(row.market ?? row.Market ?? '').trim(),
    commodity: String(row.commodity ?? row.Commodity ?? '').trim(),
    variety: String(row.variety ?? row.Variety ?? '').trim(),
    grade: String(row.grade ?? row.Grade ?? '').trim(),
    arrivalDate: String(row.arrival_date ?? row.Arrival_Date ?? row.arrivalDate ?? '').trim(),
    minPrice: Number.isFinite(minPrice) ? minPrice : modalPrice,
    maxPrice: Number.isFinite(maxPrice) ? maxPrice : modalPrice,
    modalPrice,
    unit: '₹/quintal',
  };
}

function filterFallbackRecords({ commodity, state, district }) {
  const cropTerms = new Set(expandCommodityQueries(commodity).map(s => s.toLowerCase()));
  const rawLower = String(commodity || '').trim().toLowerCase();
  const stateLower = String(state || '').trim().toLowerCase();
  const distLower = String(district || '').split(',')[0].trim().toLowerCase();

  const recentDate = formatSampleDate(0);
  const all = SAMPLE_MANDI_RECORDS.map((r, i) => ({
    ...r,
    arrivalDate: i % 3 === 0 ? recentDate : formatSampleDate(1),
    unit: '₹/quintal',
  }));

  const matchesCrop = (r) => {
    if (!rawLower) return true;
    const c = r.commodity.toLowerCase();
    if (c.includes(rawLower)) return true;
    for (const term of cropTerms) {
      if (c.includes(term) || term.includes(c)) return true;
    }
    return false;
  };

  let filtered = all.filter(r => matchesCrop(r)
    && (!stateLower || r.state.toLowerCase().includes(stateLower))
    && (!distLower || r.district.toLowerCase().includes(distLower) || r.market.toLowerCase().includes(distLower)));

  // Relax district if no exact district match, keeping state + crop
  if (!filtered.length && distLower) {
    filtered = all.filter(r => matchesCrop(r) && (!stateLower || r.state.toLowerCase().includes(stateLower)));
  }
  // Relax state if still empty, keeping crop
  if (!filtered.length && stateLower) {
    filtered = all.filter(r => matchesCrop(r));
  }
  // If an unlisted crop was entered, synthesize a cautious reference entry so UI remains helpful
  if (!filtered.length && rawLower) {
    const label = titleCase(commodity);
    filtered = [
      {
        state: state ? titleCase(state) : 'Maharashtra',
        district: district ? titleCase(district.split(',')[0]) : 'Regional Mandi',
        market: district ? `${titleCase(district.split(',')[0])} APMC` : 'Reference Mandi',
        commodity: label,
        variety: 'FAQ',
        grade: 'Sample',
        arrivalDate: recentDate,
        minPrice: 2200,
        maxPrice: 2750,
        modalPrice: 2480,
        unit: '₹/quintal',
      },
    ];
  }
  return filtered;
}

async function fetchDataGov({ apiKey, commodity, state, district }) {
  const url = new URL('https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070');
  url.searchParams.set('api-key', apiKey);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '200');
  if (commodity) url.searchParams.set('filters[commodity]', commodity);
  if (state) url.searchParams.set('filters[state]', state);
  if (district) url.searchParams.set('filters[district]', district);

  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw Object.assign(new Error(`AGMARKNET upstream returned HTTP ${response.status}`), { status: response.status });
  }
  return response.json();
}

async function getMandiPrices({ commodity, state = '', district = '', apiKey = '' }) {
  const cleanCrop = String(commodity || '').trim().slice(0, 100);
  if (!cleanCrop) {
    throw Object.assign(new Error('Crop is required'), { status: 400 });
  }
  const cleanState = String(state || '').trim().slice(0, 80);
  const cleanDistrict = String(district || '').split(',')[0].trim().slice(0, 80);
  const cacheKey = `${cleanCrop.toLowerCase()}|${cleanState.toLowerCase()}|${cleanDistrict.toLowerCase()}`;

  const cached = marketCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < MARKET_CACHE_TTL_MS) {
    return { ...cached.payload, cacheHit: true };
  }

  const validKey = Boolean(apiKey && apiKey !== 'LOCAL_KEY_NOT_CONFIGURED');
  let liveNotice = '';

  if (validKey) {
    try {
      const candidates = expandCommodityQueries(cleanCrop);
      let rawRecords = [];
      let total = 0;

      for (const candidate of candidates) {
        let data = await fetchDataGov({
          apiKey,
          commodity: candidate,
          state: cleanState ? titleCase(cleanState) : '',
          district: cleanDistrict ? titleCase(cleanDistrict) : '',
        });
        rawRecords = data.records || [];
        total = Number(data.total) || rawRecords.length;

        // Relax district filter if nothing returned for specific district
        if (!rawRecords.length && cleanDistrict) {
          data = await fetchDataGov({
            apiKey,
            commodity: candidate,
            state: cleanState ? titleCase(cleanState) : '',
            district: '',
          });
          rawRecords = data.records || [];
          total = Number(data.total) || rawRecords.length;
        }
        // Relax state filter if still empty
        if (!rawRecords.length && cleanState) {
          data = await fetchDataGov({
            apiKey,
            commodity: candidate,
            state: '',
            district: '',
          });
          rawRecords = data.records || [];
          total = Number(data.total) || rawRecords.length;
        }
        if (rawRecords.length) break;
      }

      const records = rawRecords
        .map(normalizeRow)
        .filter(r => Number.isFinite(r.modalPrice) && r.modalPrice > 0);
      records.sort((a, b) => arrivalTime(b.arrivalDate) - arrivalTime(a.arrivalDate));

      if (records.length) {
        const payload = {
          records: records.slice(0, 100),
          total: total || records.length,
          source: 'AGMARKNET via data.gov.in',
          isFallback: false,
          cacheHit: false,
          fetchedAt: new Date().toISOString(),
          notice: '',
        };
        marketCache.set(cacheKey, { ts: Date.now(), payload });
        return payload;
      }
      liveNotice = 'No live AGMARKNET rows matched this filter today; showing sample reference prices.'
    } catch (err) {
    console.error('[AGMARKNET] Fetch error:', err);
    console.error('[AGMARKNET] Error cause:', err?.cause);

      if (cached) {
        return {
          ...cached.payload,
          cacheHit: true,
          notice: `Showing cached live prices (${err.message}).`,
        };
      }
      liveNotice = `Live AGMARKNET fetch unavailable (${err.message}); showing sample fallback prices.`;
    }
  } else {
    liveNotice = 'Sample fallback dataset (set DATA_GOV_IN_API_KEY in functions/.secret.local for live AGMARKNET rates).';
  }

  const fallbackRecords = filterFallbackRecords({
    commodity: cleanCrop,
    state: cleanState,
    district: cleanDistrict,
  });

  return {
    records: fallbackRecords,
    total: fallbackRecords.length,
    source: 'Sample mandi reference dataset',
    isFallback: true,
    cacheHit: false,
    fetchedAt: new Date().toISOString(),
    notice: liveNotice,
  };
}

module.exports = {
  SAMPLE_MANDI_RECORDS,
  expandCommodityQueries,
  filterFallbackRecords,
  getMandiPrices,
};
