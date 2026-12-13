#!/usr/bin/env node
// Pieces of the WordPress import and export: the export-file reader, content conversion, the picture downloader (refuses private networks), bulk redirects, the zip writer.
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), { spawnSync } = require("child_process");
const { makeCounter } = require("./harness"), T = makeCounter(), ok = T.ok, APP = path.join(__dirname, "..", "..", "app");
const wxr = require(APP + "/wxr.js"), W = require(APP + "/wpconvert.js"), sf = require(APP + "/safefetch.js"), R = require(APP + "/redirectrules.js"), { ZipWriter } = require(APP + "/zipwrite.js");
let t0; const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-wpu-"));

(async () => {
  console.log("\n-- reading an export file --");
  const cd = s => `<![CDATA[${s}]]>`;
  const mk = n => { const a = []; for (let i = 1; i <= n; i++) a.push(`<item><title>Post ${i} é€😀</title><link>https://o.example/p${i}/</link><wp:post_id>${i}</wp:post_id><wp:post_type>${cd("post")}</wp:post_type><wp:status>${cd("publish")}</wp:status><content:encoded>${cd("<p>quote </item> <item> &amp; ]]]]><![CDATA[> end</p>")}</content:encoded><category domain="category" nicename="news">${cd("News")}</category><wp:postmeta><wp:meta_key>${cd("_thumbnail_id")}</wp:meta_key><wp:meta_value>${cd("9")}</wp:meta_value></wp:postmeta><wp:postmeta><wp:meta_key>${cd("secret")}</wp:meta_key><wp:meta_value>${cd("x".repeat(500))}</wp:meta_value></wp:postmeta></item>`); return `junk before\n<?xml version="1.0"?><rss><channel><title>Old &amp; Co</title><link>https://o.example</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>https://o.example</wp:base_site_url>${a.join("\n")}</channel></rss>`; };
  const f = tmp + "/a.xml"; fs.writeFileSync(f, mk(40)); let n = 0, head, first;
  await wxr.parseFile(f, { chunk: 61, onHeader: h => head = h, onItem: i => { if (!n++) first = i; } });
  ok("40 items read with a chunk size that splits tags and multi-byte letters", n === 40);
  ok("site details, accents, emoji and entities decode", head.title === "Old & Co" && first.title === "Post 1 é€😀" && head.baseSite === "https://o.example");
  ok("a post that quotes </item> and <item> inside CDATA is not cut short", first.content === "<p>quote </item> <item> &amp; ]]> end</p>", first.content);
  ok("only the wanted custom fields are kept", first.thumb === 9 && !JSON.stringify(first).includes("xxxxx"));
  const bad = async x => { fs.writeFileSync(tmp + "/b.xml", x); try { await wxr.parseFile(tmp + "/b.xml", {}); return "read"; } catch (e) { return e.message; } };
  ok("a file that declares XML entities is refused", /declares XML entities/.test(await bad('<!DOCTYPE x [<!ENTITY a "b">]><rss><channel><wp:wxr_version>1.2</wp:wxr_version><item></item></channel></rss>')));
  ok("a file that is not a WordPress export is refused", /does not look like a WordPress export/.test(await bad("<rss><channel><title>x</title><item><title>y</title></item></channel></rss>")) && /does not look like/.test(await bad("hello")));
  ok("a half file (cut off in the middle of an item) reads the whole items before it", await (async () => { fs.writeFileSync(tmp + "/c.xml", mk(5).slice(0, -300)); let k = 0; await wxr.parseFile(tmp + "/c.xml", { onItem: () => k++ }); return k === 4; })());
  ok("stopping works", await (async () => { let c = 0; try { await wxr.parseFile(f, { shouldStop: () => c++ > 3, onItem: () => {} }); return false; } catch (e) { return e.stopped === true; } })());

  console.log("\n-- address, status, tags --");
  ok("address names: decoded, ASCII, never empty", W.slugFor({ slug: "Hello-W%C3%B6rld", title: "", id: 3, type: "post" }, 80) === "hello-world" && W.slugFor({ slug: "", title: "Ünï cöde!", id: 3 }, 80) === "uni-code" && W.slugFor({ slug: "%e4%b8%ad", title: "中", id: 7, type: "post" }, 80) === "post-7" && W.slugFor({ slug: "", title: "", id: 7, type: "page" }, 60) === "page-7");
  const st = (s, x) => W.statusFor(Object.assign({ status: s, password: "", dateGmt: "2099-01-01 00:00:00" }, x || {}), Date.UTC(2026, 0, 1), {});
  ok("status: publish, draft, pending, private, trash, future (later), future (already passed)", st("publish").to === "published" && st("draft").to === "draft" && st("pending").to === "draft" && st("private").to === "draft" && st("trash").to === "skip" && st("future").to === "scheduled" && st("future", { dateGmt: "2020-01-01 00:00:00" }).to === "published");
  ok("status: a password makes a draft; drafts can be switched off", st("publish", { password: "x" }).to === "draft" && W.statusFor({ status: "draft", password: "" }, 0, { importDrafts: false }).to === "skip");
  ok("dates: GMT to ISO, empty drafts have none", W.gmtIso("2020-05-04 10:00:00") === "2020-05-04T10:00:00.000Z" && W.gmtIso("0000-00-00 00:00:00") === "" && W.dateOf({ dateGmt: "0000-00-00 00:00:00", pubDate: "", date: "" }) === "");
  const tg = W.tagsFor({ terms: [{ d: "category", n: "uncategorized", t: "Uncategorized" }, { d: "category", n: "news", t: "News" }, { d: "post_tag", n: "news", t: "news" }].concat(Array.from({ length: 12 }, (x, i) => ({ d: "post_tag", n: "t" + i, t: "T" + i }))) });
  ok("tags: categories first, Uncategorized and duplicates dropped, 10 at most, the rest counted", tg.tags[0] === "News" && tg.tags.length === 10 && !tg.tags.includes("Uncategorized") && tg.dropped === 3, JSON.stringify(tg));

  console.log("\n-- cleaning --");
  const bodies = ['<p>x</p><script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">j</a>', '<a href="JaVaScRiPt:alert(1)">j</a>', '<a href="data:text/html;base64,PHNjcmlwdD4=">d</a>', '<svg onload=alert(1)><circle/></svg>', '<iframe src="javascript:alert(1)"></iframe>', '<form action="//evil"><button>x</button></form>', '<style>*{display:none}</style>', '<a href="x" onclick="y()" style="color:red" class="c" id="i">z</a>', '<img src="data:image/png;base64,AAA">', '<math><mi xlink:href="javascript:alert(1)">x</mi></math>', '<p style="background:url(javascript:alert(1))">s</p>', '<object data="x"></object><embed src="y">', '<meta http-equiv="refresh" content="0;url=//e"><base href="//e"><link rel="stylesheet" href="//e">'];
  for (const b of bodies) { const o = W.convert(b, "post", {}).body, g = W.convert(b, "page", {}).body; ok("nothing dangerous survives: " + b.slice(0, 44), !/<script|<iframe|<form|<style|<object|<embed|<svg|<math|<meta|<base|<link|onerror|onload|onclick|javascript:|data:text|style=|id="|class=/i.test(o) && !/<script|<iframe|<form|<style|<object|<embed|onerror|onload|onclick|javascript:/i.test(g), o + " | " + g); }
  const rt = W.convert('<h2>T</h2>\n\n<ul>\n<li>a</li>\n\n<li>b</li></ul>\n\n<pre>a\n\n    b &lt;x&gt;</pre>\n\ntext <b>bold</b>\n\n<blockquote>\n<p>q1</p>\n\n<p>q2</p></blockquote>', "post", {}).body;
  const { marked } = require(APP + "/node_modules/marked"), sh = require(APP + "/node_modules/sanitize-html");
  const shown = sh(marked.parse(rt), W.POST_OPTS).replace(/\s+/g, " "), direct = sh(W.cleanPost('<h2>T</h2><ul><li>a</li><li>b</li></ul><pre>a\n\n    b &lt;x&gt;</pre><p>text <b>bold</b></p><blockquote><p>q1</p><p>q2</p></blockquote>'), W.POST_OPTS).replace(/\s+/g, " ");
  ok("the stored text, run through the blog's Markdown renderer, gives the same page (blank lines, indentation, <pre>)", shown.replace(/> </g, "><") === direct.replace(/> </g, "><"), shown + "\n" + direct);
  ok("a blank line inside <pre> survives exactly", /<pre>a\n\n    b &lt;x&gt;<\/pre>/.test(rt));
  ok("YouTube and Vimeo embeds become watch links; other frames keep their address as a link", /watch\?v=abcdefghijk/.test(W.convert('<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>', "post", {}).body) && /vimeo\.com\/123/.test(W.convert('<iframe src="https://player.vimeo.com/video/123"></iframe>', "post", {}).body));
  ok("lazy-loaded pictures use their real address", /src="https:\/\/o\.example\/a\.jpg"/.test(W.convert('<img src="data:image/gif;base64,R0lG" data-lazy-src="https://o.example/a.jpg">', "post", {}).body));
  ok("[sic] and [1] in prose are left alone, a shortcode with a closing tag keeps its inner text", W.convert("a [sic] b [1]\n\n[box]inner[/box]", "post", {}).body.includes("[sic]") && /<p>inner<\/p>/.test(W.convert("[box]inner[/box]", "post", {}).body));
  ok("picture keys: all sizes of one upload share a key; -scaled too; www and scheme ignored", W.mediaKey("https://www.o.example/wp-content/uploads/a-300x200.jpg") === W.mediaKey("http://o.example/wp-content/uploads/a.jpg?x=1") && W.mediaKey("https://o.example/u/a-scaled.jpg") === W.mediaKey("https://o.example/u/a.jpg"));
  ok("picture candidates: the original first, then a guess from a sized name", JSON.stringify(W.candidatesFor(["https://o.example/u/a-300x200.jpg"])) === JSON.stringify(["https://o.example/u/a.jpg", "https://o.example/u/a-300x200.jpg"]));
  ok("relative picture and link addresses are made absolute", /src="https:\/\/o\.example\/wp-content\/u\/a\.png"/.test(W.convert('<img src="/wp-content/u/a.png">', "post", { base: "https://o.example/" }).body));

  console.log("\n-- the picture downloader --");
  const blocked = ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::1", "198.18.0.1"];
  ok("private, loopback, link-local, carrier-grade NAT, multicast and IPv6 equivalents are all refused", blocked.every(a => sf.blockedIp(a)), blocked.filter(a => !sf.blockedIp(a)).join(" "));
  ok("public addresses are allowed", ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"].every(a => !sf.blockedIp(a)));
  const chk = u => { try { sf.check(u, new Set(["o.example"])); return "ok"; } catch (e) { return e.message; } };
  ok("addresses: only http(s), standard ports, no password, no IP in a private range, only ticked hosts", chk("https://o.example/a.jpg") === "ok" && chk("https://www.o.example/a.jpg") === "ok" && /http/.test(chk("file:///etc/passwd")) && /ports/.test(chk("http://o.example:8080/a")) && /password/.test(chk("http://u:p@o.example/a")) && /private/.test(chk("http://169.254.169.254/latest")) && /private/.test(chk("http://[::1]/a")) && /not one of the hosts/.test(chk("https://evil.example/a")));
  const png = fs.readFileSync(path.join(__dirname, "fixtures", "tiny.png")); let hits = 0;
  const srv = http.createServer((q, s) => { hits++; if (q.url === "/ok.png") { s.writeHead(200, { "content-type": "image/png" }); s.end(png); } else if (q.url === "/red") { s.writeHead(302, { location: "http://169.254.169.254/x" }); s.end(); } else if (q.url === "/red2") { s.writeHead(302, { location: "/ok.png" }); s.end(); } else if (q.url === "/loop") { s.writeHead(302, { location: "/loop" }); s.end(); } else if (q.url === "/big") { s.writeHead(200, { "content-type": "image/png" }); s.write(Buffer.alloc(3000)); s.end(Buffer.alloc(3000)); } else if (q.url === "/html") { s.writeHead(200, { "content-type": "text/html" }); s.end("<html>"); } else if (q.url === "/slow") { /* never answers */ } else { s.writeHead(404); s.end(); } }).listen(0, "127.0.0.1");
  await new Promise(r => srv.once("listening", r)); const PORT = srv.address().port, hosts = new Set(["localhost", "127.0.0.1"]);
  let r = await sf.get("http://localhost/ok.png", { hosts }); ok("the real downloader refuses a host name that resolves to loopback", !r.ok && /private/.test(r.error) && hits === 0, JSON.stringify(r));
  r = await sf.get("http://127.0.0.1:" + PORT + "/ok.png", { hosts }); ok("...and a loopback address on another port; the server was never reached", !r.ok && hits === 0, JSON.stringify(r));
  const un = { hosts, unsafeAllowPrivateForTests: true, maxBytes: 5000, timeoutMs: 1000, totalMs: 1500 }, L = p => "http://localhost:" + PORT + p;
  r = await sf.get(L("/ok.png"), un); ok("(test switch: loopback allowed) a picture comes back", r.ok && r.buf.equals(png), JSON.stringify(r).slice(0, 100));
  r = await sf.get(L("/red2"), un); ok("a redirect to the same host is followed", r.ok && r.buf.equals(png));
  r = await sf.get(L("/red"), un); ok("a redirect to the cloud metadata address is refused on the second hop", !r.ok && /private/.test(r.error), JSON.stringify(r));
  r = await sf.get(L("/loop"), un); ok("a redirect loop ends", !r.ok && /redirects/.test(r.error), JSON.stringify(r));
  r = await sf.get(L("/big"), un); ok("a picture over the size limit is refused", !r.ok && /larger than/.test(r.error), JSON.stringify(r));
  r = await sf.get(L("/html"), un); ok("a web page is not accepted as a picture", !r.ok && /not a picture/.test(r.error), JSON.stringify(r));
  r = await sf.get(L("/gone"), un); ok("a 404 is reported", !r.ok && /404/.test(r.error));
  t0 = Date.now(); r = await sf.get(L("/slow"), un); ok("a server that never answers is given up on in time", !r.ok && Date.now() - t0 < 4000, JSON.stringify(r));
  r = await sf.get("http://127.0.0.1:" + PORT + "/ok.png", Object.assign({}, un, { hosts: new Set(["other.example"]) })); ok("a host that was not ticked is refused", !r.ok && /not one of the hosts/.test(r.error));
  srv.close();

  console.log("\n-- redirects in bulk --");
  const ctx = { admin: "/admin", exists: () => false }, many = n => Array.from({ length: n }, (x, i) => ({ from: `/2020/05/post-${i}/`, to: `/blog/post-${i}`, code: 301, slash: true, keep: false }));
  t0 = Date.now(); let res = R.addMany(many(10000), [], ctx);
  ok("10,000 redirects are checked in well under 10 seconds (" + (Date.now() - t0) + " ms)", res.added.length === 10000 && Date.now() - t0 < 10000, res.rejected.length + " rejected");
  res = R.addMany(many(10001), [], ctx); ok("the cap is " + R.MAX_RULES + ": one more is refused with a reason", R.MAX_RULES === 10000 && res.added.length === 10000 && res.rejected.length === 1 && /room for 10000/.test(res.rejected[0].reason), JSON.stringify(res.rejected[0]));
  const seq = []; const inputs = [{ from: "/a", to: "/b" }, { from: "/b", to: "/a" }, { from: "/a", to: "/c" }, { from: "/x/", to: "/y" }, { from: "/admin/x", to: "/y" }, { from: "/blog", to: "/y" }];
  let cur = []; for (const i of inputs) { const c = R.check(i, cur, ctx); seq.push(c.error ? "err" : "ok"); if (!c.error) cur = cur.concat(c.rule); }
  const bulk = R.addMany(inputs, [], ctx); const bseq = inputs.map(i => bulk.added.some(a => a.from === R.normalise(i, ctx).rule?.from && a.to === R.normalise(i, ctx).rule?.to) ? "ok" : "err");
  ok("bulk and one-by-one agree on loops, clashes, reserved and admin addresses", JSON.stringify(seq) === JSON.stringify(bseq), JSON.stringify([seq, bseq, bulk.rejected.map(x => x.reason)]));

  console.log("\n-- the zip writer --");
  const writeAll = async (count, size) => { const zf = tmp + "/z" + count + ".zip", fd = fs.openSync(zf, "w"), z = new ZipWriter(async b => { fs.writeSync(fd, b); }); for (let i = 0; i < count; i++) await z.add("d/f" + i + ".txt", "x".repeat(size) + i); await z.add("ü/é€.txt", "unicode name"); await z.finish(); fs.closeSync(fd); return zf; };
  let zf = await writeAll(20, 500); ok("a small zip passes unzip -t, names and contents are right (UTF-8 names too)", spawnSync("unzip", ["-tq", zf]).status === 0 && spawnSync("unzip", ["-p", zf, "ü/é€.txt"], { encoding: "utf8" }).stdout === "unicode name" && spawnSync("unzip", ["-p", zf, "d/f7.txt"], { encoding: "utf8" }).stdout === "x".repeat(500) + "7");
  zf = await writeAll(70000, 0); const py = spawnSync("python3", ["-c", `import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print(len(z.namelist()), z.testzip(), z.read("d/f69999.txt"))`, zf], { encoding: "utf8" });
  ok("70,000 files (over the 65,535 limit of the plain format) use the ZIP64 end record and read back", /^70001 None b'69999'/.test(py.stdout), py.stdout + py.stderr);
  fs.rmSync(tmp, { recursive: true, force: true }); process.exit(T.done());
})().catch(e => { console.error(e); process.exit(1); });
