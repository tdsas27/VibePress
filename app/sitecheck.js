/* Shared "what does a visitor get?" check. Used by Admin > Maintenance (Check what visitors get) and by the update health check
   (healthcheck.js, run by update.sh after the restart), so both ask the web server the same question the same way.
   probe() asks our own web server for the home page, with the site's Host name, exactly as a visitor's browser would. */
const http = require("http"), https = require("https");
const MARK = "<!-- vibepress-maintenance -->";

const probe = (base, host) => new Promise(resolve => {
  const go = (u, hops) => {
    let U; try { U = new URL(u); } catch (e) { return resolve({ error: e.message }); }
    const tls = U.protocol === "https:", req = (tls ? https : http).request({ hostname: U.hostname, port: U.port || (tls ? 443 : 80), path: "/", method: "GET", servername: host.replace(/:\d+$/, ""), timeout: 4000,
      headers: { Host: host, "User-Agent": "vibepress-maintenance-check", "Cache-Control": "no-cache" } }, res => {
      let b = ""; res.setEncoding("utf8"); res.on("data", d => { if (b.length < 80000) b += d; });
      res.on("end", () => {
        if ([301, 302, 307, 308].includes(res.statusCode) && hops < 2 && !tls && /^https:/i.test(res.headers.location || "")) return go("https://" + U.hostname, hops + 1);
        resolve({ status: res.statusCode, marker: b.includes(MARK) });
      });
    });
    req.on("timeout", () => req.destroy(new Error("timed out"))); req.on("error", e => resolve({ error: e.message })); req.end();
  };
  go(base, 0);
});

/* Is the app itself answering? Goes straight to the app's own port, not through Nginx (Nginx can answer for a dead app: static pages, the maintenance page). */
const appGet = url => new Promise(resolve => {
  let U; try { U = new URL(url); } catch (e) { return resolve({ error: e.message }); }
  const req = http.request({ hostname: U.hostname, port: U.port || 80, path: U.pathname + U.search, method: "GET", timeout: 4000, headers: { "User-Agent": "vibepress-health-check" } }, res => { res.resume(); res.on("end", () => resolve({ status: res.statusCode })); });
  req.on("timeout", () => req.destroy(new Error("timed out"))); req.on("error", e => resolve({ error: e.message })); req.end();
});

/* The same wording Maintenance has always shown. */
const maintenanceVerdict = (r, on) => {
  if (r.error) return { ok: null, text: `The server could not test itself (${r.error}). Open your site in a private browser window to see what visitors get.` };
  const shown = r.status === 503 && r.marker;
  if (on) return shown ? { ok: true, text: "Confirmed: the web server is showing the maintenance page to visitors." }
    : { ok: false, text: `Visitors can still see the real site (the web server answered ${r.status}). If you just clicked, wait a few seconds and check again. If it stays like this, Nginx is not using the maintenance file yet: see the setup note above.` };
  return shown ? { ok: false, text: "The site still shows the maintenance page. Give Nginx a few seconds to reload, then check again." } : { ok: true, text: `Confirmed: the site is open (the web server answered ${r.status}).` };
};

/* The stricter question after an update: is the site really up? (Maintenance only asks "is it open or closed?", and calls a 500 "open".)
   ok null = could not test (no verdict either way). */
const healthVerdict = (r, on) => {
  if (r.error) return { ok: null, text: `could not test what visitors get (${r.error})` };
  const shown = r.status === 503 && r.marker;
  if (on) return shown ? { ok: true, text: "visitors see the maintenance page, as chosen" } : { ok: false, text: `maintenance mode is on but visitors got ${r.status} instead of the maintenance page` };
  if (shown) return { ok: false, text: "visitors are being shown the maintenance page although maintenance mode is off" };
  if (r.status >= 200 && r.status < 400) return { ok: true, text: `visitors get the home page (${r.status})` };
  return { ok: false, text: `visitors get an error: the home page answered ${r.status}` };
};

/* One round: the app must answer; the visitor check may only fail on a definite wrong answer. */
async function check({ appUrl, visitorBase, host, maintenanceOn }) {
  const a = await appGet(appUrl), appOk = !a.error && a.status < 500 && a.status !== 404;
  const v = healthVerdict(await probe(visitorBase, host), maintenanceOn);
  const lines = [appOk ? `app: answering (${a.status})` : `app: not answering properly (${a.error || "status " + a.status})`, `visitors: ${v.text}${v.ok === null ? " (inconclusive: not counted against the update)" : ""}`];
  return { ok: appOk && v.ok !== false, appOk, visitor: v, lines };
}

/* Keep checking until `passes` rounds in a row are fine, or the time is up. A new version that starts and then crashes does not pass. */
async function waitHealthy(o) {
  const waitMs = o.waitMs == null ? 90000 : o.waitMs, stepMs = o.stepMs == null ? 3000 : o.stepMs, need = o.passes || 2, sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const end = Date.now() + waitMs; let streak = 0, last;
  for (;;) {
    last = await check(o); streak = last.ok ? streak + 1 : 0;
    if (streak >= need) return Object.assign(last, { healthy: true });
    if (Date.now() + stepMs > end) return Object.assign(last, { healthy: false });
    await sleep(stepMs);
  }
}
module.exports = { MARK, probe, appGet, maintenanceVerdict, healthVerdict, check, waitHealthy };
