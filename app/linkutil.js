/* Link checker helpers (pure functions: no files, no network). Used by linkcheck.js and its tests.
   - extract(html): the <a href> links of a page, with their text
   - classify(href, pagePath, siteUrl): internal (a page of this site), external (another website) or skip (mailto:, tel:, #top, templates...)
   - settings: what Admin > SEO > Link check stores in data/linkcheck.json */
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unent = s => String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, e) => {
  if (e[0] === "#") { try { return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)); } catch { return " "; } }
  return Object.prototype.hasOwnProperty.call(ENT, e.toLowerCase()) ? ENT[e.toLowerCase()] : m;
});
const MAX_LINKS_PER_PAGE = 2000;
function extract(html) {
  const h = String(html || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|template|textarea)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const out = [], re = /<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi; let m;
  while ((m = re.exec(h)) && out.length < MAX_LINKS_PER_PAGE) {
    const a = /(?:^|[\s"'/])href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[1]); if (!a) continue;
    const href = unent(a[1] !== undefined ? a[1] : a[2] !== undefined ? a[2] : a[3]).replace(/[\u0000-\u001f\u007f]/g, "").trim(); if (!href) continue;
    const rest = h.slice(re.lastIndex, re.lastIndex + 600), end = rest.search(/<\/a\s*>/i);
    out.push({ href: href.slice(0, 2000), text: unent((end < 0 ? rest.slice(0, 120) : rest.slice(0, end)).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 80) });
  }
  return out;
}
const hostKey = h => String(h || "").toLowerCase().replace(/^www\./, "");
// classify -> { kind: "internal", path } | { kind: "external", url } | { kind: "skip", why }
function classify(href, pagePath, siteUrl) {
  const h = String(href || "").trim();
  if (!h || h[0] === "#") return { kind: "skip", why: "same page" };
  if (/\{\{|\}\}|\$\{|<%|%>|\[\[/.test(h)) return { kind: "skip", why: "template" };
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(h);
  if (scheme && !/^https?$/i.test(scheme[1])) return { kind: "skip", why: scheme[1].toLowerCase() + ":" };
  let u, site; try { site = new URL(siteUrl); u = new URL(h, new URL(pagePath || "/", site)); } catch { return { kind: "skip", why: "unusable" }; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { kind: "skip", why: u.protocol };
  if (hostKey(u.hostname) === hostKey(site.hostname) && (u.port || "") === (site.port || "") || hostKey(u.hostname) === hostKey(site.hostname) && !scheme) return { kind: "internal", path: u.pathname };
  u.hash = ""; return { kind: "external", url: u.href };
}
// the one name a path goes by, so /a, /a/ and /a/index.html are the same page
const canon = p => { let s = String(p || "/").split("#")[0].split("?")[0]; s = s.replace(/\/index\.html?$/i, "/"); if (s.length > 1) s = s.replace(/\/+$/, ""); return s || "/"; };
// "/docs/*" is a prefix, anything else is one exact address
const matches = (list, s) => (list || []).some(a => a.endsWith("*") ? String(s).startsWith(a.slice(0, -1)) : canon(a) === canon(s) || a === s);

const HOURS = [6, 12, 24, 72, 168], DAYS = [1, 3, 7, 14, 30], MAX_IGNORE = 100;
const DEFAULTS = { enabled: false, external: false, hours: 24, cacheDays: 7, strict: false, ignore: [] };
const read = raw => { const o = raw && typeof raw === "object" ? raw : {}; const d = Object.assign({}, DEFAULTS);
  d.enabled = o.enabled === true; d.external = o.external === true; d.strict = o.strict === true;
  if (HOURS.includes(o.hours)) d.hours = o.hours; if (DAYS.includes(o.cacheDays)) d.cacheDays = o.cacheDays;
  d.ignore = Array.isArray(o.ignore) ? o.ignore.filter(x => typeof x === "string" && x.length <= 300).slice(0, MAX_IGNORE) : []; return d; };
// fromForm(body) -> { value } or { error, raw }
const fromForm = b => {
  const lines = String(b.ignore || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length > MAX_IGNORE) return { error: `At most ${MAX_IGNORE} addresses can be left out.`, raw: b.ignore };
  const bad = lines.find(l => l.length > 300 || !/^(\/[^\s]*|https?:\/\/[^\s]+)$/.test(l));
  if (bad) return { error: `"${bad.slice(0, 60)}" is not an address. Use /page/, /folder/* or https://example.org/page.`, raw: b.ignore };
  return { value: read({ enabled: b.enabled === "1", external: b.external === "1", strict: b.strict === "1", hours: parseInt(b.hours, 10), cacheDays: parseInt(b.cacheDays, 10), ignore: lines }) };
};
module.exports = { unent, extract, classify, canon, matches, hostKey, read, fromForm, HOURS, DAYS, DEFAULTS, MAX_IGNORE };
