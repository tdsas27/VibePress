/* VibePress admin: password + authenticator (TOTP) two-step login, several users with roles (users.js, roles.js). Listens on 127.0.0.1 only; Nginx proxies /admin/ to it. */
require("dotenv").config();
const express = require("express"), helmet = require("helmet"), cookieSession = require("cookie-session"),
  rateLimit = require("express-rate-limit"), crypto = require("crypto"),
  fs = require("fs"), path = require("path");

const PORT = process.env.PORT || 3100;
const SESSION_MS = 2 * 60 * 60 * 1000, PENDING_MS = 5 * 60 * 1000;
if ((process.env.SESSION_SECRET || "").length < 32) { console.error("Set SESSION_SECRET (32+ characters) in .env"); process.exit(1); }
const brand = require("./brand");                                                  // white-label site name, read live from brand.json
const SITE_URL = (process.env.SITE_URL || "http://localhost").replace(/\/+$/, "");
const { AsyncLocalStorage } = require("async_hooks"), als = new AsyncLocalStorage(), store = require("./store");
const seoCfg = () => Object.assign({ index: true, description: "", image: "/shared/img/og.jpg" }, store.read("seo.json", {}));
const ld = o => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, "\\u003c") + "</script>";   // structured data for search engines
const A = "/" + (process.env.ADMIN_PATH || "admin").replace(/^\/+|\/+$/g, "");   // admin address, set in .env
const fixUrl = u => (typeof u === "string" && A !== "/admin" && u.startsWith("/admin")) ? A + u.slice(6) : u;
const fixHtml = b => (typeof b === "string" && A !== "/admin") ? b.split('"/admin').join('"' + A) : b;

const ustore = require("./userstore"), roles = require("./roles");      // the people who may sign in (data/admin.json) and what each role may do
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const token = () => crypto.randomBytes(24).toString("hex");
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const csrf = req => (req.session.csrf = req.session.csrf || token());

const robotsTag = o => (o.index && seoCfg().index) ? "" : '<meta name="robots" content="noindex,nofollow">';
const seoTags = (title, o) => {                                       // canonical address and social sharing tags, added to every public page
  const ctx = als.getStore(); if (!o.index || !ctx) return "";
  const h = o.head || "", s = seoCfg(), url = SITE_URL + ctx.path, img = /^https?:/.test(s.image) ? s.image : SITE_URL + s.image;
  let t = h.includes('rel="canonical"') ? "" : `<link rel="canonical" href="${esc(url)}">`;   // a page can bring its own (paginated lists do)
  if (!h.includes('name="description"') && s.description) t += `<meta name="description" content="${esc(s.description)}">`;
  if (!h.includes('property="og:title"')) t += `<meta property="og:title" content="${esc(title)}">`;
  if (!h.includes('property="og:url"')) t += `<meta property="og:url" content="${esc(url)}">`;
  if (!h.includes('property="og:type"')) t += '<meta property="og:type" content="website">';
  if (!h.includes('property="og:image"')) t += `<meta property="og:image" content="${esc(img)}">`;
  return t + `<meta property="og:site_name" content="${esc(brand.name)}"><meta name="twitter:card" content="summary_large_image">`;
};
const adminnav = require("./adminnav");
/* links that open a new tab: add rel=noopener and say so for screen readers (visually hidden text) */
const newTabs = html => html.replace(/<a\b([^>]*\btarget="_blank"[^>]*)>([\s\S]*?)<\/a>/g, (m, a, t) => {
  if (/new (tab|window)/i.test(t) || /aria-label=/.test(a)) return m.replace(/^<a\b([^>]*)>/, (mm, x) => /\brel=/.test(x) ? mm : "<a" + x + ' rel="noopener">');
  return "<a" + (/\brel=/.test(a) ? a : a + ' rel="noopener"') + ">" + t + '<span class="vh"> (opens in a new tab)</span></a>'; });
