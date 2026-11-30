'use strict';

const weatherCache = new Map();
const geoCache = new Map();
const WEATHER_TTL_MS = 15 * 60 * 1000;
const GEO_TTL_MS = 24 * 60 * 60 * 1000;

const WMO_CONDITIONS = {
  0: { label: 'Clear sky', icon: '☀️' },
  1: { label: 'Mostly clear', icon: '🌤️' },
  2: { label: 'Partly cloudy', icon: '⛅' },
  3: { label: 'Overcast', icon: '☁️' },
  45: { label: 'Fog', icon: '🌫️' },
  48: { label: 'Dense fog', icon: '🌫️' },
  51: { label: 'Light drizzle', icon: '🌦️' },
  53: { label: 'Drizzle', icon: '🌦️' },
  55: { label: 'Heavy drizzle', icon: '🌧️' },
  61: { label: 'Light rain', icon: '🌧️' },
  63: { label: 'Moderate rain', icon: '🌧️' },
  65: { label: 'Heavy rain', icon: '⛈️' },
  71: { label: 'Light snow', icon: '🌨️' },
  73: { label: 'Snow', icon: '🌨️' },
  75: { label: 'Heavy snow', icon: '❄️' },
  80: { label: 'Rain showers', icon: '🌦️' },
  81: { label: 'Moderate showers', icon: '🌧️' },
  82: { label: 'Heavy showers', icon: '⛈️' },
  95: { label: 'Thunderstorm', icon: '⛈️' },
  96: { label: 'Thunderstorm & hail', icon: '⛈️' },
  99: { label: 'Severe thunderstorm', icon: '⛈️' },
};

function describeWmo(code) {
  return WMO_CONDITIONS[Number(code)] || { label: 'Current conditions', icon: '⛅' };
}

async function fetchJson(url, timeoutMs = 12000, headers = {}) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Upstream status ${response.status}`), { status: response.status });
  }
  return response.json();
}

async function lookupIndianPin(pin) {
  try {
    const data = await fetchJson(`https://api.postalpincode.in/pincode/${encodeURIComponent(pin)}`, 10000);
    const first = Array.isArray(data) ? data[0] : null;
    const po = first?.Status === 'Success' && Array.isArray(first.PostOffice) ? first.PostOffice[0] : null;
    if (po) {
      return {
        district: po.District || po.Division || '',
        state: po.State || '',
        locality: po.Name || po.Block || '',
      };
    }
  } catch {
    // Fall through to Nominatim lookup
  }
  return null;
}

async function geocodeOpenMeteo(name, stateHint = '') {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({
    name,
    count: '10',
    language: 'en',
    countryCode: 'IN',
    format: 'json',
  }).toString();
  const data = await fetchJson(url.toString(), 10000);
  const results = data.results || [];
  if (!results.length) return null;
  const match = results.find(r => stateHint && String(r.admin1 || '').toLowerCase() === stateHint.toLowerCase())
    || results.find(r => r.country_code === 'IN')
    || results[0];
  return {
    latitude: Number(match.latitude),
    longitude: Number(match.longitude),
    place: [match.name, match.admin1].filter(Boolean).join(', '),
  };
}

async function geocodeNominatim(query) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  const isPin = /^\d{6}$/.test(query);
  const params = isPin
    ? { postalcode: query, country: 'India', format: 'json', limit: '1' }
    : { q: `${query}, India`, format: 'json', limit: '1' };
  url.search = new URLSearchParams(params).toString();
  const list = await fetchJson(url.toString(), 10000, {
    'User-Agent': 'FarmaFriendly/1.2 (farmer-assistant)',
  });
  const first = Array.isArray(list) ? list[0] : null;
  if (!first) return null;
  const parts = String(first.display_name || '').split(',').map(s => s.trim()).filter(Boolean);
  return {
    latitude: Number(first.lat),
    longitude: Number(first.lon),
    place: parts.slice(0, 2).join(', ') || query,
  };
}

/**
 * Resolves a district/town name or 6-digit Indian PIN code into coordinates and place label.
 */
async function geocodeLocation(rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) throw Object.assign(new Error('Enter a district, town, or 6-digit PIN code.'), { status: 400 });

  const cacheKey = query.toLowerCase();
  const cached = geoCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < GEO_TTL_MS) return cached.value;

  let resolved = null;
  if (/^\d{6}$/.test(query)) {
    const pinInfo = await lookupIndianPin(query);
    if (pinInfo?.district) {
      resolved = await geocodeOpenMeteo(pinInfo.district, pinInfo.state).catch(() => null);
      if (resolved) {
        resolved.place = [pinInfo.locality || pinInfo.district, pinInfo.state, `PIN ${query}`]
          .filter(Boolean)
          .join(', ');
      }
    }
    if (!resolved) {
      resolved = await geocodeNominatim(query).catch(() => null);
      if (resolved && !resolved.place.includes(query)) {
        resolved.place = `${resolved.place} (PIN ${query})`;
      }
    }
  } else {
    const parts = query.split(',').map(s => s.trim()).filter(Boolean);
    resolved = await geocodeOpenMeteo(parts[0], parts[1] || '').catch(() => null);
    if (!resolved) {
      resolved = await geocodeNominatim(query).catch(() => null);
    }
  }

  if (!resolved || !Number.isFinite(resolved.latitude) || !Number.isFinite(resolved.longitude)) {
    throw Object.assign(
      new Error(`Could not find "${query}" in India. Try "District, State" or a 6-digit PIN code.`),
      { status: 404 }
    );
  }

  geoCache.set(cacheKey, { ts: Date.now(), value: resolved });
  return resolved;
}

/**
 * Formats 7-day Open-Meteo data into farmer-friendly irrigation, spray, and rain advisories.
 */
