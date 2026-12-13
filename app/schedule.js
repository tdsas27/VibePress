/* Scheduled posts: the ONE place that says whether a post is live, plus time-zone conversion (built-in Intl only, no library).

   A post file has  status: "draft" | "scheduled" | "published".
   - "scheduled" also carries  publishAt  (an exact moment, always written in UTC, e.g. "2026-12-01T22:30:00.000Z")  and
     publishTz  (the IANA zone the author picked, e.g. "America/Los_Angeles"; used only to show and edit the time).
   - A scheduled post counts as published once publishAt has passed. This is worked out when the post is read; nothing rewrites the file
     and no cron job is needed. A scheduled post with a missing or unreadable time is never shown to visitors (it is treated as a draft). */

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

// Real calendar check: Date.parse accepts "Feb 31" and quietly makes it 3 March, so the parts are checked by hand.
const realDate = (y, mo, d, h, mi, s = 0) => {
  if (y < 2000 || y > 2200 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 59) return false;
  const t = new Date(Date.UTC(y, mo - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
};

// parseInstant("2026-12-01T22:30:00Z") -> milliseconds, or null. A time without Z or an offset is refused (it would be a guess).
const parseInstant = v => {
  if (typeof v !== "string") return null;
  const m = ISO.exec(v); if (!m || !realDate(+m[1], +m[2], +m[3], +m[4], +m[5], m[6] ? +m[6] : 0)) return null;
  if (m[7] !== "Z" && (+m[7].slice(1, 3) > 23 || +m[7].slice(4, 6) > 59)) return null;
  const ms = Date.parse(v); return Number.isFinite(ms) ? ms : null;
};

/* ---------- is it live? ---------- */
// "published" (visible now), "scheduled" (will become visible), "draft" (not visible; includes a scheduled post with no usable time)
const stateOf = (rec, now = Date.now()) => {
  if (!rec || typeof rec !== "object") return "draft";
  if (rec.status === "published") return "published";
  if (rec.status === "scheduled") { const t = parseInstant(rec.publishAt); return t === null ? "draft" : t <= now ? "published" : "scheduled"; }
  return "draft";
};
const isLive = (rec, now) => stateOf(rec, now) === "published";
const hasBadTime = rec => !!rec && rec.status === "scheduled" && parseInstant(rec.publishAt) === null;
// The moment the post counts as published, as an ISO string: a scheduled post's publishAt, otherwise the date it was published.
const when = rec => {
  if (!rec) return "";
  if (rec.status === "scheduled") { const t = parseInstant(rec.publishAt); if (t !== null) return new Date(t).toISOString(); }
  return String(rec.published || rec.updated || "");
};
const whenMs = rec => { const t = Date.parse(when(rec)); return Number.isFinite(t) ? t : 0; };
// The moment a still-waiting post becomes visible (ms), or null when the post is not waiting.
const dueMs = (rec, now = Date.now()) => { if (!rec || rec.status !== "scheduled") return null; const t = parseInstant(rec.publishAt); return t !== null && t > now ? t : null; };

/* ---------- time zones ---------- */
const fmtCache = new Map();
const fmt = (zone, opts, key) => { const k = zone + "|" + key; let f = fmtCache.get(k); if (!f) { f = new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: zone }, opts)); fmtCache.set(k, f); } return f; };
const validZone = z => { if (typeof z !== "string" || !/^[A-Za-z0-9_+\-\/]{1,64}$/.test(z)) return false; try { fmt(z, {}, "chk"); return true; } catch { return false; } };
const serverZone = () => { try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; if (validZone(z)) return z; } catch {} return "UTC"; };
// Intl lists some zones under their old names (Asia/Calcutta). People look for the current name, and browsers report either, so both are offered.
const MODERN = ["Asia/Kolkata", "Asia/Kathmandu", "Asia/Ho_Chi_Minh", "Asia/Yangon", "Europe/Kyiv", "Atlantic/Faroe", "America/Argentina/Buenos_Aires", "America/Nuuk", "Pacific/Kanton", "Africa/Asmara", "America/Ciudad_Juarez"];
const zoneList = () => {
  let z = []; try { z = Intl.supportedValuesOf("timeZone"); } catch {}
  const have = new Set(z); have.add("UTC"); for (const n of MODERN) if (validZone(n)) have.add(n);
  return ["UTC"].concat([...have].filter(n => n !== "UTC").sort());
};