let pluginTiles = () => [];                                         // set once plugins exist; the Comments plugin adds a tile that shows in the sidebar too
const shell = (ctx, body) => {                                      // admin pages: the grouped accordion on the left, the screen on the right (only for a signed-in person)
  const u = ctx && ctx.req && ctx.req.user; if (!u) return `<main id="main" tabindex="-1">${body}</main>`;
  const cur = ctx.path.slice(A.length).replace(/^$/, "/");
  return `<div class="adm-shell">${adminnav.sidebar({ role: u.role, path: cur.replace(/\/+$/, "") === "" ? "/" : cur, extra: pluginTiles(), esc })}<main id="main" tabindex="-1">${body}</main></div>`;
};
const i18n = require("./i18n");
const finishPage = (html, L, adm) => {                              // a language other than English: translate the finished page (admin: whole page plus the browser dictionary; public: below <body> only)
  if (L === "en" || !i18n.load(L)) return html;
  return adm ? i18n.finishAdmin(html, L) : i18n.translateHtml(html, L, { bodyOnly: true });
};
const page = (title, body, o = {}) => { const ctx = als.getStore(), adm = !!(ctx && (ctx.path === A || ctx.path.startsWith(A + "/")));
  const L = adm ? i18n.adminLang(ctx.req && ctx.req.user) : (o.lang && i18n.normalize(o.lang)) || "en";   // admin: the person's own language; public pages made here (blog): the language of the post
  const html = `<!DOCTYPE html><html lang="${esc(L)}" dir="${i18n.dirOf(L)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${robotsTag(o)}${o.head || ""}${seoTags(title, o)}<title>${esc(title)} | ${esc(brand.name)}</title><link rel="stylesheet" href="/shared/tds.css"><style>form{display:grid;gap:.9rem;max-width:24rem}label{display:grid;gap:.3rem;font-weight:600}input{font:inherit;padding:.65rem .8rem;border-radius:.8rem;border:2px solid var(--muted);background:var(--card);color:var(--ink)}button{font:inherit;font-weight:700;padding:.7rem 1.2rem;border:0;border-radius:2rem;background:var(--purple);color:var(--onaccent);cursor:pointer}.err{color:var(--red);font-weight:600}</style></head><body${adm ? " data-admin" : ""}><a class="tds-skip" href="#main">Skip to main content</a><div id="tds-header"></div>${newTabs(adm ? shell(ctx, body) : `<main id="main" tabindex="-1">${body}</main>`)}<div id="tds-footer"></div><script src="/shared/tds.js"></script></body></html>`;
  return finishPage(html, L, adm); };
const h1 = t => `<h1 class="bubble" style="font-size:clamp(2.2rem,8vw,3.5rem);margin:.5rem 0">${t}</h1>`;
const hidden = req => `<input type="hidden" name="_csrf" value="${csrf(req)}">`;

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use((req, res, next) => als.run({ path: req.path, req }, next));      // lets page() know the address being served
let fw = null;                                       // firewall: runs before everything else
app.use((req, res, next) => fw ? fw.guard(req, res, next) : next());
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", "https://challenges.cloudflare.com"], frameSrc: ["https://challenges.cloudflare.com"], styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
  fontSrc: ["https://fonts.gstatic.com"], imgSrc: ["'self'", "data:", "https:"], formAction: ["'self'"], frameAncestors: ["'none'"] } } }));
app.use(cookieSession({ name: "tds_admin", keys: [process.env.SESSION_SECRET], maxAge: SESSION_MS, httpOnly: true,
  sameSite: "strict", secure: process.env.NODE_ENV === "production", path: A }));
app.use((req, res, next) => {                        // makes every internal /admin link and redirect use the obscure address
  if (A !== "/admin") { const send = res.send.bind(res), red = res.redirect.bind(res);
    res.send = b => send(fixHtml(b)); res.redirect = (a, b) => typeof a === "number" ? red(a, fixUrl(b)) : red(fixUrl(a)); }
  next();
});
const formParser = express.urlencoded({ extended: false, limit: "300kb" });
app.use(formParser);

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: "Too many attempts. Wait 15 minutes.",
  handler: (req, res, next, options) => { audit.blocked(req); res.status(options.statusCode).send(options.message); } });   // a blocked address is written to the audit log (once per 15 minutes per address)
const verifyCsrf = (req, res, next) => safeEq((req.body && req.body._csrf) || "", csrf(req)) ? next()
  : res.status(403).send(page("Blocked", '<p class="err">Form expired. Go back and reload the page.</p>'));
const audit = require("./audit")({ page, h1, esc, hidden, verifyCsrf, A, version: (() => { try { return fs.readFileSync(path.join(__dirname, "..", "VERSION"), "utf8").trim(); } catch { return ""; } })(),
  userOf: req => (req.user && req.user.username) || (req.session && req.session.u) || "admin",
  isAuthed: req => !!ustore.sessionUser(req.session, SESSION_MS) });   // Admin > Audit log: sign-ins and every change, in an append-only file
const users = require("./users")({ page, h1, esc, hidden, verifyCsrf, limiter, token, safeEq, A, SESSION_MS, PENDING_MS, audit, siteName: () => brand.name, postCount: id => blog.countBy(id),
  loginUrl: () => SITE_URL + A + "/login" });   // sign-in, first-time setup, Admin > Users, Admin > My account
const requireAuth = users.requireAuth;

const r = express.Router();
r.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });

users.mountAuth(r);                                  // /login, /verify, /enroll, /logout

const alertLines = () => notify.banners().map(l => `<p class="err" role="status">&#9888; ${esc(l.text)} <a href="/admin/email/#alerts">Alerts</a></p>`).join("");   // 0.27.0: problems found by the health checks and sign-in alerts, shown even when no email is set up
r.get("/", requireAuth, (req, res) => {
  const notes = {}; if (maint.isOn()) notes["/admin/maintenance/"] = "ON: site closed"; const wait = plugins.dashboard().waiting; if (wait) notes["/admin/plugins/"] = wait + " waiting for approval"; notes["/admin/offsite/"] = offsite.summary(); notes["/admin/email/"] = mailer.summary() + (notify.banners().length ? "; " + notify.banners().length + " alert" + (notify.banners().length === 1 ? "" : "s") : ""); notes["/admin/themes/"] = themes.summary();
  const tiles = adminnav.tiles({ role: req.user.role, extra: pluginTiles(), notes, esc });   // the same groups as the sidebar, each under its own heading
  res.send(page("Dashboard", `${h1("Dashboard")}${req.user.role === "admin" ? updater.banner() + alertLines() : ""}${maint.isOn() && req.user.role === "admin" ? '<p class="err">🚧 Maintenance mode is ON: visitors see your closed-site message. <a href="/admin/maintenance/">Manage</a></p>' : ""}<p style="color:var(--muted)">Signed in as ${esc(req.user.name)} (${esc(roles.ROLE_NAMES[req.user.role])}). Pick a section to manage.</p>${tiles}<form method="post" action="/admin/logout" style="margin-top:2rem">${hidden(req)}<button>Sign out</button></form>`));
});

const homepage = require("./homepage")({ page, h1, esc, hidden, verifyCsrf, changed: async () => { search.rebuild(true).catch(() => {}); jsonapi.soon(); } });   // Admin > Home page: the default home page, or an uploaded HTML page or zip
r.use("/home/p", homepage.lockedPreview);                                          // the locked preview: an unguessable 15-minute address, because the browser does not send the sign-in cookie for the previewed page's own files
r.use(audit.capture);                                                        // from here on, every change made by a signed-in admin is written to the audit log
r.use(users.gate);                                                          // EVERY address below needs a signed-in person whose role may open it (roles.js; default deny)
r.use("/users", requireAuth, users.admin);
r.use("/account", requireAuth, users.account);
r.use("/audit", requireAuth, audit.admin);
const maint = require("./maintenance")({ page, h1, esc, hidden, verifyCsrf, A });      // maintenance mode: closes the public pages, keeps the admin open
app.use(maint.guard);
r.use("/maintenance", requireAuth, maint.admin);
const trash = require("./trash")({ page, h1, esc, hidden, verifyCsrf });   // 0.26.0: deleted posts, pages and pictures wait here (Admin > Trash)
r.use("/trash", requireAuth, trash.admin);
const blog = require("./blog")({ page, h1, esc, hidden, verifyCsrf, trash, ld, nameOf: ustore.nameOf, onPostChange: ev => plugins.postChanged(ev), postEntries: slug => plugins.postEntries(slug) });   // plugins (below) is only used when a request arrives
r.use("/blog", requireAuth, blog.admin);
const links = require("./links")({ page, h1, esc, hidden, verifyCsrf });
const feedback = require("./feedback")({ page, h1, esc, hidden, verifyCsrf });
r.use("/links", requireAuth, links.admin);
r.use("/feedback", requireAuth, feedback.admin);
app.use("/blog", blog.pub);
app.use("/links", links.pub);
app.use("/go", links.go);
app.use("/feedback", feedback.pub);
const apps = require("./apps")({ page, h1, esc, hidden, verifyCsrf, ld, SITE_URL });
r.use("/apps", requireAuth, apps.admin);
app.use("/apps", apps.pub);
app.use("/get", apps.get);
const images = require("./images")({ page, h1, esc, hidden, verifyCsrf, trash });
r.use("/images", requireAuth, images.admin);
fw = require("./firewall")({ page, h1, esc, hidden, verifyCsrf });
r.use("/firewall", requireAuth, fw.admin);
fw.start();
const traffic = require("./traffic")({ page, h1, esc, A, SITE_URL, country: fw.country });
r.use("/traffic", requireAuth, traffic.admin);
const redirects = require("./redirects")({ page, h1, esc, hidden, verifyCsrf, A, SITE_URL, missing: traffic.missing });   // 301/302 rules + the 404 log; Nginx answers them
r.use("/redirects", requireAuth, redirects.admin);
const social = require("./social")({ page, h1, esc, hidden, verifyCsrf, SITE_URL });
r.use("/social", requireAuth, social.admin);
const bk = require("./backup")({ page, h1, esc, hidden, verifyCsrf });
r.use("/backup", requireAuth, bk.admin);
bk.start();
const offsite = require("./offsite")({ page, h1, esc, hidden, verifyCsrf, backup: bk, audit });      // Admin > Off-site backups: after the daily backup, an optionally encrypted copy goes to SFTP or an S3-compatible bucket
r.use("/offsite", requireAuth, offsite.admin);
offsite.start();
const mailer = require("./mailer"), notify = require("./notify");
notify.setLog((action, detail, extra) => audit.system(action, detail, extra));                           // 0.27.0: owner alerts leave a line in the audit log
audit.setSigninHook(e => require("./signinalerts").onSignin(e));                                           // sign-in alerts hear every sign-in event from audit.signin()
const watch = require("./watch")({ SITE_URL, backups: () => bk.list(), offsite: () => offsite.status(), pendingUpdate: () => updater.pending(),   // health alerts (updater is defined further down; it is only asked later)
  linkBroken: () => { const r = store.read("linkcheck-results.json", null); return r && r.counts ? r.counts.broken : 0; } });
