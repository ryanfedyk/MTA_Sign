// Lists every MTA subway alert that mentions a route (default L): whether it's
// in effect now, its type, headline, and which stops it names.
//   node tools/alerts-probe.js [route]
const route = process.argv[2] || "L";
const pick = (o, ...k) => { for (const x of k) if (o && o[x] !== undefined) return o[x]; return undefined; };
const txt = (t) => { const tr = (t && t.translation) || []; const en = tr.find((x) => /^en$/i.test(x.language || "en")) || tr[0]; return en ? en.text : ""; };
const fmt = (s) => new Date(s * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
(async () => {
  const f = await (await fetch("https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts.json")).json();
  const now = Date.now() / 1000;
  for (const e of f.entity) {
    const a = e.alert; if (!a) continue;
    const ents = pick(a, "informed_entity", "informedEntity") || [];
    if (!ents.some((i) => pick(i, "route_id", "routeId") === route)) continue;
    const ps = pick(a, "active_period", "activePeriod") || [];
    const cur = ps.filter((p) => (!p.start || p.start <= now) && (!p.end || p.end >= now));
    const m = pick(a, "transit_realtime.mercury_alert", "mercuryAlert", "mercury_alert") || {};
    console.log(`--- ${!ps.length || cur.length ? "IN EFFECT" : "not now"} | ${pick(m, "alert_type", "alertType")} | id ${e.id}`);
    console.log("    " + txt(pick(a, "header_text", "headerText")).replace(/\s+/g, " ").slice(0, 260));
    const stops = ents.filter((i) => pick(i, "stop_id", "stopId")).map((i) => `${pick(i, "route_id", "routeId") || ""}:${pick(i, "stop_id", "stopId")}`);
    console.log("    entities:", stops.length ? stops.join(" ") : "(whole route)", "| routes:", [...new Set(ents.map((i) => pick(i, "route_id", "routeId")).filter(Boolean))].join(" "));
    if (cur.length) console.log("    now:", cur.map((p) => `${fmt(p.start)} -> ${p.end ? fmt(p.end) : "open"}`).join(", "));
    const keys = Object.keys(m).filter((k) => !/alert_type|alertType/.test(k));
    if (keys.length) console.log("    mercury:", JSON.stringify(Object.fromEntries(keys.map((k) => [k, m[k]]))).slice(0, 300));
  }
})().catch((e) => console.log("FAILED:", e.message));
