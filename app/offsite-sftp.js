/* SFTP target for off-site backups (library: ssh2, MIT). Rules that matter:
   - the server's host key is PINNED: the owner looks it up once, compares the fingerprint with the one the provider publishes, and trusts it. Every later
     connection must present the same key, so a machine in the middle cannot pose as the backup server. No key saved = no backup connection (only the look-up).
   - password or private key; neither is ever logged or shown; no agent forwarding, no shell, only the SFTP subsystem
   - the address is checked (offsite-net.js) and the connection goes to the checked IP address
   - a copy is written to name.part and renamed when complete, so an interrupted upload never looks like a finished backup. */
const crypto = require("crypto"), fs = require("fs"), { Client, utils } = require("ssh2");
const net = require("./offsite-net");

const fingerprint = keyBuf => "SHA256:" + crypto.createHash("sha256").update(keyBuf).digest("base64").replace(/=+$/, "");
exports.fingerprint = fingerprint;
exports.fingerprintOk = f => /^SHA256:[A-Za-z0-9+/]{43}$/.test(String(f || "").trim());
exports.portProblem = p => /^\d{1,5}$/.test(String(p)) && +p >= 1 && +p <= 65535 ? "" : "The port is a number from 1 to 65535 (SFTP is usually 22).";
exports.pathClean = p => String(p || "").trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/(.)\/+$/, "$1");
exports.pathProblem = p => (/(^|\/)\.\.(\/|$)/.test(p) || /[\u0000-\u001f]/.test(p) || p.length > 300) ? "The folder cannot contain .. or control characters." : "";
exports.keyProblem = (text, pass) => {
  text = String(text || "").trim(); if (text.length > 20000) return "That private key is too long.";
  if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) return "That does not look like a private key (it should start with -----BEGIN ... PRIVATE KEY-----). Paste the private key, not the public one.";
  const k = utils.parseKey(text, pass || undefined); const e = Array.isArray(k) ? k[0] : k;
  if (e instanceof Error) return /passphrase/i.test(e.message) ? "That private key is protected by a passphrase: enter it in the passphrase field." : "That private key could not be read: " + String(e.message).slice(0, 120);
  return "";
};

const once = (fn, onDone) => { let d = false; return (...a) => { if (!d) { d = true; onDone && onDone(); fn(...a); } }; };

// connect(cfg) -> { conn, sftp, close() }. cfg: { host, port, username, password | privateKey, passphrase, hostKey, allowPrivate, readyTimeout }
async function connect(cfg) {
  const { address } = await net.resolveChecked(cfg.host, !!cfg.allowPrivate);
  return new Promise((ok, no) => {
    const conn = new Client(); let seen = "", settled = false;
    const bad = e => { if (!settled) { settled = true; try { conn.end(); } catch { /* closed */ } no(e); } };
    conn.on("ready", () => conn.sftp((e, sftp) => { if (e) return bad(new Error("The server accepted the sign-in but does not offer SFTP: " + String(e.message).slice(0, 120))); settled = true; ok({ conn, sftp, close: () => { try { conn.end(); } catch { /* closed */ } } }); }));
    conn.on("error", e => {
      if (cfg.lookupOnly && seen) return bad(Object.assign(new Error("host key seen"), { fingerprint: seen }));
      const m = String(e.message || e);
      bad(new Error(/host key|verif/i.test(m) && seen ? "The server's host key is not the one you trusted (it presents " + seen + "). If the server was reinstalled or its key changed on purpose, look the key up again; otherwise stop: someone may be impersonating it." :
        /All configured authentication methods failed|Authentication/i.test(m) ? "The server refused the user name, password or key." :
        /ECONNREFUSED/.test(e.code || m) ? "The connection to " + cfg.host + ":" + cfg.port + " was refused." : /ETIMEDOUT|Timed out/i.test(e.code || m) ? "The server did not answer in time." : /ENOTFOUND/.test(e.code || m) ? "The name " + cfg.host + " could not be found." : "Could not connect: " + m.slice(0, 160)));
    });
    conn.on("close", () => bad(new Error(cfg.lookupOnly && seen ? "host key seen" : "The connection closed before it was ready.")));
    const o = { host: address, port: +cfg.port || 22, username: cfg.username, readyTimeout: cfg.readyTimeout || 20000, keepaliveInterval: 15000, keepaliveCountMax: 4,
      hostVerifier: key => { seen = fingerprint(key); if (cfg.lookupOnly) return false; return !!cfg.hostKey && seen === cfg.hostKey; }, agent: undefined, tryKeyboard: false };
    if (cfg.lookupOnly) { o.username = "vibepress-hostkey-lookup"; o.password = "x"; } else if (cfg.privateKey) { o.privateKey = cfg.privateKey; if (cfg.passphrase) o.passphrase = cfg.passphrase; } else o.password = cfg.password;
    try { conn.connect(o); } catch (e) { bad(new Error("Could not start the connection: " + String(e.message).slice(0, 120))); }
  });
}
// lookupHostKey(cfg) -> "SHA256:..." (connects, reads the key, hangs up before signing in)
exports.lookupHostKey = async cfg => { try { await connect(Object.assign({}, cfg, { lookupOnly: true })); } catch (e) { if (e.fingerprint) return e.fingerprint; throw e; } throw new Error("The server did not show a host key."); };

