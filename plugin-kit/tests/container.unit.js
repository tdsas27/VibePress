// Container image and Debian support: files exist, scripts parse, the Nginx pieces are made from the real template, the updater page
// is inert in a container, and (when nginx and bash are present) the generated settings pass "nginx -t".   node plugin-kit/tests/container.unit.js
const fs = require("fs"), path = require("path"), os = require("os"), { spawnSync } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const sh = (cmd, args, o) => spawnSync(cmd, args, Object.assign({ encoding: "utf8", timeout: 30000 }, o));
(async () => {
  console.log("\n-- files --");
  for (const f of ["Dockerfile", ".dockerignore", "docker-compose.yml", "docker-compose.https.yml", "docker/vp", "docker/watch.sh", "docker/systemctl-shim.sh", "docker/nginx.conf", "docker/Caddyfile", "docker/backup.sh", "docker/restore.sh", "docker/env.example", "Documentation/docker-and-debian.html"])
    ok(f + " exists", fs.existsSync(path.join(ROOT, f)));
  for (const f of ["install.sh", "update.sh", "docker/vp", "docker/watch.sh", "docker/systemctl-shim.sh", "docker/backup.sh", "docker/restore.sh"])
    ok(f + " is valid bash", sh("bash", ["-n", path.join(ROOT, f)]).status === 0);

  console.log("\n-- Dockerfile --");
  const d = rd("Dockerfile");
  ok("Debian 12 base, Node 22, two stages, dependencies from the lock file", /FROM node:\$\{NODE_VERSION\}-bookworm-slim AS deps/.test(d) && /^ARG NODE_VERSION=22\./m.test(d) && /npm ci --omit=dev/.test(d));
  ok("the app runs as an unprivileged user in the adm group (to read the Nginx log)", /useradd[^\n]*--uid 10001[^\n]*--groups adm/.test(d));
  ok("five volumes", ["app/data", "site", "state", "backups", "/var/log/nginx"].every(v => d.includes(v)));
  ok("the root-owned redirect checker is installed", /apply-redirects\.sh[^\n]*vibepress-apply-redirects/.test(d));
  { const readme = rd("README.md"), pin = (/^ARG NODE_VERSION=(\d+\.\d+\.\d+)$/m.exec(d) || [])[1], froms = d.split("\n").filter(l => /^FROM /.test(l));
    ok("the Dockerfile pins one exact Node.js release (ARG NODE_VERSION) that every stage uses, and it is the release README names (0.28.1)", !!pin && froms.length >= 2 && froms.every(l => l.startsWith("FROM node:${NODE_VERSION}-")) && !/FROM node:\d+-/.test(d) && new RegExp("Required: Node\\.js " + pin.replace(/\./g, "\\.") + " or newer").test(readme), pin); }
  ok("healthcheck and tini as the first process", /HEALTHCHECK/.test(d) && /ENTRYPOINT \["\/usr\/bin\/tini"/.test(d) && /VP_CONTAINER=1/.test(d));
  const c = rd("docker-compose.yml");
  ok("compose publishes only on 127.0.0.1 unless told otherwise", /\$\{VP_BIND:-127\.0\.0\.1\}/.test(c));
  ok("compose mounts the same five volumes as the Dockerfile", ["app/data", "/site", "/state", "/backups", "/var/log/nginx"].every(v => c.includes(v)));
  ok("the version in compose matches VERSION", c.includes("vibepress:" + rd("VERSION").trim()));

  console.log("\n-- installer: Debian, root, no sudo --");
  const i = rd("install.sh"), u = rd("update.sh");
  ok("install.sh names Debian 12 and 13 and refuses other systems", /debian\) case/.test(i) && /12\|13/.test(i) && /For other systems use the Docker image/.test(i));
  ok("install.sh no longer calls sudo -u (works without sudo)", !/sudo -u "\$RUN_USER" /.test(i) && /runuser -u/.test(i));
  ok("update.sh no longer calls sudo -u", !/sudo -u "\$RUN_USER" /.test(u) && /runuser -u/.test(u));
  ok("install.sh makes a service user instead of refusing root and refuses to run inside a container", /useradd --system --user-group/.test(i) && /needs systemd/.test(i));
  ok("install.sh installs curl before it needs it", i.indexOf("install -y curl") > -1 && i.indexOf("install -y curl") < i.indexOf("ifconfig.me"));
  ok("install.sh asks apt for the Node candidate before installing nodejs", /apt-cache policy nodejs/.test(i) && i.indexOf("apt-cache policy nodejs") < i.indexOf("apt-get install -y nodejs npm || true"));
  // the Node candidate test, run on its own with sample apt answers (the real ver_ok function is taken out of install.sh)
  const verOk = (/^ver_ok\(\) \{[\s\S]*?\n\}/m.exec(i) || [""])[0];
  const probe = v => { const code = `${verOk}\nCAND="${v}"; CAND="\${CAND#*:}"; CMAJ="\${CAND%%.*}"; CREST="\${CAND#*.}"; CMIN="\${CREST%%.*}"; CREST="\${CREST#*.}"; CPAT="\${CREST%%[!0-9]*}"; if [[ "$CMAJ" =~ ^[0-9]+$ && "$CMIN" =~ ^[0-9]+$ && "$CPAT" =~ ^[0-9]+$ ]] && ver_ok "$CMAJ" "$CMIN" "$CPAT"; then echo yes; else echo no; fi`; return sh("bash", ["-c", code]).stdout.trim(); };
  ok("Node candidate rule: 18.19.0, 20.19.2, 20.20.0, 22.12.0, 22.23.3, 23.9.0, 24.22.0, 25.1.0, 26.12.0 no; 22.23.4, 22.24.0, 24.22.1, 26.12.1, 27.0.0 yes; epoch and Debian suffix handled, empty no",
    ["18.19.0+dfsg-6", "20.19.2+dfsg-1", "20.20.0", "22.12.0", "22.23.3", "23.9.0", "24.22.0", "25.1.0", "26.12.0", ""].every(v => probe(v) === "no") && ["22.23.4", "22.24.0", "24.22.1", "26.12.1", "27.0.0", "2:22.23.5-1nodesource1"].every(v => probe(v) === "yes"));

  console.log("\n-- updater page in a container --");
  process.env.VP_CONTAINER = "1";
  const mk = require(path.join(ROOT, "app", "updater.js")), calls = [];
  const up = mk({ page: (t, b) => b, h1: t => "<h1>" + t + "</h1>", esc: s => String(s), hidden: () => "", verifyCsrf: (q, r, n) => n(), maintenanceOn: () => false, run: (...a) => { calls.push(a); return { status: 1 }; } });
  ok("banner is empty and the timer is not started", up.banner() === "" && up.start() === undefined);
  const hit = (method, url) => new Promise(res => { const r = { statusCode: 200, sent: false, status(n) { this.statusCode = n; return this; }, send(b) { this.sent = true; res({ code: this.statusCode, body: String(b) }); } };
    up.admin.handle({ method, path: url, url, headers: {}, body: {}, query: {} }, r).then(() => { if (!r.sent) res({ code: "unsent", body: "" }); }); });
  const g = await hit("GET", "/"), p = await hit("POST", "/apply"), q = await hit("POST", "/upload");
  ok("GET explains docker compose pull / up -d", g.code === 200 && /docker compose pull/.test(g.body) && /docker compose up -d/.test(g.body));
  ok("apply and upload are refused (405) and nothing was run", p.code === 405 && q.code === 405 && calls.length === 0);
  delete process.env.VP_CONTAINER;

  console.log("\n-- Nginx pieces, made by the real vp script --");
  const nginx = sh("bash", ["-c", "command -v nginx"]).stdout.trim();
  if (!nginx) console.log("  (skipped: nginx is not installed here)");
  else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vpc-")), dir = path.join(tmp, "vp");
    for (const x of ["app/data", "site", "state", "backups", "conf.d", "log"]) fs.mkdirSync(path.join(dir, x.startsWith("conf.d") || x === "log" ? ".." : "", x), { recursive: true });
    fs.cpSync(path.join(ROOT, "nginx"), path.join(dir, "nginx"), { recursive: true });
    const conf = path.join(tmp, "conf.d"); fs.mkdirSync(conf, { recursive: true });
    fs.writeFileSync(path.join(dir, "state", "runtime.env"), "SESSION_SECRET=" + "a".repeat(64) + "\nADMIN_PATH=/admin-abc123\n");
    // run only the rendering part: source the script's functions without executing "case"
    const src = rd("docker/vp").replace(/\ncase "\$cmd" in[\s\S]*$/, "\n");
    fs.writeFileSync(path.join(tmp, "fn.sh"), src + '\nload_env; render_nginx\n');
    const run = (env) => sh("bash", [path.join(tmp, "fn.sh"), "x"], { env: Object.assign({ PATH: process.env.PATH, VIBEPRESS_DIR: dir, VP_NGINX_CONF_DIR: conf, VP_LOG_DIR: path.join(tmp, "log") }, env) });
    let r = run({});
    ok("render_nginx runs", r.status === 0, r.stderr);
    const vh = fs.readFileSync(path.join(conf, "vibepress.conf"), "utf8"), px = fs.readFileSync(path.join(conf, "00-vibepress-proxy.conf"), "utf8");
    ok("the vhost is the real template: admin path, app port, includes the rule files", /location \/admin-abc123\/ \{/.test(vh) && /proxy_pass http:\/\/127\.0\.0\.1:3100/.test(vh) && /nginx-redirects\.conf/.test(vh) && /nginx-maintenance\.conf/.test(vh) && !/__(DOMAIN|SITE_DIR|APP_DIR|ADMIN_PATH|PORT)__/.test(vh));
    ok("any host name, default server, and no HTTPS of its own", /server_name _;/.test(vh) && /listen 80 default_server;/.test(vh) && !/listen 443/.test(vh));
    ok("X-Forwarded-Proto uses the trusted value everywhere (no raw $scheme left in a header)", !/X-Forwarded-Proto \$scheme/.test(vh) && /X-Forwarded-Proto \$vp_proto/.test(vh));
    ok("the plugin include gets the same change", !/X-Forwarded-Proto \$scheme/.test(fs.readFileSync(path.join(dir, "app/data/nginx-plugins.conf"), "utf8")));
    ok("trusted networks are set for the real visitor address, https only from them", /set_real_ip_from 172\.16\.0\.0\/12;/.test(px) && /real_ip_header X-Forwarded-For;/.test(px) && /"1:https" https;/.test(px));
    r = run({ VP_TRUSTED_PROXIES: "" });
    ok("VP_TRUSTED_PROXIES empty trusts nobody", r.status === 0 && !/set_real_ip_from|real_ip_header/.test(fs.readFileSync(path.join(conf, "00-vibepress-proxy.conf"), "utf8")));
    r = run({ VP_TRUSTED_PROXIES: "10.0.0.0/8; evil" });
    ok("a hostile VP_TRUSTED_PROXIES value is refused before it reaches Nginx", r.status !== 0 && /not an address or network/.test(r.stderr));
    run({});
    // the generated files must be accepted by a real nginx
    for (const f of ["nginx-firewall.conf", "nginx-maintenance.conf", "nginx-redirects.conf"]) fs.writeFileSync(path.join(dir, "app/data", f), "# empty\n");
    fs.mkdirSync(path.join(dir, "site"), { recursive: true });
    const main = path.join(tmp, "nginx.conf");
    fs.writeFileSync(main, `pid ${tmp}/n.pid; error_log ${tmp}/e.log; events {} http { access_log off; client_body_temp_path ${tmp}/b; proxy_temp_path ${tmp}/p; fastcgi_temp_path ${tmp}/f; uwsgi_temp_path ${tmp}/u; scgi_temp_path ${tmp}/s; include ${conf}/*.conf; }\n`);
    const t = sh(nginx, ["-t", "-c", main, "-e", path.join(tmp, "e.log")]);
    ok("nginx -t accepts the generated settings", t.status === 0, t.stderr);
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log("\n-- documentation --");
  const doc = rd("Documentation/docker-and-debian.html");
  ok("the page names the real commands and files", ["vp setup-admin", "docker/backup.sh", "docker/restore.sh", "before-upgrade-", "VP_TRUSTED_PROXIES", "docker-compose.https.yml", "VP_RUN_USER"].every(x => doc.includes(x)));
  ok("it says what was not tested", /Not tested here/.test(doc));
  ok("CHANGELOG names this release first", new RegExp("^## " + rd("VERSION").trim().replace(/\./g, "\\.") + "$", "m").test(rd("CHANGELOG.md")) && rd("CHANGELOG.md").indexOf("## " + rd("VERSION").trim()) < rd("CHANGELOG.md").indexOf("## 0.23.0"));
  T.done();
})().catch(e => { console.error(e); process.exit(1); });
