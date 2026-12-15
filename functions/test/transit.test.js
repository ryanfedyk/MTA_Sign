// Runs the real `transit` function against fake MTA feeds.
const test = require("node:test");
const assert = require("node:assert");
const { call, fakeFeeds } = require("./helpers");

process.env.MTA_BUS_KEY = "test-key";
require("../lib/store").setStore(require("../lib/settings").memoryStore());
const { transit } = require("../index.js");
const busSchedule = require("../lib/busSchedule");
const REAL_TIMETABLE = require("../lib/bus-schedule.json");
busSchedule._setData(null);   // feed tests below use only the fake feeds; timetable tests set it

test("weekday: compact two-row payload the ESP32 expects", async () => {
  const seen = [];
  global.fetch = fakeFeeds(Date.now(), seen);
  const { status, body } = await call(transit, { query: { at: "2026-11-04T09:00:00-05:00" } });
  assert.strictEqual(status, 200);
  assert.strictEqual(body.lay, "LB");
  assert.strictEqual(body.l.dir, "MN");
  assert.strictEqual(body.l.t1, 3);
  assert.strictEqual(body.l.t2, 9);
  assert.deepStrictEqual(body.b, { dir: "SB", t1: 4, live1: true, t2: 20, live2: false });
  assert.ok(seen.some((u) => u.includes("key=test-key")), "bus key passed to MTA");
  assert.ok(JSON.stringify(body).length < 200, "payload stays tiny for the ESP32");
});

test("weekday evening: L to Brooklyn", async () => {
  global.fetch = fakeFeeds(Date.now());
  const { body } = await call(transit, { query: { at: "2026-11-04T17:00:00-05:00" } });
  assert.strictEqual(body.l.dir, "BK");
  assert.strictEqual(body.l.t1, 5);
  assert.strictEqual(body.b.dir, "NB");
});

test("weekend: L only, bus feeds not even requested, bus row blank", async () => {
  const seen = [];
  global.fetch = fakeFeeds(Date.now(), seen);
  const { body } = await call(transit, { query: { at: "2026-11-07T11:00:00-05:00" } });
  assert.strictEqual(body.lay, "L");
  assert.strictEqual(body.l.dir, "MN");
  assert.strictEqual(body.l.t1, 3);
  assert.deepStrictEqual(body.b, { dir: "", t1: -1, live1: true, t2: -1, live2: true });
  assert.deepStrictEqual(seen.filter((u) => u.includes("bustime")), []);
});

test("?dir=NB forces the northbound bus", async () => {
  global.fetch = fakeFeeds(Date.now());
  const { body } = await call(transit, { query: { dir: "NB", at: "2026-11-04T09:00:00-05:00" } });
  assert.strictEqual(body.b.dir, "NB");
});

test("upstream outages degrade to -- instead of erroring", async () => {
  global.fetch = async () => { throw new Error("network down"); };
  const { status, body } = await call(transit, { query: { at: "2026-11-04T09:00:00-05:00" } });
  assert.strictEqual(status, 200);
  assert.strictEqual(body.l.t1, -1);
  assert.strictEqual(body.b.t1, -1);
});

test("bad ?at= is rejected", async () => {
  const { status } = await call(transit, { query: { at: "not-a-date" } });
  assert.strictEqual(status, 400);
});

test("B48: buses at the terminal / on their previous run still count (matches other apps)", () => {
  const { parseBus } = require("../lib/transit");
  const now = Date.parse("2026-11-12T12:25:00Z");
  const iso = (m) => new Date(now + m * 60000).toISOString();
  const visit = (trip, vehicle, progress, expMin, aimedMin) => ({ MonitoredVehicleJourney: {
    PublishedLineName: "B48", VehicleRef: vehicle, ProgressStatus: progress,
    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: trip },
    MonitoredCall: { ExpectedArrivalTime: expMin == null ? undefined : iso(expMin), AimedArrivalTime: iso(aimedMin) } } });
  // This morning's case: #7211 en route (11 min), #9551 on layover at the terminal (19 min),
  // a scheduled trip (30 min) that only OneBusAway knows, #5009 on its previous run with no prediction (63 min).
  const siri = { Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [
    visit("T403", "MTA NYCT_7211", undefined, 11.5, 9),
    visit("T416", "MTA NYCT_9551", "layover", 19.4, 17),
    visit("T409", "MTA NYCT_5009", "prevTrip", null, 63.2),
  ] }] } } };
  const oba = { currentTime: now, data: { arrivalsAndDepartures: [
    { routeShortName: "B48", tripId: "T417", predicted: false, scheduledArrivalTime: now + 30.2 * 60000 },
  ] } };
  const { arrivals } = parseBus(oba, siri, now);
  assert.deepStrictEqual(arrivals.map((a) => [a.min, a.live]), [[11, true], [19, true], [30, false], [63, false]]);
});

test("B48: the same trip in both feeds is counted once, preferring the live prediction", () => {
  const { parseBus } = require("../lib/transit");
  const now = Date.now();
  const siri = { Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [{ MonitoredVehicleJourney: {
    VehicleRef: "v1", FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "T1" },
    MonitoredCall: { ExpectedArrivalTime: new Date(now + 7.3 * 60000).toISOString() } } }] }] } } };
  const oba = { currentTime: now, data: { arrivalsAndDepartures: [
    { routeShortName: "B48", tripId: "T1", predicted: false, scheduledArrivalTime: now + 5 * 60000 },
  ] } };
  assert.deepStrictEqual(parseBus(oba, siri, now).arrivals, [{ min: 7, live: true }]);
});

// ---- timetable (scheduled trips the live feeds don't list yet) ----

