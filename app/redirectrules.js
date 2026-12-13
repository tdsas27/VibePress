/* Redirect rules: checking, loop detection, the Nginx text, and "where did this page go?" suggestions.
   Pure functions: no files, no web server. Every rule goes through the same checks when it is added, when the saved file is loaded and
   when the Nginx text is written, so a hand-edited data/redirects.json can never put anything but a plain redirect into Nginx.

   A rule is { id, from, to, code, slash, keep, note, added }:
     from   the old address on this site, kept DECODED ("/caf\u00e9", "/my page"), because Nginx matches the decoded address
     to     the new address, kept in its safe ASCII form ("/new", "https://example.org/x"): a page on this site or another website
     code   301 (permanent) or 302 (temporary)
     slash  true = the same address with or without a trailing slash is redirected too
     keep   true = a ?query on the old address is passed on to the new one (ignored when "to" already has a ? or #)
   Nginx text, one rule per line, so the root helper can check every line against a fixed shape:
     location = "/old" { return 301 "/new$is_args$args"; } */
const crypto = require("crypto");

const MAX_RULES = 10000, MAX_FROM = 200, MAX_TO = 500, MAX_NOTE = 100, MAX_HOPS = 10, MAX_IGNORED = 500;
const CODES = [301, 302];
const RESERVED_EXACT = ["/404.html", "/blog", "/site.json"];                       // Nginx already has an exact rule for these (a second one is an error)
const RESERVED_PREFIX = ["/shared/", "/x-api/", "/scripts/", "/.well-known/"];      // style files, plugin API, blocked folder, HTTPS certificate checks
// What the root helper (nginx/apply-redirects.sh) accepts on a line: a comment, an empty line, or exactly one generated rule. Keep both in step (a test does).
const SHAPE_ERE = '^(#.*)?$|^location = "[^"\\\\$;{}]+" \\{ return (301|302) "[^"\\\\$;{}]*(\\$is_args\\$args)?"; \\}$';

