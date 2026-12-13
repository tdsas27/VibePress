// Comments: the platform pieces the plugin relies on (manifest rules, privacy text, shared human check, moderation helpers, packaged file).
//   node plugin-kit/tests/comments.unit.js
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { load, makeCounter } = require("./harness");
const T = makeCounter(), ok = T.ok, ROOT = path.join(__dirname, "..", ".."), APP = path.join(ROOT, "app"), rd = f => fs.readFileSync(f, "utf8");
(async () => {
  const H = load(), V = H.manifest;
  const base = o => Object.assign({ id: "abc-test", name: "n", version: "1.0.0", author: "a", description: "d", vibepress: "0.8.7", server: "server.js", collections: { c: { fields: { post: { type: "string", max: 80 }, n: { type: "number" } } } } }, o);
  console.log("\n-- manifest: new permission, postField, dashboard tile --");
  ok("posts:read is a known permission", V.validate(base({ permissions: ["posts:read"] })).ok);
  ok("an unknown permission is still refused", !V.validate(base({ permissions: ["posts:write"] })).ok);
  ok("postField must name a text field", V.validate(base({ collections: { c: { fields: { post: { type: "string" } }, postField: "post" } } })).ok && !V.validate(base({ collections: { c: { fields: { post: { type: "string" } }, postField: "nope" } } })).ok && !V.validate(base({ collections: { c: { fields: { n: { type: "number" } }, postField: "n" } } })).ok);
  const dash = d => V.validate(base({ dashboard: d }));
  ok("dashboard tile: label, collection and icon are checked", dash({ label: "Comments", collection: "c", icon: "🗨️" }).ok && dash({ label: "Comments", collection: "c" }).manifest.dashboard.icon === "🧩");
  ok("dashboard tile: unknown collection, long label, text icon, markup are refused", !dash({ label: "x", collection: "zzz" }).ok && !dash({ label: "x".repeat(25), collection: "c" }).ok && !dash({ label: "x", collection: "c", icon: "<b>" }).ok && !dash({ label: "x", collection: "c", icon: "abc" }).ok && !dash("x").ok);
  ok("a tile label cannot carry markup", !/[<>"]/.test(dash({ label: 'A<b>"x', collection: "c" }).manifest.dashboard.label));
  ok("without a dashboard declared there is none", V.validate(base()).manifest.dashboard === null);

  ok("mail:owner is a known permission with a plain description", V.validate(base({ permissions: ["mail:owner"] })).ok && /site owner/.test(V.describePerm("mail:owner")) && /cannot email anyone else/.test(V.describePerm("mail:owner")));
  const col = x => V.validate(base({ collections: { c: Object.assign({ fields: { post: { type: "string" }, parent: { type: "string" }, n: { type: "number" } } }, x) } }));
  ok("parentField and hidden must name text fields / fields of the collection", col({ parentField: "parent", hidden: ["parent"] }).ok && !col({ parentField: "n" }).ok && !col({ hidden: ["zzz"] }).ok && !col({ hidden: "post" }).ok);

  console.log("\n-- the shared human check (feedback form and comments) --");
  const human = require(path.join(APP, "human.js"));
  delete process.env.TURNSTILE_SECRET; ok("no secret: the check is off and passes", human.required() === false && (await human.verify("")) === true);
  process.env.TURNSTILE_SECRET = "s"; process.env.TURNSTILE_SITEKEY = "k";
  const realFetch = global.fetch; let sent = null;
  global.fetch = async (u, o) => { sent = { u, o }; return { json: async () => ({ success: true }) }; };
  ok("with a secret: passes when Cloudflare says so", (await human.verify("tok", "1.2.3.4")) === true && /siteverify/.test(sent.u) && String(sent.o.body).includes("secret=s") && String(sent.o.body).includes("remoteip=1.2.3.4"));
  await human.verify("tok"); ok("no address is sent when none is given (the plugin never has one)", !String(sent.o.body).includes("remoteip"));
  ok("a request that can time out is used", !!sent.o.signal);
  global.fetch = async () => { throw new Error("down"); }; ok("a network failure fails closed", (await human.verify("tok")) === false);
  global.fetch = async () => ({ json: async () => ({ success: false }) }); ok("a failed check fails", (await human.verify("tok")) === false);
  global.fetch = realFetch; delete process.env.TURNSTILE_SECRET; delete process.env.TURNSTILE_SITEKEY;
  const fb = rd(path.join(APP, "feedback.js")); ok("feedback.js uses the shared check and no longer holds the secret", /require\("\.\/human"\)/.test(fb) && !/TURNSTILE_SECRET/.test(fb));
  ok("the secret is never handed to a plugin (the host call returns only a yes/no and the site key)", /case "human\.config": return \{ required: [^}]*sitekey:/.test(rd(path.join(APP, "plugins", "host.js"))) && !/humanCheck\.secret|TURNSTILE_SECRET/.test(rd(path.join(APP, "plugins", "host.js"))));

  console.log("\n-- the privacy policy says what the plugin does --");
  const pol = require(path.join(APP, "policies.js")), v = { name: "S", domain: "s.org", contact: "c", date: "d" };
  const on = pol.privacy(Object.assign({ comments: true }, v)), off = pol.privacy(v);
  ok("with the plugin on, the policy says no IP address is stored with a comment", /We do not store your IP address with your comment/.test(on));
  ok("...and that no code made from it is saved, the counter is memory only, no email is asked for, deletion on request", /do not save any code made from it/.test(on) && /memory only/.test(on) && /do not ask for your email/.test(on) && /ask us to delete your comment/.test(on));
  ok("...and the browser edit key, the owner-only email and replies", /random edit key/.test(on) && /one-way hash/.test(on) && /email to the site owner \(never to you\)/.test(on) && /Replies are shown/.test(on));
  ok("...and that server logs still hold addresses (honest, and consistent with the logs paragraph)", /still appears in the server logs/.test(on) && /Server logs\./.test(on));
  ok("without the plugin the policy does not mention comments", !/\*\*Comments\.\*\*/.test(off) && !/comment form/.test(off));
  ok("the cookie page mentions the comment form's Turnstile check only when comments are on", /comment form/.test(pol.cookies(Object.assign({ comments: true }, v))) && !/comment form/.test(pol.cookies(v)));
  ok("Footer > policies passes whether the plugin is on", /comments: \(\(\) => \{ const e = require\("\.\/plugins\/registry"\)\.get\("comments"\)/.test(rd(path.join(APP, "site.js"))));

  console.log("\n-- the packaged plugin file in the release matches the source --");
  const packed = path.join(ROOT, "plugin-kit", "packed", "comments-1.1.0.vpplugin"); ok("plugin-kit/packed/comments-1.1.0.vpplugin exists", fs.existsSync(packed));
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "vp-cpack-")), r = H.pkg.inspect(packed, tmp + "/x", V.current());
  ok("it passes the same checks as an upload", r.ok, JSON.stringify(r.errors));
  const src = path.join(ROOT, "plugin-kit", "examples", "comments"), same = f => rd(path.join(r.base, f)) === rd(path.join(src, f));
  ok("its files are the source files", same("plugin.json") && same("server.js"));
  ok("manifest in the package and in the source agree on id and version", r.manifest.id === "comments" && r.manifest.version === JSON.parse(rd(path.join(src, "plugin.json"))).version);

  console.log("\n-- moderation helpers on stored entries --");
  const spec = { fields: { post: { type: "string", max: 80 }, message: { type: "string", max: 200 } }, approval: "manual", maxItems: 500 }, P = H.pdata;
  const e1 = P.srv.add("m", "c", spec, { post: "a", message: "one" }, {}), e2 = P.srv.add("m", "c", spec, { post: "b", message: "two" }, { spam: true }), e3 = P.srv.add("m", "c", spec, { post: "a", message: "three" }, { approved: true, spam: true });
  ok("a spam entry is never approved, even if both are asked", e3.spam === true && e3.approved === false);
  ok("states: waiting, spam, approved", P.counts("m", "c").pending === 1 && P.counts("m", "c").spam === 2 && P.counts("m", "c").approved === 0);
  ok("setState moves entries and ignores bad ids", P.setState("m", "c", [e1.id, "nope", "../x"], "approved") === 1 && P.counts("m", "c").approved === 1);
  ok("approving takes an entry out of the spam folder", P.setApproved("m", "c", e2.id, true) && P.counts("m", "c").spam === 1 && P.counts("m", "c").approved === 2);
  ok("query: state, filter, paging, newest first", P.query("m", "c", { state: "approved" }).total === 2 && P.query("m", "c", { state: "all", where: { field: "post", value: "a" } }).total === 2 && P.query("m", "c", { state: "all", limit: 1, offset: 1 }).items.length === 1 && P.query("m", "c", { state: "all" }).items[0].id === e3.id);
  ok("list: filter by field, oldest-first order, count", P.srv.list("m", "c", spec, { approved: true, where: { post: "a" }, order: "asc" }).length === 1 && P.srv.count("m", "c", spec, { where: { post: "a" } }) === 2);
  let bad = null; try { P.srv.list("m", "c", spec, { where: { nope: 1 } }); } catch (e) { bad = e; } ok("filtering on a field that does not exist is refused", !!bad);
  ok("delSpam removes only spam, delMany only the listed ones", P.delSpam("m", "c") === 1 && P.delMany("m", "c", [e1.id]) === 1 && P.counts("m", "c").total === 1);
  ok("public list never includes spam or waiting entries", P.publicList("m", "c").every(e => e.approved !== false) && P.publicList("m", "c").length === 1);
  ok("entries from before 0.8.7 (no spam flag) read as waiting or approved", P.stateOf({ approved: false, v: {} }) === "pending" && P.stateOf({ approved: true, v: {} }) === "approved");

  ok("pdata: two-field filters treat an empty field as \"\", has, skip, state, remove", (() => { const sp = { fields: { post: { type: "string" }, parent: { type: "string" } }, approval: "manual", maxItems: 100 };
    const a = P.srv.add("q", "c", sp, { post: "a" }, { approved: true }), b = P.srv.add("q", "c", sp, { post: "a", parent: a.id }, { approved: true }), c = P.srv.add("q", "c", sp, { post: "a" }, { approved: true });
    return P.srv.list("q", "c", sp, { where: { post: "a", parent: "" } }).length === 2 && P.srv.list("q", "c", sp, { has: "parent" }).length === 1 && P.srv.list("q", "c", sp, { where: { post: "a", parent: "" }, skip: 1, order: "asc" }).map(x => x.id).join() === a.id
      && P.srv.state("q", "c", sp, b.id, "spam").spam === true && P.srv.remove("q", "c", sp, c.id) === true && P.srv.remove("q", "c", sp, "ffffffffff") === false; })());
  ok("pruneOrphans removes replies whose parent is gone, and replies to replies", (() => { const sp = { fields: { parent: { type: "string" }, t: { type: "string" } }, approval: "manual", maxItems: 100 };
    const a = P.srv.add("o", "c", sp, { t: "a" }, {}), b = P.srv.add("o", "c", sp, { t: "b", parent: a.id }, {}), c = P.srv.add("o", "c", sp, { t: "c", parent: b.id }, {}), d = P.srv.add("o", "c", sp, { t: "d" }, {});
    P.srv.remove("o", "c", sp, a.id); return P.pruneOrphans("o", "c", "parent") === 2 && P.counts("o", "c").total === 1; })());

  console.log("\n-- moderation page code never shows a plugin a visitor address --");
  ok("the host never passes an address to plugin code (only the one-way visitor code)", /visitor/.test(rd(path.join(APP, "plugins", "host.js"))) && !/x-real-ip|remoteAddress/.test(rd(path.join(APP, "plugins", "runner.js"))));
  H.cleanup(); process.exit(T.done());
})().catch(e => { console.error(e); process.exit(1); });
