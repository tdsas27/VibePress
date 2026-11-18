// Admin > Settings: server IPv4/IPv6 addresses (local, internet, DNS), findings, and the Detect button.   node plugin-kit/tests/settings.unit.js
const path = require("path");
const { load, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), T = makeCounter(), ok = T.ok, H = load();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const factory = require(path.join(APP, "settings.js"));
const NETS = { lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }, { address: "::1", family: "IPv6", internal: true }],
  eth0: [{ address: "203.0.113.7", family: "IPv4", internal: false }, { address: "10.0.0.5", family: 4, internal: false }, { address: "2001:db8::7", family: "IPv6", internal: false }, { address: "fe80::1%eth0", family: "IPv6", internal: false }],
  "<b>evil</b>": [{ address: "192.168.1.9", family: "IPv4", internal: false }] };
const build = (over = {}) => factory({ page: (t, b) => `<html>${b}</html>`, h1: t => `<h1>${t}</h1>`, esc, hidden: () => '<input type="hidden" name="_csrf" value="T">', verifyCsrf: (q, s, n) => n(), A: "/admin", SITE_URL: "https://example.com" },
  Object.assign({ networkInterfaces: () => NETS, resolve4: async () => ["203.0.113.7"], resolve6: async () => ["2001:db8::7"], detect: async () => ({ v4: "203.0.113.7", v6: "2001:db8::7" }) }, over));
const call = (m, method, p, o) => H.call(m.admin, method, p, o || {});
(async () => {
  console.log("\n-- address kinds --");
  ok("private IPv4 ranges are recognised", ["10.1.1.1", "172.20.0.1", "192.168.0.4"].every(a => /private/.test(factory.kind4(a))));
  ok("a public IPv4 is public, CGNAT/link-local/loopback are not", factory.kind4("8.8.8.8") === "public" && /carrier/.test(factory.kind4("100.64.1.1")) && factory.kind4("169.254.1.1") === "link-local" && factory.kind4("127.0.0.1") === "loopback");
  ok("IPv6: global is public, fe80 link-local, fd00 private, ::1 loopback", factory.kind6("2606:4700::1") === "public" && factory.kind6("fe80::1") === "link-local" && /private/.test(factory.kind6("fd12::1")) && factory.kind6("::1") === "loopback");

  console.log("\n-- the page --");
  let m = build(), r = await call(m, "GET", "/");
  ok("page loads", r.code === 200 && /<h1>Settings<\/h1>/.test(r.body));
  ok("the server's IPv4 and IPv6 addresses are listed (internal loopback is not)", r.body.includes("203.0.113.7") && r.body.includes("2001:db8::7") && !r.body.includes("127.0.0.1") && !r.body.includes("<code>::1</code>"), r.body.slice(0, 300));
  ok("the %eth0 zone suffix is cut from link-local IPv6", r.body.includes("fe80::1") && !r.body.includes("%eth0"));
  ok("each address says what kind it is", /private \(inside your network\)/.test(r.body) && /link-local/.test(r.body) && /public/.test(r.body));
  ok("network card names are escaped (no markup injection)", !r.body.includes("<b>evil</b>") && r.body.includes("&lt;b&gt;evil&lt;/b&gt;"));
  ok("DNS A and AAAA records of the site domain are shown", /A record \(example\.com\)/.test(r.body) && /AAAA record \(example\.com\)/.test(r.body));
  ok("before any check the page says the internet view has not been checked", /Not checked yet/.test(r.body));
  ok("the Detect button posts to /admin/settings/detect and discloses ipify.org", /action="\/admin\/settings\/detect"/.test(r.body) && /ipify\.org/.test(r.body));
  ok("version, site address and links to the other settings pages are shown", r.body.includes(require("fs").readFileSync(require("path").join(__dirname, "..", "..", "VERSION"), "utf8").trim()) && /https:\/\/example\.com/.test(r.body) && ["/admin/sections/", "/admin/layout/", "/admin/changelog/", "/admin/site/name"].every(l => r.body.includes(l)));

  console.log("\n-- detecting the public addresses --");
  r = await call(m, "POST", "/detect"); ok("Detect redirects back with a done flag", r.loc === "/admin/settings/?detected=1", r.loc);
  r = await call(m, "GET", "/", { query: { detected: "1" } });
  ok("after Detect the internet view shows both public addresses and a check time", /checked \d{4}-\d\d-\d\d \d\d:\d\d UTC/.test(r.body) && !/Not checked yet/.test(r.body));
  ok("matching DNS gives two green ticks and no warning", (r.body.match(/&#10003;/g) || []).length === 2 && !/class="err" style="margin:\.6rem 0"/.test(r.body), r.body.match(/class="(err|note)"[^>]*>[^<]{0,120}/g));

  console.log("\n-- findings --");
  m = build({ resolve4: async () => ["198.51.100.9"] }); await call(m, "POST", "/detect"); r = await call(m, "GET", "/");
  ok("an A record pointing elsewhere is flagged, naming both addresses and the fix", /A record points at 198\.51\.100\.9, but this server&#39;s public IPv4 address is 203\.0\.113\.7/.test(r.body), r.body.match(/A record points[^<]*/));
  m = build({ detect: async () => ({ v4: "203.0.113.7", v6: "" }), networkInterfaces: () => ({ eth0: [{ address: "203.0.113.7", family: "IPv4", internal: false }] }) }); await call(m, "POST", "/detect"); r = await call(m, "GET", "/");
  ok("an AAAA record on a server with no public IPv6 is flagged", /AAAA \(IPv6\) record, but this server does not appear to have a public IPv6/.test(r.body));
  m = build({ resolve6: async () => [] }); await call(m, "POST", "/detect"); r = await call(m, "GET", "/");
  ok("public IPv6 on the server but no AAAA record is an info note, not an error", /has no AAAA record, so nobody reaches it over IPv6/.test(r.body));
  m = build({ resolve4: async () => { throw new Error("ENOTFOUND"); }, resolve6: async () => { throw new Error("ENOTFOUND"); } }); r = await call(m, "GET", "/");
  ok("no A or AAAA at all is reported", /DNS has no A or AAAA record for example\.com/.test(r.body));
  m = build({ resolve4: () => new Promise(() => {}) }); const t0 = Date.now(); r = await call(m, "GET", "/");
  ok("a DNS server that never answers does not hang the page (about 4 seconds at most)", r.code === 200 && Date.now() - t0 < 6000 && /did not answer in time/.test(r.body), Date.now() - t0);

  console.log("\n-- safety --");
  m = build({ detect: async () => ({ v4: "<script>alert(1)</script>", v6: "not-an-ip" }) }); await call(m, "POST", "/detect"); r = await call(m, "GET", "/");
  ok("anything that is not a real IPv4/IPv6 address is never stored or shown", !r.body.includes("<script>alert(1)") && !r.body.includes("not-an-ip"));
  m = build({ detect: async () => { throw new Error("boom"); } }); r = await call(m, "POST", "/detect"); ok("a failing check is handled and the page still works", r.loc === "/admin/settings/?detected=1" && (await call(m, "GET", "/")).code === 200);
  m = factory({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), A: "/admin", SITE_URL: "https://203.0.113.7" }, { networkInterfaces: () => NETS, resolve4: async () => { throw new Error("must not be called for an IP"); }, resolve6: async () => { throw new Error("x"); } });
  r = await call(m, "GET", "/"); ok("a site address that is already an IP skips the DNS lookup politely", r.code === 200 && /is an IP address, not a domain name/.test(r.body));
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });
