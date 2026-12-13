/* Network rules for the off-site backup target. The target address is typed by an administrator, but it is still checked:
   - by default the address must be on the public internet (loopback, private, link-local, carrier-grade NAT and reserved ranges are refused, so a mistyped or hijacked
     setting cannot be used to knock on the server's own network); every DNS answer is checked and the connection uses the checked answer itself (no rebinding gap)
   - "This target is on my own network" (allowPrivate) allows private and loopback addresses, because a NAS or a MinIO box at home is a normal target;
     addresses that are never a backup server (link-local, which is where cloud metadata lives, "this host" 0.x, multicast) stay refused either way. */
const dns = require("dns"), net = require("net"), { blockedIp } = require("./safefetch");

const NEVER = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["169.254.0.0", 16], ["224.0.0.0", 4], ["240.0.0.0", 4]]) NEVER.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 128], ["fe80::", 10], ["ff00::", 8]]) NEVER.addSubnet(a, p, "ipv6");
const never = ip => { const f = net.isIP(ip); if (!f) return true; if (NEVER.check(ip, f === 4 ? "ipv4" : "ipv6")) return true; const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); return m ? never(m[1]) : false; };
const refused = (ip, allowPrivate) => allowPrivate ? never(ip) : blockedIp(ip) || never(ip);
const MSG = allowPrivate => allowPrivate ? "That address is one that is never used for backups (link-local, multicast or reserved)." : "That address points inside a private network. If the target really is on your own network, tick \"This target is on my own network\".";

// resolveChecked(host, allowPrivate) -> { address, family }; throws an Error with a plain message
exports.resolveChecked = (host, allowPrivate) => new Promise((ok, no) => {
  host = String(host).replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return refused(host, allowPrivate) ? no(new Error(MSG(allowPrivate))) : ok({ address: host, family: net.isIP(host) });
  dns.lookup(host, { all: true }, (e, list) => {
    if (e || !list || !list.length) return no(new Error("The name " + host + " could not be found (" + ((e && e.code) || "no answer") + ")."));
    if (list.some(a => refused(a.address, allowPrivate))) return no(new Error(MSG(allowPrivate)));
    ok({ address: list[0].address, family: list[0].family });
  });
});

// lookupFor(allowPrivate) -> a `lookup` function for http(s).request that only ever hands out checked addresses
exports.lookupFor = allowPrivate => (host, opts, cb) => dns.lookup(host, { all: true }, (e, list) => {
  if (e) return cb(e);
  if (!list.length || list.some(a => refused(a.address, allowPrivate))) return cb(new Error(MSG(allowPrivate)));
  if (opts && opts.all) cb(null, list); else cb(null, list[0].address, list[0].family);
});
exports.refused = refused; exports.message = MSG;

// a host name or address as typed in a form: letters, digits, dots, dashes (and colons inside [] or for IPv6); no scheme, path or spaces
exports.hostProblem = h => { h = String(h || "").trim(); if (!h) return "Enter the server name."; if (h.length > 253) return "That server name is too long."; if (/[\s\/\\@?#'"<>]/.test(h) || /^[a-z]+:\/\//i.test(h)) return "Enter just the server name (like backup.example.com), without http://, a path or a user name."; if (!net.isIP(h.replace(/^\[|\]$/g, "")) && !/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(h)) return "That is not a valid server name."; return ""; };
