/* Downloads ONE picture from the web for the WordPress import, and refuses to be used against the server's own network.
   - only http and https, ports 80 and 443, no user name or password in the address
   - the host must be one the admin ticked (a redirect to another host is refused unless that host is ticked too)
   - the address is looked up and every answer is checked: loopback, private, link-local (cloud metadata 169.254.169.254), carrier-grade NAT,
     multicast and reserved ranges, IPv6 equivalents and IPv4-in-IPv6 are all refused. The connection then uses the checked answer itself,
     so a DNS record that changes between the check and the connection (rebinding) cannot help.
   - no automatic redirects (3 followed by hand, each checked again), no compression, a size limit that stops the download, a time limit. */
const http = require("http"), https = require("https"), dns = require("dns"), net = require("net");

const BAD = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) BAD.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["fec0::", 10]]) BAD.addSubnet(a, p, "ipv6");
const embedded = ip => {                                   // IPv4 hidden in IPv6 (NAT64 64:ff9b::/96, 6to4 2002::/16, mapped ::ffff:a.b.c.d)
  const w = ip.toLowerCase(); let m;
  if ((m = /^64:ff9b::(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(w))) return m[1] || [parseInt(m[2], 16) >> 8, parseInt(m[2], 16) & 255, parseInt(m[3], 16) >> 8, parseInt(m[3], 16) & 255].join(".");
  if ((m = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(w))) return [parseInt(m[1], 16) >> 8, parseInt(m[1], 16) & 255, parseInt(m[2], 16) >> 8, parseInt(m[2], 16) & 255].join(".");
  return null;
};
const blockedIp = ip => {
  const f = net.isIP(ip); if (!f) return true;
  if (BAD.check(ip, f === 4 ? "ipv4" : "ipv6")) return true;
  const e = f === 6 ? embedded(ip) : null; return e ? blockedIp(e) : false;
};

// Tests only (never set by the app): lets the checks pass for 127.x and ::1 so a local stand-in server can be used. Everything else stays refused.
const blockedFor = o => o && o.unsafeAllowPrivateForTests ? ip => (/^127\./.test(ip) || ip === "::1" ? false : blockedIp(ip)) : blockedIp;
const hostKey = h => String(h || "").toLowerCase().replace(/^www\./, "");
// check(url, allowedHosts) -> URL object, or throws an Error with a plain-words message
function check(u, hosts, o) {
  const bad = blockedFor(o), relax = !!(o && o.unsafeAllowPrivateForTests);
  let x; try { x = new URL(String(u)); } catch { throw new Error("Not a valid web address."); }
  if (x.protocol !== "http:" && x.protocol !== "https:") throw new Error("Only http and https addresses are used.");
  if (x.username || x.password) throw new Error("An address with a user name or password in it is not used.");
  if (!relax && x.port && x.port !== "80" && x.port !== "443") throw new Error("Only the normal web ports (80 and 443) are used.");
  const h = x.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(h) && bad(h)) throw new Error("That address points inside a private network.");
  if (hosts && !hosts.has(hostKey(x.hostname))) throw new Error("The host " + x.hostname + " is not one of the hosts you allowed.");
  return x;
}

function once(u, o) {
  return new Promise((ok, no) => {
    const lookup = (host, opts, cb) => dns.lookup(host, { all: true }, (e, list) => {
      if (e) return cb(e);
      const bad = blockedFor(o), good = list.filter(a => !bad(a.address));
      if (!good.length || good.length !== list.length) return cb(new Error("That address points inside a private network."));
      if (opts && opts.all) cb(null, good); else cb(null, good[0].address, good[0].family);
    });
    const lib = u.protocol === "https:" ? https : http;
    let done = false; const fin = (f, v) => { if (!done) { done = true; clearTimeout(timer); f(v); } };
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ""), port: u.port || undefined, path: u.pathname + u.search, method: "GET", lookup, timeout: o.timeoutMs,
      headers: { "user-agent": "VibePress-WordPress-Import/1", accept: "image/*,*/*;q=0.5", "accept-encoding": "identity" }, agent: false }, res => {
      const loc = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) { res.resume(); return fin(ok, { redirect: loc }); }
      if (res.statusCode !== 200) { res.resume(); return fin(no, new Error("The server answered " + res.statusCode + ".")); }
      const len = parseInt(res.headers["content-length"], 10);
      if (len > o.maxBytes) { fin(no, new Error("The picture is larger than " + Math.round(o.maxBytes / 1048576) + " MB.")); return res.destroy(); }
      const type = String(res.headers["content-type"] || "").toLowerCase();
      if (type && !/^(image\/|application\/octet-stream|binary\/octet-stream)/.test(type)) { fin(no, new Error("That address is not a picture (" + type.split(";")[0].slice(0, 40) + ").")); return res.destroy(); }
      const parts = []; let n = 0;
      res.on("data", c => { n += c.length; if (n > o.maxBytes) { fin(no, new Error("The picture is larger than " + Math.round(o.maxBytes / 1048576) + " MB.")); res.destroy(); } else parts.push(c); });
      res.on("end", () => fin(ok, { buf: Buffer.concat(parts), type }));
      res.on("error", e => fin(no, e)); res.on("aborted", () => fin(no, new Error("The connection was cut.")));
    });
    const timer = setTimeout(() => { req.destroy(new Error("It took too long.")); }, o.totalMs);
    req.on("timeout", () => req.destroy(new Error("The server did not answer in time."))); req.on("error", e => fin(no, e)); req.end();
  });
}

