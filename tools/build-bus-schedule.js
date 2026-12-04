// Builds functions/lib/bus-schedule.json: the B48 timetable at the sign's two
// stops, taken from the MTA's published Brooklyn bus GTFS. The cloud uses it to
// show scheduled buses that the live feeds leave out until a bus is assigned
// (the MTA app shows those too, with a clock icon).
//
//   node tools/build-bus-schedule.js <unzipped gtfs_b dir> [out.json]
// The GTFS comes from https://rrgtfsfeeds.s3.amazonaws.com/gtfs_b.zip
// (.github/workflows/bus-schedule.yml refreshes it every week).
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const ROUTE = "B48";
const STOPS = ["303855", "303825"];   // Lorimer St / Metropolitan Av (SB), Lorimer St / Devoe St (NB)

function csv(line) {
  const out = []; let cur = "", q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}
function table(file) {
  const [head, ...rows] = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  const h = csv(head);
  return rows.map((r) => Object.fromEntries(csv(r).map((v, i) => [h[i], v])));
}

async function main() {
  const dir = process.argv[2];
  const out = process.argv[3] || path.join(__dirname, "../functions/lib/bus-schedule.json");
  if (!dir) { console.error("usage: build-bus-schedule.js <gtfs dir> [out.json]"); process.exit(2); }

  const trips = new Map();   // trip_id -> service_id
  for (const t of table(path.join(dir, "trips.txt"))) if (t.route_id === ROUTE) trips.set(t.trip_id, t.service_id);

  const stops = Object.fromEntries(STOPS.map((s) => [s, []]));
  const start = new Map();   // trip_id -> seconds it leaves its first stop
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, "stop_times.txt")) });
  let head = null;
  for await (const line of rl) {
    if (!head) { head = csv(line); continue; }
    const r = csv(line);
    const trip = r[head.indexOf("trip_id")];
    if (!trips.has(trip)) continue;
    const t = r[head.indexOf("departure_time")] || r[head.indexOf("arrival_time")];
    if (!t) continue;
    const [h, m, s] = t.split(":").map(Number);
    const sec = h * 3600 + m * 60 + s;
    if (!start.has(trip) || sec < start.get(trip)) start.set(trip, sec);
    const stop = r[head.indexOf("stop_id")];
    if (stops[stop]) stops[stop].push([trip, sec]);
  }

  const used = new Set([...trips.values()]);
  const services = {};
  for (const c of table(path.join(dir, "calendar.txt"))) {
    if (!used.has(c.service_id)) continue;
    services[c.service_id] = {
      days: ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].map((d) => Number(c[d])),
      start: c.start_date, end: c.end_date, add: [], remove: [],
    };
  }
  for (const d of table(path.join(dir, "calendar_dates.txt"))) {
    if (!used.has(d.service_id)) continue;
    services[d.service_id] ||= { days: [0, 0, 0, 0, 0, 0, 0], start: d.date, end: d.date, add: [], remove: [] };
    (d.exception_type === "1" ? services[d.service_id].add : services[d.service_id].remove).push(d.date);
  }

  const result = { route: ROUTE, built: new Date().toISOString().slice(0, 10), services, stops: {} };
  for (const [stop, list] of Object.entries(stops)) {
    list.sort((a, b) => a[1] - b[1]);
    // [trip, service, seconds at this stop, seconds the trip starts]
    result.stops[stop] = list.map(([trip, sec]) => [trip, trips.get(trip), sec, start.get(trip)]);
  }
  const ends = Object.values(services).map((s) => s.end).sort();
  console.log(`B48: ${Object.values(result.stops).map((l) => l.length).join(" + ")} stop times, ${Object.keys(services).length} services, valid until ${ends.at(-1)}`);
  fs.writeFileSync(out, JSON.stringify(result) + "\n");
}
main().catch((e) => { console.error(e); process.exit(1); });