const email = require("./email")({ page, h1, esc, hidden, verifyCsrf, SITE_URL, siteName: () => brand.name, watch });   // Admin > Email: the outgoing mail server (SMTP), a test message and a short log
r.use("/email", requireAuth, email.admin);
const pages = require("./pages")({ page, h1, esc, hidden, verifyCsrf, trash, imagesApi: images, changed: () => jsonapi.soon() });   // jsonapi is defined further down; it is only used when a page is saved
r.use("/pages", requireAuth, pages.admin);
const blocks = require("./blocks")({ page, h1, esc, hidden, verifyCsrf, changed: async ev => {   // Admin > Blocks: a saved, restored or deleted block reaches every page that uses it
  await pages.rebuildUsing(ev.names); search.rebuild(true).catch(() => {}); jsonapi.soon(); } });   // search and jsonapi are defined further down; they are only used when a block is saved
r.use("/blocks", requireAuth, blocks.admin);
if (images.setHooks) images.setHooks({ rebuildPages: pages.rebuildAll });   // after "Update sizes for existing pictures" the published pages get their srcset
const content = require("./content")({ page, h1, esc, hidden, verifyCsrf, importers: { blog: blog.importer, links: links.importer, apps: apps.importer, pages: pages.importer, images: images.importer } });   // add-only content bundles: Admin > Content
r.use("/content", requireAuth, content.admin);
const exporter = require("./exporter")({ page, h1, esc, hidden, verifyCsrf });       // Admin > Import / Export: the whole site as Markdown + JSON
const wpimport = require("./wpimport")({ page, h1, esc, hidden, verifyCsrf, SITE_URL, redirects, importers: { blog: blog.importer, pages: pages.importer, images: images.importer }, exportRouter: exporter.admin });   // WordPress import: dry run first, then background jobs
r.use("/import", requireAuth, wpimport.admin);
const menu = require("./menu")({ page, h1, esc, hidden, verifyCsrf });
r.use("/menu", requireAuth, menu.admin);
const theme = require("./theme")({ page, h1, esc, hidden, verifyCsrf });
r.use("/theme", requireAuth, theme.admin);
const themes = require("./themes")({ page, h1, esc, hidden, verifyCsrf, sample: file => content.core.ingest(file),   // Admin > Themes: theme packages (.vptheme), a review screen, switch and remove; sample content goes to the Content inbox
  context: () => ({ sections: Object.fromEntries(Object.entries(pages.importer.sections).map(([k, v]) => [k, v.name])), categories: require("./categories").list().map(c => c.slug) }) });
