/* Redirects (Admin > Redirects): 301 and 302 rules, and a list of the missing pages visitors ask for, each with a one-click redirect.
   Rules live in data/redirects.json. They are written, as plain "location = ..." lines, to data/redirects-pending.conf. A small helper that runs
   as root (nginx/apply-redirects.sh, started by systemd when that file changes) checks every line, asks Nginx to test the result, and only then
   puts it in data/nginx-redirects.conf (the file Nginx includes) and reloads Nginx. If Nginx refuses it the previous rules stay in use, and the
   helper's answer (data/redirects-status.txt) is shown on the page. Redirects therefore cost nothing at runtime: Nginx answers them itself.
   The checking, loop detection and Nginx text are in redirectrules.js. */
const fs = require("fs"), path = require("path"), express = require("express");
const store = require("./store"), UI = require("./ui"), R = require("./redirectrules"), { inside } = require("./safepath");

module.exports = ({ page, h1, esc, hidden, verifyCsrf, A = "/admin", SITE_URL = "http://localhost", missing = () => null }) => {
  const FILE = "redirects.json", PER = 50;
  const DATA = () => process.env.VP_DATA_DIR || path.join(__dirname, "data");
  const PENDING = () => path.join(DATA(), "redirects-pending.conf"), STATUS = () => path.join(DATA(), "redirects-status.txt");
  const HELPER = () => process.env.REDIRECTS_HELPER || "/usr/local/sbin/vibepress-apply-redirects";
  const VHOST = () => process.env.NGINX_VHOST || "/etc/nginx/sites-available/vibepress";
  const SITE = () => process.env.SITE_DIR || "/var/www/vibepress/site";
  const ctx = { admin: A, host: (() => { try { return new URL(SITE_URL).hostname; } catch { return ""; } })() };
  const load = () => { const d = store.read(FILE, {}); return { rules: Array.isArray(d.rules) ? d.rules : [], ignore: Array.isArray(d.ignore) ? d.ignore.filter(x => typeof x === "string").slice(0, R.MAX_IGNORED) : [] }; };
  let cur = load(), an = R.analyse(cur.rules, ctx), textHash = "", wroteAt = 0, ngxError = "";

  /* ---------- writing the Nginx text ---------- */
  const writeFiles = () => {
    an = R.analyse(cur.rules, ctx);
    const txt = R.nginxText(an.active); textHash = R.hash(txt);
    const f = PENDING();
    try {
      if (!(fs.existsSync(f) && fs.readFileSync(f, "utf8") === txt)) { const t = f + "." + process.pid + ".tmp"; fs.writeFileSync(t, txt, { mode: 0o644 }); fs.renameSync(t, f); wroteAt = Date.now(); }
      ngxError = "";
    } catch (e) { ngxError = "cannot write " + f + ": " + e.message; console.error("redirects: " + ngxError); }
  };
  const commit = c => { cur = c; store.write(FILE, c); writeFiles(); };

  /* ---------- what the helper says ---------- */
  const readStatus = () => { try { const m = /^(ok|refused|error) ([0-9a-f]{64}) (\d{9,12})(?: (.*))?$/.exec(fs.readFileSync(STATUS(), "utf8").split("\n")[0]); return m ? { state: m[1], hash: m[2], at: +m[3] * 1000, msg: m[4] || "" } : null; } catch { return null; } };
  const setup = () => {                                                // is Nginx connected to this feature?
    const helper = fs.existsSync(HELPER());
    let vh = null; try { vh = fs.readFileSync(VHOST(), "utf8"); } catch { /* not readable */ }
    if (!helper || (vh !== null && !vh.includes("nginx-redirects.conf"))) return "missing";
    return vh === null ? "unknown" : "ok";
  };
  // "live" | "refused" | "error" | "waiting" | "stuck" (no answer for a minute) | "unconnected"
  const state = () => {
    if (setup() === "missing") return { s: "unconnected" };
    const st = readStatus();
    if (st && st.hash === textHash) return { s: st.state === "ok" ? "live" : st.state, msg: st.msg, at: st.at };
    return { s: wroteAt && Date.now() - wroteAt > 60000 ? "stuck" : "waiting" };
  };

  /* ---------- pages on this site (for suggestions): the sitemap the site already writes ---------- */
  const sitePaths = () => {
    try { const x = fs.readFileSync(inside(SITE(), "sitemap.xml"), "utf8"); return [...x.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => { try { return new URL(m[1].replace(/&amp;/g, "&")).pathname; } catch { return ""; } }).filter(p => p.length > 1); } catch { return []; }
  };
  const pageExists = p => { try { const f = p.endsWith("/") ? p + "index.html" : p; return fs.statSync(inside(SITE(), "." + f)).isFile(); } catch { return false; } };

  /* ---------- admin pages ---------- */
  const admin = express.Router();
  const date = t => new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
  const show = v => esc(String(v));
  const tabs = (here, n) => `<p><a href="/admin/">&larr; Dashboard</a> &nbsp; ${here === "rules" ? "<strong>Redirects</strong>" : '<a href="/admin/redirects/">Redirects</a>'} &nbsp; ${here === "missing" ? "<strong>Missing pages (404 log)</strong>" : '<a href="/admin/redirects/missing">Missing pages (404 log)</a>'}</p>`;
  const notice = req => {
    const d = state(), n = an.active.length;
    if (ngxError) return `<p class="err">${esc(ngxError)}. Redirects cannot be saved for the web server until this is fixed.</p>`;
    if (d.s === "unconnected") return '<p class="note"><strong>One-time setup needed.</strong> Your rules are saved, but the web server (Nginx) is not connected to this feature yet, so they are not active. Run the updater once (Admin &gt; Updates, or <code>sudo bash update.sh</code> in the VibePress folder): it installs the small checker and adds the include to Nginx.</p>';
    if (d.s === "live") return `<p class="note" style="margin-top:0">&#10003; <strong>Live.</strong> Nginx checked and loaded ${n} redirect${n === 1 ? "" : "s"} (${esc(date(d.at))}).</p>`;
    if (d.s === "refused") return `<p class="err">Nginx refused the current rules, so the <strong>previous set is still in use</strong>. ${esc(d.msg)}</p>`;
    if (d.s === "error") return `<p class="err">The current rules could not be applied. ${esc(d.msg)}</p>`;
    if (d.s === "stuck") return '<p class="err">The web server has not answered for over a minute, so the latest changes may not be live. On the server: <code>sudo systemctl status vibepress-redirects.path vibepress-redirects.service</code>.</p>';
    return '<p class="note" style="margin-top:0">Saved. Waiting for Nginx to check and load the rules (usually a second or two): reload this page to see the result.</p>';
  };
  const form = (req, o = {}, label = "Add redirect") => `<form class="wide" method="post" action="/admin/redirects/${o.id ? "edit" : "add"}">${hidden(req)}${o.id ? `<input type="hidden" name="id" value="${esc(o.id)}">` : ""}
<label>Old address on this site (for example /old-page; a full address from your browser also works)<input name="from" value="${esc(o.from || "")}" required maxlength="${R.MAX_FROM}" placeholder="/old-page"></label>
<label>New address (/new-page on this site, or https://... on another website)<input name="to" value="${esc(o.to || "")}" required maxlength="${R.MAX_TO}" placeholder="/new-page"></label>
<label>Type<select name="code"><option value="301"${+o.code !== 302 ? " selected" : ""}>301 Permanent (the page moved for good; search engines move over)</option><option value="302"${+o.code === 302 ? " selected" : ""}>302 Temporary (the old address will come back)</option></select></label>
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="slash" value="1" style="width:auto"${o.slash !== false ? " checked" : ""}> Also redirect the same address with or without a trailing slash (/old-page and /old-page/)</label>
<label style="display:flex;gap:.5rem;align-items:center"><input type="checkbox" name="keep" value="1" style="width:auto"${o.keep !== false ? " checked" : ""}> Keep a ?query (such as ?utm_source=...) when visitors are sent on (not used when the new address already has a ?)</label>
<label>Note for yourself (optional)<input name="note" value="${esc(o.note || "")}" maxlength="${R.MAX_NOTE}"></label>
<div class="row" style="border:0;padding:0"><button>${label}</button>${o.id ? '<a href="/admin/redirects/">Cancel</a>' : ""}</div></form>`;
  const act = (req, p, fields, label, cls = "") => `<form class="inline" method="post" action="/admin/redirects/${p}">${hidden(req)}${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("")}<button class="${cls}">${label}</button></form>`;
  const FLASH = { added: "Redirect added.", saved: "Redirect saved.", deleted: "Redirect deleted.", ignored: "Address hidden from this list.", unignored: "Address is listed again." };

  const rulesView = (req, { err, form: f, status = 200 } = {}) => {
    const q = String((req.query && req.query.q) || "").trim().slice(0, 100).toLowerCase(), all = an.active;
    const hit = q ? all.filter(r => (r.from + " " + r.to + " " + r.note).toLowerCase().includes(q)) : all;
    const pages = Math.max(1, Math.ceil(hit.length / PER)), n = Math.min(pages, Math.max(1, parseInt(req.query && req.query.page, 10) || 1)), shown = hit.slice((n - 1) * PER, n * PER);
    const qs = p => "?" + (q ? "q=" + encodeURIComponent(q) + "&" : "") + "page=" + p;
    const row = r => { const i = an.info[r.id] || {}; return `<div class="row"><code>${show(r.from)}</code><span>&rarr;</span><code style="word-break:break-all">${show(r.to)}</code><span class="badge" style="background:var(--${r.code === 301 ? "green" : "orange"})">${r.code}</span>${r.slash ? '<span class="meta">+ trailing slash</span>' : ""}${i.hops > 1 ? `<span class="meta" title="${esc(i.chain.join(" -> "))}">&#9888; ${i.hops} hops: point it straight at ${show(i.end)}</span>` : ""}${r.note ? `<span class="meta">${show(r.note)}</span>` : ""}<a href="/admin/redirects/edit?id=${esc(r.id)}">Edit</a>${act(req, "delete", { id: r.id }, "Delete", "danger")}</div>`; };
    const bad = an.bad.map(b => `<div class="row"><code>${show(b.rule.from || "?")}</code><span>&rarr;</span><code>${show(b.rule.to || "?")}</code><span class="err">${show(b.reason)}</span>${/^[0-9a-f]{10}$/.test(String(b.rule.id)) ? act(req, "delete", { id: b.rule.id }, "Delete", "danger") : ""}</div>`).join("");
    return page("Redirects", `${h1("Redirects")}${tabs("rules")}${FLASH[req.query && req.query.done] ? `<p class="note" style="margin-top:0">${esc(FLASH[req.query.done])}</p>` : ""}${err ? `<p class="err">${esc(err)}</p>` : ""}${notice(req)}
<h2 class="cat">${f && f.id ? "Edit redirect" : "Add a redirect"}</h2>${form(req, f || {})}
<h2 class="cat">Your redirects (${all.length})</h2>
${all.length > 8 || q ? `<form class="inline" method="get" action="/admin/redirects/"><input name="q" value="${esc(q)}" placeholder="Search addresses and notes" maxlength="100" style="min-width:14rem"> <button>Search</button></form>` : ""}
${shown.map(row).join("") || `<p class="note">${q ? "No redirect matches that." : "No redirects yet. Add one above, or open the Missing pages tab to see what visitors could not find."}</p>`}
${pages > 1 ? `<p class="meta">Page ${n} of ${pages}: ${n > 1 ? `<a href="${qs(n - 1)}">Newer</a>` : ""} ${n < pages ? `<a href="${qs(n + 1)}">Older</a>` : ""}</p>` : ""}
${bad ? `<h2 class="cat">Not in use</h2><p class="meta">These saved rules are not sent to the web server, for the reason shown. Edit the file only by deleting them here and adding them again.</p>${bad}` : ""}
<p class="meta">Nginx answers these itself, so they cost nothing at runtime and also work for pages the app does not serve. An address that currently has a page is replaced by the redirect. Capital letters count (/About is not /about). Up to ${R.MAX_RULES} redirects.</p>`, { head: UI });
  };
  const respond = (req, res, status, o) => res.status(status).send(rulesView(req, o));

  admin.get("/", (req, res) => res.send(rulesView(req)));
  admin.get("/edit", (req, res) => { const id = String((req.query && req.query.id) || ""), r = an.active.find(x => x.id === id) || cur.rules.find(x => x && x.id === id); return r ? res.send(rulesView(req, { form: r })) : res.redirect("/admin/redirects/"); });

  const input = b => ({ id: b.id, from: b.from, to: b.to, code: b.code, slash: b.slash === "1", keep: b.keep === "1", note: b.note });
  admin.post("/add", verifyCsrf, (req, res) => {
    const b = req.body || {}, back = b.back === "missing", f = input(b);
    const c = R.check(f, an.active, ctx);
    if (c.error) return back ? res.status(400).send(missingView(req, { err: c.error, tried: b.from })) : respond(req, res, 400, { err: c.error, form: f });
    const next = Object.assign({}, cur, { rules: cur.rules.concat(c.rule) });
    commit(next);
    res.redirect(back ? "/admin/redirects/missing?done=added" : "/admin/redirects/?done=added");
  });
  admin.post("/edit", verifyCsrf, (req, res) => {
    const f = input(req.body || {}), old = cur.rules.find(x => x && x.id === f.id);
    if (!old) return res.redirect("/admin/redirects/");
    const c = R.check(Object.assign({}, f, { added: old.added }), an.active.filter(x => x.id !== f.id), ctx);
    if (c.error) return respond(req, res, 400, { err: c.error, form: f });
    commit(Object.assign({}, cur, { rules: cur.rules.map(x => x === old ? c.rule : x) }));
    res.redirect("/admin/redirects/?done=saved");
  });
  admin.post("/delete", verifyCsrf, (req, res) => { const id = String((req.body || {}).id || ""); commit(Object.assign({}, cur, { rules: cur.rules.filter(x => !(x && x.id === id)) })); res.redirect("/admin/redirects/?done=deleted"); });

  /* ---------- the 404 log ---------- */
  const missingView = (req, { err, tried } = {}) => {
    const days = [1, 7, 14].includes(+(req.query && req.query.days)) ? +req.query.days : 14, scan = req.query && req.query.scanners === "1";
    const t = [1, 7, 14].map(d => d === days ? `<strong>${d === 1 ? "24 hours" : d + " days"}</strong>` : `<a href="/admin/redirects/missing?days=${d}${scan ? "&scanners=1" : ""}">${d === 1 ? "24 hours" : d + " days"}</a>`).join(" &nbsp; ");
    const rows = missing(days), head = `${h1("Redirects")}${tabs("missing")}${FLASH[req.query && req.query.done] ? `<p class="note" style="margin-top:0">${esc(FLASH[req.query.done])}</p>` : ""}${err ? `<p class="err">${esc(err)}${tried ? ` (for ${esc(tried)})` : ""}</p>` : ""}`;
    if (!rows) return page("Missing pages", `${head}<p class="note">The Nginx access log could not be read. Run <code>sudo usermod -aG adm deploy</code>, log out and back in, then restart the app (see the cheat sheet, firewall section).</p>`, { head: UI });
    const taken = new Set(); an.active.forEach(r => R.sources(r).forEach(s => taken.add(s)));
    const ignored = new Set(cur.ignore);
    const live = rows.filter(r => !taken.has(r.path) && !ignored.has(r.path) && !R.reservedReason(r.path, ctx));
    const list = live.filter(r => scan || !R.isNoise(r.path)), hidden_ = live.length - list.length, cands = sitePaths();
    const top = list.slice(0, 50);
    const line = r => { const sug = R.suggest(r.path, cands); return `<div class="row"><code style="word-break:break-all;flex:1 1 14rem">${show(r.path)}</code><span class="meta">${r.n} request${r.n === 1 ? "" : "s"}, ${r.people} visitor${r.people === 1 ? "" : "s"}${r.eng ? `, ${r.eng} from search engines` : ""}</span><span class="meta">last ${esc(date(r.last))}</span>${r.ref ? `<span class="meta" style="word-break:break-all">linked from ${show(r.ref)}</span>` : ""}
<form class="inline" method="post" action="/admin/redirects/add">${hidden(req)}<input type="hidden" name="from" value="${esc(r.path)}"><input type="hidden" name="back" value="missing"><input type="hidden" name="slash" value="1"><input type="hidden" name="keep" value="1"><input name="to" value="${esc(sug)}" placeholder="/where-it-moved" maxlength="${R.MAX_TO}" aria-label="New address for ${esc(r.path)}" style="min-width:12rem"> <select name="code" aria-label="Type"><option value="301">301</option><option value="302">302</option></select> <button>Redirect</button>${sug ? ' <span class="meta">suggested</span>' : ""}</form>${act(req, "ignore", { path: r.path }, "Hide")}</div>`; };
    const hiddenRows = cur.ignore.length ? `<h2 class="cat">Hidden addresses (${cur.ignore.length})</h2>${cur.ignore.slice(0, 100).map(p => `<div class="row"><code>${show(p)}</code>${act(req, "unignore", { path: p }, "Show again")}</div>`).join("")}` : "";
    return page("Missing pages", `${head}<p class="meta">Pages visitors and search engines asked for that were not found (a 404), from the server's access log, most requested first. Last ${t}. Times are UTC. Type where a page moved and choose <strong>Redirect</strong>: it is added as a redirect right away (the box is filled in when a page with a similar name exists). Pages that already have a redirect are not listed.</p>
${list.length ? top.map(line).join("") : '<p class="note">Nothing missing in this time. Visitors are finding what they ask for.</p>'}
${list.length > top.length ? `<p class="meta">Showing the ${top.length} most requested of ${list.length}.</p>` : ""}
<p class="meta">${hidden_ ? `${hidden_} likely scanner request${hidden_ === 1 ? "" : "s"} (such as .php files and wp-admin) left out. <a href="/admin/redirects/missing?days=${days}&scanners=1">Show them</a>.` : scan ? '<a href="/admin/redirects/missing?days=' + days + '">Leave likely scanner requests out</a>' : ""} Visitors counts different addresses, not people.</p>${hiddenRows}`, { head: UI });
  };
  admin.get("/missing", (req, res) => res.send(missingView(req)));
  const pathOf = b => { const f = R.cleanFrom(String((b || {}).path || ""), ctx); return f.error ? null : f.path; };
  admin.post("/ignore", verifyCsrf, (req, res) => { const p = pathOf(req.body); if (p && !cur.ignore.includes(p)) { const ig = cur.ignore.concat(p); commit(Object.assign({}, cur, { ignore: ig.slice(-R.MAX_IGNORED) })); } res.redirect("/admin/redirects/missing?done=ignored"); });
  admin.post("/unignore", verifyCsrf, (req, res) => { const p = pathOf(req.body); commit(Object.assign({}, cur, { ignore: cur.ignore.filter(x => x !== p) })); res.redirect("/admin/redirects/missing?done=unignored"); });

  const start = () => { writeFiles(); };
  // Used by the WordPress import: many rules at once, one save, one Nginx reload. simulate() changes nothing.
  const addMany = inputs => { const r = R.addMany(inputs, an.active, ctx); if (r.added.length) commit(Object.assign({}, cur, { rules: cur.rules.concat(r.added) })); return r; };
  const simulate = inputs => R.addMany(inputs, an.active, ctx);
  const removeMany = ids => { const set = new Set(ids), next = cur.rules.filter(x => !(x && set.has(x.id))), n = cur.rules.length - next.length; if (n) commit(Object.assign({}, cur, { rules: next })); return n; };
  return { admin, start, addMany, simulate, removeMany, rules: () => an.active.slice(), bad: () => an.bad.slice(), text: () => R.nginxText(an.active), state, setup, ctx, _reload: () => { cur = load(); writeFiles(); }, _exists: pageExists };
};
