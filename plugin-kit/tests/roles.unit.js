// The permission table (app/roles.js): who may do what, default deny, and that nothing mounted in the server escapes the table.
//   node plugin-kit/tests/roles.unit.js
const fs = require("fs"), path = require("path");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok;
const R = require(path.join(ROOT, "app", "roles.js"));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

console.log("\n-- the table --");
ok("three roles: administrator, editor, author", R.ROLES.join() === "admin,editor,author" && R.ROLE_NAMES.admin === "Administrator" && R.ROLE_NAMES.editor === "Editor" && R.ROLE_NAMES.author === "Author");
ok("every role has a plain-language note", R.ROLES.every(r => R.ROLE_NOTES[r] && R.ROLE_NOTES[r].length > 20));
ok("every capability has a key, a label and at least the administrator", R.CAPS.every(c => c.key && c.label && c.roles.includes("admin")) && new Set(R.CAPS.map(c => c.key)).size === R.CAPS.length);
ok("the administrator has every capability", R.CAPS.every(c => R.can("admin", c.key)));
const set = r => R.CAPS.filter(c => R.can(r, c.key)).map(c => c.key).join();
ok("the author has exactly: own posts, image library, own account", set("author") === "own_posts,img_use,account", set("author"));
ok("the editor has all content but none of the site, data or user powers", set("editor") === "own_posts,all_posts,img_use,img_delete,content,structure,bundles,account", set("editor"));
ok("an unknown capability or an unknown role is never allowed", !R.can("admin", "nonsense") && !R.can("root", "own_posts") && !R.can("", "account") && !R.can(undefined, "own_posts"));
ok("'any' is allowed to every known role only through capFor (the dashboard)", R.can("author", "any") === true && R.capFor("GET", "/") === "any");
ok("isRole", R.isRole("author") && !R.isRole("owner") && !R.isRole(""));

console.log("\n-- which address needs which capability --");
const C = (m, a) => R.capFor(m, a);
const cases = [["GET", "/blog/", "own_posts"], ["POST", "/blog/save", "own_posts"], ["GET", "/blog/edit/some-post", "own_posts"], ["POST", "/blog/delete", "own_posts"],
  ["GET", "/pages/", "content"], ["POST", "/links/save", "content"], ["GET", "/apps/", "content"], ["GET", "/feedback/", "content"], ["POST", "/social/x", "content"],
  ["GET", "/categories/", "structure"], ["POST", "/sections/save", "structure"], ["GET", "/menu/", "structure"], ["GET", "/content/", "bundles"],
  ["GET", "/theme/", "appearance"], ["GET", "/layout/", "appearance"], ["GET", "/settings/", "appearance"], ["GET", "/site/footer", "appearance"], ["GET", "/search/", "appearance"],
  ["GET", "/firewall/", "network"], ["GET", "/traffic/", "network"], ["GET", "/redirects/", "network"], ["GET", "/maintenance/", "network"],
  ["GET", "/backup/", "data"], ["POST", "/backup/restore", "data"], ["GET", "/import/", "data"], ["GET", "/plugins/", "extend"], ["GET", "/updates/", "extend"], ["GET", "/changelog/", "extend"],
  ["GET", "/audit/", "audit"], ["GET", "/audit/export", "audit"], ["GET", "/users/", "users"], ["POST", "/users/add", "users"], ["GET", "/account/", "account"], ["POST", "/account/password", "account"],
  ["GET", "/images/", "img_use"], ["POST", "/images/upload", "img_use"], ["POST", "/images/alt", "img_use"], ["POST", "/images/delete", "img_delete"], ["GET", "/images/unused", "img_delete"], ["GET", "/images/unused.csv", "img_delete"], ["POST", "/images/unused/delete", "img_delete"],
  ["GET", "/images/settings", "appearance"], ["POST", "/images/settings", "appearance"], ["POST", "/images/sizes", "appearance"], ["PUT", "/images/", "appearance"], ["GET", "/images/anything-else", "appearance"]];
