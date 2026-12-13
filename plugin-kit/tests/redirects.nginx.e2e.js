// End-to-end test of the redirect manager against a REAL Nginx: the rules the app writes are checked and applied by nginx/apply-redirects.sh,
// and requests show the real answers. Needs the `nginx` program (it is not started as a service: a private copy runs on a high port with its own
// settings in a temporary folder). Skipped, and reported as skipped, where nginx is not installed.
//   node plugin-kit/tests/redirects.nginx.e2e.js
const fs = require("fs"), path = require("path"), http = require("http"), { spawnSync, spawn } = require("child_process");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok;
const NGINX = ["/usr/sbin/nginx", "/usr/local/sbin/nginx", "/usr/bin/nginx"].find(p => fs.existsSync(p));
if (!NGINX) { console.log("  SKIP  nginx is not installed, so the real-Nginx checks were not run"); process.exit(T.done()); }

const H = load();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const W = H.tmp + "/ngx", DATA = process.env.VP_DATA_DIR, PORT = 20000 + Math.floor(Math.random() * 20000);
for (const d of ["", "/site", "/bin", "/tmp"]) fs.mkdirSync(W + d, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });
for (const d of [H.tmp, W, W + "/site"]) fs.chmodSync(d, 0o755);          // the Nginx worker runs as another user and must be able to read the test pages
fs.writeFileSync(W + "/site/index.html", "home"); fs.writeFileSync(W + "/site/404.html", "not found"); fs.writeFileSync(W + "/site/real.html", "a real page");
fs.writeFileSync(DATA + "/nginx-redirects.conf", "# No redirects yet.\n");
// the same shape as the site's Nginx file: the exact locations it already has, then a catch-all
fs.writeFileSync(W + "/nginx.conf", `pid ${W}/nginx.pid;
error_log ${W}/error.log;
events {}
http {
  access_log off;
  client_body_temp_path ${W}/tmp/a; proxy_temp_path ${W}/tmp/b; fastcgi_temp_path ${W}/tmp/c; uwsgi_temp_path ${W}/tmp/d; scgi_temp_path ${W}/tmp/e;
  server {
    listen 127.0.0.1:${PORT};
    root ${W}/site;
    include ${DATA}/nginx-redirects.conf;
    error_page 404 /404.html;
    location / { try_files $uri $uri/ =404; }
    location = /404.html { internal; }
    location = /blog { return 301 /blog/; }
    location /blog/ { default_type text/plain; return 200 "blog"; }
    location = /site.json { return 200 "{}"; }
  }
}
`);
fs.writeFileSync(W + "/bin/nginx", `#!/bin/sh\nexec ${NGINX} -p ${W}/ -c ${W}/nginx.conf "$@"\n`, { mode: 0o755 });
fs.writeFileSync(W + "/bin/systemctl", `#!/bin/sh\n[ "$1" = reload ] && kill -HUP $(cat ${W}/nginx.pid)\n`, { mode: 0o755 });
const helper = path.join(ROOT, "nginx", "apply-redirects.sh");
const apply = () => spawnSync("sh", [helper], { env: { ...process.env, VP_DATA_DIR: DATA, VP_NGINX: W + "/bin/nginx", VP_SYSTEMCTL: W + "/bin/systemctl" }, encoding: "utf8" });
const get = (p, headers = {}) => new Promise(r => http.get({ host: "127.0.0.1", port: PORT, path: p, headers }, res => { let b = ""; res.on("data", d => b += d); res.on("end", () => r({ code: res.statusCode, loc: res.headers.location || "", body: b })); }).on("error", e => r({ code: 0, loc: "", body: String(e) })));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const status = () => fs.readFileSync(DATA + "/redirects-status.txt", "utf8").trim();
const live = () => fs.readFileSync(DATA + "/nginx-redirects.conf", "utf8");

