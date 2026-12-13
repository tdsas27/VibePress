// Comments plugin end to end: the real sandbox runs the plugin's server code behind the real /x-api/ router and the real admin screens.
//   node plugin-kit/tests/comments.e2e.js
const fs = require("fs"), path = require("path");
const { load, makeCounter } = require("./harness");
const T = makeCounter(), ok = T.ok, KIT = path.join(__dirname, ".."), APP = path.join(KIT, "..", "app");
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function more(H, X) {
  const { posts, M, get, send, J, sleep, A, pdata } = X, set = v => pdata.settings.set("comments", Object.assign({ open: true, hold: true, close_days: 0, edit_minutes: 30, notify: true }, v), {});
  const fresh = async () => { await sleep(3300); };
  console.log("\n-- replies --");
  set({ hold: false }); let th = await get("hello"); let tok = th.tok; await fresh();
  let r = await send({ post: "hello", name: "Top", message: "A top level comment to answer", tok }); const top = J(r);
  ok("a new comment returns its id and an edit key (only when editing is on)", r.code === 200 && /^[a-f0-9]{10}$/.test(top.id) && /^[a-f0-9]{32}$/.test(top.edit) && top.until > Date.now());
  r = await send({ post: "hello", name: "Re", message: "This answers the first one", parent: top.id, tok }); const rep = J(r); ok("a reply to an approved top-level comment is accepted", r.code === 200 && rep.ok);
  r = await send({ post: "hello", name: "Re2", message: "This answers the answer", parent: rep.id, tok }); ok("a reply to a reply is refused (one level only)", r.code === 400 && /can no longer be replied to/.test(J(r).error));
  r = await send({ post: "hello", name: "Re3", message: "Reply to a comment that is not there", parent: "ffffffffff", tok }); ok("a reply to nothing is refused", r.code === 400);
  r = await send({ post: "hello", name: "Re4", message: "Reply with a malformed parent value", parent: "../x", tok }); ok("a malformed parent is refused", r.code === 400);
  th = await get("hello"); const t = th.items.find(c => c.id === top.id);
  ok("the thread nests the reply under its comment, and counts both", t && t.replies.length === 1 && t.replies[0].message === "This answers the first one" && !th.items.some(c => c.id === rep.id) && th.total >= 2);
  set({ hold: true }); r = await send({ post: "hello", name: "W", message: "A waiting comment nobody can answer", tok }); const waiting = J(r);
  pdata.srv.setApproved("comments", "comments", M.collections.comments, waiting.id, false);
  r = await send({ post: "hello", name: "Re5", message: "Reply to a waiting comment", parent: waiting.id, tok }); ok("a reply to a comment that is not approved is refused", r.code === 400);
  set({ hold: false });
  const other = pdata.srv.add("comments", "comments", M.collections.comments, { post: "shut", message: "Approved on another post" }, { approved: true });
  r = await send({ post: "hello", name: "Re6", message: "Reply across posts is refused", parent: other.id, tok }); ok("a reply to a comment of another post is refused", r.code === 400);
  const x = await A("GET", "/entries", { query: { id: "comments", c: "comments", s: "all" } }); ok("the moderation screen does not show the edit-key hash", !/etok/.test(x.body) && /parent:/.test(x.body));
  const ids = pdata.query("comments", "comments", { state: "all", where: { field: "post", value: "hello" } }).items;
  A && await A("POST", "/entry", { body: { id: "comments", c: "comments", e: top.id, do: "delete" } });
  ok("deleting a comment in the admin deletes its replies too", pdata.countWhere("comments", "comments", "parent", top.id) === 0 && !ids.every(e => e.id !== rep.id) && !pdata.query("comments", "comments", { state: "all" }).items.some(e => e.id === rep.id));

  console.log("\n-- commenters edit and delete their own comment --");
  set({ hold: true }); th = await get("hello"); await fresh(); tok = th.tok;
  r = await send({ post: "hello", name: "Me", message: "My own words, first draft", tok }); const mine = J(r);
  const ed = b => X.P("POST", "/comments/r/edit", { body: b, headers: { "x-real-ip": "11.0.0." + Math.floor(Math.random() * 250) } });
  r = await ed({ post: "hello", id: mine.id, tok: "0".repeat(32), message: "Someone else trying to edit" }); ok("a wrong edit key is refused", r.code === 403 && /no longer change/.test(J(r).error));
  r = await ed({ post: "hello", id: mine.id, message: "No key at all, trying to edit" }); ok("no edit key: refused", r.code === 403);
  r = await ed({ post: "shut", id: mine.id, tok: mine.edit, message: "Right key, wrong post address" }); ok("the key is only good for that comment on its post", r.code === 403);
  r = await ed({ post: "hello", id: mine.id, tok: mine.edit, message: "My own words, second draft" }); ok("the right key edits the comment; it waits again", r.code === 200 && J(r).pending === true && pdata.srv.find("comments", "comments", M.collections.comments, "id", mine.id).message === "My own words, second draft");
  set({ hold: false }); r = await ed({ post: "hello", id: mine.id, tok: mine.edit, message: "see http://a.example http://b.example http://c.example" });
  ok("an edit that adds links goes to the spam folder", J(r).pending === true && pdata.srv.find("comments", "comments", M.collections.comments, "id", mine.id).spam === true);
  r = await ed({ post: "hello", id: mine.id, tok: mine.edit, message: "A clean message again after the spam edit" }); ok("a spam entry stays spam after an edit", pdata.srv.find("comments", "comments", M.collections.comments, "id", mine.id).spam === true);
  set({ hold: true }); const rm = (b) => X.P("POST", "/comments/r/remove", { body: b, headers: { "x-real-ip": "12.0.0." + Math.floor(Math.random() * 250) } });
  r = await rm({ post: "hello", id: mine.id, tok: "1".repeat(32) }); ok("deleting needs the key too", r.code === 403 && pdata.srv.find("comments", "comments", M.collections.comments, "id", mine.id));
  r = await rm({ post: "hello", id: mine.id, tok: mine.edit }); ok("the right key deletes it", r.code === 200 && !pdata.srv.find("comments", "comments", M.collections.comments, "id", mine.id));
  const raw = require("fs").readFileSync(require("path").join(H.tmp, "data", "plugin-data", "comments.json"), "utf8"); ok("the edit key itself is never stored, only a hash", !raw.includes(mine.edit) && !raw.includes(top.edit));
  { const live = pdata.srv.add("comments", "comments", M.collections.comments, { post: "hello", message: "Still here and waiting" }, {});
    const g = JSON.parse((await X.P("GET", "/comments/r/thread", { query: { post: "hello", mine: live.id + "," + mine.id + ",../x,ffffffffff" } })).body);
    ok("the page can ask which of its own waiting comments still exist (the deleted ones are reported gone, bad ids ignored)", g.gone.includes(mine.id) && g.gone.includes("ffffffffff") && !g.gone.includes(live.id) && g.gone.length === 2, JSON.stringify(g.gone)); }
  set({ hold: true, edit_minutes: 0 }); th = await get("hello"); await fresh(); ok("with editing off, thread says so and no key is issued", th.edit === false);
  r = await send({ post: "hello", name: "N", message: "No edit key is handed out now", tok: th.tok }); ok("...", r.code === 200 && J(r).edit === undefined && J(r).id === undefined);
  r = await ed({ post: "hello", id: "aaaaaaaaaa", tok: mine.edit, message: "Editing is switched off now" }); ok("edits are refused when switched off", r.code === 403);
  set({ hold: true, edit_minutes: 0.002 }); th = await get("hello"); await fresh(); r = await send({ post: "hello", name: "T", message: "This one can only be edited briefly", tok: th.tok }); const brief = J(r);
  await sleep(300); r = await ed({ post: "hello", id: brief.id, tok: brief.edit, message: "Too late to change this one now" }); ok("the edit window ends", r.code === 403);
  set({});

  console.log("\n-- close after N days --");
  posts.old = { slug: "old", title: "Old", comments: true, published: Date.now() - 40 * 86400000 }; posts.fresh = { slug: "fresh", title: "Fresh", comments: true, published: Date.now() - 2 * 86400000 };
  th = await get("old"); ok("with no limit an old post is open", th.open === true);
  set({ close_days: 30 }); th = await get("old"); ok("a 40-day-old post is closed at 30 days", th.open === false && !th.tok); th = await get("fresh"); ok("a 2-day-old post is still open", th.open === true);
  th = await get("fresh"); await fresh(); r = await send({ post: "old", name: "A", message: "Comment on a post that is too old", tok: th.tok }); ok("the server refuses a comment on a closed-by-age post", r.code === 403);
  posts.nodate = { slug: "nodate", title: "N", comments: true, published: 0 }; th = await get("nodate"); ok("a post with no date is never closed by age", th.open === true); set({});

  console.log("\n-- paging past 200: older comments --");
  for (let i = 0; i < 120; i++) pdata.srv.add("comments", "comments", M.collections.comments, { post: "fresh", name: "P" + i, message: "paging comment number " + String(i).padStart(3, "0") }, { approved: true });
  const pg1 = await get("fresh"); ok("the first page is the newest 50, oldest first, and says there are more", pg1.items.length === 50 && pg1.more === true && pg1.items[49].message.endsWith("119") && pg1.items[0].message.endsWith("070") && pg1.total === 120);
  const pg2 = JSON.parse((await X.P("GET", "/comments/r/thread", { query: { post: "fresh", skip: "50" } })).body); ok("skip=50 gives the 50 before them", pg2.items.length === 50 && pg2.items[49].message.endsWith("069") && pg2.more === true);
  const pg3 = JSON.parse((await X.P("GET", "/comments/r/thread", { query: { post: "fresh", skip: "100" } })).body); ok("the last page has the remaining 20 and no more", pg3.items.length === 20 && pg3.more === false && pg3.items[0].message.endsWith("000"));

  console.log("\n-- email to the owner --");
  const mailer = require(require("path").join(__dirname, "..", "..", "app", "mailer.js")), got = []; mailer._setTransport({ sendMail: async m => { got.push(m); } });
  delete process.env.SMTP_URL; ok("not set up: nothing is sent and nothing breaks", mailer.configured() === false && (await mailer.toOwner("comments", "s", "t")) === false);
  process.env.SMTP_URL = "smtp://u:p@mail.example.com:587"; process.env.NOTIFY_EMAIL = "owner@example.org"; ok("configured with SMTP_URL and a valid NOTIFY_EMAIL", mailer.configured() === true);
  X.host.stop("comments"); await sleep(300); set({ hold: true, notify: true }); th = await get("hello"); await fresh();   // (a restart clears the 10-minute email timer)
  r = await send({ post: "hello", name: "Mailer\r\nBcc: x@evil.test", message: "Please let the owner know about this", tok: th.tok });
  for (let i = 0; i < 30 && !got.length; i++) await sleep(100);
  ok("a waiting comment sends one email, to the owner only", got.length === 1 && got[0].to === "owner@example.org" && !/evil/.test(got[0].to + got[0].subject) && got[0].subject === "A comment is waiting for approval" && /Please let the owner know/.test(got[0].text), JSON.stringify(got));
  r = await send({ post: "hello", name: "M2", message: "A second one right after the first", tok: th.tok }); await sleep(300); ok("a second comment within 10 minutes sends no second email", got.length === 1);
  ok("the mail text has no control characters from the visitor", !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(got[0].text) && !/\r/.test(got[0].subject));
  ok("a plugin cannot pick the address (host call takes only subject and text)", /toOwner\s*=\s*async \(pluginId, subject, text\)/.test(require("fs").readFileSync(require("path").join(__dirname, "..", "..", "app", "mailer.js"), "utf8")));
  for (let i = 0; i < 8; i++) await mailer.toOwner("flooder", "s", "t"); ok("a plugin may send 6 emails an hour at most", got.filter(m => m.subject === "s").length === 6);
  mailer._setTransport(null); delete process.env.SMTP_URL; delete process.env.NOTIFY_EMAIL; set({});
}