/* get(url, { hosts: Set of allowed host keys, maxBytes, timeoutMs, totalMs }) -> { ok: true, buf, url } | { ok: false, error } */
async function get(url, opts) {
  const o = Object.assign({ maxBytes: 8 * 1048576, timeoutMs: 10000, totalMs: 25000, hosts: null }, opts || {});
  let cur = url;
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const u = check(cur, o.hosts, o), r = await once(u, o);
      if (r.redirect) { cur = new URL(r.redirect, u).href; continue; }
      return { ok: true, buf: r.buf, url: cur };
    }
    return { ok: false, error: "Too many redirects." };
  } catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 160) }; }
}


/* probe(url, opts) -> the answer of ONE web address, for the link checker (Admin > SEO > Link check). Nothing of the page is read.
   Same protections as get(): only http/https on ports 80 and 443, no user name or password, every answer of the DNS lookup checked against
   private ranges (the connection uses the checked answer), redirects followed by hand (each hop checked again), time limits.
   It asks with HEAD; a server that refuses HEAD (or answers an error to it) is asked once more with GET, and the GET is cut off as soon as the
   headers have arrived, so no page body is downloaded.
   Result: { ok: true, status, finalUrl, hops: [{ status, url }], method }  or  { ok: false, kind, error }
   kind: private | badurl | timeout | dns | refused | tls | redirects | error */
function guardedLookup(o) {
  return (host, opts, cb) => dns.lookup(host, { all: true }, (e, list) => {
    if (e) return cb(e);
    const bad = blockedFor(o), good = list.filter(a => !bad(a.address));
    if (!good.length || good.length !== list.length) return cb(Object.assign(new Error("That address points inside a private network."), { vpPrivate: true }));
    if (opts && opts.all) cb(null, good); else cb(null, good[0].address, good[0].family);
  });
}
function head(u, method, o) {
  return new Promise((ok, no) => {
    const lib = u.protocol === "https:" ? https : http; let done = false;
    const fin = (f, v) => { if (!done) { done = true; clearTimeout(timer); f(v); } };
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ""), port: u.port || undefined, path: u.pathname + u.search, method, lookup: guardedLookup(o), timeout: o.timeoutMs,
      headers: { "user-agent": o.userAgent, accept: "*/*", "accept-encoding": "identity" }, agent: false }, res => {
      const r = { status: res.statusCode, location: res.headers.location || "", retryAfter: res.headers["retry-after"] || "" };
      if (method === "GET") res.destroy(); else res.resume();
      fin(ok, r);
    });
    const timer = setTimeout(() => req.destroy(Object.assign(new Error("It took too long."), { code: "VPTIMEOUT" })), o.totalMs);
    req.on("timeout", () => req.destroy(Object.assign(new Error("The server did not answer in time."), { code: "VPTIMEOUT" })));
    req.on("error", e => fin(no, e)); req.end();
  });
}
const kindOf = e => {
  const c = e && e.code || "";
  if (e && e.vpPrivate) return "private";
  if (c === "VPTIMEOUT" || c === "ETIMEDOUT" || c === "ESOCKETTIMEDOUT") return "timeout";
  if (c === "ENOTFOUND" || c === "EAI_AGAIN" || c === "EAI_NODATA") return "dns";
  if (c === "ECONNREFUSED" || c === "ECONNRESET" || c === "EHOSTUNREACH" || c === "ENETUNREACH" || c === "EPIPE") return "refused";
  if (/CERT|TLS|SSL|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(c) || /certificate|tls|ssl/i.test(String(e && e.message))) return "tls";
  return "error";
};
const PLAIN = { timeout: "The server did not answer in time.", dns: "The website's name could not be found.", refused: "The server refused or dropped the connection.", tls: "The website's security certificate is not valid.", private: "That address points inside a private network, so it was not checked.", error: "The connection failed." };
async function probe(url, opts) {
  const o = Object.assign({ timeoutMs: 8000, totalMs: 15000, maxRedirects: 5, userAgent: "VibePress-LinkCheck/1" }, opts || {});
  let cur = String(url), method = "HEAD"; const hops = []; let n = 0;
  try {
    for (;;) {
      let u; try { u = check(cur, null, o); } catch (e) { return { ok: false, kind: /private/.test(e.message) ? "private" : "badurl", error: e.message }; }
      let r;
      try { r = await head(u, method, o); } catch (e) { if (method === "HEAD" && kindOf(e) === "error") { method = "GET"; continue; } throw e; }
      if (method === "HEAD" && r.status >= 400) { method = "GET"; continue; }          // some servers refuse HEAD: ask again with GET (cut off after the headers)
      hops.push({ status: r.status, url: cur });
      if (r.status >= 300 && r.status < 400 && r.location) {
        if (++n > o.maxRedirects) return { ok: false, kind: "redirects", error: "Too many redirects." };
        try { cur = new URL(r.location, u).href; } catch { return { ok: false, kind: "error", error: "The server sent an unusable redirect." }; }
        continue;
      }
      return { ok: true, status: r.status, finalUrl: cur, hops, method, retryAfter: r.retryAfter };
    }
  } catch (e) { const k = kindOf(e); return { ok: false, kind: k, error: k === "error" ? String(e && e.message || e).slice(0, 120) : PLAIN[k] }; }
}

module.exports = { get, check, blockedIp, hostKey, probe, _once: once };