(async () => {
  const A = "/admin-abc123.x", R = require(path.join(ROOT, "app", "redirectrules.js"));
  process.env.REDIRECTS_HELPER = W + "/bin/helper"; fs.writeFileSync(process.env.REDIRECTS_HELPER, ""); process.env.NGINX_VHOST = W + "/vhost"; fs.writeFileSync(process.env.NGINX_VHOST, "include x/nginx-redirects.conf;");
  const M = require(path.join(ROOT, "app", "redirects.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), A, SITE_URL: "https://example.com", missing: () => [] });
  M.start();
  const add = async b => H.call(M.admin, "POST", "/add", { body: Object.assign({ code: "301", slash: "1", keep: "1" }, b) });
  const nx = spawn(W + "/bin/nginx", [], { stdio: "ignore" }); await sleep(600);
  ok("a private Nginx is running with the site's settings", (await get("/")).code === 200);

  await add({ from: "/old-page", to: "/real.html" });
  await add({ from: "/temp", to: "https://example.org/landing", code: "302", keep: "" });
  await add({ from: "/café", to: "/real.html" });
  await add({ from: "/my page", to: "/real.html?from=old" });
  await add({ from: "/blog/old-post", to: "/blog/new-post" });
  ok("the pending file holds the generated lines and the live include is still the old one", /location = "\/old-page"/.test(fs.readFileSync(DATA + "/redirects-pending.conf", "utf8")) && /No redirects yet/.test(live()));
  const a = apply(); await sleep(400);
  ok("the checker accepts the rules, reloads Nginx and says ok with the hash of what it applied", /^ok [0-9a-f]{64} \d+ /.test(status()) && status().split(" ")[1] === R.hash(fs.readFileSync(DATA + "/redirects-pending.conf", "utf8")) && /location = "\/old-page"/.test(live()), a.stdout + a.stderr + status());
  ok("...and the app page shows Live", M.state().s === "live", JSON.stringify(M.state()));
  let g = await get("/old-page"); ok("a 301 goes to the new address", g.code === 301 && g.loc === `http://127.0.0.1:${PORT}/real.html`, g.code + " " + g.loc);
  g = await get("/old-page/"); ok("the trailing-slash form is redirected too", g.code === 301 && /\/real\.html$/.test(g.loc), g.code + " " + g.loc);
  g = await get("/old-page?utm_source=news&x=1"); ok("the ?query is kept", g.code === 301 && /\/real\.html\?utm_source=news&x=1$/.test(g.loc), g.loc);
  g = await get("/temp?utm=1"); ok("a 302 to another website, without the query", g.code === 302 && g.loc === "https://example.org/landing", g.code + " " + g.loc);
  g = await get("/caf%C3%A9"); ok("a decoded accent address matches the encoded request", g.code === 301 && /real\.html$/.test(g.loc), g.code + " " + g.loc);
  g = await get("/my%20page"); ok("an address with a space, and a new address with its own ?, work", g.code === 301 && /real\.html\?from=old$/.test(g.loc), g.loc);
  g = await get("/blog/old-post"); ok("a redirect under /blog/ wins over the blog's own location", g.code === 301 && /\/blog\/new-post$/.test(g.loc), g.code + " " + g.loc);
  g = await get("/blog/other"); ok("other blog addresses are untouched", g.code === 200 && g.body === "blog");
  g = await get("/real.html"); ok("pages with no rule are untouched", g.code === 200 && g.body === "a real page");
  g = await get("/missing-thing"); ok("an unknown address is still a 404", g.code === 404);
  g = await get("/old-page%0d%0aSet-Cookie:%20x=1"); ok("a request with an encoded line break cannot inject a header", !/set-cookie/i.test(JSON.stringify(g)) && g.code !== 301);

  // Nginx refuses: the app's own list does not allow it, so write the clash by hand (as a hand edit or a future vhost change might)
  const before = live();
  fs.writeFileSync(DATA + "/redirects-pending.conf", before + 'location = "/blog" { return 301 "/elsewhere"; }\n');
  apply(); await sleep(300);
  ok("a pending file Nginx refuses (a second exact /blog) is rolled back: the previous rules stay in the live file", /^refused [0-9a-f]{64} \d+ Nginx refused these rules/.test(status()) && /duplicate location/.test(status()) && live() === before, status());
  g = await get("/old-page"); ok("...and the old redirects keep working", g.code === 301);
  const lines = fs.readdirSync(DATA).filter(n => n.startsWith(".redirects-"));
  ok("...no temporary files are left behind", lines.length === 0, lines.join());

  // the checker refuses anything that is not a generated rule line, without touching the live file
  fs.writeFileSync(DATA + "/redirects-pending.conf", 'location = "/x" { return 301 "/y"; }\nroot /etc;\n');
  apply(); ok("a pending file with any other directive is refused before Nginx sees it", /^refused .* line 2/.test(status()) && live() === before, status());
  fs.writeFileSync(DATA + "/redirects-pending.conf", 'location = "/x" { return 301 "/y"; } access_log /etc/cron.d/x;\n');
  apply(); ok("...also when it is on the same line as a good rule", /^refused/.test(status()) && live() === before);
  fs.writeFileSync(DATA + "/redirects-pending.conf", 'location = "/x" { return 301 "/y$request_uri"; }\n');
  apply(); ok("...and a rule that uses an Nginx variable", /^refused/.test(status()) && live() === before);
  fs.rmSync(DATA + "/redirects-pending.conf"); fs.symlinkSync("/etc/hostname", DATA + "/redirects-pending.conf");
  apply(); ok("a pending file that is a link is refused", /^refused .*link/.test(status()) && live() === before, status());
  fs.rmSync(DATA + "/redirects-pending.conf");
  fs.writeFileSync(DATA + "/redirects-pending.conf", "# empty\n".repeat(1)); fs.rmSync(DATA + "/redirects-status.txt");
  apply(); await sleep(300);
  ok("an empty rule set is valid: all redirects stop, Nginx reloads", /^ok /.test(status()) && (await get("/old-page")).code === 404);

  // deleting through the app updates everything again
  await add({ from: "/again", to: "/real.html" }); apply(); await sleep(300);
  ok("after a refusal, the next good save is applied normally", (await get("/again")).code === 301 && M.state().s === "live");
  const id = M.rules().find(r => r.from === "/again").id;
  await H.call(M.admin, "POST", "/delete", { body: { id } }); apply(); await sleep(300);
  ok("deleting a rule in the app removes the redirect in Nginx", (await get("/again")).code === 404);

  // the shipped Nginx template includes the file
  const tpl = fs.readFileSync(path.join(ROOT, "nginx", "vibepress.conf.template"), "utf8");
  ok("the Nginx template the installer uses includes the redirect file", /include __APP_DIR__\/data\/nginx-redirects\.conf;/.test(tpl));
  try { process.kill(+fs.readFileSync(W + "/nginx.pid", "utf8")); } catch { /* already stopped */ }
  nx.kill(); H.cleanup(); process.exit(T.done());
})().catch(e => { console.error(e); try { process.kill(+fs.readFileSync(W + "/nginx.pid", "utf8")); } catch { /* */ } process.exit(1); });
