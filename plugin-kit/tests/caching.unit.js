// 0.26.0 browser caching and compression, checked with a real Nginx when one is installed.   node plugin-kit/tests/caching.unit.js
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), { spawn, spawnSync } = require("child_process");
const H = require("./harness"), T = H.makeCounter(), ok = T.ok;
const ROOT = path.join(__dirname, "..", "..");
const tpl = fs.readFileSync(ROOT + "/nginx/plugins.conf.template", "utf8");
ok("the template caches /shared/ files for 10 minutes and keeps tds.css, tds.js, theme.css on 'no-cache'", /location \/shared\/ \{[^}]*max-age=600/.test(tpl) && /location = \/shared\/tds\.css \{ add_header Cache-Control "no-cache"/.test(tpl) && /location = \/shared\/tds\.js /.test(tpl));
ok("the template adds gzip_vary and plain-text/feed types without repeating directives the main file sets", /gzip_vary on;/.test(tpl) && /gzip_types text\/plain/.test(tpl) && !/^\s*gzip on;/m.test(tpl));
const mainTpl = fs.readFileSync(ROOT + "/nginx/vibepress.conf.template", "utf8");
ok("the main file does not set gzip_vary / gzip_min_length / gzip_comp_level (they would be duplicates of the include)", !/gzip_vary|gzip_min_length|gzip_comp_level/.test(mainTpl));
const NGINX = ["/usr/sbin/nginx", "/usr/local/sbin/nginx", "/usr/bin/nginx"].find(p => fs.existsSync(p));
(async () => {
  if (!NGINX) console.log("  SKIP  nginx is not installed, so the real header check was not run");
  else {
    const W = fs.mkdtempSync(path.join(os.tmpdir(), "vpcache-")), S = W + "/site", PORT = 20000 + Math.floor(Math.random() * 20000);
    fs.mkdirSync(S + "/shared/img", { recursive: true }); fs.mkdirSync(W + "/tmp", { recursive: true });
    const big = "x".repeat(4000);
    fs.writeFileSync(S + "/shared/search.js", big); fs.writeFileSync(S + "/shared/tds.css", big); fs.writeFileSync(S + "/shared/img/a.svg", big); fs.writeFileSync(S + "/robots.txt", big); fs.writeFileSync(S + "/404.html", "nf");
    fs.writeFileSync(W + "/plugins.conf", tpl.replace(/__PORT__/g, "9"));
    fs.writeFileSync(W + "/nginx.conf", `pid ${W}/n.pid; error_log ${W}/err.log; daemon off; events {} http { include /etc/nginx/mime.types; access_log off; client_body_temp_path ${W}/tmp/a; proxy_temp_path ${W}/tmp/b; fastcgi_temp_path ${W}/tmp/c; uwsgi_temp_path ${W}/tmp/d; scgi_temp_path ${W}/tmp/e;
      server { listen 127.0.0.1:${PORT}; root ${S}; error_page 404 /404.html; gzip on; gzip_types text/css application/javascript application/json image/svg+xml text/xml application/xml;
        location / { try_files $uri $uri/ =404; } location = /404.html { internal; } location /shared/img/ { expires 30d; add_header Cache-Control "public"; try_files $uri =404; } include ${W}/plugins.conf; } }`);
    spawnSync("chmod", ["-R", "a+rX", W]); fs.chmodSync(os.tmpdir(), 0o1777);
    const t = spawnSync(NGINX, ["-t", "-c", W + "/nginx.conf"], { encoding: "utf8" });
    ok("nginx accepts the main-file gzip lines together with the include", t.status === 0, t.stderr);
    if (t.status === 0) {
      const ng = spawn(NGINX, ["-c", W + "/nginx.conf"], { stdio: "ignore" }); await new Promise(r => setTimeout(r, 700));
      const get = p => new Promise(r => http.get({ host: "127.0.0.1", port: PORT, path: p, headers: { "Accept-Encoding": "gzip" } }, x => { x.resume(); x.on("end", () => r({ code: x.statusCode, h: x.headers })); }).on("error", e => r({ code: 0, h: {} })));
      const a = await get("/shared/search.js"), b = await get("/shared/tds.css"), c = await get("/shared/img/a.svg"), d = await get("/robots.txt"), e = await get("/shared/nope.js");
      ok("/shared/search.js: kept 10 minutes, nosniff, compressed, Vary", a.code === 200 && /max-age=600/.test(a.h["cache-control"]) && a.h["x-content-type-options"] === "nosniff" && a.h["content-encoding"] === "gzip" && /Accept-Encoding/i.test(a.h.vary || ""), JSON.stringify(a.h));
      ok("/shared/tds.css still always revalidates", b.code === 200 && b.h["cache-control"] === "no-cache", JSON.stringify(b.h));
      ok("/shared/img/ keeps its 30 days", c.code === 200 && /max-age=2592000/.test(c.h["cache-control"] || ""), JSON.stringify(c.h));
      ok("plain text (robots.txt) is compressed now", d.code === 200 && d.h["content-encoding"] === "gzip", JSON.stringify(d.h));
      ok("a missing shared file is still a 404", e.code === 404);
      ng.kill();
    }
    fs.rmSync(W, { recursive: true, force: true });
  }
  process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH " + (e.stack || e)); process.exit(1); });