(async () => {
  const posts = { hello: { slug: "hello", title: "Hello", comments: true }, shut: { slug: "shut", title: "Shut", comments: false } };
  const H = load({ getPost: slug => posts[slug] || null }), { tmp, A, P, registry, pdata, host } = H;
  const man = H.pkg.inspectDir(path.join(KIT, "examples", "comments"), H.manifest.current());
  ok("the plugin package passes the checks", man.ok, JSON.stringify(man.errors));
  registry.install({ base: path.join(KIT, "examples", "comments"), manifest: man.manifest, hash: "t", zipPath: path.join(KIT, "examples", "comments", "plugin.json"), granted: man.manifest.permissions });
  const M = man.manifest;
  ok("collection is closed to direct public use (publicRead/publicWrite off)", M.collections.comments.publicRead === false && M.collections.comments.publicWrite === false);
  ok("held for approval by default", M.collections.comments.approval === "manual" && M.settings.fields.hold.default === true);
  ok("asks only for posts:read and mail:owner (email to the owner, nobody else)", JSON.stringify(M.permissions) === '["posts:read","mail:owner"]');
  ok("the dashboard tile is declared", M.dashboard && M.dashboard.collection === "comments" && M.dashboard.label === "Comments");

  const get = async (post, ip) => JSON.parse((await P("GET", "/comments/r/thread", { query: { post }, headers: { "x-real-ip": ip || "5.5.5.5" } })).body);
  let fresh = 0; const send = (body, ip) => P("POST", "/comments/r/submit", { body, headers: { "x-real-ip": ip || "10.1." + Math.floor(++fresh / 250) + "." + (fresh % 250) } });   // each call is a new visitor unless an address is given
  const J = r => JSON.parse(r.body);

  console.log("\n-- the thread --");
  let r = await P("GET", "/comments/r/thread", { query: { post: "nope" } }); ok("unknown post: 404", r.code === 404);
  r = await P("GET", "/comments/r/thread", { query: { post: "../etc" } }); ok("bad address: 404", r.code === 404);
  let th = await get("hello"); ok("open post: open, token issued, no comments yet", th.open === true && /^[0-9a-z]+\.[0-9a-f]{32}$/.test(th.tok) && th.total === 0 && th.hold === true, JSON.stringify(th));
  ok("no Turnstile key means no site key sent", th.sitekey === "");
  const tok = th.tok;

  console.log("\n-- spam controls (the same ones as the feedback form) --");
  r = await send({ post: "hello", name: "A", message: "A fine comment here", tok: "" }); ok("no form token: refused, form asks to retry", r.code === 400 && J(r).retry === true, r.body);
  r = await send({ post: "hello", name: "A", message: "A fine comment here", tok }); ok("sent within 3 seconds: refused (minimum fill time)", r.code === 400 && /try again/i.test(J(r).error), r.body);
  r = await send({ post: "other", name: "A", message: "A fine comment here", tok }); ok("token for another post is not valid", r.code === 404 || r.code === 400);
  console.log("  (waiting 3.3 seconds for the fill-time rule)"); await sleep(3300);
  r = await send({ post: "hello", name: "A", message: "A fine comment here", tok: tok.replace(/.$/, c => c === "0" ? "1" : "0") }); ok("forged token: refused", r.code === 400 && J(r).retry === true);
  r = await send({ post: "hello", name: "Bot", message: "buy things now please", website: "http://spam", tok }); ok("honeypot filled: bot is told it worked", r.code === 200 && J(r).ok && J(r).pending, r.body);
  ok("...and nothing was stored", pdata.counts("comments", "comments").total === 0);
  r = await send({ post: "hello", name: "A", message: "hi", tok }); ok("too short: asks for more", r.code === 400 && /little more/.test(J(r).error));
  r = await send({ post: "hello", name: "Ann <b>x</b>", message: "First real <script>alert(1)</script> comment\n\n\n\nsecond line", tok }); ok("valid comment accepted and held", r.code === 200 && J(r).ok && J(r).pending === true, r.body);
  ok("held comments are not shown", (await get("hello")).total === 0);
  r = await send({ post: "hello", name: "Spammer", message: "see http://a.example http://b.example www.c.example", tok }, "6.6.6.6"); ok("3 links: same answer as a held comment (bots learn nothing)", r.code === 200 && J(r).pending === true && J(r).ok);
  r = await send({ post: "hello", name: "Ann", message: "First real <script>alert(1)</script> comment\n\nsecond line", tok }, "6.6.6.7"); ok("duplicate text: same answer", r.code === 200 && J(r).pending === true);
  let n = pdata.counts("comments", "comments"); ok("filtered ones went to the spam folder, the real one waits", n.spam === 2 && n.pending === 1 && n.approved === 0, JSON.stringify(n));
  r = await send({ post: "hello", name: "http://a.ex http://b.ex http://c.ex", message: "A normal looking message", tok }, "6.6.6.8"); ok("links in the name count too", pdata.counts("comments", "comments").spam === 3);
  for (let i = 0; i < 5; i++) await send({ post: "hello", name: "Rate", message: "rate limit message number " + i, tok }, "7.7.7.7");
  r = await send({ post: "hello", name: "Rate", message: "the sixth message from one place", tok }, "7.7.7.7"); ok("rate limit: the 6th in an hour is refused (5 an hour, like feedback)", r.code === 429, r.body);
  r = await send({ post: "hello", name: "Other", message: "a different visitor is fine", tok }, "8.8.8.8"); ok("another visitor is not affected", r.code === 200);

  console.log("\n-- approval, switches, settings --");
  r = await A("GET", "/entries", { query: { id: "comments", c: "comments", s: "pending" } });
  { const c = pdata.counts("comments", "comments"); ok("moderation screen: tabs with counts", r.body.includes(`<strong>Waiting (${c.pending})</strong>`) && r.body.includes(`Spam (${c.spam})</a>`) && c.spam === 3, r.body.slice(0, 400)); }
  ok("moderation screen escapes comment text", /&lt;script&gt;alert\(1\)/.test(r.body) && !/<script>alert\(1\)/.test(r.body));
  ok("the post is a link", /href="\/blog\/hello"/.test(r.body));
  const ids = [...r.body.matchAll(/name="e" value="([a-f0-9]{10})" form="bulk"/g)].map(m => m[1]); ok("every waiting comment has a tick box", ids.length === pdata.counts("comments", "comments").pending, ids.length);
  const first = pdata.query("comments", "comments", { state: "pending" }).items.find(e => /First real/.test(e.v.message)).id;
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "pending", e: [first], do: "approve" } }); ok("bulk approve works", /done=1/.test(r.loc), r.loc);
  th = await get("hello"); ok("approved comment shows, oldest first, text unchanged", th.total === 1 && th.items[0].message.includes("<script>alert(1)</script>") && !/\n\n\n/.test(th.items[0].message), JSON.stringify(th.items));
  ok("the thread never exposes anything but id, name, time, text", Object.keys(th.items[0]).sort().join() === "at,id,message,name,replies" && !JSON.stringify(th).includes("etok"));
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "pending", do: "spam" } }); ok("bulk action with nothing ticked says so", r.code === 400 && /Tick at least one/.test(r.body));
  const pend = pdata.query("comments", "comments", { state: "pending" }).items.map(e => e.id);
  const sp0 = pdata.counts("comments", "comments").spam;
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "pending", e: pend.slice(0, 2), do: "spam" } }); ok("bulk spam works", pdata.counts("comments", "comments").spam === sp0 + 2, JSON.stringify(pdata.counts("comments", "comments")));
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "spam", e: ["zzzz", "../x", ...pend.slice(0, 1)], do: "unspam" } }); ok("bulk 'not spam' ignores bad ids and restores the good one", pdata.counts("comments", "comments").spam === sp0 + 1);
  const total0 = pdata.counts("comments", "comments").total;
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "pending", e: pend.slice(2, 4), do: "delete" } }); ok("bulk delete asks first", r.code === 200 && /cannot be undone/.test(r.body) && pdata.counts("comments", "comments").total === total0, r.body.slice(0, 200));
  const before = pdata.counts("comments", "comments").total;
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "pending", e: pend.slice(2, 4), do: "delete", confirm: "1" } }); ok("bulk delete after the confirmation", pdata.counts("comments", "comments").total === before - 2);
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "spam", do: "delete-spam" } }); ok("delete-all-spam asks first and names the number", /Delete \d+ spam/.test(r.body) && /cannot be undone/.test(r.body));
  r = await A("POST", "/entries/bulk", { body: { id: "comments", c: "comments", s: "spam", do: "delete-spam", confirm: "1" } }); ok("delete-all-spam empties only the spam folder", pdata.counts("comments", "comments").spam === 0 && pdata.counts("comments", "comments").approved === 1);
  r = await A("GET", "/entries", { query: { id: "comments", c: "comments", s: "approved", f: "post", v: "hello" } }); ok("filter by post works", /Showing only post = <strong>hello/.test(r.body));

  console.log("\n-- a post with comments switched off, and the site-wide switch --");
  r = await send({ post: "shut", name: "A", message: "Trying on a closed post" }); ok("closed post refuses new comments", r.code === 403 && /closed/i.test(J(r).error));
  th = await get("shut"); ok("closed post: thread says closed, no token", th.open === false && !th.tok);
  pdata.srv.add("comments", "comments", M.collections.comments, { post: "shut", name: "Old", message: "Said before it closed" }, { approved: true });
  th = await get("shut"); ok("approved comments stay visible when closed", th.open === false && th.total === 1);
  let st = pdata.settings.get("comments"); pdata.settings.set("comments", { open: false, hold: true }, {});
  r = await send({ post: "hello", name: "A", message: "Site-wide switch is off", tok }, "9.1.1.1"); ok("site-wide switch off: refused", r.code === 403);
  pdata.settings.set("comments", { open: true, hold: false }, {});
  r = await send({ post: "hello", name: "Quick", message: "No approval needed here", tok }, "9.1.1.2"); ok("hold off: comment passes straight to the page", J(r).pending === false && (await get("hello")).items.some(c => c.name === "Quick"), r.body);
  r = await send({ post: "hello", name: "Quick", message: "see http://a.example http://b.example http://c.example", tok }, "9.1.1.3"); ok("hold off: spam is still caught", J(r).pending === true && !(await get("hello")).items.some(c => /a\.example/.test(c.message)));
  pdata.settings.set("comments", { open: true, hold: true }, {});

  console.log("\n-- direct access to the collection is closed --");
  r = await P("POST", "/comments/data/comments", { body: { post: "hello", message: "bypass the filters" } }); ok("public POST to the collection: refused", r.code === 403);
  r = await P("GET", "/comments/data/comments"); ok("public GET of the collection: refused", r.code === 403);

  console.log("\n-- Turnstile is the same optional check as the feedback form --");
  process.env.TURNSTILE_SECRET = "test-secret"; process.env.TURNSTILE_SITEKEY = "0xSITEKEY";
  th = await get("hello"); ok("with keys set, the site key is sent to the form", th.sitekey === "0xSITEKEY" && !JSON.stringify(th).includes("test-secret"));
  await sleep(3300);
  r = await send({ post: "hello", name: "A", message: "Without the human check", tok: th.tok }, "9.2.2.2"); ok("no check answer: refused", r.code === 400 && /human check/.test(J(r).error), r.body);
  delete process.env.TURNSTILE_SECRET; delete process.env.TURNSTILE_SITEKEY;

  console.log("\n-- no visitor IP is stored --");
  const file = path.join(tmp, "data", "plugin-data", "comments.json"), raw = fs.readFileSync(file, "utf8");
  ok("no IPv4 address anywhere in the stored data", !/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/.test(raw.replace(/"at":"[^"]+"/g, "")), (raw.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/) || [""])[0]);
  const rec = JSON.parse(raw).col.comments[0]; ok("each entry holds only id, time, state and the three fields", Object.keys(rec).every(k => ["id", "at", "approved", "spam", "v"].includes(k)) && Object.keys(rec.v).every(k => ["post", "name", "message", "parent", "etok"].includes(k)) && !/^[0-9a-f]{32}$/.test(rec.v.etok || ""), JSON.stringify(rec));
  ok("no key-value data (so no secret) is kept in the plugin's data", !JSON.parse(raw).kv || Object.keys(JSON.parse(raw).kv).length === 0);
  const log = host.status("comments").log.join("\n"); ok("the plugin log has no IPs", !/\d+\.\d+\.\d+\.\d+/.test(log), log);
  const code = fs.readFileSync(path.join(KIT, "examples", "comments", "server.js"), "utf8"); ok("plugin code never reads an address header", !/x-real-ip|remoteAddress|req\.ip|x-forwarded/i.test(code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")));

  console.log("\n-- posts renamed and deleted --");
  const mine = () => pdata.countWhere("comments", "comments", "post", "hello");
  const c0 = mine(); H.mod.postChanged({ type: "renamed", from: "hello", to: "hello-again" });
  ok("renaming a post moves its comments", mine() === 0 && pdata.countWhere("comments", "comments", "post", "hello-again") === c0 && c0 > 0);
  ok("the count shown before deleting is right", H.mod.postEntries("hello-again") === c0);
  H.mod.postChanged({ type: "deleted", from: "hello-again" }); ok("deleting a post deletes its comments", pdata.countWhere("comments", "comments", "post", "hello-again") === 0 && pdata.countWhere("comments", "comments", "post", "shut") === 1);

  console.log("\n-- dashboard count --");
  pdata.srv.add("comments", "comments", M.collections.comments, { post: "shut", message: "waiting one" }, {}); pdata.srv.add("comments", "comments", M.collections.comments, { post: "shut", message: "waiting two" }, { spam: true });
  const d = H.mod.dashboard(); ok("dashboard counts waiting comments, not spam", d.waiting === 1 && d.tiles.length === 1 && d.tiles[0].waiting === 1 && d.tiles[0].label === "Comments", JSON.stringify(d));
  r = await A("GET", "/"); ok("plugins page shows waiting and spam counts, no 'needs setup' nag", /1 waiting/.test(r.body) && /1 spam/.test(r.body) && !/Needs setup/.test(r.body));

  console.log("\n-- a flood of junk cannot push out approved comments --");
  const spec = { fields: { post: { type: "string", max: 80 }, message: { type: "string", max: 100 } }, approval: "manual", maxItems: 4 };
  pdata.srv.add("flood", "c", spec, { post: "a", message: "approved one" }, { approved: true });
  pdata.srv.add("flood", "c", spec, { post: "a", message: "approved two" }, { approved: true });
  for (let i = 0; i < 20; i++) pdata.srv.add("flood", "c", spec, { post: "a", message: "junk " + i }, { spam: true });
  ok("approved entries survive 20 junk entries on a list of 4", pdata.counts("flood", "c").approved === 2 && pdata.counts("flood", "c").total === 4, JSON.stringify(pdata.counts("flood", "c")));
  pdata.srv.add("flood", "c", spec, { post: "a", message: "waiting" }, {}); pdata.srv.add("flood", "c", spec, { post: "a", message: "junk again" }, { spam: true });
  ok("spam goes first, then waiting ones", pdata.counts("flood", "c").approved === 2 && pdata.counts("flood", "c").total === 4);

  console.log("\n-- review screen tells the owner what they are installing --");
  const staged = require(path.join(APP, "plugins", "manifest.js")); ok("posts:read is described in plain words", /title and address of your published blog posts/.test(staged.describePerm("posts:read")));

    await more(H, { posts, M, get, send, J, sleep, A, P, pdata, host, registry });
  H.cleanup(); process.exit(T.done());
})().catch(e => { console.error(e); process.exit(1); });
