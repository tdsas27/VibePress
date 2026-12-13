/* Draft preview links: a secret, expiring address that lets someone who is not signed in read ONE post that is not public yet.

   A post file may carry   preview: { token, created, expires }   (token: 48 hex characters = 24 random bytes; created and expires: UTC
   ISO times). Nothing else in VibePress reads this field: the blog list, tag pages, RSS, recent.json, the sitemap, social suggestions,
   site search and the content context pack all decide what is public from schedule.js alone, so a preview link cannot make a draft
   appear in any of them. This module only says whether a link is usable, and makes new ones.
   The check is made when the link is opened (Date.now()), so an expired link needs no clean-up job and no file is rewritten. */
const crypto = require("crypto"), sched = require("./schedule");

const TOKEN = /^[a-f0-9]{48}$/;
const DAYS = [1, 3, 7, 14, 30], DEFAULT_DAYS = 7;          // choices offered in the admin; 30 days is the longest
const newToken = () => crypto.randomBytes(24).toString("hex");
const isToken = v => typeof v === "string" && TOKEN.test(v);

// "none" (no link, or a record that is not usable), "active", or "expired"
const stateOf = (rec, now = Date.now()) => {
  const v = rec && typeof rec === "object" ? rec.preview : null;
  if (!v || typeof v !== "object" || !isToken(v.token)) return "none";
  const t = sched.parseInstant(v.expires);
  return t === null ? "none" : t > now ? "active" : "expired";                  // an expiry that cannot be read never opens anything
};
const expiresMs = rec => stateOf(rec, 0) === "none" ? 0 : sched.parseInstant(rec.preview.expires);

// make(days) -> the value to store in post.preview. An unknown number of days becomes the default (7).
const make = (days, now = Date.now()) => {
  const d = DAYS.includes(Number(days)) ? Number(days) : DEFAULT_DAYS;
  return { token: newToken(), created: new Date(now).toISOString(), expires: new Date(now + d * 864e5).toISOString() };
};

// The link is retired, not carried over, once the post is (or was) public: a post that has been live and is saved again starts clean.
const keepOnSave = (old, nextStatus, now = Date.now()) => !!old && stateOf(old, 0) !== "none" && !sched.isLive(old, now) && nextStatus !== "published";

// Hides the secret part of a link in text that an admin page prints (traffic and firewall lists).
const mask = s => String(s).replace(/(\/blog\/preview\/)[^\/?#\s"']+/g, "$1…");

module.exports = { TOKEN, DAYS, DEFAULT_DAYS, newToken, isToken, stateOf, expiresMs, make, keepOnSave, mask };
