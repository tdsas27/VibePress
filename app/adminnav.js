/* The admin menu in one place. Every admin screen is listed here once, in a group; the left-hand accordion (drawn around every admin page by server.js)
   and the grouped Dashboard both read this list, so they can never disagree. A person only sees what their role may open (roles.js).
   An item is [icon, name, accent colour, address, one-line help]. The address is the real one (/admin/...); the app rewrites it when ADMIN_PATH is set. */
const roles = require("./roles");

const GROUPS = [
  { id: "content", title: "Content", help: "Write and organise what visitors read", items: [
    ["✍️", "Blog", "var(--purple)", "/admin/blog/", "Posts, drafts and scheduling"],
    ["📝", "Pages", "var(--blue)", "/admin/pages/", "Pages made in the visual editor"],
    ["🧱", "Reusable blocks", "var(--purple)", "/admin/blocks/", "Snippets used in many places"],
    ["🖼️", "Images", "var(--green)", "/admin/images/", "The picture library"],
    ["🗑️", "Trash", "var(--red)", "/admin/trash/", "Deleted posts, pages and pictures, kept for a while"],
    ["🔗", "Links", "var(--blue)", "/admin/links/", "Your links page"],
    ["📱", "Apps", "var(--red)", "/admin/apps/", "Apps and their downloads"],
    ["🗂️", "Sections", "var(--green)", "/admin/sections/", "Top-level areas of the site"],
    ["📚", "Categories", "var(--purple)", "/admin/categories/", "Blog categories"],
    ["📥", "Content", "var(--orange)", "/admin/content/", "Add-only content bundles"],
    ["🔁", "Import / Export", "var(--blue)", "/admin/import/", "WordPress import, full export"] ] },
  { id: "visitors", title: "Visitors and sharing", help: "Hear from visitors and spread the word", items: [
    ["💬", "Feedback", "var(--green)", "/admin/feedback/", "Messages from the feedback form"],
    ["📣", "Social posts", "var(--orange)", "/admin/social/", "Ready-to-share post text"] ] },
  { id: "look", title: "Look and navigation", help: "Colours, fonts, menus and footer", items: [
    ["🎨", "Theme", "var(--orange)", "/admin/theme/", "Colours, font, banner, custom CSS"],
    ["🖌️", "Themes", "var(--purple)", "/admin/themes/", "Install, switch and remove theme packages"],
    ["🌐", "Languages", "var(--blue)", "/admin/languages/", "Site languages, switcher, admin language files"],
    ["🏡", "Home page", "var(--green)", "/admin/home/", "The default page, or your own uploaded HTML page"],
    ["📐", "Layout", "var(--blue)", "/admin/layout/", "Width, cards, header and footer style"],
    ["🧭", "Menu", "var(--purple)", "/admin/menu/", "The top menu and drop-downs"],
    ["🦶", "Footer", "var(--orange)", "/admin/site/footer", "Footer links, social icons, policies"],
    ["🏷️", "Site name", "var(--yellow)", "/admin/site/name", "The name shown across the site"] ] },
  { id: "reach", title: "Search, SEO and traffic", help: "Be found, and see who comes", items: [
    ["🔎", "SEO", "var(--green)", "/admin/site/seo", "Titles, descriptions, health list"],
    ["🩺", "Link check", "var(--green)", "/admin/site/links", "Broken links and orphan pages"],
    ["🔍", "Search", "var(--blue)", "/admin/search/", "The site search box"],
    ["↪️", "Redirects", "var(--purple)", "/admin/redirects/", "Moved pages and the 404 list"],
    ["📈", "Traffic", "var(--blue)", "/admin/traffic/", "Who visits"],
    ["🔌", "JSON API", "var(--blue)", "/admin/api/", "Read-only public data files"] ] },
  { id: "security", title: "Security and people", help: "Who can sign in, and keeping the site safe", items: [
    ["👥", "Users", "var(--purple)", "/admin/users/", "People and their roles"],
    ["🙋", "My account", "var(--green)", "/admin/account/", "Your password and authenticator"],
    ["🛡️", "Firewall", "var(--yellow)", "/admin/firewall/", "Blocked addresses and countries"],
    ["📜", "Audit log", "var(--blue)", "/admin/audit/", "Who changed what, and when"],
    ["🔐", "Security contact", "var(--red)", "/admin/site/security", "security.txt for researchers"] ] },
  { id: "system", title: "System", help: "Settings, backups, updates and plugins", items: [
    ["⚙️", "Settings", "var(--purple)", "/admin/settings/", "Server addresses and basics"],
    ["🔌", "Plugins", "var(--green)", "/admin/plugins/", "Add-ons and their approvals"],
    ["💾", "Backup", "var(--green)", "/admin/backup/", "Back up and restore"],
    ["☁️", "Off-site backups", "var(--green)", "/admin/offsite/", "Encrypted copies on another server"],
    ["✉️", "Email", "var(--green)", "/admin/email/", "Mail server, test message, what was sent"],
    ["⬆️", "Updates", "var(--red)", "/admin/updates/", "New VibePress versions"],
    ["🚧", "Maintenance", "var(--red)", "/admin/maintenance/", "Close the site for a while"],
    ["🗒️", "Changelog", "var(--yellow)", "/admin/changelog/", "What changed in each version"] ] }
];

