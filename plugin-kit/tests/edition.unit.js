// Tests for the TieDyeSasquatch edition: the brand renders the same pages the old site had, the generic VibePress is unchanged,
// the edition only ADDS files (so the same updates apply), apply-edition.sh and migrate-from-yeti.sh run for real in bash
// (with stand-in sudo/rsync/nginx/systemctl/certbot/npm commands and every system folder redirected into a temp dir).
//   node plugin-kit/tests/edition.unit.js
const fs = require("fs"), os = require("os"), path = require("path"), { spawnSync } = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const ED = path.join(ROOT, "editions", "tiedyesasquatch");
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) pass++; else { fail++; console.log("FAIL " + name + (extra ? "\n   " + String(extra).slice(0, 600) : "")); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-edition-"));
const rd = f => fs.readFileSync(f, "utf8"), ex = f => fs.existsSync(f);
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

/* ---------- 1. rendering ---------- */
const render = (brandFile, dir, overlay) => {
  fs.mkdirSync(dir + "/site", { recursive: true });
  fs.cpSync(path.join(ROOT, "templates"), dir + "/templates", { recursive: true });
  fs.cpSync(path.join(ROOT, "templates", "static"), dir + "/site", { recursive: true });
  if (overlay) fs.cpSync(path.join(ED, "site-overlay"), dir + "/site", { recursive: true });
  fs.copyFileSync(brandFile, dir + "/brand.json");
  return spawnSync(process.execPath, [path.join(ROOT, "app", "render-site.js")], { env: Object.assign({}, process.env, { VP_ROOT: dir }), encoding: "utf8" });
};
const B = JSON.parse(rd(path.join(ED, "brand.json")));
const rT = render(path.join(ED, "brand.json"), tmp + "/t", true);   // edition brand
ok("edition brand renders without errors", rT.status === 0, rT.stderr);
const home = rd(tmp + "/t/site/index.html"), nf = rd(tmp + "/t/site/404.html"), sup = rd(tmp + "/t/site/support/index.html"), js = rd(tmp + "/t/site/shared/tds.js");
ok("home: TieDyeSasquatch title, hero text and description", /<title>TieDyeSasquatch: games, tools, 3D things and apps<\/title>/.test(home) && /<h1 class="bubble">TieDyeSasquatch<\/h1>/.test(home) && /Games to play, tools to use/.test(home) && /content="Browser games, handy tools, 3D-printable designs and apps from TieDyeSasquatch\."/.test(home));
ok("home: the six cards, Support included, in the old order", ["Games", "3D Things", "Tools", "Apps", "Blog", "Support"].every((t, i, a) => home.indexOf("<h2>" + t + "</h2>") > (i ? home.indexOf("<h2>" + a[i - 1] + "</h2>") : -1)) && (home.match(/<li><a class="card"/g) || []).length === 6);
ok("home: canonical and sharing tags use the site address", /rel="canonical" href="https:\/\/yeti\.tiedyesasquatch\.online\/"/.test(home) && /og:image" content="https:\/\/yeti\.tiedyesasquatch\.online\/shared\/img\/og\.jpg"/.test(home));
ok("404: 'Lost in the woods' with the four buttons and the games picture", /Lost in the woods/.test(nf) && /src="\/shared\/img\/games\.webp"/.test(nf) && ["/games/", "/tools/", "/apps/", "/"].every(h => nf.includes('href="' + h + '">')) && /Try one of these instead/.test(nf) && /noindex/.test(nf));
ok("support: heading, picture, description, both quick buttons and three coins", /Support the projects<\/h1>/.test(sup) && /support\.webp/.test(sup) && /Support TieDyeSasquatch with a tip/.test(sup) && /buymeacoffee\.com\/tiedyesasquatch/.test(sup) && /venmo\.com\/u\/tiedyesasquatch/.test(sup) && ["TON", "BTC", "ETH"].every(c => sup.includes("<h3>" + c + "</h3>")));
ok("support: second button keeps its purple shadow", /background:var\(--blue\);--c:var\(--purple\)/.test(sup));
ok("header/footer script: Support in the menu, the support button, the TieDyeSasquatch logo, credit still on", /"label": "Support"/.test(js) && /Support the projects/.test(js) && /"logo": "\/shared\/img\/tools\.webp"/.test(js) && /"credit": true/.test(js));
ok("the signpost page comes with the edition, and no TieDyeSasquatch pictures are shipped", ex(ED + "/site-overlay/signpost/index.html") && !ex(ED + "/site-overlay/shared/img"));
ok("edition brand.json is a plain VibePress brand (every key is one render-site.js reads)", ["name", "tagline", "domain", "logo", "colors", "font", "nav", "footer", "sections", "home", "support", "notFound"].every(k => k in B));
ok("edition links all point at pages the site really has", [].concat(B.nav, ...B.footer.groups.map(g => g.links)).every(l => /^\/(games|other|tools|apps|blog|links|feedback|support)\/$/.test(l.href)));

/* the generic VibePress stays exactly as before */
const gb = tmp + "/generic.json"; fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), gb);
const rG = render(gb, tmp + "/g");
ok("generic brand.example.json still renders", rG.status === 0, rG.stderr);
const g404 = rd(tmp + "/g/site/404.html");
ok("generic: the shipped 404 text is untouched when brand.json has no notFound", /Page not found/.test(g404) && /Go to the home page/.test(g404) && !/Lost in the woods/.test(g404));
ok("generic: support page is not made when brand.json has no support", !ex(tmp + "/g/site/support/index.html"));
const gb2 = JSON.parse(rd(gb)); gb2.support = { intro: "hi", buttons: [], crypto: [] }; put(tmp + "/gs.json", JSON.stringify(gb2));
render(tmp + "/gs.json", tmp + "/gs");
const gsup = rd(tmp + "/gs/site/support/index.html");
ok("generic support page keeps its default title, heading and description", /<title>Support VibePress<\/title>/.test(gsup) && /Support VibePress<\/h1>/.test(gsup) && /content="Ways to support VibePress\."/.test(gsup) && !/sec-img/.test(gsup));
const gb3 = JSON.parse(rd(gb)); gb3.notFound = { title: "<b>x</b>", text: "$& $1 oops", buttons: [{ label: "A", href: "javascript:alert(1)" }, { label: "Ok", href: "/games/" }] }; put(tmp + "/g3.json", JSON.stringify(gb3));
render(tmp + "/g3.json", tmp + "/g3");
const n3 = rd(tmp + "/g3/site/404.html");
ok("notFound text is escaped, $-patterns are literal, unsafe button links are dropped", /&lt;b&gt;x&lt;\/b&gt;/.test(n3) && /\$&amp; \$1 oops/.test(n3) && !/javascript:/.test(n3) && /href="\/games\/">Ok</.test(n3));

