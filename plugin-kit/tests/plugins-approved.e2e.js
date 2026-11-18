// Approved plugins from the host (VPHost 1.12.0): the list in Admin > Plugins, installing from it, the "approved only" rule, tampering.   node plugin-kit/tests/plugins-approved.e2e.js
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), { execFileSync } = require("child_process");
const { load, zip, makeCounter } = require("./harness");
const T = makeCounter(), ok = T.ok, KIT = path.join(__dirname, "..");
const catalogMod = require("../../app/plugins/catalog");
const sha = b => crypto.createHash("sha256").update(b).digest("hex");

(async () => {
  const H = load(), { A, P, registry } = H, packs = fs.mkdtempSync(path.join(os.tmpdir(), "vp-packs-")), cat = fs.mkdtempSync(path.join(os.tmpdir(), "vp-catalog-"));
  for (const n of ["hello-world", "guestbook", "hit-counter"]) execFileSync(process.execPath, [path.join(KIT, "vp-plugin.js"), "pack", path.join(KIT, "examples", n)], { cwd: packs, stdio: "ignore" });
  const pack = n => fs.readFileSync(path.join(packs, fs.readdirSync(packs).find(f => f.startsWith(n + "-"))));
  const entry = (id, name, ver, buf, extra) => { fs.mkdirSync(path.join(cat, id), { recursive: true }); fs.writeFileSync(path.join(cat, id, ver + ".vpplugin"), buf); return Object.assign({ id, name, version: ver, author: "Ann", description: name + " description", hash: sha(buf), size: buf.length, file: `${id}/${ver}.vpplugin`, permissions: [], hasServer: false, note: "" }, extra); };
  const writeCat = (plugins, policy) => fs.writeFileSync(path.join(cat, "catalog.json"), JSON.stringify({ format: 1, policy: policy || "open", plugins }));
  const gb = pack("guestbook"), hw = pack("hello-world"), hc = pack("hit-counter");
  const eGb = entry("guestbook", "Guestbook", "1.0.1", gb), eHw = entry("hello-world", "Hello World", "1.0.0", hw), eHc = entry("hit-counter", "Hit Counter", "1.0.0", hc, { hasServer: true });

  console.log("\n-- no host list: nothing changes --");
  delete process.env.VP_PLUGIN_CATALOG;
  let r = await A("GET", "/"); ok("without a host list there is no approved section and the upload form stays", !/Approved by your host/.test(r.body) && /action="\/admin\/plugins\/upload"/.test(r.body));
  ok("the catalog reader says it is not available", catalogMod.read().available === false && catalogMod.blocksUploads() === false);

  console.log("\n-- a host list, open policy --");
  process.env.VP_PLUGIN_CATALOG = cat; writeCat([eGb, eHw, eHc]);
  r = await A("GET", "/"); ok("the page lists the approved plugins with what they ask for", /Approved by your host \(3\)/.test(r.body) && /Guestbook/.test(r.body) && /Hello World/.test(r.body) && /Has sandboxed server code/.test(r.body) && /Review and install/.test(r.body));
  ok("with the open policy the upload form is still there", /action="\/admin\/plugins\/upload"/.test(r.body) && /also install a plugin from a file/.test(r.body));
  r = await A("POST", "/approved/review", { body: { id: "guestbook" } });
  ok("choosing one goes to the normal review page", r.loc && r.loc.startsWith("/admin/plugins/review?t="), r.body);
  const tok = r.loc.split("t=")[1];
  r = await A("GET", "/review", { query: { t: tok } }); ok("the review says it was approved by the host and still shows the fingerprint", /Approved by your host/.test(r.body) && /Fingerprint/.test(r.body) && /Guestbook/.test(r.body));
  r = await A("POST", "/install", { body: { t: tok } }); ok("it installs", /^\/admin\/plugins\/\?done=installed/.test(r.loc), r.body);
  ok("and the installed entry remembers it came from the host", registry.get("guestbook").source === "host" && registry.get("guestbook").enabled === true);
  r = await A("GET", "/"); ok("the list now shows it as installed (no install button) and the card says approved by your host", /<span class="badge">Installed<\/span>/.test(r.body) && /Approved by your host<\/span>/.test(r.body) && (r.body.match(/Review and install/g) || []).length === 2);

  console.log("\n-- updates --");
  const gb2 = zip([{ name: "plugin.json", data: Buffer.from(JSON.stringify({ id: "guestbook", name: "Guestbook", version: "1.2.0", author: "Ann", description: "newer", pages: [{ title: "Guestbook", path: "index.html" }], collections: { messages: { fields: { name: { type: "string" } } } } })) }, { name: "public/index.html", data: Buffer.from("<p>v2</p>") }]);
  writeCat([entry("guestbook", "Guestbook", "1.2.0", gb2), eHw, eHc]);
  r = await A("GET", "/"); ok("a newer approved version is offered as an update", /Review the update \(now v1\.0\.1\)/.test(r.body));
  r = await A("POST", "/approved/review", { body: { id: "guestbook" } }); r = await A("POST", "/install", { body: { t: r.loc.split("t=")[1] } });
  ok("installing the update replaces the old version", registry.get("guestbook").version === "1.2.0" && registry.get("guestbook").previousVersion === "1.0.1");

  console.log("\n-- tampering and bad entries --");
  writeCat([Object.assign({}, eHw, { hash: "a".repeat(64) })]);
  r = await A("POST", "/approved/review", { body: { id: "hello-world" } }); ok("a file that does not match its listed fingerprint is refused", r.code === 400 && /does not match its fingerprint/.test(r.body));
  fs.writeFileSync(path.join(cat, "hello-world", "1.0.0.vpplugin"), Buffer.concat([hw, Buffer.from("x")])); writeCat([eHw]);
  r = await A("POST", "/approved/review", { body: { id: "hello-world" } }); ok("a file changed after approval is refused", r.code === 400 && /fingerprint/.test(r.body));
  fs.writeFileSync(path.join(cat, "hello-world", "1.0.0.vpplugin"), hw);
  const mismatch = entry("guestbook", "Guestbook", "9.9.9", hw); writeCat([mismatch]);
  r = await A("POST", "/approved/review", { body: { id: "guestbook" } }); ok("a file that is not the plugin it is listed as is refused", r.code === 400 && /not the plugin it is listed as/.test(r.body), r.body.slice(0, 200));
  fs.rmSync(path.join(cat, "hello-world", "1.0.0.vpplugin")); writeCat([eHw]);
  r = await A("POST", "/approved/review", { body: { id: "hello-world" } }); ok("a missing file is explained", r.code === 400 && /missing on this server/.test(r.body));
  writeCat([{ id: "../evil", name: "x", version: "1.0.0", hash: "a".repeat(64), file: "../evil/1.0.0.vpplugin" }, { id: "good-one", name: "G", version: "1.0.0", hash: "a".repeat(64), file: "good-one/1.0.0.vpplugin" }, { id: "path-one", name: "P", version: "1.0.0", hash: "a".repeat(64), file: "../../etc/passwd" }, "junk", null]);
  ok("entries with a bad id or a file path outside the folder are ignored", catalogMod.read().plugins.map(p => p.id).join() === "good-one");
  r = await A("POST", "/approved/review", { body: { id: "../x" } }); ok("an id that is not listed is a 404", r.code === 404);
  r = await A("POST", "/approved/review", { body: { id: "not-listed" } }); ok("so is a valid id that is not listed", r.code === 404);
  fs.writeFileSync(path.join(cat, "catalog.json"), "{{not json"); ok("a damaged list reads as empty and open", catalogMod.read().plugins.length === 0 && catalogMod.read().policy === "open");
  fs.symlinkSync("/etc/hostname", path.join(cat, "linked.vpplugin")); fs.mkdirSync(path.join(cat, "linkd"), { recursive: true }); fs.symlinkSync("/etc/hostname", path.join(cat, "linkd", "1.0.0.vpplugin"));
  writeCat([{ id: "linkd", name: "L", version: "1.0.0", hash: sha(fs.readFileSync("/etc/hostname")), file: "linkd/1.0.0.vpplugin", permissions: [] }]);
  r = await A("POST", "/approved/review", { body: { id: "linkd" } }); ok("a link instead of a file is refused", r.code === 400 && /not usable/.test(r.body));

  console.log("\n-- approved plugins only --");
  fs.writeFileSync(path.join(cat, "hello-world", "1.0.0.vpplugin"), hw); writeCat([entry("guestbook", "Guestbook", "1.2.0", gb2), eHw], "approved-only");
  r = await A("GET", "/"); ok("the upload form is gone and the page says why", !/action="\/admin\/plugins\/upload"/.test(r.body) && /installing from a file is switched off/.test(r.body) && /lets you install only these plugins/.test(r.body));
  r = await A("POST", "/upload", { file: { buffer: hc } }); ok("an upload is refused even if the form is posted by hand", r.code === 403 && /only the approved plugins/.test(r.body));
  r = await A("POST", "/approved/review", { body: { id: "hello-world" } }); ok("an approved plugin still installs", r.loc && r.loc.startsWith("/admin/plugins/review?t="));
  r = await A("POST", "/install", { body: { t: r.loc.split("t=")[1] } }); ok("(installed)", registry.get("hello-world") && registry.get("hello-world").source === "host");
  writeCat([eHw], "open"); r = await A("POST", "/upload", { file: { buffer: hc } }); const t2 = r.loc.split("t=")[1]; ok("(with the open policy an upload makes a review token)", !!t2);
  writeCat([eHw], "approved-only"); r = await A("POST", "/install", { body: { t: t2, trust: "1" } }); ok("a review made from an upload before the rule came in cannot be installed afterwards", r.code === 403 && !registry.get("hit-counter"));
  ok("plugins that were already installed are untouched by the rule", registry.get("guestbook") && registry.get("hello-world"));
  r = await A("GET", "/export", { query: { id: "guestbook" } }); ok("exporting still works", r.code === 200 || !!r.dl);
  T.done && T.done();
})().catch(e => { console.error(e); process.exit(1); });