function buildFarmerAdvisories(data, crop = '') {
  const current = data?.current || {};
  const daily = data?.daily || {};
  const times = Array.isArray(daily.time) ? daily.time : [];

  const days = times.slice(0, 7).map((date, idx) => {
    const code = Number(daily.weather_code?.[idx] ?? current.weather_code ?? 0);
    const meta = describeWmo(code);
    return {
      date,
      tempMin: Math.round(Number(daily.temperature_2m_min?.[idx] ?? current.temperature_2m ?? 0)),
      tempMax: Math.round(Number(daily.temperature_2m_max?.[idx] ?? current.temperature_2m ?? 0)),
      rainProb: Math.round(Number(daily.precipitation_probability_max?.[idx] ?? 0)),
      rainMm: Number(Number(daily.precipitation_sum?.[idx] ?? 0).toFixed(1)),
      windMax: Math.round(Number(daily.wind_speed_10m_max?.[idx] ?? current.wind_speed_10m ?? 0)),
      weatherCode: code,
      condition: meta.label,
      icon: meta.icon,
    };
  });

  const next48hRainProb = Math.max(...days.slice(0, 2).map(d => d.rainProb), 0);
  const next48hRainMm = days.slice(0, 2).reduce((sum, d) => sum + d.rainMm, 0);
  const currentWind = Math.round(Number(current.wind_speed_10m ?? 0));
  const maxTempToday = days[0]?.tempMax ?? Math.round(Number(current.temperature_2m ?? 28));
  const humidity = Math.round(Number(current.relative_humidity_2m ?? 50));
  const cropSuffix = crop ? ` for ${crop}` : '';

  let irrigation = `Normal irrigation schedule${cropSuffix}; check topsoil moisture before watering.`;
  if (next48hRainProb >= 60 || next48hRainMm >= 10) {
    irrigation = `Skip or delay irrigation${cropSuffix}: ${next48hRainProb}% rain chance (${next48hRainMm.toFixed(1)} mm expected in 48h). Keep field drains clear.`;
  } else if (maxTempToday >= 36 && humidity <= 45) {
    irrigation = `High heat (${maxTempToday}°C) & dry air (${humidity}% RH): irrigate early morning or evening to cut evaporation.`;
  } else if (next48hRainProb <= 20 && maxTempToday >= 30) {
    irrigation = `Dry spell ahead (${next48hRainProb}% rain chance): plan light morning irrigation${cropSuffix}.`;
  }

  let spray = 'Good spray window early morning (6–9 AM) when winds are calmer.';
  if (currentWind >= 15 || (days[0]?.windMax ?? 0) >= 18) {
    spray = `Avoid spraying now: wind is ${currentWind} km/h (drift risk). Wait for calmer morning hours.`;
  } else if (next48hRainProb >= 45 || (days[0]?.rainMm ?? 0) >= 3) {
    spray = `Delay foliar sprays: ${next48hRainProb}% rain chance in next 48h may wash off inputs.`;
  }

  const heavyDay = days.find(d => d.rainMm >= 20 || d.weatherCode >= 82);
  let rainAlert = 'No severe rain or storm warnings in the 7-day outlook.';
  if (heavyDay) {
    rainAlert = `Rain alert around ${heavyDay.date}: ${heavyDay.condition} (${heavyDay.rainMm} mm, ${heavyDay.rainProb}% chance). Protect harvested produce.`;
  } else if (days.some(d => d.rainProb >= 60)) {
    const wetDay = days.find(d => d.rainProb >= 60);
    rainAlert = `Likely showers around ${wetDay.date} (${wetDay.rainProb}% chance, ~${wetDay.rainMm} mm). Plan harvesting & drying accordingly.`;
  }

  return {
    irrigation,
    spray,
    rainAlert,
    days,
  };
}

async function getRegionalWeather({ latitude, longitude, query, crop = '' }) {
  let lat = Number(latitude);
  let lon = Number(longitude);
  let place = '';

  if ((!Number.isFinite(lat) || !Number.isFinite(lon)) && query) {
    const geo = await geocodeLocation(query);
    lat = geo.latitude;
    lon = geo.longitude;
    place = geo.place;
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw Object.assign(new Error('Valid GPS coordinates, district name, or 6-digit PIN code is required.'), { status: 400 });
  }

  const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < WEATHER_TTL_MS) {
    const farmerFormat = buildFarmerAdvisories(cached.data, crop);
    return {
      data: cached.data,
      place: place || cached.place,
      farmerFormat,
      source: 'Open-Meteo (cached)',
      cacheHit: true,
      fetchedAt: cached.fetchedAt,
    };
  }

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max',
    timezone: 'auto',
    forecast_days: '7',
  }).toString();

  let data;
  try {
    data = await fetchJson(url.toString(), 15000);
  } catch (err) {
    if (cached) {
      const farmerFormat = buildFarmerAdvisories(cached.data, crop);
      return {
        data: cached.data,
        place: place || cached.place,
        farmerFormat,
        source: 'Open-Meteo (stale cache)',
        cacheHit: true,
        fetchedAt: cached.fetchedAt,
      };
    }
    throw Object.assign(new Error('Weather provider is temporarily unavailable. Please try again shortly.'), { status: 502, cause: err });
  }

  const fetchedAt = new Date().toISOString();
  weatherCache.set(cacheKey, { ts: Date.now(), data, place, fetchedAt });
  const farmerFormat = buildFarmerAdvisories(data, crop);

  return {
    data,
    place,
    farmerFormat,
    source: 'Open-Meteo',
    cacheHit: false,
    fetchedAt,
  };
}

module.exports = {
  describeWmo,
  geocodeLocation,
  buildFarmerAdvisories,
  getRegionalWeather,
};
