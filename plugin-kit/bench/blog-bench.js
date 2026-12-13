// Blog speed check with generated posts.   node plugin-kit/bench/blog-bench.js [posts=1000] [--root /path/to/another/vibepress]
// Builds a scratch site with N generated posts (about 90% published, 25 tags, 300-600 words each), runs the real blog, sitemap and
// search code on a local port, and prints timings in milliseconds (first request, median and 95th percentile of repeated ones).
// Nothing outside a temp folder is touched. --root lets you run the same script against an older release for a before/after comparison.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const args = process.argv.slice(2), N = parseInt(args.find(a => /^\d+$/.test(a)), 10) || 1000, ri = args.indexOf("--root");
const ROOT = ri >= 0 ? path.resolve(args[ri + 1]) : path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-bench-"));
Object.assign(process.env, { VP_DATA_DIR: tmp + "/data", SITE_DIR: tmp + "/site", VP_POSTS_DIR: tmp + "/posts", SITE_URL: "https://example.org", SESSION_SECRET: "x".repeat(40), BRAND_FILE: tmp + "/brand.json", VP_ROOT: ROOT, TEMPLATES_DIR: path.join(ROOT, "templates"), UPLOAD_DIR: tmp + "/uploads" });
for (const d of ["data", "site", "posts"]) fs.mkdirSync(tmp + "/" + d, { recursive: true });
fs.copyFileSync(path.join(ROOT, "config", "brand.example.json"), tmp + "/brand.json");
const express = require(path.join(APP, "node_modules", "express")), esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const WORDS = "garden soil seed water light shade compost harvest tomato basil pepper mulch prune season frost bloom root leaf stem bed row path tool shed rain wind sun yield plan sow plant grow pick store cook share".split(" ");
let seed = 42; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, pick = a => a[Math.floor(rnd() * a.length)];
const sentence = () => Array.from({ length: 8 + Math.floor(rnd() * 10) }, () => pick(WORDS)).join(" ") + ".";
const TAGS = Array.from({ length: 25 }, (_, i) => "Tag " + (i + 1));
for (let i = 0; i < N; i++) {
  const slug = "generated-post-" + String(i).padStart(5, "0"), paras = Array.from({ length: 6 + Math.floor(rnd() * 8) }, () => Array.from({ length: 3 + Math.floor(rnd() * 3) }, sentence).join(" "));
  const body = "## " + sentence() + "\n\n" + paras.join("\n\n") + "\n\n- " + sentence() + "\n- " + sentence() + "\n\n[a link](https://example.org/x)\n" + (i % 7 === 0 ? "\n![pic](/uploads/0123456789abcdef.jpg)\n" : "");
  const when = new Date(Date.UTC(2020, 0, 1) + i * 36e5 * 5).toISOString(), published = i % 10 !== 9;
  fs.writeFileSync(`${tmp}/posts/${slug}.json`, JSON.stringify({ title: "Generated post " + i + ": " + sentence().slice(0, 40), slug, status: published ? "published" : "draft", body, tags: Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(TAGS)), published: published ? when : null, updated: when }));
}
const page = (t, b, o) => `<html><head>${(o && o.head) || ""}</head><body>${b}</body></html>`;
const blog = require(path.join(APP, "blog.js"))({ page, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), ld: () => "" });
const site = require(path.join(APP, "site.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), pagesApi: { ensure: async () => "created", rebuildAll: async () => {} }, SITE_URL: "https://example.org" });
const store = require(path.join(APP, "store.js")), cfgmod = require(path.join(APP, "searchconfig.js"));
const search = require(path.join(APP, "search.js"))({ page, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), SITE_URL: "https://example.org", publish: () => {} });
const app = express(); app.use(express.urlencoded({ extended: false })); app.use("/blog", blog.pub); app.use("/admin/site", site.admin);
const server = app.listen(0, "127.0.0.1");
const get = p => new Promise((res, rej) => http.get({ port: server.address().port, path: p, agent: false }, r => { let n = 0; r.on("data", d => n += d.length); r.on("end", () => res(n)); }).on("error", rej));
const post = p => new Promise((res, rej) => { const q = http.request({ port: server.address().port, path: p, method: "POST", agent: false, headers: { "content-length": 0 } }, r => { r.resume(); r.on("end", res); }); q.on("error", rej); q.end(); });
const ms = async fn => { const t = process.hrtime.bigint(); await fn(); return Number(process.hrtime.bigint() - t) / 1e6; };
const stat = a => { const s = [...a].sort((x, y) => x - y); return { median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.ceil(s.length * .95) - 1)] }; };
const f = n => n.toFixed(n < 10 ? 2 : 1).padStart(8);
const rows = [];
async function timeIt(name, fn, reps = 30) { const first = await ms(fn), t = []; for (let i = 0; i < reps; i++) t.push(await ms(fn)); const s = stat(t); rows.push([name, first, s.median, s.p95]); }
(async () => {
  await new Promise(r => server.on("listening", r));
  console.log(`Node ${process.version}, ${N} generated posts, release at ${ROOT}\n`);
  await timeIt("blog list /blog/", () => get("/blog/"));
  await timeIt("blog list page 2 (?page=2)", () => get("/blog/?page=2"));
  await timeIt("tag page /blog/tag/tag-7", () => get("/blog/tag/tag-7"));
  await timeIt("recent.json", () => get("/blog/recent.json"));
  await timeIt("recent.json?tags=tag-7", () => get("/blog/recent.json?tags=tag-7"));
  await timeIt("rss.xml (20 items)", () => get("/blog/rss.xml"));
  await timeIt("one post page", () => get("/blog/generated-post-00500"));
  await timeIt("sitemap rebuild (POST seo-regen)", () => post("/admin/site/seo-regen"), 10);
  const edit = () => { const f1 = tmp + "/posts/generated-post-00001.json", r = JSON.parse(fs.readFileSync(f1, "utf8")); r.title = "Edited " + Date.now(); fs.writeFileSync(f1, JSON.stringify(r)); const t = new Date(Date.now() + 1000 * Math.random() * 1e4 + 1000); fs.utimesSync(f1, t, t); };
  await timeIt("blog list right after editing one post", async () => { edit(); await get("/blog/"); }, 10);
  store.write("search.json", cfgmod.fromForm({ enabled: "1", pdf: "0" }).value);
  const sFirst = await ms(() => search.rebuild(true)); rows.push(["search index: forced full build", sFirst, NaN, NaN]);
  const t2 = []; for (let i = 0; i < 5; i++) { edit(); t2.push(await ms(() => search.rebuild())); } rows.push(["search index: rebuild after editing one post", t2[0], stat(t2).median, stat(t2).p95]);
  const t3 = []; for (let i = 0; i < 10; i++) t3.push(await ms(() => search.rebuild())); rows.push(["search check with nothing changed", t3[0], stat(t3).median, stat(t3).p95]);
  const pi = (() => { try { return require(path.join(APP, "postindex.js")).forDir(process.env.VP_POSTS_DIR).stats; } catch { return null; } })();
  console.log("request".padEnd(48) + "   first(ms)  median(ms)     p95(ms)");
  for (const [n, a, b, c] of rows) console.log(n.padEnd(48) + f(a) + "  " + (isNaN(b) ? "       -" : f(b)) + "  " + (isNaN(c) ? "       -" : f(c)));
  if (pi) console.log("\nindex counters: " + JSON.stringify(pi));
  console.log("memory (rss): " + Math.round(process.memoryUsage().rss / 1048576) + " MB");
  server.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
