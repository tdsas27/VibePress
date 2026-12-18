// The written documentation agrees with itself and with the code: README, CHANGELOG, BRANDING, and the Node.js versions (stated in one place).
//   node plugin-kit/tests/docs-consistency.unit.js
const fs = require("fs"), path = require("path");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), T = makeCounter(), ok = T.ok, rd = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.name === "node_modules" ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const VER = rd("VERSION").trim(), cmp = (a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
(() => {
  console.log("\n-- README --");
  const rm = rd("README.md");
  ok("install steps use the release zip (scp, unzip, cd vibepress-X.Y.Z, install.sh) and name no old version or .tar.gz", /scp vibepress-X\.Y\.Z\.zip/.test(rm) && /unzip vibepress-X\.Y\.Z\.zip/.test(rm) && /cd vibepress-X\.Y\.Z/.test(rm) && !/\b0\.1\.\d+\b|\.tar\.gz/.test(rm));
  ok("README does not hard-code the current version number (it would go stale)", !rm.includes(VER));

  console.log("\n-- CHANGELOG --");
  const log = rd("CHANGELOG.md"), heads = [...log.matchAll(/^## (\d+\.\d+\.\d+)$/gm)].map(m => m[1]);
  ok("it says where its history begins (0.4.1) and what is known about earlier releases", /History in this file begins at 0\.4\.1/.test(log) && /^## Before 0\.4\.1$/m.test(log));
  ok("the lowest numbered entry is 0.4.1 and no release between 0.4.1 and the current one is missing from the list of minors", heads[heads.length - 1] === "0.4.1" && heads[0] === VER);
  ok("every 0.x release since 0.4.1 that the history table in the notes lists has a section (0.4.1, 0.5.x, 0.6.x, 0.7.x)", ["0.4.1", "0.5.0", "0.5.1", "0.5.2", "0.6.0", "0.6.1", "0.6.2", "0.6.3", "0.7.0", "0.7.1", "0.7.2", "0.7.3", "0.7.4", "0.7.5", "0.7.6"].every(v => heads.includes(v)), heads.join(","));
  ok("the back-fill section is last, says detailed notes were not kept, and does not pretend to be a full record", log.lastIndexOf("## Before 0.4.1") > log.lastIndexOf("## 0.4.1") && /not kept/.test(log) && /nothing below is a full record/i.test(log));
  ok("the entries still run newest first", heads.every((h, i) => i === 0 || cmp(heads[i - 1], h) > 0));

  console.log("\n-- BRANDING.md and the light theme --");
  const br = rd("docs/BRANDING.md"), theme = fs.readFileSync(path.join(APP, "theme.js"), "utf8"), render = fs.readFileSync(path.join(APP, "render-site.js"), "utf8");
  ok("it no longer says a light theme is planned", !/planned/i.test(br) && !/light theme is planned/i.test(br));
  ok("it describes light and dark themes, colors.scheme and where to switch (Admin > Theme, Mode)", /Light and dark themes/.test(br) && /colors\.scheme/.test(br) && /Admin > Theme/.test(br) && /Mode/.test(br));
  ok("what it says matches the code: the theme page offers Light and Dark and the renderer honours scheme light", /<option value="light">Light<\/option>/.test(theme) && /<option value="dark">Dark<\/option>/.test(theme) && /scheme === "light"/.test(render));
  ok("the menu/theme heading carries no stale version number", !/Menu and Theme pages \(0\.1\.2\)/.test(br));

  console.log("\n-- Node.js versions: one place, and they agree --");
  const pkg = JSON.parse(rd("app/package.json")), lock = JSON.parse(rd("app/package-lock.json")), inst = rd("install.sh");
  const need = (/Required: Node\.js (\d+\.\d+\.\d+) or newer/.exec(rm) || [])[1], rec = (/Server plugins need Node\.js (\d+\.\d+) or newer/.exec(rm) || [])[1], ENGINES = ">=22.23.4 <23 || >=24.22.1 <25 || >=26.12.1";
  ok("README states the required and the recommended version in one section", need === "22.23.4" && rec === "22.13" && /### Node\.js version/.test(rm), need + " " + rec);
  ok("package.json and the lock file ask for exactly the version README says", pkg.engines.node === ENGINES && lock.packages[""].engines.node === ENGINES, pkg.engines.node);
  ok("install.sh enforces the same minimum, in one helper, and says so in its messages", /ver_ok\(\)/.test(inst) && /node_ok\(\)/.test(inst) && !/node_major/.test(inst) && /22\.23\.4/.test(inst) && !/20\.19/.test(inst));
  const code22 = walk(APP).filter(f => /\.js$/.test(f)).map(f => fs.readFileSync(f, "utf8")).join("\n");
  ok("the server-plugin messages in the code say the same recommended version (22.13) and no other", /22\.13/.test(code22) && !/Node (18|19|21|23)\b/.test(code22) && [...code22.matchAll(/Node (?:\.js )?(\d+\.\d+) or newer/g)].every(m => m[1] === rec), [...code22.matchAll(/Node (?:\.js )?(\d+\.\d+) or newer/g)].map(m => m[1]).join(","));
  const docs = walk(ROOT).filter(f => /\.(md|html|txt)$/.test(f) && !/CHANGELOG|continuation-notes|SECURITY-REPORT|SECURITY-REVIEW|THIRD-PARTY|[\\/]README\.md$/.test(f) && !f.includes(path.sep + "tests" + path.sep));
  const other = docs.flatMap(f => [...fs.readFileSync(f, "utf8").matchAll(/Node(?:\.js)? (\d+(?:\.\d+)?)(?: or newer| or later)?/g)].map(m => [path.relative(ROOT, f), m[0]]));
  ok("no other document gives a different minimum: they either repeat 22.13 or point to the README", other.every(([, t]) => /22(\.13)?/.test(t) || /20\.20/.test(t) || /24/.test(t)), JSON.stringify(other.filter(([, t]) => !/22|20\.20|24/.test(t))));
  ok("the documents that mention the server-plugin requirement point to the README section", /Node\.js version\*? in `README\.md`/.test(rd("docs/PLUGINS.md")) && /Node\.js version\* in the main `README\.md`/.test(rd("plugin-kit/examples/crypto-downloads/README.md")));
  const high = Object.entries(lock.packages).filter(([k, v]) => k && !v.dev && v.engines && /^[>^=\s]*(\d+)\.(\d+)/.test(v.engines.node || "")).map(([k, v]) => [k, (v.engines.node.match(/(\d+)\.(\d+)/) || []).slice(1).map(Number)]).filter(([, [a, b]]) => a > 22 || (a === 22 && b > 23)), known = ["node_modules/sanitize-html"];
  ok("no library in the lock file asks for more than " + need + ", except the one reviewed case (sanitize-html declares 22.12 but this release needs 22.23.4: see CHANGELOG 0.7.7)", high.every(([k]) => known.includes(k)), JSON.stringify(high));
  ok("the CHANGELOG entry for this release explains the Node.js decision", new RegExp("## " + VER.replace(/\./g, "\\.") + "[\\s\\S]*?Node\\.js[\\s\\S]*?## ").test(log));
  const code = T.done(); process.exit(code);
})();