test("timetable: real B48 schedule finds this morning's 7:43 bus at Lorimer / Metropolitan", () => {
  busSchedule._setData(REAL_TIMETABLE);
  try {
    // Mon Nov 30 2026, 7:30 AM: the MTA app showed a scheduled bus in 13 minutes
    const now = Date.parse("2026-11-30T07:30:00-05:00");
    const next = busSchedule.upcoming("303855", now, 30).map((s) => [s.trip, Math.round((s.ms - now) / 60000)]);
    assert.ok(next.some(([trip, min]) => trip === "MTA NYCT_GA_D6-Weekday-SDon-044900_B48_416" && min === 13), JSON.stringify(next));
    // Thanksgiving runs the Sunday schedule, so no school-day trips that day
    const tg = busSchedule.upcoming("303855", Date.parse("2026-11-26T07:30:00-05:00"), 60);
    assert.ok(tg.length && tg.every((s) => s.trip.includes("Sunday")));
  } finally { busSchedule._setData(null); }
});

test("timetable: a trip in neither live feed shows as scheduled between the live buses", () => {
  const { parseBus } = require("../lib/transit");
  const now = Date.now(), at = (m) => new Date(now + m * 60000).toISOString();
  const visit = (trip, veh, mins) => ({ MonitoredVehicleJourney: { PublishedLineName: "B48", VehicleRef: veh,
    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: trip }, MonitoredCall: { ExpectedArrivalTime: at(mins), AimedArrivalTime: at(mins - 2) } } });
  // The reported case: live at 6, a timetable-only trip at 13, OneBusAway's scheduled trip at 26, live at 46
  const siri = { Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [
    visit("MTA NYCT_X-043700", "MTA NYCT_7226", 6.5), visit("MTA NYCT_X-047300", "MTA NYCT_7254", 46.2)] }] } } };
  const oba = { currentTime: now, data: { arrivalsAndDepartures: [
    { routeShortName: "B48", tripId: "MTA NYCT_X-046100", predicted: false, scheduledArrivalTime: now + 26.3 * 60000 }] } };
  const timetable = [
    { trip: "MTA NYCT_X-043700", ms: now + 2.3 * 60000 },   // already live: the live time wins
    { trip: "MTA NYCT_X-044900", ms: now + 13.4 * 60000 },  // nobody assigned yet
    { trip: "MTA NYCT_X-046100", ms: now + 26.3 * 60000 },  // also in OneBusAway: counted once
    { trip: "MTA NYCT_X-047300", ms: now + 38.3 * 60000 },
  ];
  const { arrivals } = parseBus(oba, siri, now, timetable);
  assert.deepStrictEqual(arrivals.map((a) => [a.min, a.live]), [[6, true], [13, false], [26, false], [46, true]]);
});

test("B48: a scheduled trip with no bus: shown pushed back while a little late, hidden once 5+ min late (canceled)", () => {
  busSchedule._setData(REAL_TIMETABLE);
  try {
    const { parseBus } = require("../lib/transit");
    const stop = "303855";
    const startOf = (trip, ms) => busSchedule.startMs(stop, trip, ms);
    const trip = "MTA NYCT_GA_D6-Weekday-SDon-044900_B48_416";   // leaves its first stop at 7:29, here at 7:43
    const oba = (now, mins) => ({ currentTime: now, data: { arrivalsAndDepartures: [
      { routeShortName: "B48", tripId: trip, predicted: false, scheduledArrivalTime: now + mins * 60000 }] } });

    // Fri Dec 4, 7:37: still no bus 8 minutes after it should have left -> not coming (the MTA app hid it too)
    let now = Date.parse("2026-12-04T07:37:00-05:00");
    let r = parseBus(oba(now, 5.8), null, now, busSchedule.upcoming(stop, now, 30), { startOf });
    assert.ok(!r.arrivals.some((a) => a.min === 5), JSON.stringify(r.arrivals));
    assert.ok(r.notRunning.includes(trip));

    // Mon Nov 30, 7:30: one minute after its start, no bus yet -> still shown as scheduled (a bus was assigned moments later)
    now = Date.parse("2026-11-30T07:30:00-05:00");
    r = parseBus(oba(now, 13.4), null, now, busSchedule.upcoming(stop, now, 30), { startOf });
    assert.ok(r.arrivals.some((a) => a.min === 14 && !a.live), JSON.stringify(r.arrivals));

    // Tue Dec 15, 7:33: 4 minutes past its start, no bus yet -> still shown, pushed back to ~14 min
    // (exactly what the MTA app showed), not hidden
    now = Date.parse("2026-12-15T07:33:00-05:00");
    r = parseBus(oba(now, 10.4), null, now, busSchedule.upcoming(stop, now, 30), { startOf });
    assert.ok(r.arrivals.some((a) => a.min === 14 && !a.live), JSON.stringify(r.arrivals));
    assert.ok(!r.notRunning.includes(trip));
    assert.strictEqual(r.arrivals.filter((a) => a.min === 10).length, 0, "not also at its original time");

    // Once a bus is assigned, it shows live however late it is
    now = Date.parse("2026-12-04T07:37:00-05:00");
    const siri = { Siri: { ServiceDelivery: { StopMonitoringDelivery: [{ MonitoredStopVisit: [{ MonitoredVehicleJourney: {
      PublishedLineName: "B48", VehicleRef: "MTA NYCT_9552", FramedVehicleJourneyRef: { DatedVehicleJourneyRef: trip },
      MonitoredCall: { ExpectedArrivalTime: new Date(now + 12 * 60000).toISOString() } } }] }] } } };
    r = parseBus(oba(now, 5.8), siri, now, busSchedule.upcoming(stop, now, 30), { startOf });
    assert.ok(r.arrivals.some((a) => a.min === 12 && a.live));
  } finally { busSchedule._setData(null); }
});
