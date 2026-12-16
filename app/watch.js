/* Health alerts (0.27.0): one timer that looks at the things that quietly go wrong and tells the owner (notify.js).
   Checks (each can be switched off by leaving its number out of reach; none needs root):
     disk     free space where the data and the site folders are            fs.statfsSync
     cert     days left on the site's HTTPS certificate                      a TLS connection to the site's own host (works behind Nginx, Caddy or a container proxy)
     backup   age of the newest local backup, and of the last off-site copy
     update   a newer VibePress release is waiting (only known when the automatic update check is switched on)
     links    the number of broken links in the last link check
   The timer starts 2 minutes after the program starts and then runs every 30 minutes. A problem shows as a red line on the dashboard at once and is
   emailed once a week while it lasts; when it is gone the line is removed. Every outside fact is read through a function that tests can replace. */
const fs = require("fs"), path = require("path"), tls = require("tls"), net = require("net");
const store = require("./store"), notify = require("./notify");

const MB = 1048576, HOUR = 3600e3;
const mb = n => (n >= 1024 * MB ? (n / 1024 / MB).toFixed(1) + " GB" : Math.round(n / MB) + " MB");
const ago = ms => { const h = ms / HOUR; return h < 48 ? Math.round(h) + " hours" : Math.round(h / 24) + " days"; };

/* the real readers */
function realDisk(dir) { try { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; } }
/* rejectUnauthorized is false on purpose and only here: this connection sends nothing and reads nothing but the certificate's end date, so that an EXPIRED or wrong
   certificate can be reported (a verifying connection would just fail and hide the reason). The result is then judged with sock.authorized. No credential, cookie or page content is involved. */
function realCert(host, port = 443, timeout = 8000) {      // resolves { daysLeft } or { error }; a certificate that does not verify is reported as a problem too
  return new Promise(resolve => {
    let done = false; const end = r => { if (!done) { done = true; try { sock.destroy(); } catch { /* closed */ } resolve(r); } };
    const sock = tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, timeout }, () => {
      const c = sock.getPeerCertificate(); if (!c || !c.valid_to) return end({ error: "no certificate was presented" });
      const left = (Date.parse(c.valid_to) - Date.now()) / 86400e3; end({ daysLeft: left, verified: sock.authorized });
    });
    sock.on("error", e => end({ error: String(e.message || e).slice(0, 120) })); sock.on("timeout", () => end({ error: "the connection timed out" }));
  });
}

