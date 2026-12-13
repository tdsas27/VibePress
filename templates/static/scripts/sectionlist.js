/* The list of sections: Games, 3D Things and Tools by default, plus any the owner adds in Admin > Sections.
   brand.json "sections" can be in one of two shapes:
     - the old shape, an object keyed by the three names ({ "games": { "title": ... }, ... }). It still works exactly as before: the three
       sections exist, with these settings laid over the defaults. Nothing is rewritten when VibePress is updated.
     - the list shape, an array ([{ "slug": "games", "title": ..., "intro": ..., "image": ..., "layout": ..., "tags": [...], "home": true }, ...]).
       The array IS the list: a section that is not in it does not exist (its folder is never touched).
   The slug is the folder name inside the site (site/<slug>/ and the address /<slug>/), so Games stays /games/.
   This file has no dependencies and an identical copy lives in templates/static/scripts/ (build-index.js uses it); a test keeps them the same. */
const DEFAULTS = [
  { slug: "games", title: "Games", intro: "Play in your browser. No install needed.", image: "/shared/img/games.webp", tags: ["games", "game"] },
  { slug: "other", title: "3D Things", intro: "Parametric designs you can tweak and export for printing.", image: "/shared/img/3d.webp", tags: ["3d", "3d-things", "3d-printing", "printing"] },
  { slug: "tools", title: "Tools", intro: "Small utilities that do one job well.", image: "/shared/img/tools.webp", tags: ["tools", "tool"] }];
const LAYOUTS = ["grid", "large", "compact", "list"], MAX = 30, FALLBACK_IMAGE = "/shared/img/logo.webp";
// names a section may not take: top-level addresses the site already uses (pages, plugins, files, the admin) and the keys the search settings use
const RESERVED = ["shared", "support", "apps", "blog", "links", "go", "feedback", "get", "uploads", "downloads", "scripts", "signpost", "admin", "backup", "search",
  "index", "x", "home", "items", "rest", "root", "node-modules", "privacy", "cookies", "security"];
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, IMG = /^(\/(?!\/)[\w\-./%]*|https:\/\/[^\s"'<>\\()`]+)$/;
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const pretty = s => String(s).replace(/-+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const slugify = s => String(s == null ? "" : s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
const byDefault = slug => DEFAULTS.find(d => d.slug === slug) || null;
const slugOk = (slug, extraReserved) => typeof slug === "string" && SLUG.test(slug) && !RESERVED.includes(slug) && !(extraReserved || []).includes(slug);
const tagsOf = (v, fallback) => Array.isArray(v) ? v.map(t => clean(t, 40)).filter(Boolean).slice(0, 10) : fallback;

// one section from whatever was stored: every field checked, missing ones filled from the default for that name
const one = (r, slug, home) => {
  const d = byDefault(slug), s = r && typeof r === "object" ? r : {};
  return { slug, title: clean(s.title, 40) || (d ? d.title : pretty(slug)), intro: s.intro === undefined ? (d ? d.intro : "") : clean(s.intro, 160),
    image: typeof s.image === "string" && IMG.test(s.image) ? s.image : (d ? d.image : FALLBACK_IMAGE), layout: LAYOUTS.includes(s.layout) ? s.layout : "",
    tags: tagsOf(s.tags, d ? d.tags.slice() : [slug]), home };
};
// list(brand.sections) -> [{ slug, title, intro, image, layout, tags, home }], always safe to use
const list = raw => {
  if (Array.isArray(raw)) {
    const seen = new Set(), out = [];
    for (const r of raw) {
      if (!r || typeof r !== "object") continue;
      const slug = String(r.slug || "").toLowerCase();
      if (!slugOk(slug) || seen.has(slug)) continue;
      seen.add(slug); out.push(one(r, slug, r.home !== false));       // in the list shape a section shows a home card unless it says "home": false
      if (out.length >= MAX) break;
    }
    return out;
  }
  const obj = raw && typeof raw === "object" ? raw : {};
  return DEFAULTS.map(d => one(obj[d.slug], d.slug, undefined));       // old shape: the three names only, as before; "home" is left as it is (undefined)
};
const isList = raw => Array.isArray(raw);
const toStored = s => { const o = { slug: s.slug, title: s.title, intro: s.intro, image: s.image }; if (s.layout) o.layout = s.layout; o.tags = (s.tags || []).slice(); o.home = s.home !== false; return o; };
const hrefOf = s => "/" + (s.slug || s) + "/";

/* Home page cards. A card belongs to a section when its href is /<slug>/. */
const cardFor = s => ({ title: s.title, text: s.intro, href: hrefOf(s), image: s.image });
const isSectionCard = (c, secs) => !!c && secs.some(s => hrefOf(s) === c.href);
// puts a card for s into cards (a copy is returned) unless there is one: after the last section card, else before the Apps or Blog card, else at the end
const addCard = (cards, s, secs) => {
  const out = (Array.isArray(cards) ? cards : []).slice();
  if (out.some(c => c && c.href === hrefOf(s))) return out;
  let at = -1; out.forEach((c, i) => { if (isSectionCard(c, secs)) at = i; });
  if (at < 0) { const j = out.findIndex(c => c && (c.href === "/apps/" || c.href === "/blog/")); at = j >= 0 ? j - 1 : out.length - 1; }
  out.splice(at + 1, 0, cardFor(s)); return out;
};
// the cards of sections keep the places they had, but follow the order of the list
const refill = (cards, secs) => {
  const out = (Array.isArray(cards) ? cards : []).slice(), slots = [];
  out.forEach((c, i) => { if (isSectionCard(c, secs)) slots.push(i); });
  const ordered = []; for (const s of secs) { const c = out.find(x => x && x.href === hrefOf(s)); if (c && !ordered.includes(c)) ordered.push(c); }
  if (ordered.length !== slots.length) return out;                      // two cards for one section: leave the home page as it is
  slots.forEach((p, i) => { out[p] = ordered[i]; }); return out;
};

module.exports = { DEFAULTS, LAYOUTS, RESERVED, MAX, FALLBACK_IMAGE, SLUG, clean, slugify, pretty, slugOk, list, isList, toStored, hrefOf, cardFor, isSectionCard, addCard, refill };
