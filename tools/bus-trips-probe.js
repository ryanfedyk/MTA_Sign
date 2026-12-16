// Shows what the MTA bus "trip updates" feed (GTFS-realtime) says about B48
// trips, especially canceled ones:   MTA_BUS_KEY=... node tools/bus-trips-probe.js
const { transit_realtime: T } = require("../functions/node_modules/gtfs-realtime-bindings");
const busSchedule = require("../functions/lib/busSchedule");
(async () => {
  const url = `https://gtfsrt.prod.obanyc.com/tripUpdates?key=${process.env.MTA_BUS_KEY}`;
  const res = await fetch(url);
  console.log("HTTP", res.status, res.headers.get("content-type"));
  const feed = T.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()));
  const rel = Object.fromEntries(Object.entries(T.TripDescriptor.ScheduleRelationship).map(([k, v]) => [v, k]));
  const b48 = feed.entity.filter((e) => e.tripUpdate && /B48/.test(e.tripUpdate.trip.routeId || ""));
  console.log(`feed: ${feed.entity.length} entities, ${b48.length} B48 trip updates`);
  const counts = {};
  for (const e of feed.entity) if (e.tripUpdate) { const r = rel[e.tripUpdate.trip.scheduleRelationship || 0]; counts[r] = (counts[r] || 0) + 1; }
  console.log("all routes by status:", JSON.stringify(counts));
  for (const e of b48) {
    const tu = e.tripUpdate, r = rel[tu.trip.scheduleRelationship || 0];
    const ours = (tu.stopTimeUpdate || []).filter((s) => ["303855", "303825"].includes(s.stopId))
      .map((s) => `${s.stopId}@${s.arrival && s.arrival.time ? new Date(Number(s.arrival.time) * 1000).toISOString().slice(11, 16) : "?"}${s.scheduleRelationship ? "/" + s.scheduleRelationship : ""}`);
    console.log(`  ${r.padEnd(9)} ${tu.trip.tripId} start ${tu.trip.startTime || "?"} veh ${tu.vehicle ? tu.vehicle.id : "-"} ${ours.join(" ")}`);
  }
  const vres = await fetch(`https://gtfsrt.prod.obanyc.com/vehiclePositions?key=${process.env.MTA_BUS_KEY}`);
  const vp = T.FeedMessage.decode(new Uint8Array(await vres.arrayBuffer()));
  const vb = vp.entity.filter((e) => e.vehicle && /B48/.test((e.vehicle.trip && e.vehicle.trip.routeId) || ""));
  console.log(`vehicle positions: ${vp.entity.length} buses, ${vb.length} on the B48`);
  for (const e of vb) {
    const v = e.vehicle;
    console.log(`  ${(v.vehicle && v.vehicle.id) || "?"} trip ${v.trip.tripId} stop ${v.stopId || "?"} status ${v.currentStatus} at ${v.timestamp ? new Date(Number(v.timestamp) * 1000).toISOString().slice(11, 19) : "?"} pos ${v.position ? v.position.latitude.toFixed(4) + "," + v.position.longitude.toFixed(4) : "?"}`);
  }
  for (const id of (process.env.FIND_BUS || "").split(",").filter(Boolean)) {
    const hits = vp.entity.filter((e) => e.vehicle && e.vehicle.vehicle && e.vehicle.vehicle.id === "MTA NYCT_" + id);
    console.log(`bus #${id} in vehicle positions:`, hits.length ? hits.map((e) => JSON.stringify(e.vehicle)).join(" ") : "not listed");
    const tu = feed.entity.filter((e) => e.tripUpdate && e.tripUpdate.vehicle && e.tripUpdate.vehicle.id === "MTA NYCT_" + id);
    console.log(`bus #${id} in trip updates:`, tu.length ? tu.map((e) => e.tripUpdate.trip.tripId).join(" ") : "not listed");
  }
  const now = Date.now();
  const tt = busSchedule.upcoming("303855", now, 90).map((s) => s.trip.replace("MTA NYCT_", "") + " in " + Math.round((s.ms - now) / 60000) + "m");
  console.log("timetable at Lorimer/Metropolitan (SB), next 90 min:\n  " + tt.join("\n  "));
})().catch((e) => { console.log("FAILED:", e.message); });
