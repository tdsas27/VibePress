/* Site search settings (Admin > Search): what is stored in data/search.json, how a form is checked, and the small public part that goes
   into /site.json so the shared header script knows whether and where to draw the search box. Nothing typed here ever reaches HTML or a file path
   unchecked: addresses must look like /about/ or /docs/*, everything else is a fixed list. */
const KEYS = [   // where the search box can appear. "all" is every page; the others are one kind of page each.
  ["home", "Home page"], ["blog", "Blog (the list and every post)"], ["apps", "Apps (the list and every app)"], ["links", "Links page"], ["feedback", "Feedback page"],
  ["games", "Games list page"], ["other", "3D Things list page"], ["tools", "Tools list page"], ["items", "Pages inside Games, 3D Things and Tools"], ["rest", "Every other page (About, Privacy, Support, pages you made at the top level...)"]];
const DEFAULTS = { enabled: false, all: false, show: { home: true, blog: true, apps: true, links: false, feedback: false, games: true, other: true, tools: true, items: false, rest: false }, extra: [], exclude: [], pdf: true };
const MAX_EXTRA = 20, MAX_EXCLUDE = 50, ADDR = /^\/[A-Za-z0-9\-_.~%\/]*\*?$/;

const addr = v => { v = String(v || "").trim(); return v.length <= 120 && ADDR.test(v) && !v.includes("..") && !v.includes("//") ? v : null; };
const lines = (text, max, what) => {   // "one address per line" -> { list } or { error }
  const out = [], seen = new Set(), src = String(text || "").split(/\r?\n/).slice(0, 400);
  for (let i = 0; i < src.length; i++) {
    const raw = src[i].trim(); if (!raw) continue;
    const a = addr(raw); if (!a) return { error: `${what}: line ${i + 1} ("${raw.slice(0, 40)}") is not a page address. Use something like /about/ for one page or /docs/* for everything below /docs/ (it must start with / and use only letters, numbers and - _ . ~ %).` };
    if (!seen.has(a)) { seen.add(a); out.push(a); }
  }
  return out.length > max ? { error: `${what}: at most ${max} addresses.` } : { list: out };
};
const read = raw => {   // whatever is stored, made safe and complete
  raw = raw && typeof raw === "object" ? raw : {};
  const show = {}; for (const [k] of KEYS) show[k] = k in (raw.show || {}) ? raw.show[k] === true : DEFAULTS.show[k];
  const clean = (l, max) => (Array.isArray(l) ? l : []).map(addr).filter(Boolean).slice(0, max);
  return { enabled: raw.enabled === true, all: raw.all === true, show, extra: clean(raw.extra, MAX_EXTRA), exclude: clean(raw.exclude, MAX_EXCLUDE), pdf: raw.pdf !== false };
};
const fromForm = b => {   // { value } or { error, value } where value is what to show in the form again
  b = b || {}; const show = {}; for (const [k] of KEYS) show[k] = b["show_" + k] === "1";
  const e = lines(b.extra, MAX_EXTRA, "Extra pages"), x = lines(b.exclude, MAX_EXCLUDE, "Left out of search");
  const value = { enabled: b.enabled === "1", all: b.all === "1", show, extra: e.list || [], exclude: x.list || [], pdf: b.pdf === "1" };
  const error = e.error || x.error; return error ? { error, value, raw: { extra: String(b.extra || ""), exclude: String(b.exclude || "") } } : { value };
};
const publicPart = c => c.enabled ? { on: true, all: c.all, show: Object.fromEntries(KEYS.map(([k]) => [k, !!c.show[k]])), extra: c.extra.slice() } : null;   // goes into /site.json
const same = (list, url) => list.some(a => a.endsWith("*") ? url.startsWith(a.slice(0, -1)) : norm(a) === norm(url));   // exact page (a trailing / or index.html does not matter), or a prefix when the address ends in *
const norm = u => String(u).replace(/index\.html$/, "").replace(/(.)\/+$/, "$1");
module.exports = { KEYS, DEFAULTS, MAX_EXTRA, MAX_EXCLUDE, addr, read, fromForm, publicPart, same, norm };
