/* Admin > Settings: a plain overview of the server this site runs on, with its IPv4 and IPv6 addresses, plus shortcuts to every other setting.
   Three sources are shown side by side so a mismatch is easy to spot:
     1. what the server itself has (its network cards),
     2. what the internet says the server is (only when you press "Detect public addresses": that one click contacts ipify.org, nothing runs by itself),
     3. what your domain's DNS points visitors at (looked up when the page opens, from the DNS server this machine already uses). */
const express = require("express"), os = require("os"), dns = require("dns"), https = require("https"), net = require("net");
const store = require("./store"), UI = require("./ui"), brand = require("./brand"), { current: currentVersion } = require("./plugins/manifest");

/* what kind of address is this? (so "192.168.1.5" is not mistaken for the public address) */
const kind4 = a => { const [x, y] = a.split(".").map(Number);
  if (x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168)) return "private (inside your network)";
  if (x === 100 && y >= 64 && y <= 127) return "shared (carrier-grade NAT)"; if (x === 169 && y === 254) return "link-local"; if (x === 127) return "loopback"; return "public"; };
const kind6 = a => { const l = a.toLowerCase(); if (l === "::1") return "loopback"; if (/^fe[89ab]/.test(l)) return "link-local"; if (/^f[cd]/.test(l)) return "private (inside your network)"; return "public"; };

/* one fixed question to ipify.org over one address family; resolves an address or "" */
const ipifyOnce = (host, family) => new Promise(resolve => {
  const req = https.get({ host, path: "/", family, timeout: 6000, headers: { "user-agent": "VibePress-settings" } }, res => {
    let t = ""; res.setEncoding("utf8"); res.on("data", c => { if (t.length < 100) t += c; });
    res.on("end", () => { t = t.trim(); resolve(res.statusCode === 200 && (family === 4 ? net.isIPv4(t) : net.isIPv6(t)) ? t : ""); });
  });
  req.on("timeout", () => req.destroy()); req.on("error", () => resolve(""));
});
const timed = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);