module.exports = ({ SITE_URL = "", siteDir = () => process.env.SITE_DIR || "/var/www/vibepress/site", dataDir = () => store.file("."), backups = () => [], offsite = () => null, pendingUpdate = () => "", linkBroken = () => 0,
  disk = realDisk, cert = realCert, now = () => Date.now() } = {}) => {
  let last = [], running = false, timer = null;

  const host = () => { try { const u = new URL(SITE_URL); return u.protocol === "https:" ? u : null; } catch { return null; } };
  const publicHost = h => h && !/^(localhost|.*\.local|.*\.internal|.*\.test|.*\.invalid|.*\.localhost)$/i.test(h) && !(net.isIP(h) && /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(h));

  /* each check returns { key, ok, text } or null when it does not apply */
  const checks = {
    disk(set) {
      const out = [], seen = new Set();
      for (const [label, dir] of [["data folder", dataDir()], ["site folder", siteDir()]]) {
        if (!dir) continue; const d = disk(dir); if (!d || !d.total) continue;
        const sig = d.total + ":" + Math.round(d.free / (50 * MB)); if (seen.has(sig) && out.length) continue; seen.add(sig);         // one disk, one message
        const pct = d.free / d.total * 100, low = d.free < set.diskMinMb * MB || pct < set.diskMinPercent;
        out.push({ key: "disk:" + label.split(" ")[0], ok: !low, text: low ? `The disk holding the ${label} is nearly full: ${mb(d.free)} free (${pct.toFixed(1)} percent). Backups, uploads and updates fail when there is no room left.` : "" });
      }
      return out;
    },
    async cert(set) {
      const u = host(); if (!u || !publicHost(u.hostname)) return null;                                    // local installs and containers: no real certificate to watch
      const r = await cert(u.hostname, +u.port || 443);
      if (r.error) return { key: "cert", ok: false, text: `The HTTPS certificate of ${u.hostname} could not be checked: ${r.error}. If visitors see a certificate warning, renew it (Certbot: sudo certbot renew).` };
      if (r.verified === false) return { key: "cert", ok: false, text: `The HTTPS certificate of ${u.hostname} is not accepted by browsers (it may be expired or for another name). Renew it (Certbot: sudo certbot renew).` };
      const low = r.daysLeft < set.certDays;
      return { key: "cert", ok: !low, text: low ? (r.daysLeft < 0 ? `The HTTPS certificate of ${u.hostname} expired ${Math.ceil(-r.daysLeft)} days ago.` : `The HTTPS certificate of ${u.hostname} runs out in ${Math.max(0, Math.floor(r.daysLeft))} days. Certbot normally renews it by itself; if it did not, run: sudo certbot renew`) : "" };
    },
    backup(set) {
      const out = [], t = now(), since = notify.firstRun(t), age = set.backupHours * HOUR;
      let list = []; try { list = backups() || []; } catch { /* the folder is not there yet */ }
      const newest = list.reduce((m, b) => Math.max(m, +b.t || 0), 0);
      if (!newest) { if (t - since > age) out.push({ key: "backup", ok: false, text: `No backup has been made on this site yet, and it has been running for ${ago(t - since)}. Open Admin > Backup and make one, and check that the daily backup is running.` }); else out.push({ key: "backup", ok: true, text: "" }); }
      else { const old = t - newest > age; out.push({ key: "backup", ok: !old, text: old ? `The newest backup on this server is ${ago(t - newest)} old (limit: ${set.backupHours} hours). Open Admin > Backup to see why the daily backup is not running.` : "" }); }
      const o = offsite(); if (o && o.enabled) {
        const limit = o.everyHours * HOUR * 2 + 6 * HOUR, stale = o.lastSuccess ? t - o.lastSuccess > limit : t - Math.max(since, o.enabledSince || 0) > limit;
        out.push({ key: "offsite", ok: !stale, text: stale ? (o.lastSuccess ? `The last off-site backup copy was sent ${ago(t - o.lastSuccess)} ago, which is longer than planned.` : "Off-site backups are switched on, but no copy has been sent yet.") + " Open Admin > Off-site backups to see the reason." : "" });
      } else out.push({ key: "offsite", ok: true, text: "" });
      return out;
    },
    update(set) {
      if (!set.updates) return { key: "update", ok: true, text: "" };
      const v = String(pendingUpdate() || ""); return { key: "update", ok: !v, text: v ? `VibePress ${v} is available. Open Admin > Updates to read what changed and apply it.` : "" };
    },
    links(set) {
      const n = +linkBroken() || 0, bad = n >= set.linksBroken;
      return { key: "links", ok: !bad, text: bad ? `The last link check found ${n} broken link${n === 1 ? "" : "s"} on your site. Open Admin > SEO > Link check to see where.` : "" };
    }
  };

  /* run(): every check once; returns the list of results */
  async function run() {
    if (running) return last; running = true;
    try {
      const set = notify.settings(), res = [];
      for (const name of Object.keys(checks)) {
        let r; try { r = await checks[name](set); } catch (e) { r = { key: name, ok: true, text: "", note: "check failed: " + String(e.message).slice(0, 80) }; }
        for (const x of [].concat(r || [])) { if (x) res.push(Object.assign({ at: now() }, x)); }
      }
      for (const x of res) {
        const subject = { disk: "Disk space is low", cert: "HTTPS certificate", backup: "Backup is overdue", offsite: "Off-site backup is overdue", update: "A VibePress update is waiting", links: "Broken links" }[x.key.split(":")[0]] || "Problem on your site";
        if (x.ok) notify.resolve("watch:" + x.key); else await notify.problem("watch:" + x.key, x.text, { kind: "watch", subject: subject + ": " + (host() ? host().hostname : "your site") });
      }
      last = res; return res;
    } finally { running = false; }
  }
  const start = () => { if (timer) return; setTimeout(() => run().catch(() => {}), 2 * 60000).unref(); timer = setInterval(() => run().catch(() => {}), 30 * 60000); timer.unref(); };
  return { run, start, results: () => last, checks, _stop: () => { if (timer) clearInterval(timer); timer = null; } };
};
module.exports.realDisk = realDisk; module.exports.realCert = realCert;