for (const [m, a, want] of cases) ok(m + " " + a + " needs " + want, C(m, a) === want, C(m, a));
ok("an address nobody listed needs an administrator (default deny)", C("GET", "/brand-new-area/") === "admin_only" && !R.can("editor", C("GET", "/brand-new-area/")) && !R.can("author", C("POST", "/x")));
ok("an administrator may open an unlisted address; nobody else may", R.canDo("admin", "GET", "/brand-new-area/") && !R.canDo("editor", "GET", "/brand-new-area/"));
ok("capital letters do not get round the rule", C("GET", "/BACKUP/") === "data" && C("GET", "/Users/") === "users" && C("POST", "/Images/Delete") === "img_delete");
ok("repeated or trailing slashes do not get round it", C("GET", "//backup//") === "data" && C("GET", "/images//settings") === "appearance" && C("GET", "/users") === "users");
ok("a query string is not part of the address", C("GET", "/backup/?x=/blog/") === "data");
ok("HEAD is treated as GET and an odd method on a list address is not 'use'", C("HEAD", "/images/") === "img_use" && C("DELETE", "/images/") === "appearance" && C("POST", "/images/") === "appearance");
ok("the image library: an author may look, upload and write alt text, nothing else", R.canDo("author", "GET", "/images/") && R.canDo("author", "POST", "/images/upload") && R.canDo("author", "POST", "/images/alt") && !R.canDo("author", "POST", "/images/delete") && !R.canDo("author", "GET", "/images/settings") && !R.canDo("author", "GET", "/images/unused"));
ok("an editor may delete images but not change sizes", R.canDo("editor", "POST", "/images/delete") && !R.canDo("editor", "POST", "/images/sizes"));
ok("only an administrator may reach users, audit, backup, updates, plugins, firewall", ["/users/", "/audit/", "/backup/", "/updates/", "/plugins/", "/firewall/"].every(a => R.canDo("admin", "GET", a) && !R.canDo("editor", "GET", a) && !R.canDo("author", "GET", a)));

console.log("\n-- nothing mounted in the server escapes the table --");
const srv = fs.readFileSync(path.join(ROOT, "app", "server.js"), "utf8");
const mounted = [...srv.matchAll(/\br\.use\("\/([a-z-]+)"/g)].map(m => m[1]);
ok("server.js mounts admin areas", mounted.length >= 25, mounted.length);
ok("every area mounted in server.js has its own line in roles.js", mounted.every(a => Object.prototype.hasOwnProperty.call(R.AREA, a) || a === "images"), mounted.filter(a => !(a in R.AREA) && a !== "images").join());
ok("every area in roles.js is really mounted (no stale entries)", Object.keys(R.AREA).every(a => mounted.includes(a)), Object.keys(R.AREA).filter(a => !mounted.includes(a)).join());
const iGate = srv.indexOf("r.use(users.gate)"), firstMount = Math.min(...mounted.map(a => srv.indexOf('r.use("/' + a + '"')));
ok("the permission gate is installed before the first admin area is mounted", iGate > 0 && iGate < firstMount);
ok("the gate comes after the audit capture, so refused changes are written to the log", srv.indexOf("r.use(audit.capture)") > 0 && srv.indexOf("r.use(audit.capture)") < iGate);
ok("the sign-in routes are mounted before the gate and the dashboard is the only other open address", srv.indexOf("users.mountAuth(r)") > 0 && srv.indexOf("users.mountAuth(r)") < iGate);
ok("no area is mounted without the sign-in check as well", mounted.every(a => new RegExp('r\\.use\\("/' + a + '", requireAuth').test(srv)), mounted.filter(a => !new RegExp('r\\.use\\("/' + a + '", requireAuth').test(srv)).join());
ok("blog.js checks the writer on every address that names a post", (() => { const b = fs.readFileSync(path.join(ROOT, "app", "blog.js"), "utf8"); return /admin\.param\("slug"/.test(b) && ["/share\"", "/share-revoke\"", "/history/restore\"", "/delete\"", "/save\""].every(p => new RegExp('admin\\.post\\("' + p.replace("/", "\\/") + ', verifyCsrf, own\\(').test(b)); })());

console.log("\n-- the documentation shows the same table --");
const doc = fs.readFileSync(path.join(ROOT, "Documentation", "users-and-roles.html"), "utf8");
ok("the page lists every capability row exactly as the program words it", R.CAPS.every(c => doc.includes(esc(c.label)) || doc.includes(c.label)), R.CAPS.filter(c => !(doc.includes(esc(c.label)) || doc.includes(c.label))).map(c => c.key).join());
ok("and every role by name", R.ROLES.every(r => doc.includes(R.ROLE_NAMES[r])));
ok("tableHtml has one row per capability and one column per role", (R.tableHtml(esc).match(/<tr>/g) || []).length === R.CAPS.length + 1 && (R.tableHtml(esc).match(/<th>/g) || []).length === R.ROLES.length + 1);
T.done();
