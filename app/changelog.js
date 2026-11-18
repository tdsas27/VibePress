/* Admin > Changelog: shows CHANGELOG.md (newest release first) inside the admin, so you can see what changed in each version without
   opening files. The file ships in every release and is copied next to VERSION by install.sh and update.sh. */
const express = require("express"), fs = require("fs"), path = require("path");
const { marked } = require("marked"), sanitizeHtml = require("sanitize-html");
const UI = require("./ui"), { current: currentVersion } = require("./plugins/manifest");

module.exports = ({ page, h1, esc, hidden, verifyCsrf }) => {
  const FILES = () => [path.join(process.env.VIBEPRESS_DIR || "/var/www/vibepress", "CHANGELOG.md"), path.join(__dirname, "..", "CHANGELOG.md")];
  const read = () => { for (const f of FILES()) { try { const t = fs.readFileSync(f, "utf8"); if (t.trim()) return t; } catch { /* try the next place */ } } return ""; };
  const render = md => sanitizeHtml(marked.parse(md, { gfm: true }), { allowedTags: ["h1", "h2", "h3", "p", "ul", "ol", "li", "strong", "em", "code", "a", "br"],
    allowedAttributes: { a: ["href", "rel", "target"] }, allowedSchemes: ["https"], transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener", target: "_blank" }) } });
  const admin = express.Router();
  admin.get("/", (req, res) => {
    const md = read(), cur = currentVersion();
    res.send(page("Changelog", `${h1("Changelog")}<p><a href="/admin/">&larr; Dashboard</a> &middot; <a href="/admin/settings/">Settings</a></p>
<p class="meta">What changed in each version of VibePress, newest first. You are running version <strong>${esc(cur)}</strong>.</p>
${md ? `<div class="clog">${render(md)}</div>` : '<p class="note">CHANGELOG.md was not found on this server. Run the updater once to install it.</p>'}
<style>.clog{max-width:52rem}.clog h1{display:none}.clog h2{margin:2rem 0 .5rem;font-size:1.5rem;color:var(--yellow);border-bottom:2px solid var(--line);padding-bottom:.3rem}.clog h3{margin:1rem 0 .3rem;color:var(--blue)}.clog li{margin:.4rem 0}.clog code{background:var(--card);padding:.05rem .35rem;border-radius:.4rem;font-size:.9em}</style>`, { head: UI }));
  });
  return { admin, read };
};