const decode = s => { try { return decodeURIComponent(s); } catch { return null; } };
const hostKey = h => String(h || "").toLowerCase().replace(/^www\./, "");
const sameHost = (a, b) => !!hostKey(a) && hostKey(a) === hostKey(b);
const hostOfUrl = u => { try { return new URL(u).hostname; } catch { return ""; } };
const wellFormed = s => typeof s.isWellFormed !== "function" || s.isWellFormed();
const BAD_FROM = /["\\$;{}<>`|^?#%]/, SHOWN = c => (c === " " ? "a space" : c === '"' ? "a quotation mark" : `"${c}"`);

/* ---------- the old address ---------- */
// cleanFrom(text, ctx) -> { path } (decoded, checked) or { error }.  ctx = { host, admin }
function cleanFrom(input, ctx) {
  let s = String(input == null ? "" : input).trim();
  if (!s) return { error: "Enter the old address, for example /old-page" };
  if (/^https?:\/\//i.test(s)) {                                         // a whole address pasted from the browser: keep only the path
    let u; try { u = new URL(s); } catch { return { error: "That is not a valid web address." }; }
    if (!sameHost(u.hostname, ctx.host)) return { error: `The old address has to be a page on this site (${ctx.host}). Use just the part after the domain, for example /old-page.` };
    if (u.search || u.hash) return { error: "The old address cannot include a ? or # part: the web server matches the page name only. Leave it off." };
    s = u.pathname;
  }
  if (s[0] !== "/") return { error: "The old address must start with /, for example /old-page" };
  if (/[?#]/.test(s)) return { error: "The old address cannot include a ? or # part: the web server matches the page name only. Leave it off." };
  if (s.length > MAX_FROM) return { error: `The old address is too long (more than ${MAX_FROM} characters).` };
  const d = decode(s);
  if (d === null) return { error: "The old address contains a % code that is not valid." };
  if (!wellFormed(d)) return { error: "The old address contains a broken character." };
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060\ufeff]/.test(d)) return { error: "The old address contains a control or invisible character." };
  const bad = BAD_FROM.exec(d);
  if (bad) return { error: `The old address cannot contain ${SHOWN(bad[0])}.` };
  if (d.includes("//")) return { error: "The old address has two slashes in a row (//). Use one." };
  if (d.split("/").some(p => p === "." || p === "..")) return { error: "The old address cannot contain . or .. parts." };
  return { path: d };
}

// reservedReason(decodedPath, ctx) -> text or ""
function reservedReason(p, ctx) {
  const a = String(ctx.admin || "/admin").replace(/\/+$/, "");
  if (p === a || p.startsWith(a + "/")) return "The admin address cannot be redirected, so you can never lock yourself out.";
  if (RESERVED_EXACT.includes(p)) return `${p} is already handled by the web server and cannot be redirected here.`;
  for (const x of RESERVED_PREFIX) if (p === x.slice(0, -1) || p.startsWith(x)) return `Addresses under ${x} are used by the site itself (style files, plugin data, certificate checks) and cannot be redirected.`;
  return "";
}

/* ---------- the new address ---------- */
// cleanTo(text, ctx) -> { to, path, external, hasQuery } or { error }.  path = the decoded same-site path (for loop checks), or null for another website.
function cleanTo(input, ctx) {
  const raw = String(input == null ? "" : input).trim();
  if (!raw) return { error: "Enter the new address: a page on this site (/new-page) or a full address (https://...)." };
  if (raw.length > MAX_TO) return { error: `The new address is too long (more than ${MAX_TO} characters).` };
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(raw)) return { error: "The new address contains a control character." };
  if (!wellFormed(raw)) return { error: "The new address contains a broken character." };
  const first = /[\\$;|^{}"`<>]/.exec(raw);
  if (first) return { error: `The new address cannot contain ${SHOWN(first[0])}. If you really need it, write it as a % code (for example %24 for $).` };
  let u, internal = false;
  try {
    if (/^https?:\/\//i.test(raw)) u = new URL(raw);
    else if (raw[0] === "/" && raw[1] !== "/") { u = new URL(raw, "http://vp.invalid"); internal = true; }
    else if (raw.startsWith("//")) return { error: "Start the new address with https:// to send visitors to another website (// alone is not accepted)." };
    else return { error: "The new address must start with / (a page on this site) or https:// (another website)." };
  } catch { return { error: "The new address is not a valid web address." }; }
  if (u.username || u.password) return { error: "A new address with a user name or password in it is not accepted." };
  if (!internal && !u.hostname) return { error: "The new address has no website name." };
  const sameSite = !internal && sameHost(u.hostname, ctx.host);
  const to = internal ? u.pathname + u.search + u.hash : u.href;
  const again = /[\s\\$;|^{}"`<>]/.exec(to);                             // the standard form must be clean too
  if (again) return { error: `The new address cannot contain ${SHOWN(again[0])}.` };
  if (to.length > MAX_TO) return { error: `The new address is too long (more than ${MAX_TO} characters).` };
  let path = null;
  if (internal || sameSite) { path = decode(u.pathname); if (path === null) return { error: "The new address contains a % code that is not valid." }; }
  return { to, path, external: !(internal || sameSite), hasQuery: /[?#]/.test(to) };
}

/* ---------- rules ---------- */
const twin = f => (f === "/" ? null : f.endsWith("/") ? f.slice(0, -1) : f + "/");
const sources = r => { const t = r.slash ? twin(r.from) : null; return t ? [r.from, t] : [r.from]; };      // every address a rule answers
const cleanNote = s => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE);
const newId = () => crypto.randomBytes(5).toString("hex");
const flag = v => v === true || v === "1" || v === "on" || v === 1 || v === "true";

// normalise(input, ctx) -> { rule } or { error }.  Checks everything that can be checked about ONE rule on its own.
function normalise(input, ctx) {
  const b = input || {};
  const f = cleanFrom(b.from, ctx); if (f.error) return { error: f.error };
  const t = cleanTo(b.to, ctx); if (t.error) return { error: t.error };
  const code = Number(b.code); if (!CODES.includes(code)) return { error: "Choose 301 (permanent) or 302 (temporary)." };
  const rule = { id: /^[0-9a-f]{10}$/.test(String(b.id || "")) ? b.id : newId(), from: f.path, to: t.to, code, slash: flag(b.slash), keep: flag(b.keep), note: cleanNote(b.note), added: typeof b.added === "string" && !isNaN(Date.parse(b.added)) ? b.added : new Date().toISOString() };
  for (const s of sources(rule)) { const why = reservedReason(s, ctx); if (why) return { error: why + (s !== rule.from ? " (The \"also match with or without a trailing slash\" box adds " + s + "; untick it.)" : "") }; }
  if (t.path !== null && sources(rule).includes(t.path)) return { error: "The new address is the same as the old one, so visitors would be sent round in a circle. Choose a different new address." };
  return { rule, dest: t };
}

const destPath = (r, ctx) => { const t = cleanTo(r.to, ctx); return t.error ? null : t.path; };            // decoded same-site path of a rule's destination, or null (another website)
const edgeMap = (rules) => { const m = new Map(); for (const r of rules) for (const s of sources(r)) if (!m.has(s)) m.set(s, r); return m; };

// Follow the redirects from one address. { hops, end } when it ends; { loop: true, chain } when it comes back round; { tooLong: true } past MAX_HOPS.
function follow(start, edges, ctx) {
  const seen = [start]; let cur = start;
  for (let i = 0; i <= MAX_HOPS; i++) {
    const r = edges.get(cur); if (!r) return { hops: i, end: cur, chain: seen };
    const p = destPath(r, ctx);
    if (p === null) return { hops: i + 1, end: r.to, chain: seen.concat(r.to) };
    if (seen.includes(p)) return { loop: true, chain: seen.concat(p) };
    seen.push(p); cur = p;
  }
  return { tooLong: true, chain: seen };
}
const arrows = c => c.join(" \u2192 ");

// problem(rule, others, ctx) -> text or "".  Checks one rule against the others: clashing addresses and loops.
function problem(rule, others, ctx) {
  const mine = sources(rule), used = new Map();
  for (const o of others) for (const s of sources(o)) if (!used.has(s)) used.set(s, o);
  for (const s of mine) if (used.has(s)) { const o = used.get(s); return `${s} already has a redirect (to ${o.to}). Edit that one instead.`; }
  const edges = edgeMap(others.concat(rule));
  for (const s of mine) {
    const w = follow(s, edges, ctx);
    if (w.loop) return `That would create a redirect loop: ${arrows(w.chain)}. Visitors would never reach a page.`;
    if (w.tooLong) return `That would make a chain of more than ${MAX_HOPS} redirects (${arrows(w.chain.slice(0, 5))} ...). Point it straight at the final page.`;
  }
  return "";
}

// check(input, rules, ctx) -> { rule } or { error }.  For an edit, pass the others only (without the rule being changed).
function check(input, others, ctx) {
  const n = normalise(input, ctx); if (n.error) return n;
  if (others.length >= MAX_RULES) return { error: `There is room for ${MAX_RULES} redirects and all of them are used. Delete some you no longer need.` };
  const p = problem(n.rule, others, ctx); if (p) return { error: p };
  return { rule: n.rule };
}


/* addMany(inputs, existing, ctx) -> { rules, added, rejected: [{ input, reason }] }.  The same checks as check() for each input, in order, but the lists of
   used addresses are built once, so adding thousands (the WordPress import) is fast. Pure: nothing is saved. */
function addMany(inputs, existing, ctx) {
  const rules = existing.slice(), used = new Map(), edges = new Map(), added = [], rejected = [];
  for (const o of rules) for (const s of sources(o)) { if (!used.has(s)) used.set(s, o); if (!edges.has(s)) edges.set(s, o); }
  for (const input of inputs) {
    const n = normalise(input, ctx); if (n.error) { rejected.push({ input, reason: n.error }); continue; }
    if (rules.length >= MAX_RULES) { rejected.push({ input, reason: `There is room for ${MAX_RULES} redirects and all of them are used.` }); continue; }
    const mine = sources(n.rule), clash = mine.find(s => used.has(s));
    if (clash) { rejected.push({ input, reason: `${clash} already has a redirect (to ${used.get(clash).to}).` }); continue; }
    for (const s of mine) { used.set(s, n.rule); edges.set(s, n.rule); }
    let why = "";
    for (const s of mine) { const w = follow(s, edges, ctx); if (w.loop) { why = `That would create a redirect loop: ${arrows(w.chain)}.`; break; } if (w.tooLong) { why = `That would make a chain of more than ${MAX_HOPS} redirects.`; break; } }
    if (why) { for (const s of mine) { used.delete(s); edges.delete(s); } rejected.push({ input, reason: why }); continue; }
    rules.push(n.rule); added.push(n.rule);
  }
  return { rules, added, rejected };
}

/* The whole saved list, as loaded from the file (it may have been edited by hand): which rules are in use, which are not and why. */
function analyse(rules, ctx) {
  const list = Array.isArray(rules) ? rules.slice(0, MAX_RULES * 2) : [];
  const good = [], bad = [], used = new Map();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const n = normalise(raw, ctx);
    if (n.error) { bad.push({ rule: raw, reason: n.error }); continue; }
    if (good.length >= MAX_RULES) { bad.push({ rule: n.rule, reason: `More than ${MAX_RULES} redirects: this one is not used.` }); continue; }
    const clash = sources(n.rule).find(s => used.has(s));
    if (clash) { bad.push({ rule: n.rule, reason: `${clash} is already used by another redirect (to ${used.get(clash).to}), so this one is not used.` }); continue; }
    sources(n.rule).forEach(s => used.set(s, n.rule)); good.push(n.rule);
  }
  const edges = edgeMap(good), active = [], info = {};
  for (const r of good) {
    let worst = null;
    for (const s of sources(r)) { const w = follow(s, edges, ctx); if (w.loop || w.tooLong) { worst = w; break; } if (!worst || w.hops > worst.hops) worst = w; }
    if (worst.loop) bad.push({ rule: r, reason: `Part of a redirect loop (${arrows(worst.chain)}), so it is not used.` });
    else if (worst.tooLong) bad.push({ rule: r, reason: `The chain of redirects from this one is longer than ${MAX_HOPS}, so it is not used.` });
    else { active.push(r); info[r.id] = { hops: worst.hops, end: worst.end, chain: worst.chain }; }
  }
  active.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return { active, bad, info };
}

/* ---------- the Nginx text ---------- */
const destText = r => r.to + (r.keep && !/[?#]/.test(r.to) ? "$is_args$args" : "");
function nginxText(active) {
  const lines = ["# Generated by VibePress Admin > Redirects. Do not edit by hand.", `# ${active.length} redirect${active.length === 1 ? "" : "s"}. One line per address: location = "<old>" { return <code> "<new>"; }`];
  for (const r of active) for (const s of sources(r)) lines.push(`location = "${s}" { return ${r.code} "${destText(r)}"; }`);
  return lines.join("\n") + "\n";
}
const hash = text => crypto.createHash("sha256").update(text).digest("hex");

/* ---------- missing pages: noise and suggestions ---------- */
// Requests that are almost always scanners looking for other people's software, plus browser extras that are not worth a redirect.
const NOISE = /\.(php\d?|asp|aspx|jsp|cgi|env|git|svn|bak|sql|ini|ya?ml|log|tar|gz|zip|rar)(\/|$)|\/(wp-|wordpress|phpmyadmin|xmlrpc|cgi-bin|\.git|\.env|\.aws|\.ssh|\.svn|vendor\/|boaform|actuator|solr|manager\/html|owa|autodiscover)|favicon|apple-touch-icon/i;
const isNoise = p => NOISE.test(p);

const lev = (a, b) => { const m = a.length, n = b.length; if (!m) return n; if (!n) return m; let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; };
const normPath = p => { const d = decode(String(p)); return (d === null ? String(p) : d).toLowerCase().replace(/\.(html?|php\d?|aspx?|jsp)$/, "").replace(/\/+$/, "") || "/"; };
const tokens = s => new Set(s.split(/[^a-z0-9\u00c0-\uffff]+/).filter(t => t.length >= 2));

// suggest(missingPath, candidatePaths) -> the best matching page on this site, or "" when nothing is close enough
function suggest(missing, candidates) {
  const m = normPath(missing), ms = m.split("/").filter(Boolean); if (!ms.length) return "";
  let best = "", top = 0;
  for (const c of candidates) {
    const n = normPath(c), cs = n.split("/").filter(Boolean); if (!cs.length || c === missing) continue;
    if (n === m) return c;                                                // same page apart from capitals, a file ending or a trailing slash
    const a = ms[ms.length - 1], b = cs[cs.length - 1], ta = tokens(a), tb = tokens(b);
    const inter = [...ta].filter(t => tb.has(t)).length, union = new Set([...ta, ...tb]).size;
    let s = union ? inter / union : 0;
    const small = ta.size <= tb.size ? ta : tb, big = ta.size <= tb.size ? tb : ta;
    if (small.size && [...small].every(t => big.has(t)) && [...small].some(t => t.length >= 4)) s = Math.max(s, 0.75);   // "about" inside "about-us"
    if (Math.min(a.length, b.length) >= 5) s = Math.max(s, 1 - lev(a, b) / Math.max(a.length, b.length));
    if (ms.length > 1 && cs.length > 1 && ms[0] === cs[0]) s += 0.1;      // same section
    if (s > top || (s === top && best && c.length < best.length)) { top = s; best = c; }
  }
  return top >= 0.7 ? best : "";
}

module.exports = { MAX_RULES, MAX_FROM, MAX_TO, MAX_NOTE, MAX_HOPS, MAX_IGNORED, CODES, RESERVED_EXACT, RESERVED_PREFIX, SHAPE_ERE,
  cleanFrom, cleanTo, reservedReason, normalise, check, addMany, problem, analyse, sources, follow, nginxText, destText, hash, isNoise, suggest, decode, hostOfUrl, sameHost, flag, cleanNote, newId };