/* ---------- 2. the edition only adds files, so VibePress updates apply unchanged ---------- */
const coreFiles = ["install.sh", "update.sh", "nginx/vibepress.conf.template", "app/server.js"];
ok("update.sh keeps brand.json and shared/img (so an update cannot undo the edition)", /brand\.json/.test(rd(ROOT + "/update.sh")) && /--exclude 'shared\/img'/.test(rd(ROOT + "/update.sh")));
ok("update.sh renders the site from brand.json after copying (404 comes back branded)", rd(ROOT + "/update.sh").indexOf("render-site.js", rd(ROOT + "/update.sh").indexOf("rsync -a --exclude 'shared/img'")) > 0);
ok("no edition file is under app/, templates/ or nginx/ (the program files are the same in every edition)", !fs.readdirSync(ED, { recursive: true }).some(f => /^(app|templates|nginx)\//.test(String(f))));
ok("edition scripts are valid bash", ["apply-edition.sh", "migrate-from-yeti.sh"].every(f => spawnSync("bash", ["-n", path.join(ED, f)]).status === 0));

/* ---------- 3. scripts in bash with stand-in commands ---------- */
const bin = tmp + "/bin"; fs.mkdirSync(bin);
const sh = (n, body) => put(bin + "/" + n, "#!/bin/sh\n" + body), mk = n => fs.chmodSync(bin + "/" + n, 0o755);
sh("sudo", 'while [ $# -gt 0 ]; do case "$1" in -E|-n) shift;; -u) shift 2;; *) break;; esac; done\nexec "$@"\n');
sh("systemctl", 'echo "systemctl $*" >> "$STUB_LOG"\ncase "$1" in show) echo "$OLD_APP_FOR_STUB";; is-active) exit 0;; esac\nexit 0\n');
sh("nginx", 'echo "nginx $*" >> "$STUB_LOG"\n[ "${NGINX_OK:-1}" = 1 ]\n');
sh("certbot", 'echo "certbot $*" >> "$STUB_LOG"\nexit 0\n');
sh("npm", 'echo "npm $*" >> "$STUB_LOG"\nexit 0\n');
sh("journalctl", "exit 0\n");
put(bin + "/rsync", `#!/usr/bin/env python3
import sys, os, shutil
a = sys.argv[1:]; ex = []; pos = []; i = 0
while i < len(a):
    if a[i] == "--exclude": ex.append(a[i + 1]); i += 2
    elif a[i].startswith("-"): i += 1
    else: pos.append(a[i]); i += 1
src, dst = pos
if not src.endswith("/"): dst = os.path.join(dst, os.path.basename(src))
def skip(rel):
    parts = rel.split(os.sep)
    return any(rel == e or rel.startswith(e + os.sep) or e in parts for e in ex)
for root, dirs, files in os.walk(src):
    rel = os.path.relpath(root, src); rel = "" if rel == "." else rel
    dirs[:] = [d for d in dirs if not skip(os.path.join(rel, d))]
    os.makedirs(os.path.join(dst, rel), exist_ok=True)
    for f in files:
        r = os.path.join(rel, f)
        if not skip(r): shutil.copy2(os.path.join(root, f), os.path.join(dst, r))
`);
["sudo", "systemctl", "nginx", "certbot", "npm", "journalctl", "rsync"].forEach(mk);

const makeOld = (name) => {   // a pretend yeti-app install
  const d = tmp + "/" + name, app = d + "/yeti-app", site = d + "/yeti-site";
  put(app + "/server.js", "// old yeti-app\n"); put(app + "/package.json", "{}");
  put(app + "/.env", `SESSION_SECRET=oldsecret123\nPORT=3105\nNODE_ENV=production\nADMIN_PATH=/admin-old9\nSITE_DIR=${site}\nUPLOAD_DIR=${site}/uploads\nDOWNLOAD_DIR=${site}/downloads\nSITE_NAME=TieDyeSasquatch\nSITE_URL=https://yeti.tiedyesasquatch.online\nFIREWALL_NGINX_FILE=${d}/oldfw.conf\nTURNSTILE_SITEKEY=keep-me\n`);
  put(app + "/data/admin.json", '{"user":"me","totp":"SECRET"}'); put(app + "/data/blog.json", '[{"title":"hello"}]'); put(app + "/data/footer.json", '{"copyright":"x"}');
  put(d + "/oldfw.conf", "deny 1.2.3.4;\n");
  put(site + "/index.html", "<html>old home</html>"); put(site + "/uploads/pic.png", "PNG"); put(site + "/downloads/app.apk", "APK"); put(site + "/games/index.html", "<html>games</html>");
  put(d + "/nginx/sites-available/yeti", "server {\n  listen 443 ssl;\n  server_name yeti.tiedyesasquatch.online;\n  ssl_certificate /etc/letsencrypt/live/yeti.tiedyesasquatch.online/fullchain.pem;\n}\n");
  fs.mkdirSync(d + "/nginx/sites-enabled", { recursive: true }); fs.symlinkSync(d + "/nginx/sites-available/yeti", d + "/nginx/sites-enabled/yeti");
  fs.mkdirSync(d + "/le/live/yeti.tiedyesasquatch.online", { recursive: true });
  return { d, app, site };
};
// update.sh (also run by the migration) checks the site after the restart: give it a stand-in app to answer (a separate process, because spawnSync blocks this one)
const HP = 20000 + Math.floor(Math.random() * 30000), hs = require("child_process").spawn(process.execPath, ["-e", `require("http").createServer((q,r)=>{r.statusCode=302;r.setHeader("location","/login");r.end()}).listen(${HP},"127.0.0.1")`], { stdio: "ignore" }); process.on("exit", () => hs.kill());
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
const envFor = (o, extra) => Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH, STUB_LOG: o.d + "/log", OLD_APP_FOR_STUB: o.app, VIBEPRESS_DIR: o.d + "/new", NGINX_DIR: o.d + "/nginx", SYSTEMD_DIR: o.d + "/units", BACKUP_ROOT: o.d + "/bk", LE_DIR: o.d + "/le", YES: "1", VP_HEALTH_APP: "http://127.0.0.1:" + HP, VP_HEALTH_STEP: "1", VP_HEALTH_WAIT: "10" }, extra || {});
fs.mkdirSync(tmp + "/units", { recursive: true });

