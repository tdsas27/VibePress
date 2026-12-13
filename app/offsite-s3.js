/* A small S3-compatible client for off-site backups (Amazon S3, Backblaze B2, Cloudflare R2, Wasabi, MinIO, DigitalOcean Spaces and others),
   written with Node's own https and crypto: AWS Signature Version 4, no library. Only what backups need: put, get, list, delete, head.
   The payload hash is computed first and signed (not "unsigned payload"), so every S3-compatible service accepts it. One PUT is used,
   which S3 allows up to 5 GB; a bigger copy is refused with a plain message instead of failing half way.
   Checked against the example signatures published in the AWS documentation (offsite.unit.js). */
const https = require("https"), http = require("http"), crypto = require("crypto"), fs = require("fs");
const net = require("./offsite-net");

const MAX_PUT = 5 * 1024 ** 3 - 1;
const sha256hex = d => crypto.createHash("sha256").update(d).digest("hex");
const hmac = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());     // RFC 3986: everything but A-Z a-z 0-9 - _ . ~
const encPath = p => String(p).split("/").map(enc).join("/");
const amzNow = (d = new Date()) => d.toISOString().replace(/[:-]|\.\d{3}/g, "");                                       // 20130524T000000Z

// sign({ method, path (already encoded), query, headers, payloadHash, region, accessKeyId, secret, amzDate }) -> { authorization, signedHeaders, signature, canonicalRequest }
function sign(o) {
  const service = o.service || "s3", day = o.amzDate.slice(0, 8), h = {};
  for (const [k, v] of Object.entries(o.headers)) h[k.toLowerCase()] = String(v).trim().replace(/\s+/g, " ");
  const names = Object.keys(h).sort(), signedHeaders = names.join(";");
  const q = Object.entries(o.query || {}).map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0).map(([k, v]) => k + "=" + v).join("&");
  const canonicalRequest = [o.method, o.path, q, names.map(n => n + ":" + h[n] + "\n").join(""), signedHeaders, o.payloadHash].join("\n");
  const scope = `${day}/${o.region}/${service}/aws4_request`, toSign = ["AWS4-HMAC-SHA256", o.amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const key = hmac(hmac(hmac(hmac("AWS4" + o.secret, day), o.region), service), "aws4_request"), signature = hmac(key, toSign).toString("hex");
  return { authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`, signedHeaders, signature, canonicalRequest };
}
exports.sign = sign; exports.amzNow = amzNow; exports._enc = enc;

const decodeXml = s => String(s).replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (m, e) => e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const tag = (x, t) => { const m = new RegExp("<" + t + ">([\\s\\S]*?)</" + t + ">").exec(x); return m ? decodeXml(m[1]) : ""; };
const plain = s => String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
const HINTS = { SignatureDoesNotMatch: "Check the secret key, the region and the endpoint address.", InvalidAccessKeyId: "The access key ID is not known to this service.", NoSuchBucket: "The bucket was not found; check its name, the region and the endpoint.", AccessDenied: "The keys are valid but may not do this (list, write or delete) in this bucket.", RequestTimeTooSkewed: "The clock on this server is more than a few minutes off.", AuthorizationHeaderMalformed: "The region may be wrong for this endpoint.", InvalidRegionName: "The region name was not accepted." };
const fail = (status, body) => { const code = tag(body, "Code"), msg = plain(tag(body, "Message")); return new Error(`The storage service answered ${status}${code ? " (" + code + ")" : ""}${msg ? ": " + msg : ""}.${HINTS[code] ? " " + HINTS[code] : status === 403 ? " The keys were refused." : status === 404 ? " The bucket or the file was not found." : ""}`); };

// endpoint(text, allowPrivate) -> URL or throws. https only (http only for a target on the own network); no user name, path or query.
function endpoint(text, allowPrivate) {
  let u; try { u = new URL(String(text || "").trim()); } catch { throw new Error("The endpoint must be a web address such as https://s3.us-west-004.backblazeb2.com"); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && allowPrivate)) throw new Error(u.protocol === "http:" ? "The endpoint must start with https:// (http:// is only allowed for a target on your own network)." : "The endpoint must start with https://");
  if (u.username || u.password) throw new Error("Leave the user name and password out of the endpoint; the keys have their own fields.");
  if ((u.pathname && u.pathname !== "/") || u.search || u.hash) throw new Error("The endpoint is just the server address, without a path (the bucket has its own field).");
  const h = net.hostProblem(u.hostname); if (h) throw new Error("The endpoint: " + h);
  return u;
}
exports.endpoint = endpoint;
exports.bucketProblem = b => /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(String(b || "")) && !/\.\./.test(b) ? "" : "A bucket name is 3 to 63 lower-case letters, digits, dots and dashes.";
exports.regionProblem = r => /^[A-Za-z0-9][A-Za-z0-9-]{0,40}$/.test(String(r || "")) ? "" : "Enter the region, for example us-east-1 (letters, digits and dashes).";
exports.prefixClean = p => String(p || "").trim().replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
exports.prefixProblem = p => /(^|\/)\.\.?(\/|$)/.test(p) || /[\u0000-\u001f\\]/.test(p) || p.length > 200 ? "The folder name cannot contain .., backslashes or control characters." : "";

// create(cfg) -> client. cfg: { endpoint, region, bucket, prefix, pathStyle, allowPrivate, accessKeyId, secret, timeoutMs }
exports.create = cfg => {
  const u = endpoint(cfg.endpoint, cfg.allowPrivate), prefix = exports.prefixClean(cfg.prefix), keyOf = n => (prefix ? prefix + "/" : "") + n;
  const timeout = cfg.timeoutMs || 60000, lookup = net.lookupFor(!!cfg.allowPrivate), lib = u.protocol === "https:" ? https : http;
  const host = cfg.pathStyle === false ? cfg.bucket + "." + u.host : u.host, hostname = cfg.pathStyle === false ? cfg.bucket + "." + u.hostname : u.hostname;

  // one signed request. payload: Buffer (small bodies), or { file, size, sha256 } for an upload; sink(res) for a download
  const call = ({ method, key = "", query = {}, payload, sink }) => new Promise((ok, no) => {
    if (require("net").isIP(u.hostname.replace(/^\[|\]$/g, "")) && net.refused(u.hostname.replace(/^\[|\]$/g, ""), !!cfg.allowPrivate)) return no(new Error(net.message(!!cfg.allowPrivate)));   // an address typed as numbers never goes through the name lookup, so it is checked here
    const p = (cfg.pathStyle === false ? "" : "/" + cfg.bucket) + (key ? "/" + encPath(key) : (cfg.pathStyle === false ? "/" : ""));
    const body = Buffer.isBuffer(payload) ? payload : null, up = payload && !body ? payload : null;
    const hash = up ? up.sha256 : sha256hex(body || ""), headers = { host, "x-amz-content-sha256": hash, "x-amz-date": amzNow() };
    const len = up ? up.size : body ? body.length : (method === "PUT" ? 0 : null); if (len !== null) headers["content-length"] = String(len);
    const sg = sign({ method, path: p || "/", query, headers: Object.fromEntries(Object.entries(headers).filter(([k]) => k !== "content-length")), payloadHash: hash, region: cfg.region, accessKeyId: cfg.accessKeyId, secret: cfg.secret, amzDate: headers["x-amz-date"] });
    headers.authorization = sg.authorization;
    const qs = Object.entries(query).map(([k, v]) => enc(k) + "=" + enc(v)).join("&");
    let settled = false; const done = (f, v) => { if (!settled) { settled = true; f(v); } };
    const req = lib.request({ protocol: u.protocol, hostname, port: u.port || undefined, path: (p || "/") + (qs ? "?" + qs : ""), method, headers, lookup, timeout, agent: false }, res => {
      if (sink && res.statusCode >= 200 && res.statusCode < 300) return sink(res).then(v => done(ok, v), e => done(no, e));
      const parts = []; let n = 0;
      res.on("data", c => { n += c.length; if (n <= 4 * 1048576) parts.push(c); }); res.on("error", e => done(no, e));
      res.on("end", () => { const text = Buffer.concat(parts).toString("utf8"); if (res.statusCode >= 200 && res.statusCode < 300) done(ok, { status: res.statusCode, headers: res.headers, text }); else done(no, fail(res.statusCode, text)); });
    });
    req.on("timeout", () => req.destroy(new Error("The storage service did not answer in " + Math.round(timeout / 1000) + " seconds.")));
    req.on("error", e => done(no, /ENOTFOUND|EAI_AGAIN/.test(e.code || "") ? new Error("The name " + u.hostname + " could not be found.") : /ECONNREFUSED/.test(e.code || "") ? new Error("The connection to " + u.host + " was refused.") : /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME/i.test(e.code || e.message) ? new Error("The service's HTTPS certificate was not accepted (" + plain(e.code || e.message) + ").") : new Error(plain(e.message) || "The connection failed.")));
    if (up) { const rs = fs.createReadStream(up.file); rs.on("error", e => { req.destroy(); done(no, e); }); rs.pipe(req); } else req.end(body || undefined);
  });

  const list = async () => {
    const out = []; let token = "";
    for (let i = 0; i < 100; i++) {
      const q = { "list-type": "2", "max-keys": "1000" }; if (prefix) q.prefix = prefix + "/"; if (token) q["continuation-token"] = token;
      const r = await call({ method: "GET", query: q });
      for (const m of r.text.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const key = tag(m[1], "Key"), name = key.slice(prefix ? prefix.length + 1 : 0);
        if (name && !name.includes("/")) out.push({ name, size: parseInt(tag(m[1], "Size"), 10) || 0, mtimeMs: Date.parse(tag(m[1], "LastModified")) || 0 });
      }
      if (tag(r.text, "IsTruncated") !== "true") return out;
      token = tag(r.text, "NextContinuationToken"); if (!token) return out;
    }
    return out;
  };
  return {
    kind: "s3", where: () => `${cfg.bucket}${prefix ? "/" + prefix : ""} at ${u.host}`,
    list,
    async put(file, name, { size, sha256 }) {
      if (size > MAX_PUT) throw new Error("This copy is larger than 5 GB, the most that one upload can carry. Send the smaller \"Data only\" kind, or use SFTP.");
      await call({ method: "PUT", key: keyOf(name), payload: { file, size, sha256 } });
      const h = await call({ method: "HEAD", key: keyOf(name) });
      if (parseInt(h.headers["content-length"], 10) !== size) throw new Error("The copy was sent but the service reports a different size for it. It will be tried again.");
    },
    async get(name, dest) {
      const hash = crypto.createHash("sha256"); let bytes = 0;
      await call({ method: "GET", key: keyOf(name), sink: res => new Promise((ok, no) => { const w = fs.createWriteStream(dest, { mode: 0o600 }); res.on("data", c => { hash.update(c); bytes += c.length; }); res.on("error", no); w.on("error", no); w.on("finish", () => ok()); res.pipe(w); }) });
      return { bytes, sha256: hash.digest("hex") };
    },
    async remove(name) { await call({ method: "DELETE", key: keyOf(name) }); },
    // test(): can we list, write and delete? -> { ok, warnings, message }
    async test(probeName) {
      await call({ method: "GET", query: Object.assign({ "list-type": "2", "max-keys": "1" }, prefix ? { prefix: prefix + "/" } : {}) });
      const warnings = [], body = Buffer.from("VibePress connection test " + new Date().toISOString() + "\n");
      try { await call({ method: "PUT", key: keyOf(probeName), payload: body }); } catch (e) { throw new Error("Listing works, but writing a file was refused: " + e.message); }
      try { await call({ method: "DELETE", key: keyOf(probeName) }); } catch { warnings.push("These keys can add files but not delete them, so the retention rule will not be able to remove old copies."); }
      return { ok: true, warnings };
    }
  };
};
