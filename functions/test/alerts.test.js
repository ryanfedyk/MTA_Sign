const test = require("node:test");
const assert = require("node:assert");
const alerts = require("../lib/alerts");

const now = Date.parse("2026-11-10T15:00:00Z");
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);
const alert = (route, type, header, start = "2026-11-10T14:00:00Z", end = "2026-11-10T18:00:00Z") => ({
  id: route + type,
  alert: {
    active_period: [{ start: sec(start), end: sec(end) }],
    informed_entity: [{ agency_id: "MTASBWY", route_id: route }],
    header_text: { translation: [{ text: header, language: "en" }] },
    "transit_realtime.mercury_alert": { alert_type: type },
  },
});

test("L delays are found; other routes and expired alerts are ignored", () => {
  const feed = { entity: [
    alert("L", "Delays", "L trains are running with delays in both directions"),
    alert("G", "Suspended", "No G trains"),
    alert("L", "Part Suspended", "No L trains between...", "2026-11-09T00:00:00Z", "2026-11-09T05:00:00Z"),  // expired
  ] };
  const s = alerts.summarize(feed, null, now);
  assert.deepStrictEqual({ level: s.L.level, label: s.L.label }, { level: 1, label: "Delays" });
  assert.strictEqual(s.B48.level, 0);
});

test("most severe wins; camelCase JSON is understood too", () => {
  const feed = { entity: [
    alert("L", "Delays", "Delays"),
    { id: "x", alert: { activePeriod: [], informedEntity: [{ routeId: "L" }],
      headerText: { translation: [{ text: "No L trains running between 8 Av and Lorimer" }] },
      mercuryAlert: { alertType: "Part Suspended" } } },
  ] };
  assert.deepStrictEqual(alerts.summarize(feed, null, now).L.label, "Suspended");
  assert.strictEqual(alerts.summarize(feed, null, now).L.level, 2);
});

test("planned work and service changes are labelled; bus route ids with prefixes match", () => {
  assert.strictEqual(alerts.classify(alert("L", "Planned - Stops Skipped", "Trains skip Bedford Av").alert).label, "Planned");
  assert.strictEqual(alerts.classify(alert("L", "Reroute", "Trains rerouted").alert).label, "Changes");
  const bus = { entity: [{ id: "b", alert: { informed_entity: [{ route_id: "MTA NYCT_B48" }], header_text: { translation: [{ text: "B48 detoured" }] } } }] };
  assert.strictEqual(alerts.summarize(null, bus, now).B48.label, "Changes");
});

test("currentAlerts caches and tolerates feed failures", async () => {
  alerts.clearCache();
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error("down"); };
  const a = await alerts.currentAlerts({ fetchImpl, nowMs: now });
  assert.strictEqual(a.ok, false);
  assert.strictEqual(a.L.level, 0);
  await alerts.currentAlerts({ fetchImpl, nowMs: now + 1000 });
  assert.strictEqual(calls, 2, "second call served from cache");
  alerts.clearCache();
});

// ---- the L at Lorimer St: only alerts that reach Lorimer count, per direction ----
const lAlert = (header, type, stops, now) => ({ alert: {
  active_period: [{ start: Math.floor(now / 1000) - 3600, end: Math.floor(now / 1000) + 3600 }],
  informed_entity: stops.length ? stops.map((s) => ({ route_id: "L", stop_id: s })) : [{ route_id: "L" }],
  header_text: { translation: [{ text: header, language: "en" }] },
  "transit_realtime.mercury_alert": { alert_type: type },
} });

test("L: a suspension that doesn't reach Lorimer St isn't shown (this weekend's Canarsie work)", () => {
  const now = Date.parse("2026-12-12T14:22:00-05:00");
  const feed = { entity: [
    lAlert("No [L] between Broadway Junction and Canarsie-Rockaway Pkwy", "Planned - Part Suspended", ["L29", "L28", "L27", "L26", "L25", "L24", "L22"], now),
    lAlert("In Manhattan, all [L] trains at 1 Av and 3 Av board from the Brooklyn-bound platform", "Boarding Change", ["L05", "L06"], now),
  ] };
  const s = alerts.summarize(feed, null, now);
  assert.strictEqual(s.L.level, 0, s.L.headline);
  assert.strictEqual(s.L_MN.level, 0);
  assert.strictEqual(s.L_BK.level, 0);
});

test("L: when Lorimer St is the end of a suspended stretch, only that direction is affected", () => {
  const now = Date.parse("2026-12-19T10:00:00-05:00");
  const stops = ["L10", "L11", "L12", "L13", "L14", "L15", "L16", "L17", "L19", "L20", "L21", "L22"];
  const s = alerts.summarize({ entity: [lAlert("In Brooklyn, no [L] between Broadway Junction and Lorimer St", "Planned - Part Suspended", stops, now)] }, null, now);
  assert.strictEqual(s.L_MN.level, 0, "trains to Manhattan still run from Lorimer");
  assert.strictEqual(s.L_BK.level, 2);
  assert.strictEqual(s.L_BK.label, "Suspended");
});

test("L: whole-line problems and problems at Lorimer still show both ways", () => {
  const now = Date.now();
  let s = alerts.summarize({ entity: [lAlert("[L] trains are delayed", "Delays", [], now)] }, null, now);
  assert.deepStrictEqual([s.L_MN.label, s.L_BK.label], ["Delays", "Delays"]);
  s = alerts.summarize({ entity: [lAlert("No [L] between Bedford Av and Broadway Junction", "Part Suspended", ["L08", "L10", "L11", "L22"], now)] }, null, now);
  assert.deepStrictEqual([s.L_MN.level, s.L_BK.level], [2, 2]);
});

test("the sign uses the L's status for the direction it shows or watches", async () => {
  const { planFor } = require("../lib/schedule");
  const { buildArrivals } = require("../lib/transit");
  const now = Date.parse("2026-12-19T10:00:00-05:00");
  const stops = ["L10", "L11", "L12", "L22"];
  const a = alerts.summarize({ entity: [lAlert("No [L] between Broadway Junction and Lorimer St", "Planned - Part Suspended", stops, now)] }, null, now);
  const clockMN = [{ days: [6], from: 0, to: 1440, mode: "clock", L: "MN", B48: "off" }];
  const clockBK = [{ ...clockMN[0], L: "BK" }];
  global.fetch = async () => ({ json: async () => ({}) });
  let plan = { ...planFor(new Date(now), {}, clockMN, a), alerts: a };
  assert.strictEqual((await buildArrivals(plan, { now: new Date(now) })).la, undefined, "Manhattan-bound: no warning");
  plan = { ...planFor(new Date(now), {}, clockBK, a), alerts: a };
  assert.strictEqual((await buildArrivals(plan, { now: new Date(now) })).la, "Suspended");
  // "only when there's a problem" follows the direction too
  const issuesMN = [{ days: [6], from: 0, to: 1440, mode: "arrivals", L: "MN", B48: "off", Lwhen: "issues" }];
  assert.strictEqual(planFor(new Date(now), {}, issuesMN, a).layout, "off");
});
