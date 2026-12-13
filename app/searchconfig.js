/* Site search settings (Admin > Search): what is stored in data/search.json, how a form is checked, and the small public part that goes
   into /site.json so the shared header script knows whether and where to draw the search box. Nothing typed here ever reaches HTML or a file path
   unchecked: addresses must look like /about/ or /docs/*, everything else is a fixed list. */
const FIXED_BEFORE = [["home", "Home page"], ["blog", "Blog (the list and every post)"], ["apps", "Apps (the list and every app)"], ["links", "Links page"], ["feedback", "Feedback page"]];
const FIXED_AFTER = [["items", "Pages inside the sections"], ["rest", "Every other page (About, Privacy, Support, pages you made at the top level...)"]];
const LEGACY = ["games", "other", "tools"];   // stored as show.games / show.other / show.tools by earlier versions; still read for those three
/* Where the search box can appear. "all" is every page; the others are one kind of page each. The list page of every section (Games, 3D Things, Tools
   and any added in Admin > Sections) is one choice, so a new section shows up here by itself. sections = [{ slug, title }] */
const THREE = [{ slug: "games", title: "Games" }, { slug: "other", title: "3D Things" }, { slug: "tools", title: "Tools" }];
const keysFor = sections => { const l = Array.isArray(sections) ? sections : THREE;       // no list given: the three default sections, as before
  return FIXED_BEFORE.concat(l.map(x => [x.slug, x.title + " list page"]), [[FIXED_AFTER[0][0], "Pages inside " + (l.length ? l.map(x => x.title).join(", ") : "the sections")], FIXED_AFTER[1]]); };
const KEYS = keysFor(THREE);   // the three default sections, for code that does not know about the list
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
const dflt = k => k in DEFAULTS.show ? DEFAULTS.show[k] : true;   // a section added later shows the box on its list page, like the first three
const read = (raw, sections) => {   // whatever is stored, made safe and complete
  raw = raw && typeof raw === "object" ? raw : {};
  const show = {}; for (const [k] of keysFor(sections)) show[k] = k in (raw.show || {}) ? raw.show[k] === true : dflt(k);
  const clean = (l, max) => (Array.isArray(l) ? l : []).map(addr).filter(Boolean).slice(0, max);
  return { enabled: raw.enabled === true, all: raw.all === true, show, extra: clean(raw.extra, MAX_EXTRA), exclude: clean(raw.exclude, MAX_EXCLUDE), pdf: raw.pdf !== false };
};
const fromForm = (b, sections) => {   // { value } or { error, value } where value is what to show in the form again
  b = b || {}; const show = {}; for (const [k] of keysFor(sections)) show[k] = b["show_" + k] === "1";
  const e = lines(b.extra, MAX_EXTRA, "Extra pages"), x = lines(b.exclude, MAX_EXCLUDE, "Left out of search");
  const value = { enabled: b.enabled === "1", all: b.all === "1", show, extra: e.list || [], exclude: x.list || [], pdf: b.pdf === "1" };
  const error = e.error || x.error; return error ? { error, value, raw: { extra: String(b.extra || ""), exclude: String(b.exclude || "") } } : { value };
};
const publicPart = (c, sections) => c.enabled ? { on: true, all: c.all, show: Object.fromEntries(keysFor(sections).map(([k]) => [k, !!c.show[k]])), sections: (sections || LEGACY.map(slug => ({ slug }))).map(x => x.slug), extra: c.extra.slice() } : null;   // goes into /site.json; "sections" tells the header script which first address parts are section list pages
const same = (list, url) => list.some(a => a.endsWith("*") ? url.startsWith(a.slice(0, -1)) : norm(a) === norm(url));   // exact page (a trailing / or index.html does not matter), or a prefix when the address ends in *
const norm = u => String(u).replace(/index\.html$/, "").replace(/(.)\/+$/, "$1");
module.exports = { KEYS, keysFor, DEFAULTS, MAX_EXTRA, MAX_EXCLUDE, addr, read, fromForm, publicPart, same, norm };
