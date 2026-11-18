// Admin > Changelog: shows CHANGELOG.md safely, and the real shipped file is well formed.   node plugin-kit/tests/changelog.unit.js
const fs = require("fs"), path = require("path");
const { load, makeCounter } = require("./harness");
const VER = fs.readFileSync(path.join(__dirname, "..", "..", "VERSION"), "utf8").trim(), APP = path.join(__dirname, "..", "..", "app"), ROOT = path.join(APP, ".."), T = makeCounter(), ok = T.ok, H = load();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const mod = require(path.join(APP, "changelog.js"))({ page: (t, b) => b, h1: t => t, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() });
(async () => {
  const dir = path.join(H.tmp, "vp"); fs.mkdirSync(dir); process.env.VIBEPRESS_DIR = dir;
  console.log("\n-- the installed copy is preferred, and shown safely --");
  fs.writeFileSync(path.join(dir, "CHANGELOG.md"), "# Changes\n\n## 9.9.9\n* Added **a thing** with `code`\n* <script>alert(1)</script> text\n* [bad](javascript:alert(2))\n* [good](https://example.com)\n* <img src=x onerror=alert(3)>\n");
  let r = await H.call(mod.admin, "GET", "/");
  ok("the installed CHANGELOG.md is rendered (headings, lists, bold, code)", /<h2>9\.9\.9<\/h2>/.test(r.body) && /<strong>a thing<\/strong>/.test(r.body) && /<code>code<\/code>/.test(r.body));
  ok("script tags, event handlers and javascript: links are removed", !/<script|onerror|javascript:/i.test(r.body.replace(/<style>[\s\S]*<\/style>/, "")), r.body.slice(0, 400));
  ok("normal https links stay, opening safely in a new tab", /<a href="https:\/\/example\.com" rel="noopener" target="_blank">good<\/a>/.test(r.body));
  ok("the running version is shown", r.body.includes("version <strong>" + VER + "</strong>"));
  console.log("\n-- fallbacks --");
  fs.rmSync(path.join(dir, "CHANGELOG.md")); r = await H.call(mod.admin, "GET", "/");
  ok("with no installed copy it falls back to the file in the release folder", r.body.includes("<h2>" + VER + "</h2>"));
  console.log("\n-- the shipped CHANGELOG.md --");
  const md = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8"), ver = fs.readFileSync(path.join(ROOT, "VERSION"), "utf8").trim();
  const heads = [...md.matchAll(/^## (\d+\.\d+\.\d+)$/gm)].map(m => m[1]), cmp = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  ok("the newest entry is the current version (every release must add an entry)", heads[0] === ver, heads[0] + " vs " + ver);
  ok("entries run newest first with no duplicates", heads.every((h, i) => i === 0 || cmp(heads[i - 1], h) > 0), heads.join(", "));
  ok("every entry has at least one bullet", md.split(/^## /m).slice(1).every(s => /^\* /m.test(s)));
  ok("the version is the same in VERSION, package.json and manifest.js", JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8")).version === ver && fs.readFileSync(path.join(APP, "plugins", "manifest.js"), "utf8").includes(`const PLATFORM = "${ver}"`) && fs.readFileSync(path.join(APP, "plugins", "index.js"), "utf8").includes(`vibepress-${ver}`));
  ok("install.sh and update.sh both copy CHANGELOG.md to the server", ["install.sh", "update.sh"].every(f => /cp "\$SRC\/CHANGELOG\.md" "\$DIR\/CHANGELOG\.md"/.test(fs.readFileSync(path.join(ROOT, f), "utf8"))));
  const code = T.done(); H.cleanup(); process.exit(code);
})().catch(e => { console.log("CRASH " + e.stack); process.exit(1); });
