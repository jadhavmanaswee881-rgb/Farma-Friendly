// Client-side sample fallback dataset so Markets never crashes even when offline or without backend.

export const CLIENT_FALLBACK_RECORDS = [
  { state: 'Maharashtra', district: 'Nashik', market: 'Lasalgaon', commodity: 'Onion', variety: 'Red', grade: 'FAQ', minPrice: 1450, maxPrice: 2350, modalPrice: 1980 },
  { state: 'Maharashtra', district: 'Latur', market: 'Latur', commodity: 'Soyabean', variety: 'Yellow', grade: 'FAQ', minPrice: 4250, maxPrice: 4680, modalPrice: 4520 },
  { state: 'Maharashtra', district: 'Amravati', market: 'Amravati', commodity: 'Cotton', variety: 'H-4(A)', grade: 'Medium', minPrice: 6850, maxPrice: 7350, modalPrice: 7120 },
  { state: 'Maharashtra', district: 'Pune', market: 'Pune', commodity: 'Tomato', variety: 'Local', grade: 'FAQ', minPrice: 1000, maxPrice: 1750, modalPrice: 1400 },
  { state: 'Madhya Pradesh', district: 'Indore', market: 'Indore', commodity: 'Soyabean', variety: 'Yellow', grade: 'FAQ', minPrice: 4180, maxPrice: 4620, modalPrice: 4460 },
  { state: 'Madhya Pradesh', district: 'Ujjain', market: 'Ujjain', commodity: 'Wheat', variety: 'Lokwan', grade: 'FAQ', minPrice: 2420, maxPrice: 2780, modalPrice: 2610 },
  { state: 'Punjab', district: 'Ludhiana', market: 'Khanna', commodity: 'Wheat', variety: 'Dara', grade: 'FAQ', minPrice: 2275, maxPrice: 2510, modalPrice: 2425 },
  { state: 'Punjab', district: 'Amritsar', market: 'Amritsar', commodity: 'Paddy(Dhan)(Common)', variety: 'Basmati 1121', grade: 'FAQ', minPrice: 3450, maxPrice: 3980, modalPrice: 3740 },
  { state: 'Haryana', district: 'Hisar', market: 'Hisar', commodity: 'Mustard', variety: 'Black', grade: 'FAQ', minPrice: 5350, maxPrice: 5920, modalPrice: 5680 },
  { state: 'Uttar Pradesh', district: 'Agra', market: 'Agra', commodity: 'Potato', variety: '3797', grade: 'FAQ', minPrice: 1120, maxPrice: 1580, modalPrice: 1360 },
  { state: 'Uttar Pradesh', district: 'Varanasi', market: 'Varanasi', commodity: 'Rice', variety: 'Common', grade: 'FAQ', minPrice: 2850, maxPrice: 3320, modalPrice: 3080 },
  { state: 'Gujarat', district: 'Rajkot', market: 'Gondal', commodity: 'Groundnut', variety: 'Bold', grade: 'FAQ', minPrice: 5400, maxPrice: 6350, modalPrice: 5920 },
  { state: 'Karnataka', district: 'Kolar', market: 'Kolar', commodity: 'Tomato', variety: 'Hybrid', grade: 'FAQ', minPrice: 850, maxPrice: 1520, modalPrice: 1210 },
  { state: 'Karnataka', district: 'Davangere', market: 'Davangere', commodity: 'Maize', variety: 'Hybrid', grade: 'FAQ', minPrice: 2050, maxPrice: 2380, modalPrice: 2220 },
  { state: 'Tamil Nadu', district: 'Erode', market: 'Erode', commodity: 'Paddy(Dhan)(Common)', variety: 'ADT-37', grade: 'FAQ', minPrice: 2180, maxPrice: 2520, modalPrice: 2360 },
  { state: 'Telangana', district: 'Khammam', market: 'Khammam', commodity: 'Green Chilli', variety: 'Teja', grade: 'FAQ', minPrice: 4100, maxPrice: 5600, modalPrice: 4850 },
];

export function filterClientFallbackMarkets(commodity, state = '', district = '') {
  const cropLower = String(commodity || '').trim().toLowerCase();
  const stateLower = String(state || '').trim().toLowerCase();
  const distLower = String(district || '').split(',')[0].trim().toLowerCase();
  const today = new Date().toLocaleDateString('en-GB');

  const matchesCrop = (r) => {
    const c = r.commodity.toLowerCase();
    if (c.includes(cropLower) || cropLower.includes(c)) return true;
    if (cropLower === 'soybean' && c.includes('soyabean')) return true;
    if ((cropLower === 'rice' || cropLower === 'paddy') && (c.includes('paddy') || c.includes('rice'))) return true;
    return false;
  };

  let rows = CLIENT_FALLBACK_RECORDS.filter(r => matchesCrop(r)
    && (!stateLower || r.state.toLowerCase().includes(stateLower))
    && (!distLower || r.district.toLowerCase().includes(distLower) || r.market.toLowerCase().includes(distLower)));
  if (!rows.length && distLower) rows = CLIENT_FALLBACK_RECORDS.filter(r => matchesCrop(r) && (!stateLower || r.state.toLowerCase().includes(stateLower)));
  if (!rows.length && stateLower) rows = CLIENT_FALLBACK_RECORDS.filter(r => matchesCrop(r));
  if (!rows.length) {
    const label = String(commodity || 'Crop').trim();
    rows = [{
      state: state || 'Maharashtra',
      district: district ? district.split(',')[0].trim() : 'Regional Mandi',
      market: district ? `${district.split(',')[0].trim()} APMC` : 'Reference Mandi',
      commodity: label.charAt(0).toUpperCase() + label.slice(1),
      variety: 'FAQ',
      grade: 'Sample',
      minPrice: 2200,
      maxPrice: 2750,
      modalPrice: 2480,
    }];
  }
  return rows.map(r => ({ ...r, arrivalDate: today, unit: '₹/quintal' }));
}
