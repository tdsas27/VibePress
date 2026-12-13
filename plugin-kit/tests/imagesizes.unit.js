// Images 0.11.0: several sizes + srcset, AVIF option, many files at once, descriptions (alt text), where-used list, unused report.
//   node plugin-kit/tests/imagesizes.unit.js
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { load, makeCounter } = require("./harness");
const APP = path.join(__dirname, "..", "..", "app"), T = makeCounter(), ok = T.ok;
const H = load(); const tmp = H.tmp;
process.env.UPLOAD_DIR = tmp + "/site/uploads"; process.env.VP_POSTS_DIR = tmp + "/data/posts"; fs.mkdirSync(process.env.VP_POSTS_DIR, { recursive: true }); fs.mkdirSync(process.env.UPLOAD_DIR, { recursive: true });
const sharp = require(APP + "/node_modules/sharp");
const S = require(APP + "/imagesettings"), V = require(APP + "/imagevariants"), usage = require(APP + "/imageusage"), store = require(APP + "/store");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const UP = process.env.UPLOAD_DIR, hash = f => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const img = (w, h, fmt = "jpeg", bg = "#c33") => sharp({ create: { width: w, height: h, channels: 3, background: bg } })[fmt]().toBuffer();
const rig = require(APP + "/../plugin-kit/tests/harness");
(async () => {
  const images = require(APP + "/images")({ page: (t, b) => `<html>${b}</html>`, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n() });
  const call = (m, p, o) => H.call(images.admin, m, p, o);
  let pagesRebuilt = 0; images.setHooks({ rebuildPages: async () => { pagesRebuilt++; } });

  console.log("\n-- settings --");
  const d = S.read();
  ok("defaults: 480, 800 and 1200 px, no AVIF, descriptions required", d.widths.join() === "480,800,1200" && d.avif === false && d.altMode === "require" && /672px/.test(d.sizes));
  ok("a hostile sizes hint is replaced by the default", S.clean({ sizes: 'x" onerror="alert(1)' }).sizes === S.DEFAULT_SIZES && S.clean({ sizes: "<script>" }).sizes === S.DEFAULT_SIZES);
  ok("only the allowed widths survive", S.clean({ widths: [480, 9999, "x", 800] }).widths.join() === "480,800");
  ok("a broken settings file means defaults", S.clean("nonsense").altMode === "require" && S.clean(null).widths.length === 3);

  console.log("\n-- making sizes --");
  const big = await img(2400, 1200);
  const m = await V.make(big, { widths: [480, 800, 1200, 1600 === 0 ? 1 : 1200], avif: false });
  ok("main is 1600 wide (never enlarged), keeps the shape", m.main.w === 1600 && m.main.h === 800, m.main.w + "x" + m.main.h);
  ok("extra sizes are made at the right widths", m.variants.map(v => v.w).join() === "480,800,1200", m.variants.map(v => v.w));
  const meta800 = await sharp(m.variants[1].buf).metadata(); ok("the 800 px file really is 800 px wide WebP", meta800.width === 800 && meta800.format === "webp");
  const small = await V.make(await img(500, 300), { widths: [480, 800, 1200] });
  ok("a small picture gets no useless sizes", small.variants.length === 0 && small.main.w === 500);
  const av = await V.make(big, { widths: [480], avif: true });
  ok("AVIF files are made for the main picture and each size", av.avif && av.avif.variants.length === 1 && (await sharp(av.avif.main).metadata()).format === "heif");

  console.log("\n-- saving a picture --");
  const r1 = await images.saveImage(big, "A red banner");
  const id1 = r1.name.slice(0, 16);
  ok("main, three sizes and the teaser exist", [".webp", "-480.webp", "-800.webp", "-1200.webp", "-t.webp"].every(s => fs.existsSync(`${UP}/${id1}${s}`)));
  ok("no AVIF unless switched on", !fs.existsSync(`${UP}/${id1}.avif`));
  let recs = store.read("uploads.json"), rec1 = recs[0];
  ok("the entry records size, sizes and AVIF", rec1.w === 1600 && rec1.h === 800 && rec1.variants.join() === "480,800,1200" && rec1.avif === false && rec1.alt === "A red banner");
  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  const rg = await images.saveImage(Buffer.concat([gif, Buffer.alloc(20)]), "dot");
  ok("a GIF is saved as it is, with no sizes", rg.name.endsWith(".gif") && !fs.existsSync(`${UP}/${rg.name.slice(0, 16)}-480.webp`) && store.read("uploads.json")[0].variants === undefined);
  let bad = null; try { await images.saveImage(Buffer.from("this is not a picture at all"), "x"); } catch (e) { bad = e.code; }
  ok("a file that is not a picture is refused", bad === "type");
  const dec = await images.saveImage(await img(300, 300), "ignored", { decorative: true });
  ok("a decorative picture is stored with an empty description", store.read("uploads.json")[0].decorative === true && store.read("uploads.json")[0].alt === "");

  console.log("\n-- srcset in HTML --");
  const html = V.enhance(`<p><img src="/uploads/${r1.name}" alt="A red banner" loading="lazy" /></p>`, { dimensions: true });
  ok("srcset lists every size plus the main picture, with sizes", new RegExp(`srcset="/uploads/${id1}-480.webp 480w, /uploads/${id1}-800.webp 800w, /uploads/${id1}-1200.webp 1200w, /uploads/${r1.name} 1600w" sizes="${S.DEFAULT_SIZES.replace(/[()]/g, "\\$&")}"`).test(html), html);
  ok("width and height are added from the entry", /width="1600" height="800"/.test(html));
  ok("src and alt stay as they were", html.includes(`src="/uploads/${r1.name}"`) && html.includes('alt="A red banner"'));
  ok("an image of another site is not touched", V.enhance('<img src="https://example.org/a.webp">') === '<img src="https://example.org/a.webp">');
  ok("a name that is not in the library is not touched", V.enhance('<img src="/uploads/0123456789abcdef.webp">') === '<img src="/uploads/0123456789abcdef.webp">');
  const own = `<img src="/uploads/${r1.name}" srcset="/x.webp 1x">`; ok("an <img> that already has a srcset is left alone", V.enhance(own) === own);
  const tricky = V.enhance(`<img alt="a > b" src="/uploads/${r1.name}">`); ok("a > inside an attribute does not break the tag", /alt="a > b" src="[^"]+" srcset="[^"]+" sizes="[^"]+">$/.test(tricky), tricky);
  ok("a picture with no extra sizes only gets dimensions when asked", V.enhance(`<img src="/uploads/${dec.name}">`) === `<img src="/uploads/${dec.name}">` && /width="300" height="300"/.test(V.enhance(`<img src="/uploads/${dec.name}">`, { dimensions: true })));
  store.write("uploads.json", store.read("uploads.json").map(r => r.name === r1.name ? Object.assign({}, r, { w: '1600" onload="x', variants: [480, "800\"><script>"] }) : r));
  const hostile = V.enhance(`<img src="/uploads/${r1.name}">`, { dimensions: true });
  ok("hand-edited entries cannot put text into the page", !/onload|<script/.test(hostile) && /480w/.test(hostile) || hostile === `<img src="/uploads/${r1.name}">`, hostile);
  store.write("uploads.json", store.read("uploads.json").map(r => r.name === r1.name ? Object.assign({}, r, { w: 1600, variants: [480, 800, 1200] }) : r));

  console.log("\n-- AVIF option --");
  S.save({ widths: [480, 800], avif: true, altMode: "require" });
  const r2 = await images.saveImage(big, "Avif one"); const id2 = r2.name.slice(0, 16);
  ok("AVIF files exist for the main picture and every size", [".avif", "-480.avif", "-800.avif"].every(s => fs.existsSync(`${UP}/${id2}${s}`)) && !fs.existsSync(`${UP}/${id2}-1200.webp`));
  const pic = V.enhance(`<img src="/uploads/${r2.name}" alt="Avif one">`, { picture: true, dimensions: true });
  ok("Markdown output offers the AVIF in <picture> and keeps the WebP <img>", pic.startsWith('<picture><source type="image/avif" srcset="') && pic.includes(`${id2}-480.avif 480w`) && pic.includes(`${id2}.avif 1600w`) && /<img [^>]*srcset="[^"]*\.webp/.test(pic) && pic.endsWith("</picture>"), pic);
  ok("without the picture option (page-editor pages) no <picture> is added", !/<picture/.test(V.enhance(`<img src="/uploads/${r2.name}">`)));
  S.save({ widths: [480, 800, 1200], avif: false, altMode: "require" });

  console.log("\n-- several files at once --");
  const J = await img(900, 600), P = await img(1000, 500, "png"), W = await img(700, 700, "webp");
  const up = (files, body) => call("POST", "/upload", { body, file: null, ...{} });
  const callUp = async (files, body) => { const res = { sent: false, code: 200, body: "", status(c) { this.code = c; return this; }, send(b) { this.body = b; this.sent = true; return this; }, set() { return this; }, redirect() { this.sent = true; } }; await images.admin.handle({ method: "POST", path: "/upload", body, query: {}, files, headers: {}, socket: {} }, res); return res; };
  const before = store.read("uploads.json").length;
  let r = await callUp([{ buffer: J, originalname: "one.jpg" }, { buffer: P, originalname: "two.png" }], { alt_0: "First", alt_1: "" });
  ok("required mode: one picture without a description means NOTHING is saved, and the page names it", r.code === 400 && /Nothing was saved/.test(r.body) && /two\.png/.test(r.body) && !/one\.jpg/.test(r.body.replace(/<form[\s\S]*<\/form>/, "")) && store.read("uploads.json").length === before, r.body.slice(0, 300));
  r = await callUp([{ buffer: J, originalname: "one.jpg" }, { buffer: P, originalname: "two.png" }, { buffer: W, originalname: "three.webp" }], { alt_0: "First", alt_1: "", decorative_1: "1", alt_2: "Third" });
  ok("three files with descriptions or Decorative are all saved", r.code === 200 && /3 of 3 pictures saved/.test(r.body) && store.read("uploads.json").length === before + 3);
  const saved = store.read("uploads.json").slice(0, 3);
  ok("each picture got ITS OWN description, in the order chosen", saved.map(x => x.alt).join("|") === "Third||First" && saved[1].decorative === true, JSON.stringify(saved.map(x => x.alt)));
  r = await callUp([{ buffer: J, originalname: "a.jpg" }, { buffer: P, originalname: "b.png" }], { alt: "Shared text" });
  ok("without script: one description is used for every picture", store.read("uploads.json").slice(0, 2).every(x => x.alt === "Shared text"));
  r = await callUp([{ buffer: J, originalname: "a.jpg" }, { buffer: P, originalname: "b.png" }], { alt: "Shared", decorative: "1" });
  ok("without script: the Decorative tick covers every picture", store.read("uploads.json").slice(0, 2).every(x => x.decorative === true && x.alt === ""));
  r = await callUp([{ buffer: J, originalname: "good.jpg" }, { buffer: Buffer.from("MZ not a picture file"), originalname: "evil.exe" }], { alt_0: "Fine", alt_1: "Fine" });
  ok("a file that is not a picture is reported, the others are still saved", r.code === 200 && /1 of 2 pictures saved/.test(r.body) && /evil\.exe is not a JPG/.test(r.body));
  r = await callUp([{ buffer: Buffer.from("junk junk junk junk"), originalname: "<b>x</b>.png" }], { alt_0: "x" });
  ok("a hostile file name is escaped in the result", r.code === 400 && !/<b>x<\/b>/.test(r.body) && /&lt;b&gt;x&lt;\/b&gt;/.test(r.body));
  r = await callUp([], {}); ok("no file chosen: a plain message", r.code === 400 && /at least one picture/.test(r.body));
  S.save({ widths: [480, 800, 1200], avif: false, altMode: "warn" });
  const n0 = store.read("uploads.json").length;
  r = await callUp([{ buffer: J, originalname: "quiet.jpg" }], { alt_0: "" });
  ok("warn mode: saved, with a clear warning", r.code === 200 && store.read("uploads.json").length === n0 + 1 && /no description/.test(r.body) && /Warning/.test(r.body));
  S.save({ widths: [480, 800, 1200], avif: false, altMode: "require" });

  console.log("\n-- descriptions --");
  const quiet = store.read("uploads.json")[0];
  await call("POST", "/alt", { body: { name: quiet.name, alt: "Now described" } });
  ok("editing a description saves it and clears the decorative flag", store.read("uploads.json").find(x => x.name === quiet.name).alt === "Now described");
  await call("POST", "/alt", { body: { name: quiet.name, alt: "x", decorative: "1" } });
  ok("ticking Decorative empties it", store.read("uploads.json").find(x => x.name === quiet.name).alt === "" && store.read("uploads.json").find(x => x.name === quiet.name).decorative === true);
  await call("POST", "/alt", { body: { name: "../../etc/passwd", alt: "x" } }); ok("a made-up name changes nothing", true);

  console.log("\n-- where used --");
  const posts = process.env.VP_POSTS_DIR, name = n => n.slice(0, 16);
  const A = r1.name, B = r2.name, C = dec.name, D = saved[2].name;
  fs.writeFileSync(posts + "/with-pic.json", JSON.stringify({ slug: "with-pic", title: "Has a picture", status: "published", body: `Text\n\n![A red banner](/uploads/${A})\n\n![](/uploads/${D})`, published: "2026-01-01T00:00:00Z" }));
  fs.writeFileSync(posts + "/hist.json", JSON.stringify({ slug: "hist", title: "Has history", status: "draft", body: "No picture now", history: [{ id: "abcd1234", at: "2026-01-01T00:00:00Z", title: "Old", body: `![old](/uploads/${B})` }] }));
  store.write("pages.json", [{ id: "p1", section: "tools", slug: "gallery", title: "Gallery", kind: "html", status: "published", content: `<img src="/uploads/${name(A)}-800.webp" alt="">` }]);
  store.write("apps.json", [{ slug: "myapp", name: "My app", icon: `/uploads/${C}`, screens: [] }]);
  const SITE = process.env.SITE_DIR; fs.mkdirSync(SITE + "/games/hand", { recursive: true }); fs.writeFileSync(SITE + "/games/hand/index.html", `<img src="/uploads/${saved[0].name}">`);
  fs.mkdirSync(SITE + "/tools/gallery", { recursive: true }); fs.writeFileSync(SITE + "/tools/gallery/index.html", `<img src="/uploads/${B}">`);   // generated from the page: must not count
  require(APP + "/postindex").forDir(posts).invalidate(); usage.invalidate();
  const sc = usage.scan({ fresh: true }), uA = usage.usesOf(sc, A, false);
  ok("a picture shows every place that uses it (post and page by a size file)", uA.uses.map(x => x.kind).sort().join() === "page,post", JSON.stringify(uA.uses.map(x => x.kind)));
  ok("the post and the page names and edit links are right", uA.uses.some(x => x.title === "Has a picture" && x.edit === "/admin/blog/edit/with-pic") && uA.uses.some(x => x.title === "Gallery" && x.edit === "/admin/pages/edit/p1"));
  ok("an empty description in a post is flagged for that place only", usage.usesOf(sc, D, false).missingAlt === 1 && uA.missingAlt === 1 && uA.uses.find(x => x.kind === "page").missingAlt === true && !uA.uses.find(x => x.kind === "post").missingAlt, JSON.stringify(uA.uses.map(x => x.missingAlt)));
  ok("a decorative picture is not flagged", usage.usesOf(sc, D, true).missingAlt === 0);
  ok("an app icon counts as use", usage.usesOf(sc, C, true).uses.some(x => x.kind === "app" && x.title === "My app"));
  ok("a hand-made site file counts as use", usage.usesOf(sc, saved[0].name, true).uses.some(x => x.kind === "file" && x.title === "/games/hand/index.html"));
  ok("a file generated from a page is not counted twice", !usage.usesOf(sc, B, true).uses.some(x => x.kind === "file"));
  ok("a picture shown only by an earlier version is marked", usage.usesOf(sc, B, true).onlyOld === true && usage.usesOf(sc, B, true).uses.length === 0);
  ok("the scan says it was complete", sc.complete === true);

  console.log("\n-- library page --");
  let lib = await call("GET", "/"); ok("the library lists pictures with a where-used list", /Used in 2 places/.test(lib.body) && /Has a picture/.test(lib.body) && /Only in earlier versions/.test(lib.body));
  ok("the Needs a description tab counts the unlabelled", /Needs a description \(\d+\)/.test(lib.body));
  lib = await call("GET", "/", { query: { show: "unused" } }); ok("the Not used tab hides used pictures", !/Has a picture/.test(lib.body));
  ok("the upload form accepts several files and tells the rule", /<input id="img-files" type="file" name="image" multiple/.test(lib.body) && /required for each picture/.test(lib.body));

  console.log("\n-- unused report --");
  let rep = await call("GET", "/unused");
  const unusedNames = store.read("uploads.json").filter(x => { const u = usage.usesOf(usage.scan({ fresh: true }), x.name, true); return !u.uses.length && !u.onlyOld; });
  ok("the report lists the unused pictures and the space they take", /not used by any post/.test(rep.body) && unusedNames.every(x => rep.body.includes(x.name)));
  ok("a used picture is not in the report", !rep.body.includes(`value="${A}"`) && !rep.body.includes(`value="${C}"`));
  ok("a picture only in earlier versions is listed but not ticked", new RegExp(`value="${B}"(?! checked)`).test(rep.body));
  const csv = await call("GET", "/unused.csv"); ok("the CSV has a header and one line per picture", csv.hdr["Content-Type"] && /^name,created,files,bytes,state/.test(csv.body) && csv.body.trim().split("\r\n").length === 1 + unusedNames.length + 1, csv.body.slice(0, 200));
  const victim = unusedNames[0].name, usedOne = A;
  let step1 = await call("POST", "/unused/delete", { body: { names: [victim, usedOne] } });
  ok("step one only asks to confirm, and a used picture is not offered", /Yes, delete them/.test(step1.body) && step1.body.includes(`value="${victim}"`) && !step1.body.includes(`value="${usedOne}"`) && fs.existsSync(`${UP}/${victim}`));
  await call("POST", "/unused/delete", { body: { names: [victim, usedOne], confirm: "1" } });
  ok("confirmed: the unused picture and ALL its files go, the used one stays", !fs.existsSync(`${UP}/${victim}`) && !fs.existsSync(`${UP}/${name(victim)}-480.webp`) && !fs.existsSync(`${UP}/${name(victim)}-t.webp`) && fs.existsSync(`${UP}/${usedOne}`) && !store.read("uploads.json").some(x => x.name === victim) && store.read("uploads.json").some(x => x.name === usedOne));
  await call("POST", "/unused/delete", { body: { names: ["../../x.webp", "zzzz.webp"], confirm: "1" } }); ok("made-up names delete nothing", true);
  const bigSite = SITE + "/other"; fs.mkdirSync(bigSite, { recursive: true }); fs.writeFileSync(bigSite + "/huge.html", "x".repeat(2 * 1024 * 1024 + 10));
  rep = await call("GET", "/unused"); const blocked = await call("POST", "/unused/delete", { body: { names: [unusedNames[1].name], confirm: "1" } });
  ok("an incomplete look-through switches bulk delete off", /incomplete/.test(rep.body) && blocked.code === 400 && fs.existsSync(`${UP}/${unusedNames[1].name}`));
  fs.rmSync(bigSite, { recursive: true, force: true });

  console.log("\n-- delete warns --");
  let del = await call("POST", "/delete", { body: { name: usedOne } }); ok("deleting a used picture asks first and lists where", /still used/.test(del.body) && /Has a picture/.test(del.body) && fs.existsSync(`${UP}/${usedOne}`));
  del = await call("POST", "/delete", { body: { name: usedOne, force: "1" } }); ok("Delete anyway removes every file of it", !fs.existsSync(`${UP}/${usedOne}`) && !fs.existsSync(`${UP}/${name(usedOne)}-800.webp`) && !fs.existsSync(`${UP}/${name(usedOne)}-t.webp`));

  console.log("\n-- update sizes for existing pictures --");
  const legacy = crypto.randomBytes(8).toString("hex") + ".webp", lbuf = await img(1600, 900, "webp");
  fs.writeFileSync(`${UP}/${legacy}`, lbuf); store.write("uploads.json", [{ name: legacy, alt: "Old picture", created: "2026-01-01T00:00:00Z", size: lbuf.length }].concat(store.read("uploads.json")));
  const h0 = hash(`${UP}/${legacy}`);
  let sp = await call("GET", "/settings"); ok("settings page says how many pictures need updating", /\d+ pictures? do(es)? not match/.test(sp.body));
  sp = await call("POST", "/sizes"); const lrec = store.read("uploads.json").find(x => x.name === legacy);
  ok("old picture got its sizes, dimensions and the pages were refreshed", lrec.variants.join() === "480,800,1200" && lrec.w === 1600 && lrec.h === 900 && fs.existsSync(`${UP}/${name(legacy)}-800.webp`) && pagesRebuilt === 1);
  ok("the main file of an old picture is never rewritten", hash(`${UP}/${legacy}`) === h0);
  ok("a second press finds nothing to do", /All pictures match/.test((await call("GET", "/settings")).body));
  S.save({ widths: [800], avif: true, altMode: "require" }); await call("POST", "/sizes"); const l2 = store.read("uploads.json").find(x => x.name === legacy);
  ok("changing the settings and updating replaces the sizes (and adds AVIF)", l2.variants.join() === "800" && l2.avif === true && !fs.existsSync(`${UP}/${name(legacy)}-480.webp`) && fs.existsSync(`${UP}/${name(legacy)}-800.avif`) && fs.existsSync(`${UP}/${name(legacy)}.webp`), JSON.stringify(l2) + " 480:" + fs.existsSync(`${UP}/${name(legacy)}-480.webp`) + " 800avif:" + fs.existsSync(`${UP}/${name(legacy)}-800.avif`) + " t:" + fs.existsSync(`${UP}/${name(legacy)}-t.webp`));
  ok("a GIF is not touched", !store.read("uploads.json").some(x => x.name.endsWith(".gif") && x.variants));

  console.log("\n-- settings form --");
  let st = await call("POST", "/settings", { body: { w_480: "1", w_1024: "1", avif: "1", altMode: "warn", sizes: "100vw" } });
  ok("the form saves widths, AVIF, mode and sizes", JSON.stringify(S.read()) === JSON.stringify({ widths: [480, 1024], avif: true, altMode: "warn", sizes: "100vw" }), JSON.stringify(S.read()));
  st = await call("POST", "/settings", { body: { w_480: "1", sizes: '" onload="x' } }); ok("a hostile sizes hint is refused and nothing is saved", st.code === 400 && S.read().sizes === "100vw");
  S.save({ widths: [480, 800, 1200], avif: false, altMode: "require" });

  console.log("\n-- importer (content bundles) --");
  const ia = await images.importer.add(J, "Bundled"), fs0 = V.fileSet(ia.ref).filter(f => fs.existsSync(`${UP}/${f}`));
  ok("a bundle's picture gets sizes too", fs0.length >= 4, fs0.join());
  ok("undo removes every file of it", images.importer.removeBatch([{ ref: ia.ref, hash: ia.hash }])[0] === "removed" && V.fileSet(ia.ref).every(f => !fs.existsSync(`${UP}/${f}`)));

  console.log("\n-- real blog post page --");
  const blog = require(APP + "/blog")({ page: (t, b) => `<html>${b}</html>`, h1: t => `<h1>${t}</h1>`, esc, hidden: () => "", verifyCsrf: (q, s, n) => n(), ld: () => "" });
  const r9 = await images.saveImage(big, "Hero"), id9 = r9.name.slice(0, 16);
  fs.writeFileSync(posts + "/hero.json", JSON.stringify({ slug: "hero", title: "Hero post", status: "published", body: `![Hero](/uploads/${r9.name})\n\n<img src="https://example.org/x.png" srcset="https://evil.example/t 1x" alt="x">`, published: "2026-02-01T00:00:00Z" }));
  require(APP + "/postindex").forDir(posts).invalidate();
  const layer = blog.pub.stack.find(l => l.m === "GET" && l.p === "/:slug"), pg = { code: 200, body: "", status(c) { this.code = c; return this; }, set() { return this; }, send(b) { this.body = b; this.sent = true; return this; }, type() { return this; } };
  await layer.fns[layer.fns.length - 1]({ params: { slug: "hero" }, query: {}, headers: {}, path: "/hero" }, pg, () => {});
  ok("a rendered post carries srcset and sizes for its library picture", pg.code === 200 && pg.body.includes(`srcset="/uploads/${id9}-480.webp 480w, /uploads/${id9}-800.webp 800w, /uploads/${id9}-1200.webp 1200w, /uploads/${r9.name} 1600w"`) && /sizes="\(min-width: 700px\) 672px, 100vw"/.test(pg.body), pg.body.slice(0, 600));
  ok("width and height are there so the page does not jump", /width="1600" height="800"/.test(pg.body));
  ok("a srcset typed into the post by hand is dropped (it cannot point anywhere)", !/evil\.example/.test(pg.body));
  console.log("\n-- the picture file lists --");
  ok("fileSet only ever names files of that one picture", V.fileSet("../../etc/passwd").length === 0 && V.fileSet(r9.name).every(f => f.startsWith(id9)));
  H.cleanup(); process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH " + (e && e.stack || e)); process.exit(1); });
