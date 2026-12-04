// The B48 timetable at the sign's stops (bus-schedule.json, built from the MTA's
// published GTFS by tools/build-bus-schedule.js and refreshed weekly).
//
// The live feeds only list a trip once a bus is assigned to it, which can be
// just ~15 minutes ahead. The timetable fills that gap: a trip that's in the
// schedule but in neither live feed is shown as scheduled (white), like the
// MTA app's clock icon. Once a bus is assigned, the live time replaces it.

let data = null;
try { data = require("./bus-schedule.json"); } catch { data = null; }

const TZ = "America/New_York";

/** New York calendar date (YYYYMMDD), weekday and seconds since midnight. */
function nyClock(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}${p.month}${p.day}`,
    dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday),
    sec: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second),
  };
}

function runs(service, date, dow) {
  const s = data.services[service];
  if (!s) return false;
  if (s.remove.includes(date)) return false;
  if (s.add.includes(date)) return true;
  return s.days[dow] === 1 && date >= s.start && date <= s.end;
}

/**
 * Scheduled arrivals at `stop` in the next `windowMin` minutes.
 * @returns {{trip: string, ms: number}[]}  trip ids as the live feeds spell them
 */
function upcoming(stop, nowMs, windowMin = 120) {
  const list = data && data.stops[stop];
  if (!list) return [];
  const today = nyClock(nowMs);
  // Yesterday's service day too: GTFS writes after-midnight trips as 24:xx, 25:xx...
  const y = nyClock(nowMs - 24 * 3600 * 1000);
  const out = [];
  for (const [day, offset] of [[y, 24 * 3600], [today, 0]]) {
    for (const [trip, service, sec, start] of list) {
      const inSec = sec - offset - today.sec;            // seconds from now
      if (inSec < -120 || inSec > windowMin * 60) continue;
      if (!runs(service, day.date, day.dow)) continue;
      const ms = nowMs + inSec * 1000;
      out.push({ trip: "MTA NYCT_" + trip, ms, startMs: start === undefined ? null : ms - (sec - start) * 1000 });
    }
  }
  return out;
}

/**
 * When a trip leaves its first stop, given its scheduled time at `stop` (ms).
 * null if the timetable doesn't know the trip.
 */
function startMs(stop, trip, msAtStop) {
  const list = data && data.stops[stop];
  if (!list) return null;
  const id = String(trip || "").replace(/^MTA NYCT_/, "");
  const row = list.find((r) => r[0] === id);
  return row && row[3] !== undefined ? msAtStop - (row[2] - row[3]) * 1000 : null;
}

/** Last date the timetable covers (YYYYMMDD), or null. */
const validUntil = () => (data ? Object.values(data.services).map((s) => s.end).sort().at(-1) : null);

module.exports = { upcoming, startMs, validUntil, nyClock, _setData: (d) => { data = d; } };
