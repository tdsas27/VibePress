/* Comments: the server part. Runs in the VibePress plugin sandbox (no files, no internet, no environment).
   Collection "comments" holds the entries; the public never reads or writes it directly (publicRead and publicWrite are off in plugin.json),
   so every comment passes the checks below. Spam controls are the same as the feedback form: a hidden honeypot field, a minimum fill
   time, a link and duplicate filter, a rate limit of 5 an hour per visitor, and the optional Cloudflare Turnstile check (set up once in .env).
   No IP address is read or stored: VibePress hands this code only a one-way visitor code, which is kept in memory for the rate limit and never saved. */
const crypto = require("crypto");

module.exports = vp => {
  const SLUG = /^[a-z0-9-]{1,80}$/, EID = /^[a-f0-9]{10}$/, MIN_FILL_MS = 3000, MAX_AGE_MS = 6 * 3600 * 1000, HOUR = 3600 * 1000, PER_HOUR = 5, PAGE = 50, MAIL_GAP = 10 * 60 * 1000;
  const secret = crypto.randomBytes(32).toString("hex");              // signs the "form was shown at" time; new at every start, so an old form just asks the visitor to send again
  const sign = (slug, t) => crypto.createHmac("sha256", secret).update(slug + "|" + t).digest("hex").slice(0, 32);
  const token = slug => { const t = Date.now().toString(36); return t + "." + sign(slug, t); };
  const tokenState = (slug, tok) => {                                   // "ok", "early" (under 3 seconds), or "bad" (missing, forged, for another post, too old)
    const m = /^([0-9a-z]{6,12})\.([0-9a-f]{32})$/.exec(String(tok || "")); if (!m) return "bad";
    const a = Buffer.from(sign(slug, m[1])), b = Buffer.from(m[2]); if (!crypto.timingSafeEqual(a, b)) return "bad";
    const age = Date.now() - parseInt(m[1], 36); return age > MAX_AGE_MS || age < 0 ? "bad" : age < MIN_FILL_MS ? "early" : "ok";
  };
  const hash = k => crypto.createHash("sha256").update(String(k)).digest("hex");   // the edit key is stored only as this hash
  const sameHash = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && a.length > 0 && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

  const sent = new Map();                                               // visitor code -> times of recent submissions (memory only)
  const limited = visitor => {
    const now = Date.now(), list = (sent.get(visitor) || []).filter(t => now - t < HOUR);
    if (list.length >= PER_HOUR) { sent.set(visitor, list); return true; }
    list.push(now); sent.set(visitor, list);
    if (sent.size > 5000) for (const [k, v] of sent) if (!v.some(t => now - t < HOUR)) sent.delete(k);
    return false;
  };

  const clip = (s, n) => String(s == null ? "" : s).replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
  const links = s => (s.match(/https?:\/\/|www\./gi) || []).length;
  const num = (v, d) => (typeof v === "number" && isFinite(v) ? v : d);
  const mine = async (slug, settings) => {                              // the post (live ones only) and whether it takes new comments: site switch, post switch, age
    const post = await vp.posts.get(slug); if (!post) return null;
    const days = num(settings.values.close_days, 0), old = days > 0 && post.published && Date.now() - post.published > days * 86400000;
    return { post, open: settings.values.open !== false && post.comments !== false && !old };
  };
  const pub = c => ({ id: c.id, name: c.name || "", at: c.at, message: c.message });
  let lastMail = 0;
  const tell = async (post, name, message, settings) => {               // one short email to the owner at most every 10 minutes (the dashboard count is always right)
    if (settings.values.notify === false || Date.now() - lastMail < MAIL_GAP) return;
    lastMail = Date.now();
    try { const n = await vp.data.count("comments", { approved: false, spam: false });
      await vp.mail.owner("A comment is waiting for approval", `${n} comment${n === 1 ? " is" : "s are"} waiting for your approval.\n\nNewest, on "${post.title}", from ${name || "Anonymous"}:\n${message.slice(0, 300)}\n\nOpen your admin and look for the Comments tile on the dashboard.`); } catch {}
  };
  const own = async (b, settings) => {                                  // an edit or delete: the post, the comment, and proof of the edit key within the time allowed
    const slug = b && String(b.post || ""), id = b && String(b.id || ""), mins = num(settings.values.edit_minutes, 30);
    if (!b || !SLUG.test(slug) || !EID.test(id)) return { fail: { status: 400, json: { error: "That could not be read." } } };
    const p = await mine(slug, settings); if (!p) return { fail: { status: 404, json: { error: "That post was not found." } } };
    const c = mins > 0 && await vp.data.find("comments", "id", id), no = { status: 403, json: { error: "You can no longer change this comment." } };
    if (!c || c.post !== slug || !sameHash(c.etok, hash(b.tok || "")) || Date.now() - Date.parse(c.at) > mins * 60000) return { fail: no };
    return { c, p, slug, mins };
  };

  vp.route("GET", "/thread", async req => {
    const slug = String(req.query.post || ""), skip = Math.max(parseInt(req.query.skip, 10) || 0, 0);
    if (!SLUG.test(slug)) return { status: 404, json: { error: "Not found" } };
    const settings = await vp.settings.get(), p = await mine(slug, settings);
    if (!p) return { status: 404, json: { error: "Not found" } };
    const top = { post: slug, parent: "" }, tops = await vp.data.list("comments", { approved: true, where: top, limit: PAGE, skip, order: "asc" });
    const topTotal = await vp.data.count("comments", { approved: true, where: top }), total = await vp.data.count("comments", { approved: true, where: { post: slug } });
    const ids = new Set(tops.map(c => c.id)), replies = tops.length ? (await vp.data.list("comments", { approved: true, where: { post: slug }, has: "parent", limit: 200, order: "asc" })).filter(c => ids.has(c.parent)) : [];
    const out = { open: p.open, hold: settings.values.hold !== false, total, skip, more: topTotal > skip + tops.length, edit: num(settings.values.edit_minutes, 30) > 0,
      items: tops.map(c => Object.assign(pub(c), { replies: replies.filter(r => r.parent === c.id).map(pub) })) };
    if (p.open) { const h = await vp.human.config(); out.tok = token(slug); out.sitekey = h.required ? h.sitekey : ""; }
    const ask = String(req.query.mine || "").split(",").filter(x => EID.test(x)).slice(0, 10);               // the visitor's own waiting comments: do they still exist? (a spam-filtered one answers like a waiting one)
    if (ask.length) { out.gone = []; for (const id of ask) { const c = await vp.data.find("comments", "id", id); if (!c || c.post !== slug) out.gone.push(id); } }
    return { json: out };
  });

  vp.route("POST", "/submit", async req => {
    const b = req.body, slug = b && String(b.post || "");
    if (!b || !SLUG.test(slug)) return { status: 400, json: { error: "That comment could not be read." } };
    const settings = await vp.settings.get(), p = await mine(slug, settings);
    if (!p) return { status: 404, json: { error: "That post was not found." } };
    if (!p.open) return { status: 403, json: { error: "Comments are closed on this post." } };
    if (limited(req.visitor)) return { status: 429, json: { error: "Too many comments from your network. Please try again later." } };        // same limit as the feedback form: 5 an hour
    if (b.website) return { json: { ok: true, pending: true } };                                                                              // honeypot: pretend success to bots, keep nothing
    const t = tokenState(slug, b.tok);
    if (t !== "ok") return { status: 400, json: { error: t === "early" ? "Please try again." : "The form timed out. Please press Send again.", retry: true } };   // minimum fill time (3 seconds)
    if (!(await vp.human.verify(b["cf-turnstile-response"]))) return { status: 400, json: { error: "Please complete the human check and try again." } };
    const name = clip(b.name, 60).replace(/\n/g, " "), message = clip(b.message, 1000), parent = String(b.parent || "");
    if (message.length < 5) return { status: 400, json: { error: "Please write a little more." } };
    if (parent) {                                                                                                                              // a reply: to an approved top-level comment on this same post
      const pc = EID.test(parent) && await vp.data.find("comments", "id", parent);
      if (!pc || !pc.approved || pc.post !== slug || pc.parent) return { status: 400, json: { error: "That comment can no longer be replied to." } };
    }
    const dup = await vp.data.find("comments", "message", message);
    const spam = links(message) + links(name) > 2 || !!dup;                                                                                    // link and duplicate filter: kept in the spam folder, not shown
    const hold = settings.values.hold !== false, mins = num(settings.values.edit_minutes, 30), key = mins > 0 ? crypto.randomBytes(16).toString("hex") : "";
    const values = { post: slug, name, message }; if (parent) values.parent = parent; if (key) values.etok = hash(key);
    let c; try { c = await vp.data.add("comments", values, { approved: !spam && !hold, spam }); }
    catch (e) { return { status: 503, json: { error: "Comments are paused right now. Please try again later." } }; }
    if (!spam && hold) await tell(p.post, name, message, settings);
    const out = { ok: true, pending: spam || hold };                                                                                           // a spam-filtered comment gets the same answer as a held one
    if (key) { out.id = c.id; out.edit = key; out.until = Date.now() + mins * 60000; }
    return { json: out };
  });

  vp.route("POST", "/edit", async req => {                                                                                                     // the commenter changes their own comment (an edited one waits for approval again)
    const settings = await vp.settings.get(), o = await own(req.body, settings); if (o.fail) return o.fail;
    if (limited(req.visitor)) return { status: 429, json: { error: "Too many changes from your network. Please try again later." } };
    const name = clip(req.body.name, 60).replace(/\n/g, " "), message = clip(req.body.message, 1000);
    if (message.length < 5) return { status: 400, json: { error: "Please write a little more." } };
    const dup = await vp.data.find("comments", "message", message), spam = !!o.c.spam || links(message) + links(name) > 2 || (!!dup && dup.id !== o.c.id), hold = settings.values.hold !== false;
    await vp.data.update("comments", o.c.id, { name, message });
    await vp.data.state("comments", o.c.id, spam ? "spam" : hold ? "pending" : "approved");
    if (!spam && hold) await tell(o.p.post, name, message, settings);
    return { json: { ok: true, pending: spam || hold } };
  });

  vp.route("POST", "/remove", async req => {                                                                                                   // the commenter deletes their own comment (and the replies to it)
    const settings = await vp.settings.get(), o = await own(req.body, settings); if (o.fail) return o.fail;
    for (const r of await vp.data.list("comments", { where: { post: o.slug, parent: o.c.id }, limit: 200 })) await vp.data.remove("comments", r.id);
    await vp.data.remove("comments", o.c.id);
    return { json: { ok: true } };
  });
};