const factory = ({ page, h1, esc, hidden, verifyCsrf, A, SITE_URL }, deps = {}) => {
  const nets = deps.networkInterfaces || os.networkInterfaces, resolve4 = deps.resolve4 || (h => dns.promises.resolve4(h)), resolve6 = deps.resolve6 || (h => dns.promises.resolve6(h)),
    detect = deps.detect || (async () => ({ v4: await ipifyOnce("api4.ipify.org", 4), v6: await ipifyOnce("api6.ipify.org", 6) }));
  const host = () => { try { return new URL(SITE_URL).hostname; } catch { return ""; } };

  const local = () => { const out = { v4: [], v6: [] };
    for (const [nic, list] of Object.entries(nets() || {})) for (const a of list || []) {
      if (a.internal) continue; const f = a.family === 4 || a.family === "IPv4" ? "v4" : "v6", addr = String(a.address).replace(/%.*$/, "");
      out[f].push({ nic, addr, kind: f === "v4" ? kind4(addr) : kind6(addr) });
    } return out; };
  const dnsOf = async h => { if (!h || net.isIP(h)) return { host: h, v4: null, v6: null, skipped: true };
    const one = async fn => { try { return await timed(fn(h), 4000) || null; } catch { return []; } };   // [] = looked up, none; null = timed out
    return { host: h, v4: await one(resolve4), v6: await one(resolve6) }; };

  /* plain-English findings; each says what is wrong and what to do about it */
  const findings = (loc, d, pub) => { const f = [], pub4 = pub && pub.v4, pub6 = pub && pub.v6;
    const hasPub6 = loc.v6.some(x => x.kind === "public") || !!pub6;
    if (d.v4 && d.v4.length && pub4 && !d.v4.includes(pub4)) f.push(["err", `Your domain's A record points at ${d.v4.join(", ")}, but this server's public IPv4 address is ${pub4}. Visitors will reach a different machine until the A record is changed to ${pub4}.`]);
    if (d.v4 && d.v4.length && pub4 && d.v4.includes(pub4)) f.push(["ok", `The domain's A record (IPv4) matches this server (${pub4}).`]);
    if (d.v6 && d.v6.length && pub6 && !d.v6.map(x => x.toLowerCase()).includes(pub6.toLowerCase())) f.push(["err", `Your domain's AAAA record points at ${d.v6.join(", ")}, but this server's public IPv6 address is ${pub6}. Visitors on IPv6 will reach the wrong place until the AAAA record is changed to ${pub6}.`]);
    if (d.v6 && d.v6.length && pub6 && d.v6.map(x => x.toLowerCase()).includes(pub6.toLowerCase())) f.push(["ok", `The domain's AAAA record (IPv6) matches this server (${pub6}).`]);
    if (d.v6 && d.v6.length && pub && !hasPub6) f.push(["err", "Your domain has an AAAA (IPv6) record, but this server does not appear to have a public IPv6 address. Visitors on IPv6 networks may not be able to open the site: remove the AAAA record or enable IPv6 on the server."]);
    if (d.v6 && !d.v6.length && hasPub6) f.push(["info", "This server has a public IPv6 address, but your domain has no AAAA record, so nobody reaches it over IPv6. That is fine; add an AAAA record only if you want IPv6 visitors."]);
    if (d.v4 && !d.v4.length && d.v6 && !d.v6.length && !d.skipped) f.push(["err", `DNS has no A or AAAA record for ${d.host}. The domain does not point at any server yet.`]);
    return f; };

  const row = (a, label) => `<tr><th scope="row"><code>${esc(a.addr)}</code></th><td>${esc(label)}</td></tr>`;
  const view = async (req, msg, ok) => {
    const loc = local(), d = await dnsOf(host()), pub = store.read("server-ips.json", null), fs_ = findings(loc, d, pub);
    const when = pub && pub.at ? new Date(pub.at).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "";
    const table = (rows, none) => rows.length ? `<table class="ips"><tbody>${rows.join("")}</tbody></table>` : `<p class="meta" style="margin:.2rem 0">${none}</p>`;
    const dnsRows = v => v === null ? [`<tr><td colspan="2">DNS did not answer in time.</td></tr>`] : (v || []).map(a => row({ addr: a }, "set in DNS"));
    return page("Settings", `${h1("Settings")}<p><a href="/admin/">&larr; Dashboard</a></p>
${msg ? `<p class="err">${esc(msg)}</p>` : ""}${ok ? `<p class="note" style="margin-top:0">${esc(ok)}</p>` : ""}
<h2 class="cat">Server addresses</h2>
<p class="meta">The addresses of the server this site runs on. IPv4 looks like <code>203.0.113.7</code>; IPv6 looks like <code>2001:db8::7</code>.</p>
<div class="ipgrid">
<section><h3>IPv4</h3><p class="meta" style="margin:0 0 .3rem">Seen by the server itself</p>${table(loc.v4.map(a => row(a, `${a.kind} · ${a.nic}`)), "No IPv4 address found on this server.")}
<p class="meta" style="margin:.8rem 0 .3rem">Seen from the internet${when ? ` (checked ${esc(when)})` : ""}</p>${table(pub && pub.v4 ? [row({ addr: pub.v4 }, "public")] : [], pub ? "The internet could not reach this server over IPv4 (or the check failed)." : "Not checked yet. Press the button below.")}
<p class="meta" style="margin:.8rem 0 .3rem">Your domain's A record${d.host ? ` (${esc(d.host)})` : ""}</p>${d.skipped ? '<p class="meta" style="margin:.2rem 0">Your site address is an IP address, not a domain name.</p>' : table(dnsRows(d.v4), "No A record found.")}</section>
<section><h3>IPv6</h3><p class="meta" style="margin:0 0 .3rem">Seen by the server itself</p>${table(loc.v6.map(a => row(a, `${a.kind} · ${a.nic}`)), "No IPv6 address found on this server.")}
<p class="meta" style="margin:.8rem 0 .3rem">Seen from the internet${when ? ` (checked ${esc(when)})` : ""}</p>${table(pub && pub.v6 ? [row({ addr: pub.v6 }, "public")] : [], pub ? "The internet could not reach this server over IPv6 (this is normal if the server has no IPv6)." : "Not checked yet. Press the button below.")}
<p class="meta" style="margin:.8rem 0 .3rem">Your domain's AAAA record${d.host ? ` (${esc(d.host)})` : ""}</p>${d.skipped ? '<p class="meta" style="margin:.2rem 0">Your site address is an IP address, not a domain name.</p>' : table(dnsRows(d.v6), "No AAAA record found.")}</section>
</div>
${fs_.map(([k, t]) => `<p class="${k === "err" ? "err" : "note"}" style="margin:.6rem 0${k === "err" ? "" : ";"}">${k === "ok" ? "&#10003; " : k === "err" ? "&#9888; " : ""}${esc(t)}</p>`).join("")}
<form class="inline" method="post" action="/admin/settings/detect">${hidden(req)}<button>Detect public addresses</button></form>
<p class="meta">This button asks <strong>ipify.org</strong> (a free "what is my address" service) what address it sees you at, once for IPv4 and once for IPv6. Only your server's own address is shared with them, and only when you press the button. The result is kept so you can compare it with DNS.</p>
<h2 class="cat">This installation</h2>
<table class="ips"><tbody><tr><th scope="row">VibePress version</th><td><code>${esc(currentVersion())}</code> &middot; <a href="/admin/changelog/">what changed</a></td></tr><tr><th scope="row">Site address</th><td><code>${esc(SITE_URL)}</code></td></tr><tr><th scope="row">Admin address</th><td><code>${esc(A || "/admin")}/</code></td></tr><tr><th scope="row">Site name</th><td>${esc(brand.name)}</td></tr><tr><th scope="row">Server name</th><td><code>${esc(os.hostname())}</code></td></tr><tr><th scope="row">Node.js</th><td><code>${esc(process.version)}</code></td></tr></tbody></table>
<h2 class="cat">All settings</h2>
<ul class="grid" style="grid-template-columns:repeat(auto-fit,minmax(13rem,1fr))">${[["🏷️", "Site name", "/admin/site/name"], ["🗂️", "Sections", "/admin/sections/"], ["📐", "Layout and menu", "/admin/layout/"], ["🧭", "Menu links", "/admin/menu/"], ["🎨", "Theme", "/admin/theme/"], ["🦶", "Footer", "/admin/site/footer"], ["🔎", "SEO", "/admin/site/seo"], ["🩺", "Link check", "/admin/site/links"], ["🚧", "Maintenance", "/admin/maintenance/"], ["🛡️", "Firewall", "/admin/firewall/"], ["⬆️", "Updates", "/admin/updates/"], ["📜", "Changelog", "/admin/changelog/"]]
  .map(([i, n, h], k) => `<li><a class="card" style="--c:var(--${["purple", "blue", "green", "orange", "red", "yellow"][k % 6]})" href="${h}"><span class="ico">${i}</span><h2>${n}</h2></a></li>`).join("")}</ul>
<style>.ipgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(19rem,100%),1fr));gap:1.2rem 2rem;max-width:56rem}.ipgrid h3{margin:0 0 .4rem;font-size:1.2rem;color:var(--blue)}table.ips{border-collapse:collapse;max-width:100%}table.ips td,table.ips th{padding:.3rem 1rem .3rem 0;vertical-align:top;border-bottom:1px solid var(--line)}table.ips code{word-break:break-all}</style>`, { head: UI });
  };

  const admin = express.Router();
  admin.get("/", async (req, res) => res.send(await view(req, "", req.query.detected === "1" ? "Done. The public addresses were checked just now." : "")));
  admin.post("/detect", verifyCsrf, async (req, res) => {
    let r; try { r = await detect(); } catch { r = { v4: "", v6: "" }; }
    store.write("server-ips.json", { v4: net.isIPv4(r.v4 || "") ? r.v4 : "", v6: net.isIPv6(r.v6 || "") ? r.v6 : "", at: new Date().toISOString() });
    res.redirect("/admin/settings/?detected=1");
  });
  return { admin, local, findings };
};
factory.kind4 = kind4; factory.kind6 = kind6;
module.exports = factory;
