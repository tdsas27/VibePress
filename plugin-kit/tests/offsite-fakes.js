// Stand-in servers for the off-site backup tests (not a test itself): a small S3-compatible server that checks every AWS Signature V4 request, and a real
// SSH server with an SFTP subsystem (the ssh2 library's server side) that keeps its files in a temp folder.
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { Server, utils } = require("../../app/node_modules/ssh2");
const s3 = require("../../app/offsite-s3");
const sha = d => crypto.createHash("sha256").update(d).digest("hex");

/* ---------- S3 ---------- */
exports.startS3 = ({ bucket = "bk", accessKeyId = "AKIATEST", secret = "s3cr3t/KEY", region = "test-1", pageSize = 2 } = {}) => new Promise(ok => {
  const objects = new Map(), log = [], opts = { failPut: false, failDelete: false, corruptGet: false };
  const err = (res, st, code, msg) => { res.writeHead(st, { "content-type": "application/xml" }); res.end(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>${msg}</Message></Error>`); };
  const xml = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const srv = http.createServer((req, res) => {
    const chunks = []; req.on("data", c => chunks.push(c)); req.on("end", () => {
      const body = Buffer.concat(chunks), u = new URL(req.url, "http://x"), auth = req.headers.authorization || "", m = /Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})/.exec(auth);
      log.push({ method: req.method, path: u.pathname, query: u.search });
      if (!m) return err(res, 403, "AccessDenied", "no signature");
      if (m[1] !== accessKeyId) return err(res, 403, "InvalidAccessKeyId", "unknown key");
      const headers = {}; for (const h of m[4].split(";")) headers[h] = req.headers[h];
      const q = {}; for (const [k, v] of u.searchParams) q[k] = v;
      const want = s3.sign({ method: req.method, path: u.pathname.split("/").map(x => x === "" ? "" : s3._enc(decodeURIComponent(x))).join("/"), query: q, headers, payloadHash: req.headers["x-amz-content-sha256"], region: m[3], accessKeyId, secret, amzDate: req.headers["x-amz-date"] });
      if (want.signature !== m[5]) return err(res, 403, "SignatureDoesNotMatch", "The request signature we calculated does not match");
      if (req.headers["x-amz-content-sha256"] !== sha(body)) return err(res, 400, "XAmzContentSHA256Mismatch", "payload hash wrong");
      const parts = decodeURIComponent(u.pathname).split("/").filter(Boolean); if (parts.shift() !== bucket) return err(res, 404, "NoSuchBucket", "The specified bucket does not exist");
      const key = parts.join("/");
      if (req.method === "PUT") { if (opts.failPut) return err(res, 500, "InternalError", "boom"); if (+req.headers["content-length"] !== body.length) return err(res, 400, "IncompleteBody", "length"); objects.set(key, { body, t: Date.now() }); res.writeHead(200, { etag: '"x"' }); return res.end(); }
      if (req.method === "HEAD") { const o = objects.get(key); if (!o) { res.writeHead(404); return res.end(); } res.writeHead(200, { "content-length": o.body.length }); return res.end(); }
      if (req.method === "GET" && key) { const o = objects.get(key); if (!o) return err(res, 404, "NoSuchKey", "nope"); const b = Buffer.from(o.body); if (opts.corruptGet) b[b.length >> 1] ^= 255; res.writeHead(200, { "content-length": b.length }); return res.end(b); }
      if (req.method === "DELETE") { if (opts.failDelete) return err(res, 403, "AccessDenied", "no delete"); objects.delete(key); res.writeHead(204); return res.end(); }
      if (req.method === "GET") {
        const pre = q.prefix || "", keys = [...objects.keys()].filter(k => k.startsWith(pre)).sort(), start = q["continuation-token"] ? +q["continuation-token"] : 0, page = keys.slice(start, start + pageSize), more = start + pageSize < keys.length;
        res.writeHead(200, { "content-type": "application/xml" });
        return res.end(`<?xml version="1.0"?><ListBucketResult><Name>${bucket}</Name><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + pageSize}</NextContinuationToken>` : ""}${page.map(k => `<Contents><Key>${xml(k)}</Key><LastModified>${new Date(objects.get(k).t).toISOString()}</LastModified><Size>${objects.get(k).body.length}</Size></Contents>`).join("")}</ListBucketResult>`);
      }
      err(res, 405, "MethodNotAllowed", "no");
    });
  });
  srv.listen(0, "127.0.0.1", () => ok({ url: "http://127.0.0.1:" + srv.address().port, bucket, accessKeyId, secret, region, objects, log, opts, close: () => new Promise(r => { srv.closeAllConnections && srv.closeAllConnections(); srv.close(r); }) }));
});

