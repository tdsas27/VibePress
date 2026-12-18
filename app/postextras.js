/* Site-wide switches for the parts of a post page that were added in 0.28.0 (Admin > Layout > "Post pages"). Saved in data/postextras.json.
   Every switch is OFF until the owner turns it on, so a site that upgrades looks exactly as it did. */
const store = require("./store");
const FILE = "postextras.json";
const KEYS = [
  ["related", "Related posts", "Up to three posts that share tags (then categories) with this one, in the same language, below the post."],
  ["prevnext", "Previous and next post", "Links to the post before and after this one in the same language."],
  ["readtime", "Reading time", "Shows \"4 min read\" next to the date, worked out from the text."],
  ["toc", "Contents list", "A list of the headings (h2 and h3) at the top of a post with two or more. A post can override this."],
  ["breadcrumbs", "Visible breadcrumb line", "A line such as Home > Blog > Category above posts, category pages and pages. The hidden breadcrumb data for search engines is always on."],
  ["homeFeatured", "Featured posts first in the home page strip", "The latest-posts strip on the home page and section pages shows featured posts first."]];
const DEFAULTS = Object.fromEntries(KEYS.map(k => [k[0], false]));
let cache = null, cacheKey = "";
const stamp = () => { try { const s = require("fs").statSync(store.file(FILE)); return s.size + ":" + s.mtimeMs; } catch { return "-"; } };
function read() {
  const k = stamp(); if (cache && k === cacheKey) return cache;
  const raw = store.read(FILE, {}), o = {}; for (const [key] of KEYS) o[key] = raw && raw[key] === true;
  cache = Object.freeze(o); cacheKey = k; return cache;
}
function save(body) {                                              // a form: a ticked box sends "1"; anything else is off
  const o = {}; for (const [key] of KEYS) o[key] = !!body && (body[key] === "1" || body[key] === true);
  store.write(FILE, o); cache = null; return read();
}
module.exports = { read, save, KEYS, DEFAULTS, FILE };
