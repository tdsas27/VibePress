// A small SMTP server for tests (not a test itself). It speaks enough SMTP for the real nodemailer library: EHLO, AUTH PLAIN and LOGIN, MAIL, RCPT, DATA, RSET, QUIT.
// It keeps every accepted message in `messages` ({ from, to[], subject, text, raw, user }) and can be told to refuse a recipient or the log-in.
//   const s = await start({ user: "mailer", pass: "secret" });  s.port  s.messages  s.opts.rejectRcpt = /someone@/  await s.stop()
//   TLS: start({ tls: { key, cert }, mode: "implicit" })  encrypted from the first byte (port 465 style)
//        start({ tls: { key, cert }, mode: "starttls" })  plain greeting, STARTTLS offered and upgraded (port 587 style)
//   tlsCert() makes a throw-away self-signed certificate for 127.0.0.1 and localhost with the openssl program (null when openssl is not there).
const net = require("net"), tls = require("tls"), { spawnSync } = require("child_process"), os = require("os"), fs = require("fs"), path = require("path");
exports.tlsCert = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "vp-smtp-cert-"));
  const r = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", d + "/k.pem", "-out", d + "/c.pem", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost"], { encoding: "utf8" });
  if (r.status !== 0) return null;
  const o = { key: fs.readFileSync(d + "/k.pem"), cert: fs.readFileSync(d + "/c.pem") }; fs.rmSync(d, { recursive: true, force: true }); return o;
};
const qp = s => s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
function parse(raw) {
  const i = raw.indexOf("\r\n\r\n"), head = raw.slice(0, i < 0 ? raw.length : i), body = i < 0 ? "" : raw.slice(i + 4), h = {};
  head.replace(/\r\n[ \t]+/g, " ").split("\r\n").forEach(l => { const k = l.indexOf(":"); if (k > 0) h[l.slice(0, k).toLowerCase()] = l.slice(k + 1).trim(); });
  return { headers: h, subject: h.subject || "", text: /quoted-printable/i.test(head) ? qp(body) : body };
}
exports.parse = parse;
exports.start = ({ user = "", pass = "", tls: tlsOpts = null, mode = "starttls" } = {}) => new Promise(ok => {
  const messages = [], opts = { rejectRcpt: null, rejectAuth: false }, socks = new Set(), attempts = { auth: 0, mail: 0, tls: 0, plain: 0 };
  const attach = (sock, secure) => {
    socks.add(sock); sock.on("close", () => socks.delete(sock)); sock.on("error", () => {});
    let st = "cmd", from = "", to = [], authed = !user, who = "", buf = "", step = "";
    const w = l => sock.write(l + "\r\n");
    if (secure) attempts.tls++; else attempts.plain++;
    const finish = data => { const p = parse(data); messages.push({ from, to: to.slice(), subject: p.subject, text: p.text, headers: p.headers, raw: data, user: who }); from = ""; to = []; w("250 OK queued"); };
    const tryAuth = (u, p) => { attempts.auth++; if (!opts.rejectAuth && u === user && p === pass) { authed = true; who = u; w("235 2.7.0 Authentication successful"); } else w("535 5.7.8 Authentication credentials invalid"); };
    const cmd = line => {
      if (step === "login-user") { step = "login-pass"; sock.__u = Buffer.from(line, "base64").toString(); return w("334 " + Buffer.from("Password:").toString("base64")); }
      if (step === "login-pass") { step = ""; return tryAuth(sock.__u, Buffer.from(line, "base64").toString()); }
      if (step === "plain") { step = ""; const [, u, p] = Buffer.from(line, "base64").toString().split("\0"); return tryAuth(u, p); }
      const up = line.toUpperCase();
      if (up === "STARTTLS") {
        if (!tlsOpts || secure || mode !== "starttls") return w("502 not offered");
        w("220 Ready to start TLS"); sock.removeAllListeners("data"); const ts = new tls.TLSSocket(sock, Object.assign({ isServer: true }, tlsOpts)); attach(ts, true); return;
      }
      if (up.startsWith("EHLO") || up.startsWith("HELO")) { const ext = []; if (tlsOpts && mode === "starttls" && !secure) ext.push("STARTTLS"); if (user) ext.push("AUTH PLAIN LOGIN"); ext.push("8BITMIME"); return sock.write("250-fake.test\r\n" + ext.map((e, i) => (i < ext.length - 1 ? "250-" : "250 ") + e).join("\r\n") + "\r\n"); }
      if (up.startsWith("AUTH PLAIN")) { const a = line.slice(10).trim(); if (!a) { step = "plain"; return w("334 "); } const [, u, p] = Buffer.from(a, "base64").toString().split("\0"); return tryAuth(u, p); }
      if (up.startsWith("AUTH LOGIN")) { step = "login-user"; return w("334 " + Buffer.from("Username:").toString("base64")); }
      if (up.startsWith("MAIL FROM")) { attempts.mail++; if (!authed) return w("530 5.7.0 Authentication required"); from = (/<([^>]*)>/.exec(line) || [])[1] || ""; return w("250 OK"); }
      if (up.startsWith("RCPT TO")) { const a = (/<([^>]*)>/.exec(line) || [])[1] || ""; if (opts.rejectRcpt && opts.rejectRcpt.test(a)) return w("550 5.1.1 Recipient rejected: " + a); to.push(a); return w("250 OK"); }
      if (up === "DATA") { st = "data"; return w("354 go ahead"); }
      if (up === "RSET") { from = ""; to = []; return w("250 OK"); }
      if (up === "NOOP") return w("250 OK");
      if (up === "QUIT") { w("221 bye"); return sock.end(); }
      w("502 not implemented");
    };
    if (!secure || mode === "implicit") w("220 fake.test ESMTP ready");
    sock.on("data", d => {
      buf += d.toString("latin1");
      for (;;) {
        if (st === "data") { const i = buf.indexOf("\r\n.\r\n"); if (i < 0) return; const data = buf.slice(0, i); buf = buf.slice(i + 5); st = "cmd"; finish(data); continue; }
        const i = buf.indexOf("\r\n"); if (i < 0) return; const line = buf.slice(0, i); buf = buf.slice(i + 2); cmd(line);
      }
    });
  };
  const srv = tlsOpts && mode === "implicit" ? tls.createServer(tlsOpts, s => attach(s, true)) : net.createServer(s => attach(s, false));
  srv.on("tlsClientError", () => {});
  srv.listen(0, "127.0.0.1", () => ok({ port: srv.address().port, messages, opts, attempts, stop: () => new Promise(res => { for (const s of socks) s.destroy(); srv.close(() => res()); }) }));
});