/* ---------- SFTP ---------- */
exports.startSftp = ({ root, user = "bk", password = "pw", authorizedKey = null } = {}) => new Promise(ok => {
  const host = utils.generateKeyPairSync("ed25519"), { STATUS_CODE: S, flagsToString } = utils.sftp, events = [];
  const map = p => { const f = path.resolve(root, "." + path.posix.resolve("/", String(p).replace(/^\.$/, "/"))); if (!f.startsWith(path.resolve(root))) throw new Error("outside"); return f; };
  const attrs = st => ({ mode: st.mode, uid: st.uid, gid: st.gid, size: st.size, atime: Math.floor(st.atimeMs / 1000), mtime: Math.floor(st.mtimeMs / 1000) });
  const srv = new Server({ hostKeys: [host.private] }, client => {
    client.on("authentication", ctx => {
      events.push("auth:" + ctx.method);
      if (ctx.username !== user) return ctx.reject();
      if (ctx.method === "password" && password && ctx.password === password) return ctx.accept();
      if (ctx.method === "publickey" && authorizedKey && ctx.key.algo === authorizedKey.type && crypto.timingSafeEqual(ctx.key.data, authorizedKey.getPublicSSH())) { if (!ctx.signature || authorizedKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true) return ctx.accept(); }
      ctx.reject(["password", "publickey"]);
    }).on("ready", () => client.on("session", acc => acc().on("sftp", acc2 => {
      const sftp = acc2(), open = new Map(); let n = 0;
      const h = o => { const b = Buffer.alloc(4); b.writeUInt32BE(++n); open.set(b.toString("hex"), o); return b; }, get = b => open.get(b.toString("hex"));
      const no = (id, e) => sftp.status(id, e && e.code === "ENOENT" ? S.NO_SUCH_FILE : e && (e.code === "EACCES" || e.code === "EPERM") ? S.PERMISSION_DENIED : e ? S.FAILURE : S.OK);
      sftp.on("REALPATH", (id, p) => sftp.name(id, [{ filename: path.posix.resolve("/", String(p)), longname: "", attrs: {} }]));
      sftp.on("OPEN", (id, name, flags) => { try { const f = map(name), fd = fs.openSync(f, flagsToString(flags) || "r", 0o600); events.push("open:" + path.basename(f)); sftp.handle(id, h({ fd })); } catch (e) { no(id, e); } });
      sftp.on("WRITE", (id, hd, off, data) => { const o = get(hd); if (!o) return sftp.status(id, S.FAILURE); fs.write(o.fd, data, 0, data.length, off, e => no(id, e)); });
      sftp.on("READ", (id, hd, off, len) => { const o = get(hd); if (!o) return sftp.status(id, S.FAILURE); const b = Buffer.alloc(len); fs.read(o.fd, b, 0, len, off, (e, k) => e ? no(id, e) : k === 0 ? sftp.status(id, S.EOF) : sftp.data(id, b.subarray(0, k))); });
      sftp.on("FSTAT", (id, hd) => { const o = get(hd); try { sftp.attrs(id, attrs(fs.fstatSync(o.fd))); } catch (e) { no(id, e); } });
      sftp.on("CLOSE", (id, hd) => { const o = get(hd); if (o && o.fd !== undefined) try { fs.closeSync(o.fd); } catch { /* closed */ } open.delete(hd.toString("hex")); sftp.status(id, S.OK); });
      const st = (id, p) => { try { sftp.attrs(id, attrs(fs.statSync(map(p)))); } catch (e) { no(id, e); } }; sftp.on("STAT", st); sftp.on("LSTAT", st);
      sftp.on("OPENDIR", (id, p) => { try { const d = map(p); if (!fs.statSync(d).isDirectory()) return sftp.status(id, S.FAILURE); sftp.handle(id, h({ dir: d, sent: false })); } catch (e) { no(id, e); } });
      sftp.on("READDIR", (id, hd) => { const o = get(hd); if (!o || o.sent) return sftp.status(id, S.EOF); o.sent = true; sftp.name(id, fs.readdirSync(o.dir).map(f => ({ filename: f, longname: f, attrs: attrs(fs.statSync(path.join(o.dir, f))) }))); });
      sftp.on("REMOVE", (id, p) => { try { fs.unlinkSync(map(p)); events.push("remove:" + path.basename(p)); sftp.status(id, S.OK); } catch (e) { no(id, e); } });
      sftp.on("RENAME", (id, a, b) => { try { if (fs.existsSync(map(b))) return sftp.status(id, S.FAILURE); fs.renameSync(map(a), map(b)); sftp.status(id, S.OK); } catch (e) { no(id, e); } });
      sftp.on("MKDIR", (id, p) => { try { fs.mkdirSync(map(p)); sftp.status(id, S.OK); } catch (e) { no(id, e); } });
    }))).on("error", () => {});
  });
  srv.listen(0, "127.0.0.1", () => {
    const k = utils.parseKey(host.public), blob = k.getPublicSSH();
    ok({ port: srv.address().port, root, user, password, events, fingerprint: "SHA256:" + crypto.createHash("sha256").update(blob).digest("base64").replace(/=+$/, ""), close: () => new Promise(r => { srv.close(r); setTimeout(r, 500).unref(); }) });
  });
});