const WALL = { hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" };
const wall = (ms, zone) => {                                      // the clock on the wall in that zone at that moment
  const o = {}; for (const p of fmt(zone, WALL, "wall").formatToParts(ms)) if (p.type !== "literal") o[p.type] = +p.value;
  return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
};
const wallMs = w => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
const offsetMin = (ms, zone) => Math.round((wallMs(wall(ms, zone)) - Math.floor(ms / 1000) * 1000) / 60000);
const pad = n => String(n).padStart(2, "0");
const offsetText = (ms, zone) => { if (zone === "UTC") return "UTC"; const o = offsetMin(ms, zone), a = Math.abs(o); return "UTC" + (o < 0 ? "-" : "+") + pad(Math.floor(a / 60)) + ":" + pad(a % 60); };

// toUtc("2026-12-01T14:30", "America/Los_Angeles") -> { ok:true, ms, ambiguous } or { ok:false, error }
// A clock time that does not exist (spring forward) is refused. A clock time that happens twice (fall back) uses the earlier one.
const toUtc = (local, zone) => {
  const m = LOCAL.exec(String(local || "").trim());
  if (!m || !realDate(+m[1], +m[2], +m[3], +m[4], +m[5])) return { ok: false, error: "That date and time is not valid." };
  if (!validZone(zone)) return { ok: false, error: "Choose a time zone from the list." };
  const w = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: 0 }, target = wallMs(w), hits = new Set();
  for (const probe of [target - 864e5, target, target + 864e5]) {   // offsets in force a day before, at, and a day after
    const t = target - offsetMin(probe, zone) * 60000, c = wall(t, zone);
    if (wallMs(c) === target) hits.add(t);
  }
  if (!hits.size) return { ok: false, error: "That time does not exist in " + zone + ": the clocks skip forward then. Pick a different time." };
  const all = [...hits].sort((a, b) => a - b); return { ok: true, ms: all[0], ambiguous: all.length > 1 };
};
// fromUtc(ms, zone) -> "2026-12-01T14:30" (the value a datetime-local box wants)
const fromUtc = (ms, zone) => { const w = wall(ms, validZone(zone) ? zone : "UTC"); return w.y + "-" + pad(w.mo) + "-" + pad(w.d) + "T" + pad(w.h) + ":" + pad(w.mi); };
// describe(ms, zone) -> "Tue, Dec 1, 2026, 2:30 PM PST (America/Los_Angeles, UTC-08:00)"
const describe = (ms, zone) => {
  const z = validZone(zone) ? zone : "UTC";
  const s = fmt(z, { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }, "desc").format(ms);
  return z === "UTC" ? s : s + " (" + z + ", " + offsetText(ms, z) + ")";
};
const utcText = ms => fmt("UTC", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, "utc").format(ms).replace(/(\d+)\/(\d+)\/(\d+),?\s+/, "$3-$1-$2 ") + " UTC";
const until = (ms, now = Date.now()) => {
  const min = Math.ceil((ms - now) / 60000);
  if (min <= 1) return "in under a minute"; if (min < 60) return "in " + min + " minutes";
  const h = Math.floor(min / 60); if (h < 48) return "in " + h + (h === 1 ? " hour" : " hours") + (min % 60 && h < 10 ? " " + (min % 60) + " min" : "");
  const d = Math.floor(h / 24); return "in " + d + " days";
};

module.exports = { parseInstant, stateOf, isLive, hasBadTime, when, whenMs, dueMs, validZone, serverZone, zoneList, toUtc, fromUtc, describe, utcText, offsetText, until };
