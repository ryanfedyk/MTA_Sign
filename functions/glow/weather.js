// Weather from Open-Meteo (free, no key) and place search for the app.
const WMO = {
  0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Cloudy", 45: "Fog", 48: "Fog",
  51: "Drizzle", 53: "Drizzle", 55: "Drizzle", 56: "Icy drizzle", 57: "Icy drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Icy rain", 67: "Icy rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow", 80: "Showers", 81: "Showers", 82: "Big showers",
  85: "Snow showers", 86: "Snow showers", 95: "Storms", 96: "Storms", 99: "Storms",
};
const cache = new Map();   // "lat,lon,unit" -> { at, w }

async function current(location, unit = "F", fetchImpl = fetch) {
  if (!location) return null;
  const key = `${location.lat.toFixed(2)},${location.lon.toFixed(2)},${unit}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.w;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${location.lat}&longitude=${location.lon}` +
      `&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto` +
      (unit === "C" ? "" : "&temperature_unit=fahrenheit");
    const d = await (await fetchImpl(url)).json();
    const w = {
      t: Math.round(d.current.temperature_2m), c: d.current.weather_code, day: d.current.is_day ? 1 : 0,
      hi: Math.round(d.daily.temperature_2m_max[0]), lo: Math.round(d.daily.temperature_2m_min[0]),
      d: WMO[d.current.weather_code] || "", u: unit,
    };
    cache.set(key, { at: Date.now(), w });
    return w;
  } catch (e) {
    console.error("weather:", e.message);
    return hit ? hit.w : null;
  }
}

async function geocode(q, fetchImpl = fetch) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(String(q).slice(0, 80))}&count=5&language=en&format=json`;
  const d = await (await fetchImpl(url)).json();
  return (d.results || []).map((r) => ({
    name: [r.name, r.admin1, r.country_code].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude, tz: r.timezone,
  }));
}

// IANA time zone -> POSIX TZ string for the sign's clock
const POSIX = {
  "America/New_York": "EST5EDT,M3.2.0,M11.1.0", "America/Detroit": "EST5EDT,M3.2.0,M11.1.0",
  "America/Chicago": "CST6CDT,M3.2.0,M11.1.0", "America/Denver": "MST7MDT,M3.2.0,M11.1.0",
  "America/Phoenix": "MST7", "America/Los_Angeles": "PST8PDT,M3.2.0,M11.1.0", "America/Anchorage": "AKST9AKDT,M3.2.0,M11.1.0",
  "Pacific/Honolulu": "HST10", "America/Toronto": "EST5EDT,M3.2.0,M11.1.0", "America/Vancouver": "PST8PDT,M3.2.0,M11.1.0",
  "Europe/London": "GMT0BST,M3.5.0/1,M10.5.0", "Europe/Paris": "CET-1CEST,M3.5.0,M10.5.0/3", "Europe/Berlin": "CET-1CEST,M3.5.0,M10.5.0/3",
  "Asia/Tokyo": "JST-9", "Australia/Sydney": "AEST-10AEDT,M10.1.0,M4.1.0/3", "UTC": "UTC0",
};
const posixTz = (iana) => POSIX[iana] || POSIX["America/New_York"];
const TIMEZONES = Object.keys(POSIX);

/** Local hour in an IANA zone (for day/night brightness). */
function localHour(iana, date = new Date()) {
  try {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone: iana, hour: "numeric", hourCycle: "h23" }).format(date));
  } catch { return date.getUTCHours(); }
}

module.exports = { current, geocode, posixTz, TIMEZONES, localHour, WMO };