const p = (sftp, m, ...a) => new Promise((ok, no) => sftp[m](...a, (e, v) => e ? no(e) : ok(v)));
const exists = async (sftp, f) => { try { return await p(sftp, "stat", f); } catch (e) { if (e && (e.code === 2 || /no such/i.test(e.message))) return null; throw e; } };
async function mkdirp(sftp, dir) {
  const abs = dir.startsWith("/"); let cur = abs ? "" : "";
  for (const part of dir.split("/").filter(Boolean)) { cur = (cur || abs ? cur + "/" : "") + part; if (!(await exists(sftp, cur))) { try { await p(sftp, "mkdir", cur); } catch (e) { if (!(await exists(sftp, cur))) throw new Error("The folder " + cur + " could not be created on the server: " + String(e.message).slice(0, 100)); } } }
}
const friendly = e => /Permission denied|code 3|EACCES/i.test(e.message) ? new Error("The server refused that (permission denied). The user needs to be able to create, read and delete files in the folder.") : e;

// create(cfg) -> client with the same shape as the S3 one
exports.create = cfg => {
  const dir = exports.pathClean(cfg.path) || ".", at = n => (dir === "." ? "" : dir + "/") + n;
  const session = async fn => { const s = await connect(cfg); try { return await fn(s.sftp); } catch (e) { throw friendly(e); } finally { s.close(); } };
  return {
    kind: "sftp", where: () => `${cfg.username}@${cfg.host}:${dir}`,
    list: () => session(async sftp => {
      if (!(await exists(sftp, dir))) return [];
      return (await p(sftp, "readdir", dir)).filter(f => f.attrs.isFile && f.attrs.isFile()).map(f => ({ name: f.filename, size: f.attrs.size, mtimeMs: (f.attrs.mtime || 0) * 1000 }));
    }),
    put: (file, name, { size }) => session(async sftp => {
      if (dir !== ".") await mkdirp(sftp, dir);
      const tmp = at(name + ".part");
      await new Promise((ok, no) => { const w = sftp.createWriteStream(tmp, { flags: "w", mode: 0o600 }), r = fs.createReadStream(file), end = once(ok), fail = once(no); r.on("error", fail); w.on("error", fail); w.on("close", () => end()); r.pipe(w); });
      const st = await exists(sftp, tmp); if (!st || st.size !== size) throw new Error("The server holds " + (st ? st.size : 0) + " bytes of a " + size + "-byte copy. It will be tried again.");
      if (await exists(sftp, at(name))) await p(sftp, "unlink", at(name));
      await p(sftp, "rename", tmp, at(name));
      const fin = await exists(sftp, at(name)); if (!fin || fin.size !== size) throw new Error("The copy was renamed but its size on the server is wrong.");
    }),
    get: (name, dest) => session(sftp => new Promise((ok, no) => {
      const hash = crypto.createHash("sha256"); let bytes = 0, d = false; const fin = (f, v) => { if (!d) { d = true; f(v); } };
      const r = sftp.createReadStream(at(name)), w = fs.createWriteStream(dest, { mode: 0o600 });
      r.on("data", c => { hash.update(c); bytes += c.length; }); r.on("error", e => fin(no, e)); w.on("error", e => fin(no, e)); w.on("finish", () => fin(ok, { bytes, sha256: hash.digest("hex") })); r.pipe(w);
    })),
    remove: name => session(sftp => p(sftp, "unlink", at(name))),
    async test(probeName) {
      return session(async sftp => {
        if (dir !== ".") await mkdirp(sftp, dir); else await p(sftp, "readdir", ".");
        const warnings = [], f = at(probeName);
        try { await new Promise((ok, no) => { const w = sftp.createWriteStream(f, { flags: "w", mode: 0o600 }); w.on("error", no); w.on("close", ok); w.end("VibePress connection test\n"); }); } catch (e) { throw new Error("Signing in works, but writing a file in the folder was refused: " + String(e.message).slice(0, 100)); }
        try { await p(sftp, "unlink", f); } catch { warnings.push("This user can add files but not delete them, so the retention rule will not be able to remove old copies."); }
        return { ok: true, warnings };
      });
    }
  };
};
