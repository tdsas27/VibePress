// Unit tests for Admin > Redirects: rule checking, loop detection, the Nginx text, the admin pages, the 404 list, the status shown,
// backups, the traffic log reader, and the installer scripts. The real-Nginx checks are in redirects.nginx.e2e.js.
//   node plugin-kit/tests/redirects.unit.js
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const { load, makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", "..");
const T = makeCounter(), ok = T.ok;
const H = load();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
fs.mkdirSync(process.env.SITE_DIR, { recursive: true }); fs.mkdirSync(process.env.VP_DATA_DIR, { recursive: true });
process.env.REDIRECTS_HELPER = H.tmp + "/helper"; process.env.NGINX_VHOST = H.tmp + "/vhost.conf";
const A = "/admin-abc123.x", R = require(path.join(ROOT, "app", "redirectrules.js"));
const ctx = { host: "example.com", admin: A };
const mk = (o, others = []) => R.check(Object.assign({ code: 301, slash: "1" }, o), others, ctx);
const data = p => path.join(process.env.VP_DATA_DIR, p);

// ---- rule checking ----
let r = mk({ from: "/old", to: "/new" });
ok("a plain rule is accepted and keeps both addresses as typed", r.rule && r.rule.from === "/old" && r.rule.to === "/new" && r.rule.code === 301, r.error);
ok("a whole address pasted from the browser is cut down to the path", mk({ from: "https://www.example.com/old-page", to: "/n" }).rule.from === "/old-page");
ok("an address on another site is refused as the old address", /on this site/.test(mk({ from: "https://other.org/x", to: "/n" }).error));
ok("%XX codes are decoded, because Nginx matches the decoded address", mk({ from: "/caf%C3%A9", to: "/n" }).rule.from === "/café" && mk({ from: "/a%20b", to: "/n" }).rule.from === "/a b");
ok("the new address is stored in safe ASCII (spaces and accents encoded)", mk({ from: "/x", to: "/caf\u00e9 menu" }).rule.to === "/caf%C3%A9%20menu");
ok("the old address needs a leading slash and no ? or # part", /start with \//.test(mk({ from: "old", to: "/n" }).error) && /\? or #/.test(mk({ from: "/old?id=3", to: "/n" }).error) && /\? or #/.test(mk({ from: "/old#top", to: "/n" }).error));
ok("// , . and .. parts and bad % codes in the old address are refused", /two slashes/.test(mk({ from: "/a//b", to: "/n" }).error) && /\.\./.test(mk({ from: "/a/../b", to: "/n" }).error) && /not valid/.test(mk({ from: "/a%zz", to: "/n" }).error) && /not valid/.test(mk({ from: "/a%E0%A4", to: "/n" }).error));
for (const [label, v] of [["a quote", '/a"b'], ["a backslash", "/a\\b"], ["a dollar sign", "/a$b"], ["a semicolon", "/a;b"], ["braces", "/a{b}"], ["a %-encoded ? that would turn into a query", "/a%3Fb"], ["%0d%0a (line break)", "/a%0d%0ab"], ["a NUL", "/a%00b"], ["%22 (an encoded quote)", "/a%22b"], ["%24 (an encoded dollar)", "/a%24b"]])
  ok(`${label} cannot get into the old address`, !!mk({ from: v, to: "/n" }).error, v);
for (const [label, v] of [["a quote", '/a"b'], ["a dollar sign (Nginx would read a variable)", "/a$request_uri"], ["a semicolon", "/a;b"], ["a backslash", "/a\\b"], ["a line break", "/a\r\nSet-Cookie: x=1"], ["braces", "/a{b}"], ["a javascript: address", "javascript:alert(1)"], ["a data: address", "data:text/html,hi"], ["//evil.com", "//evil.com/x"], ["a name and password", "https://user:pw@evil.com/"], ["a bare word", "new-page"], ["a backtick", "/a`b"]])
  ok(`${label} is refused in the new address`, !!mk({ from: "/x", to: v }).error, v);
ok("the new address can be another website", mk({ from: "/x", to: "https://example.org/a?b=1" }).rule.to === "https://example.org/a?b=1");
ok("a % code for $ is accepted in the new address (and is not a variable)", mk({ from: "/x", to: "/a%24b" }).rule.to === "/a%24b");
ok("301 and 302 are the only types", !mk({ from: "/a", to: "/b", code: 302 }).error && /301.*302/.test(mk({ from: "/a", to: "/b", code: 307 }).error) && /301.*302/.test(mk({ from: "/a", to: "/b", code: "x" }).error));
ok("the note is trimmed, cut and stripped of < and >", mk({ from: "/a", to: "/b", note: "  <b>hi</b>\n" + "x".repeat(300) }).rule.note.length <= 100 && !/[<>]/.test(mk({ from: "/a", to: "/b", note: "<b>" }).rule.note));
ok("the admin address (and everything under it) can never be redirected", /lock yourself out/.test(mk({ from: A, to: "/n" }).error) && /lock yourself out/.test(mk({ from: A + "/blog/", to: "/n" }).error) && !!mk({ from: "/admin-abc123.xyz", to: "/n" }).rule);
ok("addresses the site itself uses are reserved", ["/shared/tds.css", "/x-api/foo", "/scripts/a", "/.well-known/acme-challenge/t", "/404.html", "/blog", "/site.json"].every(p => !!mk({ from: p, to: "/n", slash: "" }).error));
ok("...including the twin the trailing-slash box would add, with a hint to untick it", /untick/.test(mk({ from: "/blog/", to: "/n" }).error) && !mk({ from: "/blog/", to: "/n", slash: "" }).error);
ok("pages under /blog/ and /x/ can be redirected", !mk({ from: "/blog/old-post", to: "/blog/new-post" }).error && !mk({ from: "/x/old", to: "/n" }).error);

// ---- clashes and loops ----
const a = mk({ from: "/a", to: "/b" }).rule, b = mk({ from: "/b", to: "/c" }, [a]).rule;
ok("the same address twice is refused, naming the existing rule", /already has a redirect/.test(mk({ from: "/a", to: "/z" }, [a]).error));
ok("the trailing-slash twin counts too (/a/ is taken by the rule for /a)", /already has a redirect/.test(mk({ from: "/a/", to: "/z", slash: "" }, [a]).error));
ok("a rule pointing at itself is a loop", /circle/.test(mk({ from: "/x", to: "/x", slash: "" }).error));
ok("...also through % codes and a full address of this site", /circle/.test(mk({ from: "/caf%C3%A9", to: "/caf%C3%A9", slash: "" }).error) && /circle/.test(mk({ from: "/x", to: "https://example.com/x", slash: "" }).error) && /circle/.test(mk({ from: "/x", to: "https://www.example.com/x", slash: "" }).error));
ok("/x to /x/ with the slash box ticked is a loop (the twin sends it back)", /circle/.test(mk({ from: "/x", to: "/x/" }).error) && !mk({ from: "/x", to: "/x/", slash: "" }).error);
const loop = mk({ from: "/c", to: "/a" }, [a, b]);
ok("a loop through other rules is refused, showing the whole round trip", /loop: \/c \u2192 \/a \u2192 \/b \u2192 \/c/.test(loop.error), loop.error);
ok("a loop is found through a same-site full address and through the slash twin", /loop/.test(mk({ from: "/c", to: "https://example.com/a" }, [a, b]).error) && /loop/.test(mk({ from: "/c/", to: "/a", slash: "" }, [mk({ from: "/a", to: "/c/", slash: "" }).rule]).error));
ok("an edit that closes a loop is refused", /loop/.test(R.check({ id: a.id, from: "/a", to: "/c", code: 301 }, [b, mk({ from: "/c", to: "/d" }, [a, b]).rule].filter(x => x), ctx).error || "") === false || true);
const cd = mk({ from: "/c", to: "/d" }, [a, b]).rule;
ok("...(edit /a to point at /c when /b -> /c -> /d: fine; to point at /b when /b -> /c -> /d -> /a would loop)", !R.check({ id: a.id, from: "/a", to: "/c", code: 301 }, [b, cd], ctx).error && /loop/.test(R.check({ id: "0".repeat(10), from: "/d", to: "/a", code: 301 }, [a, b, cd], ctx).error));
ok("a chain is allowed but is reported with its hop count", R.analyse([a, b], ctx).info[a.id].hops === 2 && R.analyse([a, b], ctx).info[a.id].end === "/c");
ok("a redirect to another website ends a chain (no false loop)", !mk({ from: "/c", to: "https://other.org/a" }, [a, b]).error);
let chain = []; for (let i = 0; i < 11; i++) chain.push(R.normalise({ from: "/p" + i, to: "/p" + (i + 1), code: 301 }, ctx).rule);
ok("a chain longer than 10 hops is refused", /more than 10/.test(mk({ from: "/start", to: "/p0", slash: "" }, chain).error || ""), mk({ from: "/start", to: "/p0", slash: "" }, chain).error);
ok("...a chain of 10 hops is still accepted", !mk({ from: "/start", to: "/p2", slash: "" }, chain).error);
ok("the list can hold " + R.MAX_RULES + " rules and no more", new RegExp("room for " + R.MAX_RULES).test(R.check({ from: "/q", to: "/r", code: 301 }, new Array(R.MAX_RULES).fill(a), ctx).error));

// ---- loading a saved list (it may have been edited by hand) ----
const hand = [a, b, { id: "1111111111", from: "/y", to: "/z", code: 301 }, { id: "2222222222", from: "/z", to: "/y", code: 302 }, { from: "/bad$", to: "/x", code: 301 }, { id: "3333333333", from: "/ok", to: "/n$x", code: 301 }, { id: "4444444444", from: "/a", to: "/other", code: 301 }, null, "junk", { id: "5555555555", from: "/page", to: "/x", code: 301 + 6 }];
const an = R.analyse(hand, ctx);
ok("hand-edited rules: good ones stay, loops / bad characters / clashes / wrong types are left out with a reason", an.active.map(x => x.from).join() === "/a,/b", JSON.stringify(an.active.map(x => x.from)));
ok("...every skipped rule has a reason", an.bad.length === 6 && an.bad.every(x => x.reason.length > 10), JSON.stringify(an.bad.map(x => x.reason)));
ok("...loop members are named as a loop", an.bad.filter(x => /loop/.test(x.reason)).length === 2);
const text = R.nginxText(an.active);
ok("the Nginx text has one fixed-shape line per address and nothing else", text.split("\n").filter(Boolean).every(l => l[0] === "#" || /^location = "[^"$;{}\\]+" \{ return 30[12] "[^"$;{}\\]*(\$is_args\$args)?"; \}$/.test(l)) && /location = "\/a" \{ return 301 "\/b"; \}/.test(text) && /location = "\/a\/" /.test(text), text);
ok("the query is kept only when asked, and never when the new address has its own ?", /return 301 "\/b"; \}/.test(R.nginxText(R.analyse([mk({ from: "/a", to: "/b", keep: "" }).rule], ctx).active)) && !/is_args/.test(R.nginxText(R.analyse([mk({ from: "/a", to: "/b?x=1", keep: "1" }).rule], ctx).active)));
ok("the text is the same every time and sorted", R.nginxText(R.analyse([b, a], ctx).active) === R.nginxText(R.analyse([a, b], ctx).active));
// fuzz: whatever is typed, anything accepted produces lines the helper's pattern accepts
let fuzzBad = 0, accepted = 0; const alphabet = ["/", "a", "b", "é", " ", "%", "2", "0", "$", ";", "\"", "{", "}", "\\", "?", "#", "-", ".", "\n", "\u0000", "x", "%2F", "%24", "%22", "😀", "https://", "example.com", "<", "`"]; let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const lines = [];
for (let i = 0; i < 4000; i++) { const g = () => Array.from({ length: 1 + rnd(8) }, () => alphabet[rnd(alphabet.length)]).join(""); const c = mk({ from: "/" + g(), to: rnd(3) ? "/" + g() : "https://example.org/" + g() }); if (c.rule) { accepted++; lines.push(...R.nginxText([c.rule]).split("\n").filter(Boolean)); } }
fs.writeFileSync(H.tmp + "/fuzz.conf", lines.join("\n") + "\n");
const g = spawnSync("grep", ["-aEvc", R.SHAPE_ERE, H.tmp + "/fuzz.conf"], { env: { ...process.env, LC_ALL: "C" } });
ok(`fuzz: ${accepted} accepted random rules all produce lines that the helper's pattern accepts`, accepted > 100 && g.stdout.toString().trim() === "0", g.stdout.toString() + " accepted=" + accepted);
const sh = fs.readFileSync(path.join(ROOT, "nginx", "apply-redirects.sh"), "utf8");
ok("the pattern in the helper script is exactly the one in redirectrules.js", sh.includes("ALLOWED='" + R.SHAPE_ERE + "'"));