r.use("/themes", requireAuth, themes.admin);
const plugins = require("./plugins")({ page, h1, esc, hidden, verifyCsrf, getPost: slug => blog.postInfo(slug), siteInfo: () => ({ name: brand.name, url: SITE_URL }),
  listPages: () => store.read("pages.json", []).filter(p => p.status === "published").map(p => ({ title: p.title, url: "/" + (p.section === "root" ? "" : p.section + "/") + p.slug + "/" })) });
r.use("/plugins", requireAuth, plugins.admin);
pluginTiles = () => plugins.dashboard().tiles.map(t => [t.icon, t.label, "var(--blue)", `/admin/plugins/entries?id=${encodeURIComponent(t.id)}&amp;c=${encodeURIComponent(t.collection)}&amp;s=pending`, t.waiting ? t.waiting + " waiting" : "Open"]);   // tiles that plugins asked for (the Comments plugin shows how many comments wait)
app.use("/x-api", plugins.pub);
const linkcheck = require("./linkcheck")({ page, h1, esc, hidden, verifyCsrf, SITE_URL });
const site = require("./site")({ page, h1, esc, hidden, verifyCsrf, pagesApi: pages, SITE_URL, linkcheck });
const search = require("./search")({ page, h1, esc, hidden, verifyCsrf, SITE_URL, publish: () => site.publishFooter() });   // site search: Admin > Search, /search-index.json and /search/
r.use("/search", requireAuth, search.admin);
const jsonapi = require("./jsonapi")({ page, h1, esc, hidden, verifyCsrf, SITE_URL });   // public read-only JSON API: Admin > API, files in site/api/v1/
r.use("/api", requireAuth, jsonapi.admin);
const updater = require("./updater")({ page, h1, esc, hidden, verifyCsrf, maintenanceOn: () => maint.isOn(), audit });
r.use("/updates", requireAuth, updater.admin);
const sections = require("./sections")({ page, h1, esc, hidden, verifyCsrf, changed: async () => { site.publishFooter(); site.writeSeo(); search.rebuild(true).catch(() => {}); jsonapi.soon(); } });   // a new, renamed, moved or deleted section reaches the sitemap, site.json and search at once
r.use("/sections", requireAuth, sections.admin);
const languages = require("./languages")({ page, h1, esc, hidden, verifyCsrf,   // Admin > Languages: site languages, the switcher, hreflang, language files for the admin
  changed: async () => { await require("./brandfile").render(); site.publishFooter(); site.writeSeo(); search.rebuild(true).catch(() => {}); jsonapi.soon(); await pages.rebuildAll(); },   // the header script gets its words, the sitemap its links, pages their hreflang tags
  stamp: code => blog.stampLang(code) + pages.stampLang(code),
  counts: () => { const o = {}, pi = require("./postindex"), L = require("./i18n"); for (const p of pi.forDir(pi.postsDir()).all()) { const c = L.effectiveLang(p.lang); o[c] = (o[c] || 0) + 1; } for (const p of store.read("pages.json", [])) { const c = L.effectiveLang(p.lang); o[c] = (o[c] || 0) + 1; } return o; } });
r.use("/languages", requireAuth, languages.admin);
const categories = require("./categories")({ page, h1, esc, hidden, verifyCsrf, counts: slug => require("./postindex").forDir(require("./postindex").postsDir()).cat(slug).length, changed: async () => { site.writeSeo(); search.rebuild(true).catch(() => {}); jsonapi.soon(); } });   // blog categories: Admin > Categories
r.use("/categories", requireAuth, categories.admin);
const layout = require("./layout")({ page, h1, esc, hidden, verifyCsrf, onExtras: () => pages.rebuildAll() });
r.use("/layout", requireAuth, layout.admin);
r.use("/home", requireAuth, homepage.admin);
const settings = require("./settings")({ page, h1, esc, hidden, verifyCsrf, A, SITE_URL });
r.use("/settings", requireAuth, settings.admin);
const changelog = require("./changelog")({ page, h1, esc, hidden, verifyCsrf });
r.use("/changelog", requireAuth, changelog.admin);
r.use("/site", requireAuth, site.admin);
site.start();
watch.start();
linkcheck.start();
search.start();
jsonapi.start();
trash.start(); require("./autosave").start(); audit.start(); users.start(); maint.start(); updater.start();
redirects.start();
wpimport.start();
app.use(A, r);
app.use((req, res) => res.status(404).send(page("Not found", "<p>Not found.</p>")));
app.listen(PORT, "127.0.0.1", () => console.log("vibepress listening on 127.0.0.1:" + PORT + " (admin at " + A + "/)"));
