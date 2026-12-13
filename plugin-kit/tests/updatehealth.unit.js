// Update health check: the shared visitor check (sitecheck.js, also used by Admin > Maintenance) and the healthcheck.js command that update.sh runs.
// Uses real local web servers standing in for the app and for Nginx.
//   node plugin-kit/tests/updatehealth.unit.js
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path"), { spawn } = require("child_process");
const { makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), T = makeCounter(), ok = T.ok;
const sc = require(path.join(APP, "sitecheck"));
const serve = handler => new Promise(r => { const s = http.createServer(handler); s.listen(0, "127.0.0.1", () => r({ s, port: s.address().port, url: "http://127.0.0.1:" + s.address().port })); });
const MARK = sc.MARK;
(async () => {
  let appStatus = 302, visitor = { status: 200, body: "<html>home</html>" }, appHits = 0, seqApp = null;
  const app = await serve((q, r) => { appHits++; r.statusCode = seqApp ? seqApp.shift() ?? 200 : appStatus; r.end("x"); });
  const web = await serve((q, r) => { r.statusCode = visitor.status; r.end(visitor.body); });
  const base = { appUrl: app.url + "/admin/", visitorBase: web.url, host: "example.com", maintenanceOn: false };

  console.log("\n-- the visitor check is shared with Maintenance --");
  ok("sitecheck exports the probe and the marker Maintenance uses", typeof sc.probe === "function" && MARK === "<!-- vibepress-maintenance -->");
  ok("maintenance.js uses the shared probe, not its own copy", /require\("\.\/sitecheck"\)/.test(fs.readFileSync(path.join(APP, "maintenance.js"), "utf8")) && !/http\.request/.test(fs.readFileSync(path.join(APP, "maintenance.js"), "utf8")));
  ok("Maintenance wording is unchanged: open site", sc.maintenanceVerdict({ status: 200, marker: false }, false).text === "Confirmed: the site is open (the web server answered 200).");
  ok("Maintenance wording is unchanged: closed site", sc.maintenanceVerdict({ status: 503, marker: true }, true).ok === true && sc.maintenanceVerdict({ status: 200, marker: false }, true).ok === false);

  console.log("\n-- one round of the health check --");
  let r = await sc.check(base); ok("app answers (a redirect to the login page) and visitors get 200: healthy", r.ok && r.appOk && r.visitor.ok === true, r.lines.join("|"));
  appStatus = 500; r = await sc.check(base); ok("app answers 500: not healthy", !r.ok && !r.appOk);
  appStatus = 404; r = await sc.check(base); ok("app answers 404 at its admin address (wrong app or wrong path): not healthy", !r.ok);
  appStatus = 401; r = await sc.check(base); ok("app answers 401: counts as alive", r.ok);
  appStatus = 302;
  r = await sc.check(Object.assign({}, base, { appUrl: "http://127.0.0.1:1/admin/" })); ok("app not listening at all: not healthy", !r.ok && /not answering/.test(r.lines[0]), r.lines.join("|"));
  visitor = { status: 500, body: "oops" }; r = await sc.check(base); ok("visitors get 500 even though the app answers: not healthy (Maintenance would have called this open)", !r.ok && r.visitor.ok === false && /500/.test(r.visitor.text));
  visitor = { status: 404, body: "no" }; r = await sc.check(base); ok("visitors get 404 for the home page: not healthy", !r.ok);
  visitor = { status: 503, body: MARK }; r = await sc.check(base); ok("maintenance page showing although maintenance is off: not healthy", !r.ok && /maintenance page/.test(r.visitor.text));
  r = await sc.check(Object.assign({}, base, { maintenanceOn: true })); ok("maintenance on and visitors see the maintenance page: healthy", r.ok && r.visitor.ok === true);
  visitor = { status: 200, body: "real site" }; r = await sc.check(Object.assign({}, base, { maintenanceOn: true })); ok("maintenance on but visitors still get the real site: not healthy", !r.ok);
  r = await sc.check(Object.assign({}, base, { visitorBase: "http://127.0.0.1:1" })); ok("the server cannot test itself as a visitor: inconclusive, not counted against the update", r.ok && r.visitor.ok === null && /inconclusive/.test(r.lines[1]), r.lines.join("|"));
  r = await sc.check(Object.assign({}, base, { visitorBase: "http://127.0.0.1:1", appUrl: "http://127.0.0.1:1/x" })); ok("...but a dead app is never excused by an inconclusive visitor check", !r.ok);

  console.log("\n-- waiting for the app to come up --");
  const fast = { waitMs: 1500, stepMs: 50, passes: 2 };
  appHits = 0; seqApp = [502, 502, 200, 200, 200]; r = await sc.waitHealthy(Object.assign({}, base, fast)); ok("a slow start (two errors, then fine) passes after two good rounds in a row", r.healthy === true && appHits === 4, "hits " + appHits);
  seqApp = { shift: (n => () => n++ % 2 ? 500 : 200)(0) };   // 200, 500, 200, 500 ... for ever r = await sc.waitHealthy(Object.assign({}, base, { waitMs: 800, stepMs: 20, passes: 2 })); ok("a version that starts and then keeps failing never gets two good rounds in a row", r.healthy === false);
  seqApp = null; appStatus = 500; const t0 = Date.now(); r = await sc.waitHealthy(Object.assign({}, base, { waitMs: 400, stepMs: 50 })); ok("a dead app fails when the time is up, and does not wait much longer", r.healthy === false && Date.now() - t0 < 1500, Date.now() - t0 + " ms");
  appStatus = 302;

  console.log("\n-- the command update.sh runs (healthcheck.js) --");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-health-")); fs.mkdirSync(tmp + "/data");
  fs.writeFileSync(tmp + "/.env", `PORT=1\nADMIN_PATH=/admin-abc123\nSITE_URL=https://example.com\n`);
  const cli = (extra, args) => new Promise(res => { let out = ""; const p = spawn(process.execPath, [path.join(APP, "healthcheck.js"), "--env", tmp + "/.env", "--wait", "2", "--step", "1"].concat(args || []), { env: Object.assign({}, process.env, { VP_HEALTH_APP: app.url, VP_MAINT_PROBE: web.url }, extra) }); p.stdout.on("data", d => out += d); p.on("close", code => res({ code, out })); });
  let seenPath = ""; app.s.removeAllListeners("request"); app.s.on("request", (q, s) => { seenPath = q.url; s.statusCode = 302; s.end(); });
  let c = await cli({}); ok("healthy site: exit 0 and says so", c.code === 0 && /Health check passed/.test(c.out), c.out);
  ok("it asks the app at the site's own admin address from .env", seenPath === "/admin-abc123/", seenPath);
  visitor = { status: 500, body: "" }; c = await cli({}); ok("visitors get an error: exit 1, reason printed", c.code === 1 && /FAILED/.test(c.out) && /500/.test(c.out), c.out);
  visitor = { status: 503, body: MARK }; c = await cli({}); ok("maintenance page while maintenance is off (data/maintenance.json absent): exit 1", c.code === 1);
  fs.writeFileSync(tmp + "/data/maintenance.json", JSON.stringify({ on: true, until: 0 })); c = await cli({}); ok("maintenance.json says on: the maintenance page is the right answer, exit 0, and the output says maintenance is ON", c.code === 0 && /maintenance mode is ON/.test(c.out), c.out);
  fs.writeFileSync(tmp + "/data/maintenance.json", JSON.stringify({ on: true, until: Date.now() - 1000 })); c = await cli({}); ok("an expired maintenance window counts as open", c.code === 1);
  fs.rmSync(tmp + "/data/maintenance.json"); visitor = { status: 200, body: "ok" };
  c = await cli({ VP_HEALTH_APP: "http://127.0.0.1:1" }); ok("app down: exit 1", c.code === 1 && /not answering/.test(c.out), c.out);

  app.s.close(); web.s.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(T.done());
})().catch(e => { console.error("CRASH", e); process.exit(1); });
