/* Translation groups (0.22.0). A post or a page carries `lang` (a language code; none means the site's default language) and `tgroup`
   (ten hex characters shared by every translation of the same thing). From that this module answers: which translations does this item have,
   what hreflang tags go in its <head>, and what the sitemap should list. Only items that are live to visitors are linked: a draft or a scheduled
   post that is not due yet never appears as someone's alternate, and a page set to draft is not either. */
"use strict";
const fs = require("fs"), crypto = require("crypto");
const store = require("./store"), brand = require("./brand"), i18n = require("./i18n"), postindex = require("./postindex");

const GROUP_OK = /^[a-f0-9]{10}$/;
const newGroup = () => crypto.randomBytes(5).toString("hex");
const siteUrl = () => (process.env.SITE_URL || "http://localhost").replace(/\/+$/, "");
const esc = i18n.esc;

const pageDir = p => p.section === "root" ? "" : brand.sections().some(x => x.slug === p.section) ? p.section : /^[a-z0-9-]{1,40}$/.test(String(p.section)) ? p.section : "";
const pageUrl = p => "/" + (pageDir(p) ? pageDir(p) + "/" : "") + p.slug + "/";
const postUrl = p => "/blog/" + p.slug;

let ck = "", live = new Map(), byUrl = new Map();
const stat = () => { try { const s = fs.statSync(store.file("pages.json")); return s.mtimeMs + ":" + s.size; } catch { return "-"; } };
const index = () => {
  const posts = postindex.forDir(postindex.postsDir()), key = posts.liveFingerprint() + "|" + stat() + "|" + brand.sections().map(x => x.slug).join(",") + "|" + i18n.defaultLang();
  if (key === ck) return live;
  const m = new Map(), put = it => { if (!GROUP_OK.test(it.tgroup || "")) return; if (!m.has(it.tgroup)) m.set(it.tgroup, []); m.get(it.tgroup).push(it); };
  for (const r of posts.live()) put({ kind: "post", id: r.slug, tgroup: r.tgroup, lang: i18n.effectiveLang(r.lang), url: postUrl(r), title: r.title });
  for (const p of store.read("pages.json", [])) if (p && p.status === "published" && /^[a-z0-9-]+$/.test(String(p.slug))) put({ kind: "page", id: p.id, tgroup: p.tgroup, lang: i18n.effectiveLang(p.lang), url: pageUrl(p), title: p.title });
  const u = new Map(); for (const list of m.values()) for (const it of list) u.set(it.kind === "page" ? it.url : it.url.replace(/\/+$/, ""), it);
  ck = key; live = m; byUrl = u; return m;
};
/* the live item at a public address (a page "/about/" or a post "/blog/slug"), or null */
const itemAt = url => { index(); return byUrl.get(/^\/blog\//.test(url) ? String(url).replace(/\/+$/, "") : url) || null; };

/* everything in a group that visitors can see, one per language (the first found wins) */
const members = group => {
  const seen = new Set(), out = [];
  for (const it of (index().get(group) || [])) if (!seen.has(it.lang)) { seen.add(it.lang); out.push(it); }
  return out;
};
/* the other translations of an item (live only) */
const siblings = (kind, id, group) => members(group).filter(it => !(it.kind === kind && it.id === id));

/* every post and page of a group, drafts too (for the admin screens) */
const everyone = group => {
  if (!GROUP_OK.test(group || "")) return [];
  const out = [];
  for (const r of postindex.forDir(postindex.postsDir()).all()) if (r.tgroup === group) out.push({ kind: "post", id: r.slug, lang: i18n.effectiveLang(r.lang), title: r.title, state: postindex.stateOf(r) });
  for (const p of store.read("pages.json", [])) if (p && p.tgroup === group) out.push({ kind: "page", id: p.id, lang: i18n.effectiveLang(p.lang), title: p.title, state: p.status });
  return out;
};

/* <link rel="alternate" hreflang> tags for a live item: itself, its translations, and x-default (the default language's version, when there is one).
   Empty when the item has no translation, or when hreflang output is switched off in Admin > Languages. */
const hreflangTags = (item, base) => {                           // item: { kind, id, tgroup, lang, url, title }
  const cfg = i18n.config(); if (!cfg.hreflang || !GROUP_OK.test(item.tgroup || "")) return "";
  const self = { kind: item.kind, id: item.id, lang: i18n.effectiveLang(item.lang), url: item.url, title: item.title };
  const list = [self].concat(siblings(item.kind, item.id, item.tgroup).filter(x => x.lang !== self.lang)); if (list.length < 2) return "";
  const b = (base || siteUrl()).replace(/\/+$/, "");
  let html = list.map(x => `<link rel="alternate" hreflang="${esc(x.lang)}" href="${esc(b + x.url)}" data-vp-alt>`).join("");
  const d = list.find(x => x.lang === cfg.default); if (d) html += `<link rel="alternate" hreflang="x-default" href="${esc(b + d.url)}" data-vp-alt>`;
  return html;
};
/* the same data for the sitemap: { url, alternates: [{lang, url}] } for each live member of a group */
const sitemapAlternates = (item, base) => {
  const cfg = i18n.config(); if (!cfg.hreflang || !GROUP_OK.test(item.tgroup || "")) return [];
  const self = { lang: i18n.effectiveLang(item.lang), url: item.url }, list = [self].concat(siblings(item.kind, item.id, item.tgroup).filter(x => x.lang !== self.lang));
  if (list.length < 2) return [];
  const b = (base || siteUrl()).replace(/\/+$/, ""), out = list.map(x => ({ lang: x.lang, url: b + x.url })), d = list.find(x => x.lang === cfg.default);
  if (d) out.push({ lang: "x-default", url: b + d.url });
  return out;
};

/* the switcher in the public header reads this (site.json "languages"): the site's languages, which one is default, and each one's start page */
const switcherData = () => {
  const c = i18n.config(); if (c.list.length < 2 || !c.switcher) return null;
  return { default: c.default, list: c.list.map(l => ({ code: l.code, label: l.label, home: l.home, dir: i18n.dirOf(l.code) })) };
};

module.exports = { itemAt, GROUP_OK, newGroup, pageUrl, postUrl, pageDir, members, siblings, everyone, hreflangTags, sitemapAlternates, switcherData };