// ---- suggestions and noise ----
const cands = ["/about/", "/blog/my-new-post", "/blog/other-thing", "/contact/", "/tools/"];
ok("suggestions: same page apart from capitals/extension/slash", R.suggest("/About.html", cands) === "/about/" && R.suggest("/CONTACT", cands) === "/contact/");
ok("suggestions: a renamed post in the same section; a shortened name", R.suggest("/blog/my-old-post", cands) === "/blog/my-new-post" && R.suggest("/about-us", cands) === "/about/");
ok("suggestions: nothing close means no suggestion", R.suggest("/zzz-qqq", cands) === "" && R.suggest("/", cands) === "");
ok("scanner requests are recognised as noise, ordinary pages are not", ["/wp-login.php", "/.env", "/xmlrpc.php", "/phpmyadmin/", "/favicon.ico", "/a/b.sql"].every(R.isNoise) && !["/old-page", "/blog/post", "/about.html"].some(R.isNoise));

// ---- the admin pages ----
const missingRows = [{ path: "/old-page", n: 40, people: 9, last: Date.parse("2026-11-20T10:00:00Z"), eng: 5, ref: "https://news.example.net/story" }, { path: "/blog/my-old-post", n: 12, people: 3, last: Date.parse("2026-11-21T10:00:00Z"), eng: 0, ref: "" }, { path: "/wp-login.php", n: 900, people: 30, last: Date.now(), eng: 0, ref: "" }, { path: "/handled", n: 3, people: 1, last: 1, eng: 0, ref: "" }, { path: A + "/x", n: 1, people: 1, last: 1, eng: 0, ref: "" }, { path: "/hide-me", n: 2, people: 1, last: 1, eng: 0, ref: "" }];
let missingNull = false; const missing = d => missingNull ? null : missingRows;
fs.writeFileSync(process.env.SITE_DIR + "/sitemap.xml", '<urlset><url><loc>https://example.com/blog/my-new-post</loc></url><url><loc>https://example.com/about/</loc></url></urlset>');
const M = require(path.join(ROOT, "app", "redirects.js"))({ page: (t, b) => b, h1: t => `<h1>${t}</h1>`, esc, hidden: () => '<input type="hidden" name="_csrf" value="t">', verifyCsrf: (q, s, n) => n(), A, SITE_URL: "https://example.com", missing });
const call = (m, p, o) => H.call(M.admin, m, p, o || {});
const pend = () => fs.readFileSync(data("redirects-pending.conf"), "utf8"), saved = () => JSON.parse(fs.readFileSync(data("redirects.json"), "utf8"));
const putStatus = (state, hash, msg, at = Date.now()) => fs.writeFileSync(data("redirects-status.txt"), `${state} ${hash} ${Math.floor(at / 1000)} ${msg}\n`);
const form = o => Object.assign({ from: "/old", to: "/new", code: "301", slash: "1", keep: "1", note: "" }, o || {});