const o = makeOld("m1"); fs.mkdirSync(o.d + "/units", { recursive: true });
const m = spawnSync("bash", [path.join(ED, "migrate-from-yeti.sh")], { env: envFor(o), encoding: "utf8", cwd: ROOT });
const N = o.d + "/new", log = ex(o.d + "/log") ? rd(o.d + "/log") : "";
ok("migrate: runs to the end", m.status === 0 && /Done\. This site is now a VibePress/.test(m.stdout), m.stdout.slice(-700) + m.stderr);
ok("migrate: finds the old app, site, domain, admin path and port by itself", /Old site:\s+.*yeti-site/.test(m.stdout) && /yeti\.tiedyesasquatch\.online\s+Admin path: \/admin-old9\s+Port: 3105/.test(m.stdout), m.stdout.slice(0, 700));
ok("migrate: login, blog and footer data carried over", ex(N + "/app/data/admin.json") && rd(N + "/app/data/admin.json").includes("SECRET") && rd(N + "/app/data/blog.json").includes("hello") && ex(N + "/app/data/footer.json"));
ok("migrate: uploads, downloads and section pages carried over", ex(N + "/site/uploads/pic.png") && ex(N + "/site/downloads/app.apk") && ex(N + "/site/games/index.html"));
const env = rd(N + "/app/.env");
ok("migrate: .env keeps the secret, port, admin address, site address and other keys", /SESSION_SECRET=oldsecret123/.test(env) && /PORT=3105/.test(env) && /ADMIN_PATH=\/admin-old9/.test(env) && /SITE_URL=https:\/\/yeti\.tiedyesasquatch\.online/.test(env) && /TURNSTILE_SITEKEY=keep-me/.test(env));
ok("migrate: .env paths now point at the new folders and the brand file", env.includes("SITE_DIR=" + N + "/site") && env.includes("UPLOAD_DIR=" + N + "/site/uploads") && env.includes("DOWNLOAD_DIR=" + N + "/site/downloads") && env.includes("BRAND_FILE=" + N + "/brand.json") && env.includes("BACKUP_DIR=" + N + "/backups"));
ok("migrate: the old firewall rules were kept and the old file setting dropped", rd(N + "/app/data/nginx-firewall.conf").includes("deny 1.2.3.4") && !/FIREWALL_NGINX_FILE/.test(env));
ok("migrate: brand.json is the TieDyeSasquatch edition and the site was rebuilt from it", JSON.parse(rd(N + "/brand.json")).name === "TieDyeSasquatch" && /Lost in the woods/.test(rd(N + "/site/404.html")) && /<h2>Support<\/h2>/.test(rd(N + "/site/index.html")) && /tiedyesasquatch/.test(rd(N + "/EDITION")));
ok("migrate: program files are the VibePress ones (same as the release)", rd(N + "/app/server.js") === rd(ROOT + "/app/server.js") && rd(N + "/VERSION") === rd(ROOT + "/VERSION") && ex(N + "/app/plugins/index.js") && ex(N + "/templates/shared/tds.template.js"));
ok("migrate: the VibePress service, firewall watcher and listing timer were written for the new folder", /WorkingDirectory=.*\/new\/app/.test(rd(o.d + "/units/vibepress.service")) && /new\/app\/data\/nginx-maintenance\.conf/.test(rd(o.d + "/units/vibepress-firewall.path")) && /BRAND_FILE=.*\/new\/brand\.json/.test(rd(o.d + "/units/vibepress-index.service")) && ex(o.d + "/units/vibepress-index.timer"));
const vh = rd(o.d + "/nginx/sites-available/vibepress");
ok("migrate: new Nginx site uses the old domain, admin address and port, and has every VibePress include", /server_name yeti\.tiedyesasquatch\.online;/.test(vh) && /location \/admin-old9\//.test(vh) && /127\.0\.0\.1:3105/.test(vh) && /nginx-plugins\.conf/.test(vh) && /nginx-maintenance\.conf/.test(vh) && /nginx-firewall\.conf/.test(vh) && !/__(DOMAIN|SITE_DIR|APP_DIR|ADMIN_PATH|PORT)__/.test(vh));
ok("migrate: old Nginx site switched off, new one on", !ex(o.d + "/nginx/sites-enabled/yeti") && ex(o.d + "/nginx/sites-enabled/vibepress") && ex(o.d + "/nginx/sites-available/yeti"));
ok("migrate: old service stopped and disabled, new one started", /systemctl stop yeti-app/.test(log) && /systemctl disable yeti-app/.test(log) && /systemctl restart vibepress/.test(log) && /systemctl enable --now vibepress\.service/.test(log), log);
ok("migrate: the HTTPS certificate is re-attached (not re-issued)", /certbot --nginx -d yeti\.tiedyesasquatch\.online .*--reinstall/.test(log), log);
ok("migrate: a backup of the old install was made first", fs.readdirSync(o.d + "/bk").some(f => /^yeti-before-vibepress-.*\.tar\.gz$/.test(f)));
ok("migrate: the old install itself is left in place", ex(o.app + "/server.js") && rd(o.app + "/data/admin.json").includes("SECRET"));
ok("migrate: running it again refuses (already installed)", (() => { const r = spawnSync("bash", [path.join(ED, "migrate-from-yeti.sh")], { env: envFor(o), encoding: "utf8", cwd: ROOT }); return r.status !== 0 && /already has a VibePress install/.test(r.stderr); })());

/* later VibePress update on the migrated site keeps the edition */
const u = spawnSync("bash", [path.join(ROOT, "update.sh")], { env: envFor(o), encoding: "utf8", cwd: ROOT });
ok("update.sh on the migrated site succeeds", u.status === 0 && /Updated to version/.test(u.stdout), u.stdout.slice(-500) + u.stderr);
ok("after the update the site is still TieDyeSasquatch (brand, 404, home, signpost)", JSON.parse(rd(N + "/brand.json")).name === "TieDyeSasquatch" && /Lost in the woods/.test(rd(N + "/site/404.html")) && /<h1 class="bubble">TieDyeSasquatch<\/h1>/.test(rd(N + "/site/index.html")) && ex(N + "/site/signpost/index.html"));
ok("after the update the uploads and data are untouched", ex(N + "/site/uploads/pic.png") && rd(N + "/app/data/admin.json").includes("SECRET"));

/* apply-edition: applied once, owner's edits kept, --reset-brand puts it back */
const b0 = JSON.parse(rd(N + "/brand.json")); b0.tagline = "My own line"; put(N + "/brand.json", JSON.stringify(b0));
const a2 = spawnSync("bash", [path.join(ED, "apply-edition.sh")], { env: envFor(o), encoding: "utf8", cwd: ROOT });
ok("apply-edition again keeps the owner's brand.json edits", a2.status === 0 && JSON.parse(rd(N + "/brand.json")).tagline === "My own line", a2.stdout + a2.stderr);
fs.writeFileSync(N + "/site/shared/img/games.webp", "MINE");
const a2b = spawnSync("bash", [path.join(ED, "apply-edition.sh")], { env: envFor(o), encoding: "utf8", cwd: ROOT });
ok("apply-edition again never overwrites pictures the owner changed (and works with no pictures in the edition)", a2b.status === 0 && rd(N + "/site/shared/img/games.webp") === "MINE", a2b.stdout + a2b.stderr);
const a3 = spawnSync("bash", [path.join(ED, "apply-edition.sh"), "--reset-brand"], { env: envFor(o), encoding: "utf8", cwd: ROOT });
ok("apply-edition --reset-brand puts the edition brand back (old one saved)", a3.status === 0 && /Games to play/.test(JSON.parse(rd(N + "/brand.json")).tagline) && ex(N + "/brand.json.before-edition"));

/* migrate: Nginx refuses -> old setup put back */
const o2 = makeOld("m2"); fs.mkdirSync(o2.d + "/units", { recursive: true });
const m2 = spawnSync("bash", [path.join(ED, "migrate-from-yeti.sh")], { env: envFor(o2, { NGINX_OK: "0" }), encoding: "utf8", cwd: ROOT });
const log2 = rd(o2.d + "/log");
ok("migrate: if Nginx refuses the new site, it stops, puts the old site back and restarts the old app", m2.status !== 0 && /put back and restarted/.test(m2.stderr) && ex(o2.d + "/nginx/sites-enabled/yeti") && !ex(o2.d + "/nginx/sites-enabled/vibepress") && /systemctl start yeti-app/.test(log2), m2.stderr + log2);
const m3 = spawnSync("bash", [path.join(ED, "migrate-from-yeti.sh")], { env: envFor(makeOld("m3"), { OLD_APP_FOR_STUB: "/nope", YES: "1" }), encoding: "utf8", cwd: ROOT });
ok("migrate: gives a clear message when it cannot find the old app", m3.status !== 0 && /Could not find the old app folder/.test(m3.stderr), m3.stderr);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed.`); process.exit(fail ? 1 : 0);
