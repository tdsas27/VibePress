// Content bundles: the checking code (no server, no browser).   node plugin-kit/tests/contentcheck.unit.js
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const { makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), cc = require(path.join(APP, "contentcheck.js")), zip = require(path.join(APP, "zipread.js")), T = makeCounter(), ok = T.ok;
const none = { has: () => false }, v = (items, extra) => cc.validate(Object.assign({ vibepress_bundle: 1, bundle_id: "unit-test", items }, extra), none, { root: 1, games: 1, other: 1, tools: 1 });
console.log("\n-- cleaning HTML --");
const dirty = '<p style="color:red;position:fixed;background:url(http://x/y)" onclick="x()">a<script>1</script><iframe src="//e"></iframe><form action="/x"><input></form><a href="javascript:alert(1)">j</a><a href="data:text/html,x">d</a><img src="x" onerror="y"><svg onload="z"></svg><style>*{}</style></p>';
const c = cc.cleanHtml(dirty);
ok("scripts, frames, forms, svg and style tags are removed", !/<(script|iframe|form|input|svg|style)/i.test(c), c);
ok("event handlers and javascript:/data: links are removed", !/onclick|onerror|onload|javascript:|data:/i.test(c), c);
ok("only safe style values survive (colour yes, fixed position and url() no)", /color:\s*red/.test(c) && !/position|url\(/.test(c), c);
ok("ids that would clash with the site header are renamed", cc.cleanHtml('<div id="tds-header">x</div>').includes('id="x-tds-header"'));
ok("{{item:ID}} placeholders survive cleaning in links and pictures", cc.cleanHtml('<a href="{{item:b}}">x</a><img src="{{item:i}}" alt="">').includes('href="{{item:b}}"') && cc.cleanHtml('<img src="{{item:i}}">').includes('{{item:i}}'));
ok("protocol-relative addresses are dropped", !/href=/.test(cc.cleanHtml('<a href="//evil.example">e</a>')));
console.log("\n-- the manifest --");
ok("a bundle needs vibepress_bundle 1, a safe id and items", v([{ id: "a", type: "link", title: "t", url: "https://e.com" }], { vibepress_bundle: 2 }).errors.length === 1 && v([], {}).errors.length === 1 && v([{}], { bundle_id: "../x" }).errors.length === 1);
ok("more than 500 items is refused", v(Array.from({ length: 501 }, (_, i) => ({ id: "i" + i, type: "link", title: "t", url: "https://e.com" }))).errors.length === 1);
const r = v([{ id: "a", type: "link", title: "T", url: "javascript:x" }, { id: "a", type: "link", title: "T2", url: "https://e.com" }, { id: "b", type: "wat", title: "x" }, { id: "Bad Id!", type: "page", title: "P", body: "x" }, "string", null]);
ok("each bad item is flagged on its own and good ones are kept", r.errors.length === 0 && r.items.length === 6 && r.items[0].errors.length === 1 && r.items[1].errors.length === 1 && r.items[2].errors.length === 1 && r.items[3].errors.length === 1 && r.items[4].errors.length === 1, JSON.stringify(r.items.map(i => i.errors.length)));
ok("duplicate ids are caught", r.items[1].errors.some(e => /already uses the id/.test(e)));
ok("a page destination outside the four sections falls back to Tools with a warning", (() => { const i = v([{ id: "p", type: "page", title: "P", body: "x", destination: "admin" }]).items[0]; return i.destination === "tools" && i.warnings.length === 1 && !i.errors.length; })());
ok("posts, apps, links and pictures always go to their own place", v([{ id: "p", type: "post", title: "P", body: "x", destination: "games" }]).items[0].destination === "blog");
ok("an item that refers to itself is an error; a missing target is a warning", v([{ id: "p", type: "post", title: "P", body: "{{item:p}}" }]).items[0].errors.length === 1 && v([{ id: "p", type: "post", title: "P", body: "{{item:zzz}}" }]).items[0].warnings.length === 1);
ok("body_file must be inside items/ and in the zip", v([{ id: "p", type: "post", title: "P", body_file: "../x.md" }]).items[0].errors.length >= 1 && v([{ id: "p", type: "post", title: "P", body_file: "items/x.md" }]).items[0].errors.length >= 1);
ok("an app can never carry a download address or file (only text, icon and web address)", !("releases" in v([{ id: "a", type: "app", title: "A", body: "x", releases: [{ files: [] }] }]).items[0]));
ok("a picture must really be a picture", (() => { const f = { has: () => true, image: () => Buffer.from("<html>not a picture</html>") }; return cc.validate({ vibepress_bundle: 1, bundle_id: "unit-test", items: [{ id: "i", type: "image", file: "images/a.png" }] }, f).items[0].errors.length === 1; })());
ok("long titles are shortened with a warning, not rejected", (() => { const i = v([{ id: "l", type: "link", title: "x".repeat(300), url: "https://e.com" }]).items[0]; return i.title.length === 80 && i.warnings.length === 1 && !i.errors.length; })());
console.log("\n-- references --");
ok("references are found and filled in; unknown ones are reported as pending", (() => { const x = cc.resolveRefs("a {{item:b}} {{ item : c }}", { b: "/x/" }); return x.text.startsWith("a /x/") && x.pending.join() === "c"; })());
console.log("\n-- the zip reader (needs the unzip tool) --");
let haveUnzip = true; try { execFileSync("unzip", ["-v"], { stdio: "ignore" }); } catch { haveUnzip = false; }
if (!haveUnzip) console.log("SKIP zip tests: unzip is not installed here");
else {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "vp-zr-")), run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "ignore" });
  fs.writeFileSync(d + "/a.txt", "hello"); fs.mkdirSync(d + "/sub"); fs.writeFileSync(d + "/sub/b.txt", "b"); fs.symlinkSync("/etc/passwd", d + "/l.txt");
  run("zip", ["-qr", "ok.zip", "a.txt", "sub"], d); run("zip", ["-qry", "link.zip", "a.txt", "l.txt"], d);
  const L = { files: 10, total: 1e6, one: 1e6 };
  const good = zip.list(d + "/ok.zip", L); ok("a plain zip lists its files", good.ok && good.entries.map(e => e.name).sort().join() === "a.txt,sub/b.txt", JSON.stringify(good));
  ok("a file is read straight from the zip without unpacking", zip.read(d + "/ok.zip", "sub/b.txt", 100).toString() === "b" && fs.readdirSync(d).join() === "a.txt,l.txt,link.zip,ok.zip,sub");
  ok("a zip containing a link is refused", !zip.list(d + "/link.zip", L).ok);
  ok("limits on file count and size are enforced", !zip.list(d + "/ok.zip", { files: 1, total: 1e6, one: 1e6 }).ok && !zip.list(d + "/ok.zip", { files: 10, total: 3, one: 1e6 }).ok);
  ok("names with wildcards or spaces cannot be requested", (() => { for (const n of ["*", "a[1].txt", "a b.txt", "../a.txt", "/etc/passwd"]) { try { zip.read(d + "/ok.zip", n, 100); return false; } catch { /* refused */ } } return true; })());
  fs.rmSync(d, { recursive: true, force: true });
}
const code = T.done(); process.exit(code);