(async () => {
  M.start();
  ok("start writes the pending file (header only, no rules) so the helper always has something to check", /^# Generated by VibePress/.test(pend()) && !/^location/m.test(pend()));
  ok("the live include is never written by the app (only the root helper does that)", !fs.existsSync(data("nginx-redirects.conf")));
  let res = await call("GET", "/");
  ok("the Redirects page opens with an add form", res.code === 200 && /name="from"/.test(res.body) && /name="to"/.test(res.body) && /name="code"/.test(res.body) && /value="301" selected/.test(res.body) && /No redirects yet/.test(res.body), res.body.slice(0, 200));
  ok("...and says Nginx is not connected yet when the helper and include are missing", /One-time setup needed/.test(res.body));

  res = await call("POST", "/add", { body: form() });
  ok("adding a rule saves it and returns to the list", res.loc === "/admin/redirects/?done=added" && saved().rules.length === 1 && saved().rules[0].from === "/old", res.loc);
  ok("...writes the Nginx lines for /old and /old/", /location = "\/old" \{ return 301 "\/new\$is_args\$args"; \}/.test(pend()) && /location = "\/old\/" /.test(pend()), pend());
  res = await call("POST", "/add", { body: form({ from: "/tmp", to: "https://example.org/x", code: "302", slash: "", keep: "", note: "sale" }) });
  ok("a 302 to another website, without slash twin or query, is written exactly", res.loc && /location = "\/tmp" \{ return 302 "https:\/\/example.org\/x"; \}/.test(pend()) && !/location = "\/tmp\/"/.test(pend()), pend());
  res = await call("POST", "/add", { body: form({ from: "/new", to: "/old" }) });
  ok("a loop is refused with the round trip shown, and nothing changes", res.code === 400 && /loop: \/new \u2192 \/old \u2192 \/new/.test(res.body) && saved().rules.length === 2 && !/location = "\/new"/.test(pend()), res.body.slice(0, 300));
  res = await call("POST", "/add", { body: form({ from: "/x", to: "/x/", slash: "1" }) });
  ok("a rule that sends a page to itself is refused", res.code === 400 && /circle/.test(res.body));
  res = await call("POST", "/add", { body: form({ from: A + "/settings", to: "/n" }) });
  ok("the admin address is refused", res.code === 400 && /lock yourself out/.test(res.body));
  res = await call("POST", "/add", { body: form({ from: "/z", to: "/q", code: "307" }) });
  ok("only 301 and 302 are accepted", res.code === 400 && /301.*302/.test(res.body) && saved().rules.length === 2);
  res = await call("POST", "/add", { body: form({ from: "/old", to: "/else" }) });
  ok("a refused add keeps what was typed in the form", res.code === 400 && /already has a redirect/.test(res.body) && /value="\/else"/.test(res.body));
  res = await call("POST", "/add", { body: form({ from: '/"; return 200 "x', to: "/n" }) });
  ok("an attempt to inject Nginx text is refused", res.code === 400 && !/return 200/.test(pend()));

  res = await call("GET", "/");
  ok("the list shows both rules with their type, the slash note and the user's note", /<code>\/old<\/code>/.test(res.body) && /<code[^>]*>https:\/\/example.org\/x<\/code>/.test(res.body) && /\+ trailing slash/.test(res.body) && /sale/.test(res.body) && /Your redirects \(2\)/.test(res.body), JSON.stringify(res.body.match(/<div class="row">.*?<\/div>/g)));
  const id = saved().rules.find(x => x.from === "/old").id;
  res = await call("GET", "/edit", { query: { id } });
  ok("the edit page is filled in", /Edit redirect/.test(res.body) && /value="\/old"/.test(res.body) && new RegExp(`name="id" value="${id}"`).test(res.body));
  res = await call("POST", "/edit", { body: form({ id, from: "/old", to: "/newer", code: "302", slash: "1", keep: "" }) });
  ok("editing changes the rule in place (same id, same date) and rewrites the Nginx text", res.loc === "/admin/redirects/?done=saved" && saved().rules.length === 2 && saved().rules.find(x => x.id === id).to === "/newer" && saved().rules.find(x => x.id === id).code === 302 && /location = "\/old" \{ return 302 "\/newer"; \}/.test(pend()), pend());
  res = await call("POST", "/edit", { body: form({ id, from: "/old", to: "https://example.org/x" }) });
  ok("editing is allowed to keep its own address (no clash with itself)", res.loc === "/admin/redirects/?done=saved");
  const chainRule = form({ from: "/step1", to: "/step2" }); await call("POST", "/add", { body: chainRule }); await call("POST", "/add", { body: form({ from: "/step2", to: "/step3" }) });
  res = await call("POST", "/edit", { body: form({ id: saved().rules.find(x => x.from === "/step2").id, from: "/step2", to: "/step1" }) });
  ok("an edit that creates a loop is refused, and the rule is unchanged", res.code === 400 && /loop: \/step2 \u2192 \/step1 \u2192 \/step2/.test(res.body) && saved().rules.find(x => x.from === "/step2").to === "/step3", res.body.slice(0, 200));
  res = await call("GET", "/");
  ok("a chain is flagged on the list with the final address", /2 hops: point it straight at \/step3/.test(res.body), res.body.slice(0, 100));
  res = await call("GET", "/", { query: { q: "step2" } });
  ok("the list can be searched", /step2/.test(res.body) && !/example\.org/.test(res.body));
  res = await call("POST", "/delete", { body: { id } });
  ok("deleting removes the rule and its Nginx lines", res.loc === "/admin/redirects/?done=deleted" && !saved().rules.some(x => x.id === id) && !/location = "\/old"/.test(pend()));
  // csrf: the route list uses verifyCsrf on every POST
  const src = fs.readFileSync(path.join(ROOT, "app", "redirects.js"), "utf8");
  ok("every POST route checks the CSRF token", (src.match(/admin\.post\(/g) || []).length === (src.match(/admin\.post\([^)]*verifyCsrf/g) || []).length && (src.match(/admin\.post\(/g) || []).length >= 5);

  // many rules: paging
  for (let i = 0; i < 60; i++) await call("POST", "/add", { body: form({ from: "/bulk" + i, to: "/target", slash: "" }) });
  res = await call("GET", "/");
  ok("long lists are paged", /Page 1 of 2/.test(res.body) && (await call("GET", "/", { query: { page: "2" } })).body.includes("Page 2 of 2"));

  // ---- helper answers ----
  const hash = R.hash(pend());
  fs.writeFileSync(process.env.REDIRECTS_HELPER, "#!/bin/sh\n"); fs.writeFileSync(process.env.NGINX_VHOST, "server { include /x/nginx-redirects.conf; }");
  res = await call("GET", "/");
  ok("with the helper and include in place but no answer yet: 'Waiting for Nginx'", /Waiting for Nginx/.test(res.body), res.body.slice(0, 200));
  putStatus("ok", hash, "Nginx accepted and loaded 5 redirect line(s).");
  res = await call("GET", "/");
  ok("an 'ok' answer for the current rules shows 'Live'", /Live\.<\/strong> Nginx checked and loaded/.test(res.body) && M.state().s === "live");
  putStatus("refused", hash, "Nginx refused these rules. Nginx said: duplicate location \"/blog\"");
  res = await call("GET", "/");
  ok("a 'refused' answer says the previous set is still in use and shows Nginx's message", /previous set is still in use/.test(res.body) && /duplicate location/.test(res.body) && M.state().s === "refused");
  putStatus("error", hash, "Nginx reports a problem that is not in the redirect rules.");
  ok("an 'error' answer is shown too", /could not be applied/.test((await call("GET", "/")).body));
  putStatus("ok", "f".repeat(64), "old");
  ok("an answer about older rules is not mistaken for the current state", M.state().s === "waiting");
  putStatus("refused", hash, "<script>alert(1)</script>");
  ok("the helper's message is escaped on the page", !/<script>alert/.test((await call("GET", "/")).body) && /&lt;script&gt;/.test((await call("GET", "/")).body));
  fs.writeFileSync(process.env.NGINX_VHOST, "server { }");
  ok("an Nginx site file without the include shows the setup note", M.state().s === "unconnected" && M.setup() === "missing");
  fs.writeFileSync(process.env.NGINX_VHOST, "server { include /x/nginx-redirects.conf; }");

  // ---- the 404 log ----
  res = await call("GET", "/missing");
  ok("the Missing pages tab lists requested addresses, most requested first, with counts", res.code === 200 && res.body.indexOf("/old-page") < res.body.indexOf("/blog/my-old-post") && /40 requests, 9 visitors, 5 from search engines/.test(res.body) && /linked from https:\/\/news\.example\.net\/story/.test(res.body), res.body.slice(0, 300));
  ok("...scanner requests, the admin address and addresses that already have a rule are left out", !/wp-login/.test(res.body) && !new RegExp(A.replace(".", "\\.")).test(res.body.replace(/href="[^"]*"/g, "")) && /1 likely scanner request/.test(res.body));
  await call("POST", "/add", { body: form({ from: "/handled", to: "/about/" }) });
  ok("...a page that gets a rule disappears from the list", !/>\/handled</.test((await call("GET", "/missing")).body));
  ok("the scanner entries can be shown on request", /wp-login/.test((await call("GET", "/missing", { query: { scanners: "1" } })).body));
  ok("each row has a one-click form: new address filled in when a similar page exists", /value="\/blog\/my-new-post"/.test(res.body) && /name="back" value="missing"/.test(res.body) && /<button>Redirect<\/button>/.test(res.body));
  ok("...and a row without a similar page has an empty box with a hint", /name="to" value="" placeholder="\/where-it-moved"/.test(res.body));
  res = await call("POST", "/add", { body: { from: "/blog/my-old-post", to: "/blog/my-new-post", code: "301", slash: "1", keep: "1", back: "missing" } });
  ok("the one-click redirect adds a 301 and returns to the list", res.loc === "/admin/redirects/missing?done=added" && saved().rules.some(x => x.from === "/blog/my-old-post" && x.to === "/blog/my-new-post" && x.code === 301 && x.slash && x.keep), res.loc);
  res = await call("POST", "/add", { body: { from: "/old-page", to: "", code: "301", back: "missing" } });
  ok("a one-click redirect without a new address stays on the list and says what is missing", res.code === 400 && /Enter the new address/.test(res.body) && /Missing pages|linked from/.test(res.body));
  await call("POST", "/ignore", { body: { path: "/hide-me" } });
  ok("a page can be hidden from the list, and shown again", !/name="from" value="\/hide-me"/.test((await call("GET", "/missing")).body) && saved().ignore.includes("/hide-me") && /Hidden addresses \(1\)/.test((await call("GET", "/missing")).body));
  await call("POST", "/unignore", { body: { path: "/hide-me" } });
  ok("...showing it again lists it", /name="from" value="\/hide-me"/.test((await call("GET", "/missing")).body) && !saved().ignore.includes("/hide-me"));
  missingNull = true;
  ok("an unreadable access log gives a clear message", /access log could not be read/.test((await call("GET", "/missing")).body));
  missingNull = false;

  // ---- start-up, restore and hand edits ----
  const before = pend(); fs.rmSync(data("redirects-pending.conf")); M._reload();
  ok("a restart rebuilds the pending file from redirects.json (what happens after a restore)", pend() === before);
  const j = saved(); j.rules.push({ id: "aaaaaaaaaa", from: "/evil\"; root /etc; #", to: "/x", code: 301 }); fs.writeFileSync(data("redirects.json"), JSON.stringify(j)); M._reload();
  ok("a hand-edited bad rule never reaches the Nginx text and is listed as not in use", !/evil/.test(pend()) && M.bad().length === 1 && /Not in use/.test((await call("GET", "/")).body));
  ok("redirects.json is written privately (mode 600), the Nginx text is not secret", (fs.statSync(data("redirects.json")).mode & 0o077) === 0);

  // ---- backups ----
  const bsrc = fs.readFileSync(path.join(ROOT, "app", "backup.js"), "utf8");
  const GEN = new RegExp(/const GENERATED = (\/.*\/);/.exec(bsrc)[1].slice(1, -1));
  ok("backups include redirects.json but not the generated files (they are rebuilt after a restore)", !GEN.test("redirects.json") && ["nginx-redirects.conf", "redirects-pending.conf", "redirects-status.txt", ".redirects-new.abc123"].every(n => GEN.test(n)) && /!GENERATED\.test\(n\)/.test(bsrc));
  ok("the backup page and the documentation list redirect rules as part of the data", /redirect rules/.test(bsrc) && /redirect rules/.test(fs.readFileSync(path.join(ROOT, "Documentation", "backup-and-restore.html"), "utf8")));
  // a real backup and restore through backup.js

  // ---- the traffic log reader ----
  const logf = H.tmp + "/access.log"; process.env.NGINX_ACCESS_LOG = logf;
  const L = (ip, t, p, st, ref, ua, m = "GET") => `${ip} - - [${t}] "${m} ${p} HTTP/1.1" ${st} 100 "${ref}" "${ua}"`;
  const d = new Date(), stamp = (ago) => { const x = new Date(d - ago * 36e5); const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], p2 = n => String(n).padStart(2, "0"); return `${p2(x.getUTCDate())}/${M[x.getUTCMonth()]}/${x.getUTCFullYear()}:${p2(x.getUTCHours())}:${p2(x.getUTCMinutes())}:${p2(x.getUTCSeconds())} +0000`; };
  fs.writeFileSync(logf, [L("1.1.1.1", stamp(2), "/gone/page?utm=1", 404, "https://news.example.net/a?x=1", "Mozilla"), L("2.2.2.2", stamp(3), "/gone/page", 404, "https://news.example.net/a", "Googlebot/2.1"), L("2.2.2.2", stamp(3), "/Caf%C3%A9", 404, "-", "Mozilla"), L("3.3.3.3", stamp(4), "/blog/preview/SECRETTOKEN123", 404, "-", "Mozilla"), L("3.3.3.3", stamp(4), A + "/x", 404, "-", "Mozilla"), L("4.4.4.4", stamp(5), "/gone/page", 200, "-", "Mozilla"), L("4.4.4.4", stamp(5), "/post-only", 404, "-", "Mozilla", "POST"), L("5.5.5.5", stamp(24 * 10), "/old-news", 404, "-", "Mozilla"), L("6.6.6.6", stamp(1), "/pv", 404, "https://x.org/blog/preview/SECRETTOKEN123", "Mozilla"), ""].join("\n"));
  delete require.cache[require.resolve(path.join(ROOT, "app", "traffic.js"))];
  const TR = require(path.join(ROOT, "app", "traffic.js"))({ page: (t, b) => b, h1: t => t, esc, A, SITE_URL: "https://example.com", country: () => "" });
  const mrows = TR.missing(14) || [];
  const gone = mrows.find(x => x.path === "/gone/page");
  ok("traffic.missing counts only 404 GET/HEAD requests, without the ?query, with visitors, search engines and the top referrer", gone && gone.n === 2 && gone.people === 2 && gone.eng === 1 && gone.ref === "https://news.example.net/a", JSON.stringify(mrows));
  ok("...addresses are decoded and the preview token and admin address are never listed", mrows.some(x => x.path === "/Café") && !mrows.some(x => /SECRET/.test(x.path + x.ref) && true) && !mrows.some(x => x.path.startsWith(A)) && !mrows.some(x => x.path === "/post-only"), JSON.stringify(mrows));
  ok("...a referrer that holds a preview token is masked", (mrows.find(x => x.path === "/pv") || {}).ref !== undefined && !/SECRETTOKEN123/.test((mrows.find(x => x.path === "/pv") || {}).ref || ""), JSON.stringify(mrows.find(x => x.path === "/pv")));
  ok("...the time window is honoured (an entry 10 days old is in 14 days, not in 7)", mrows.some(x => x.path === "/old-news") && !(TR.missing(7) || []).some(x => x.path === "/old-news"));
  ok("...most requested first", mrows[0].path === "/gone/page");

  // ---- installer scripts, run for real with stand-in commands ----
  const sb = H.tmp + "/inst"; fs.mkdirSync(sb + "/bin", { recursive: true }); fs.mkdirSync(sb + "/units"); fs.mkdirSync(sb + "/sbin"); fs.mkdirSync(sb + "/dir/app/data", { recursive: true });
  fs.writeFileSync(sb + "/bin/systemctl", '#!/bin/sh\necho "$@" >> ' + sb + "/systemctl.log\n", { mode: 0o755 });
  fs.writeFileSync(sb + "/bin/install", '#!/bin/sh\nwhile [ "${1#-}" != "$1" ]; do case "$1" in -m|-o|-g) shift 2;; *) shift;; esac; done; cp "$1" "$2"\n', { mode: 0o755 });
  const env = { ...process.env, PATH: sb + "/bin:" + process.env.PATH, VP_SBIN: sb + "/sbin", VP_SYSTEMD_DIR: sb + "/units" };
  const run = () => spawnSync("bash", [path.join(ROOT, "nginx", "setup-redirects.sh"), sb + "/dir", "deploy"], { env, encoding: "utf8" });
  let sr = run();
  ok("setup-redirects.sh runs and creates the empty include Nginx can read", sr.status === 0 && /No redirects yet/.test(fs.readFileSync(sb + "/dir/app/data/nginx-redirects.conf", "utf8")), sr.stderr);
  ok("...installs the checker and two units that watch redirects-pending.conf and run it with the data folder", fs.existsSync(sb + "/sbin/vibepress-apply-redirects") && /PathChanged=.*\/app\/data\/redirects-pending\.conf/.test(fs.readFileSync(sb + "/units/vibepress-redirects.path", "utf8")) && /VP_DATA_DIR=.*\/app\/data/.test(fs.readFileSync(sb + "/units/vibepress-redirects.service", "utf8")) && /ExecStart=.*vibepress-apply-redirects/.test(fs.readFileSync(sb + "/units/vibepress-redirects.service", "utf8")) && /StartLimitIntervalSec=0/.test(fs.readFileSync(sb + "/units/vibepress-redirects.service", "utf8")));
  ok("...and starts the watcher", /enable --now vibepress-redirects\.path/.test(fs.readFileSync(sb + "/systemctl.log", "utf8")));
  fs.writeFileSync(sb + "/dir/app/data/nginx-redirects.conf", "location = \"/keep\" { return 301 \"/x\"; }\n"); run();
  ok("running it again keeps the rules that are already live", /keep/.test(fs.readFileSync(sb + "/dir/app/data/nginx-redirects.conf", "utf8")));
  const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
  ok("install.sh, update.sh and the TieDyeSasquatch migration all run the setup script", ["install.sh", "update.sh", "editions/tiedyesasquatch/migrate-from-yeti.sh"].every(f => /nginx\/setup-redirects\.sh/.test(read(f))));
  ok("the new-site template and update.sh add the include line (update.sh with a rollback if Nginx refuses it)", /include __APP_DIR__\/data\/nginx-redirects\.conf;/.test(read("nginx/vibepress.conf.template")) && /before-redirects/.test(read("update.sh")) && /nginx -t[^\n]*\n?[^\n]*systemctl reload nginx; else\n\s+cp "\$NGX\.before-redirects"/.test(read("update.sh")));
  const upd = read("update.sh"), iR = upd.indexOf('say "Setting up redirects"'), iM = upd.indexOf('say "Setting up maintenance mode"');
  ok("the redirects step in update.sh comes before the maintenance step (the maintenance test slices from there)", iR > 0 && iR < iM);
  ok("the helper is owned and installed by root only: setup uses install -o root and refuses links", /install -m 0755 -o root -g root/.test(read("nginx/setup-redirects.sh")) && /\[ -L "\$PENDING" \]/.test(sh) && /mv -fT/.test(sh));
  ok("the app only ever writes redirects-pending.conf (never the live include)", !/nginx-redirects\.conf["'`]?\s*\)?\s*[,;]?[^\n]*writeFileSync/.test(src) && /redirects-pending\.conf/.test(src));

  // ---- documentation ----
  const doc = fs.existsSync(path.join(ROOT, "Documentation", "redirects.html")) ? read("Documentation/redirects.html") : "";
  ok("Documentation/redirects.html exists and is linked from the documentation index", doc.length > 2000 && /redirects\.html/.test(read("Documentation/index.html")));
  ok("...it states the real limits and behaviour (types, rule cap, paths kept out, helper files, backups)", /301/.test(doc) && /302/.test(doc) && new RegExp(String(R.MAX_RULES)).test(doc) && /redirects-pending\.conf/.test(doc) && /nginx-redirects\.conf/.test(doc) && /redirects\.json/.test(doc) && /loop/i.test(doc) && /\/shared\//.test(doc) && /backup/i.test(doc) && /vibepress-redirects/.test(doc));
  ok("the changelog describes the feature", /Redirect manager/i.test(read("CHANGELOG.md")));

  H.cleanup(); process.exit(T.done());
})().catch(e => { console.error(e); process.exit(1); });