const pathOf = href => String(href).split("?")[0].replace(/^\/admin/, "") || "/";
const flat = () => GROUPS.reduce((a, g) => a.concat(g.items), []);

/* the groups this role may see; plugins add tiles (the Comments plugin) to the group named by `into` (default "visitors") */
function visible(role, extra) {
  const may = it => roles.canDo(role, "GET", pathOf(it[3]));
  return GROUPS.map(g => ({ id: g.id, title: g.title, help: g.help, items: g.items.filter(may).concat(g.id === "visitors" ? (extra || []).filter(may) : []) })).filter(g => g.items.length);
}

/* which item is the page being shown? the longest address that the current path starts with */
function currentOf(groups, cur) {
  let best = null, len = -1;
  for (const g of groups) for (const it of g.items) {
    const p = pathOf(it[3]), base = p.replace(/\/$/, "");
    if ((cur === p || cur === base || cur.startsWith(base + "/")) && base.length > len) { best = it; len = base.length; }
  }
  return best;
}

/* the left-hand accordion: one <details> per group (they share name="adm-nav", so a browser opens one at a time), the group of the current page open */
function sidebar({ role, path, extra, esc }) {
  const groups = visible(role, extra), cur = currentOf(groups, path), e = esc || (s => String(s));
  const rows = groups.map(g => {
    const open = cur && g.items.indexOf(cur) >= 0;
    return `<details class="adm-grp" name="adm-nav"${open ? " open" : ""}><summary>${e(g.title)}</summary><ul>` + g.items.map(it =>
      `<li><a href="${it[3]}"${it === cur ? ' aria-current="page"' : ""}><span class="ico" aria-hidden="true">${e(it[0])}</span> ${e(it[1])}</a></li>`).join("") + "</ul></details>";
  }).join("");
  return `<nav class="adm-side" aria-label="Admin sections"><a class="adm-home" href="/admin/"${path === "/" ? ' aria-current="page"' : ""}><span class="ico" aria-hidden="true">🏠</span> Dashboard</a>${rows}</nav>`;
}

/* the Dashboard: the same groups as tiles, each group under its own heading */
function tiles({ role, extra, notes, esc }) {
  const e = esc || (s => String(s));
  return visible(role, extra).map(g => `<section class="adm-sec" aria-labelledby="adm-s-${g.id}"><h2 id="adm-s-${g.id}" class="adm-sec-h">${e(g.title)}</h2><p class="meta">${e(g.help)}</p><ul class="grid">` +
    g.items.map(it => `<li><a class="card" href="${it[3]}" style="--c:${it[2]}"><span class="ico" aria-hidden="true">${e(it[0])}</span><h3>${e(it[1])}</h3><p>${e((notes && notes[it[3]]) || it[5] || it[4] || "Open")}</p></a></li>`).join("") + "</ul></section>").join("");
}

module.exports = { GROUPS, flat, visible, currentOf, sidebar, tiles, pathOf };
