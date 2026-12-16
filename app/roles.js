/* Roles and permissions (Admin > Users).
   Three roles: admin, editor, author. ONE table (CAPS below) says which role may do what; the documentation page, the table on Admin > Users
   and the check that guards every admin address are all made from it, so they cannot drift apart.
   capFor(method, address) says which capability an admin address needs. It is DEFAULT-DENY: an address that is not listed needs "admin".
   Authors are further limited inside the Blog router (blog.js): they see and change only the posts they wrote. */
const ROLES = ["admin", "editor", "author"];
const ROLE_NAMES = { admin: "Administrator", editor: "Editor", author: "Author" };
const ROLE_NOTES = {
  admin: "Everything, including users, backups, updates and the audit log.",
  editor: "All the content of the site, whoever wrote it. No settings, no users, no backups.",
  author: "Writes posts and uses the image library. Sees and changes only their own posts."
};
const ALL = ["admin", "editor", "author"], ED = ["admin", "editor"], AD = ["admin"];

const CAPS = [   // key, what it lets a person do, who may. Order is the order of the table.
  { key: "own_posts",  label: "Write, publish and delete your own blog posts", roles: ALL },
  { key: "all_posts",  label: "Edit, publish, preview, share and delete anyone's blog posts", roles: ED },
  { key: "img_use",    label: "Image library: look, upload, write alt text", roles: ALL },
  { key: "img_delete", label: "Delete pictures, clear out unused ones", roles: ED },
  { key: "content",    label: "Pages, reusable blocks, links, apps, social posts, the feedback inbox", roles: ED },
  { key: "structure",  label: "Categories, sections and the menu", roles: ED },
  { key: "bundles",    label: "Content bundles (add-only uploads of posts and pages)", roles: ED },
  { key: "appearance", label: "Theme, themes (install, switch, remove), languages (site languages, language files, switcher), layout, home page (default or uploaded), site name, footer, policies, SEO, search, JSON API, picture sizes, settings", roles: AD },
  { key: "network",    label: "Redirects, firewall, traffic, maintenance mode", roles: AD },
  { key: "data",       label: "Backups and restores, off-site backups, import and export, WordPress import", roles: AD },
  { key: "extend",     label: "Plugins, updates and the change log", roles: AD },
  { key: "email",      label: "Email: mail server settings, test message, mail log", roles: AD },
  { key: "audit",      label: "Audit log: read, export, check, settings", roles: AD },
  { key: "users",      label: "Users and roles: add, change, switch off, reset sign-in, delete", roles: AD },
  { key: "account",    label: "Your own password, recovery codes and authenticator", roles: ALL }
];
const BY_KEY = new Map(CAPS.map(c => [c.key, c]));

const can = (role, cap) => { if (cap === "any") return true; const c = BY_KEY.get(cap); return !!c && c.roles.includes(role); };   // an unknown capability is never allowed
const isRole = r => ROLES.includes(r);

/* first part of the admin address -> capability. Anything not here (and any unknown address) needs "admin". */
const AREA = {
  blog: "own_posts",
  trash: "own_posts", pages: "content", blocks: "content", links: "content", apps: "content", feedback: "content", social: "content",
  categories: "structure", sections: "structure", menu: "structure",
  content: "bundles",
  theme: "appearance", themes: "appearance", languages: "appearance", layout: "appearance", home: "appearance", settings: "appearance", site: "appearance", search: "appearance", api: "appearance",
  redirects: "network", firewall: "network", traffic: "network", maintenance: "network",
  backup: "data", offsite: "data", import: "data",
  plugins: "extend", updates: "extend", changelog: "extend",
  audit: "audit", email: "email", users: "users", account: "account"
};
/* The image library is shared by all roles for the everyday jobs only; every other address under /images stays with the stricter rule. */
const IMG_USE = [["GET", /^\/$/], ["POST", /^\/upload$/], ["POST", /^\/alt$/]];
const IMG_DELETE = [["POST", /^\/delete$/], ["GET", /^\/unused(\.csv)?$/], ["POST", /^\/unused\/delete$/]];
const IMG_SETTINGS = "appearance";

const norm = p => { p = String(p || "/").split("?")[0].toLowerCase().replace(/\/{2,}/g, "/"); if (!p.startsWith("/")) p = "/" + p; return p.length > 1 ? p.replace(/\/+$/, "") : p; };
function capFor(method, address) {
  const m = /^HEAD$/i.test(method) ? "GET" : String(method || "GET").toUpperCase(), p = norm(address);
  if (p === "/") return "any";                                   // the dashboard: every signed-in person (its tiles are filtered by role)
  const segs = p.split("/").filter(Boolean), area = segs.shift(), rest = "/" + segs.join("/");
  if (area === "images") {
    if (IMG_USE.some(([mm, re]) => mm === m && re.test(rest))) return "img_use";
    if (IMG_DELETE.some(([mm, re]) => mm === m && re.test(rest))) return "img_delete";
    return IMG_SETTINGS;
  }
  return Object.prototype.hasOwnProperty.call(AREA, area) ? AREA[area] : "admin_only";   // "admin_only" is not in the table: no role but admin is ever given it
}
const canDo = (role, method, address) => role === "admin" ? true : can(role, capFor(method, address));   // an administrator may do everything, listed or not

/* A plain HTML table of the permissions (Admin > Users and the documentation page use the same rows). */
const tableHtml = esc => `<table class="perm"><thead><tr><th>What</th>${ROLES.map(r => `<th>${esc(ROLE_NAMES[r])}</th>`).join("")}</tr></thead><tbody>${CAPS.map(c => `<tr><td>${esc(c.label)}</td>${ROLES.map(r => `<td style="text-align:center">${c.roles.includes(r) ? "✔" : "–"}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

module.exports = { ROLES, ROLE_NAMES, ROLE_NOTES, CAPS, AREA, can, canDo, isRole, capFor, norm, tableHtml };
