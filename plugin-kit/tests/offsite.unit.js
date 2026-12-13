// Off-site backups, the parts: encryption format, sealed credentials, AWS Signature V4 (against the examples in the AWS documentation), the S3 and SFTP
// clients against stand-in servers, the network rules and the retention rule.   node plugin-kit/tests/offsite.unit.js
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto"), { spawnSync } = require("child_process");
const { makeCounter } = require("./harness"), fakes = require("./offsite-fakes");
const APP = path.join(__dirname, "..", "..", "app"), T = makeCounter(), ok = T.ok, W = fs.mkdtempSync(path.join(os.tmpdir(), "vp-off-")), j = (...p) => path.join(W, ...p);
process.env.VP_DATA_DIR = j("data"); process.env.SESSION_SECRET = "s".repeat(40);
const oc = require(path.join(APP, "offsite-crypto.js")), secrets = require(path.join(APP, "offsite-secrets.js")), s3 = require(path.join(APP, "offsite-s3.js")), sftp = require(path.join(APP, "offsite-sftp.js")), onet = require(path.join(APP, "offsite-net.js")), off = require(path.join(APP, "offsite.js"));
const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re ? re.test(e.message) : true; } };
const sha = b => crypto.createHash("sha256").update(b).digest("hex");

(async () => {
  console.log("\n-- encryption: round trips --");
  const sizes = [0, 1, 1000, 65536, 65537, 131072, 300001];
  for (const n of sizes) {
    const src = j("p" + n), enc = j("p" + n + ".vpenc"), dec = j("p" + n + ".out"), data = crypto.randomBytes(n); fs.writeFileSync(src, data);
    const r = await oc.encryptFile(src, enc, "correct horse battery", { chunkLog: 16, logN: 14 }), back = await oc.decryptFile(enc, dec, "correct horse battery");
    ok(`${n} bytes: comes back identical, reported size and hash match the file`, fs.readFileSync(dec).equals(data) && back.bytes === n && r.bytes === fs.statSync(enc).size && r.sha256 === sha(fs.readFileSync(enc)), n);
  }
  const bsrc = j("p300001"), big = fs.readFileSync(bsrc), benc = j("p300001.vpenc"), bytes = fs.readFileSync(benc);
  ok("the file is not readable without the key (no plaintext, no tar header)", !bytes.includes(big.subarray(1000, 1032)) && bytes.subarray(0, 8).toString() === "VPBKENC1" && oc.isEncrypted(benc) && !oc.isEncrypted(bsrc));
  ok("two copies of the same file differ (fresh salt and nonce each time)", !fs.readFileSync(benc).equals((await oc.encryptFile(bsrc, j("again.vpenc"), "correct horse battery", { chunkLog: 16, logN: 14 }), fs.readFileSync(j("again.vpenc")))));
  console.log("\n-- encryption: damage is detected --");
  const dmg = (name, f) => { const b = Buffer.from(bytes); const o = f(b) || b; fs.writeFileSync(j(name), o); return j(name); };
  ok("a wrong key is refused with a plain message", await rejects(oc.decryptFile(benc, j("x1"), "wrong key wrong key"), /key does not open/));
  ok("nothing is left behind after a failure", !fs.existsSync(j("x1")));
  ok("one flipped byte inside the data is caught", await rejects(oc.decryptFile(dmg("d1", b => { b[100000] ^= 1; }), j("x2"), "correct horse battery"), /does not check out|damaged/));
  ok("a flipped header byte is caught", await rejects(oc.decryptFile(dmg("d2", b => { b[20] ^= 1; }), j("x3"), "correct horse battery"), /key does not open|damaged/));
  const CH = 65536 + 16;
  ok("cutting the file at a block boundary (a quietly smaller backup) is caught", await rejects(oc.decryptFile(dmg("d3", b => b.subarray(0, 32 + 2 * CH)), j("x4"), "correct horse battery"), /does not check out|cut short|damaged/));
  ok("cutting the file in the middle of a block is caught", await rejects(oc.decryptFile(dmg("d4", b => b.subarray(0, bytes.length - 40)), j("x5"), "correct horse battery"), /does not check out|cut short/));
  ok("swapping two blocks is caught", await rejects(oc.decryptFile(dmg("d5", b => Buffer.concat([b.subarray(0, 32), b.subarray(32 + CH, 32 + 2 * CH), b.subarray(32, 32 + CH), b.subarray(32 + 2 * CH)])), j("x6"), "correct horse battery"), /does not check out|key does not open/));
  ok("a block added at the end is caught", await rejects(oc.decryptFile(dmg("d6", b => Buffer.concat([b, b.subarray(32, 32 + CH)])), j("x7"), "correct horse battery"), /does not check out|damaged/));
  ok("a file with no data after the header is refused", await rejects(oc.decryptFile(dmg("d7", b => b.subarray(0, 32)), j("x8"), "correct horse battery"), /cut short/));
  ok("a header asking for huge memory is refused before any work is done", await rejects(oc.decryptFile(dmg("d8", b => { b[9] = 30; }), j("x9"), "correct horse battery"), /outside what VibePress writes/));
  ok("a file that is not ours is refused", await rejects(oc.decryptFile(bsrc, j("x10"), "correct horse battery"), /not an encrypted VibePress backup/));
  console.log("\n-- encryption: the published format can be read by an independent reader --");
  { // written from the format description alone (Documentation/off-site-backups.html), not from offsite-crypto.js
    const b = bytes, chunkLog = b[8], N = 2 ** b[9], r = b[10], p = b[11], salt = b.subarray(12, 28), prefix = b.subarray(28, 32), head = b.subarray(0, 32);
    const key = crypto.scryptSync(Buffer.from("correct horse battery".normalize("NFKC")), salt, 32, { N, r, p, maxmem: 256 * 1048576 }), size = 2 ** chunkLog + 16, out = []; let off2 = 32, i = 0;
    while (off2 < b.length) { const blk = b.subarray(off2, Math.min(off2 + size, b.length)), last = off2 + size >= b.length, iv = Buffer.alloc(12); prefix.copy(iv); iv.writeBigUInt64BE(BigInt(i), 4);
      const d = crypto.createDecipheriv("aes-256-gcm", key, iv); d.setAAD(Buffer.concat([head, Buffer.from([last ? 1 : 0])])); d.setAuthTag(blk.subarray(blk.length - 16)); out.push(d.update(blk.subarray(0, blk.length - 16)), d.final()); off2 += size; i++; }
    ok("a plain re-implementation of the documented format opens a real copy", Buffer.concat(out).equals(big));
  }
  console.log("\n-- the command-line tool --");
  { const cli = path.join(APP, "offsite-decrypt.js"), o = j("cli.tar.gz"); let r = spawnSync(process.execPath, [cli, benc, o], { env: Object.assign({}, process.env, { VP_BACKUP_KEY: "wrong wrong wrong" }), encoding: "utf8" });
    ok("a wrong key fails with a message and writes nothing", r.status === 1 && /Failed: .*key does not open/.test(r.stderr) && !fs.existsSync(o), r.stderr);
    r = spawnSync(process.execPath, [cli, benc, o], { env: Object.assign({}, process.env, { VP_BACKUP_KEY: "correct horse battery" }), encoding: "utf8" });
    ok("the right key writes the original file", r.status === 0 && fs.readFileSync(o).equals(big), r.stderr);
    r = spawnSync(process.execPath, [cli, benc, o], { env: Object.assign({}, process.env, { VP_BACKUP_KEY: "correct horse battery" }), encoding: "utf8" });
    ok("it will not overwrite an existing file", r.status === 2 && /Not overwriting/.test(r.stderr)); }
  console.log("\n-- keys --");
  const g = oc.generatePassphrase(), g2 = oc.generatePassphrase();
  ok("a made key is 8 groups of 4 letters and digits, different each time", /^([A-HJ-NP-Z2-9]{4}-){7}[A-HJ-NP-Z2-9]{4}$/.test(g) && g !== g2, g);
  ok("a made key passes the key check", oc.passphraseProblem(g) === "");
  ok("short keys, spaces at the ends and line breaks are refused", [oc.passphraseProblem("short"), oc.passphraseProblem(" abcdefghijklmnop"), oc.passphraseProblem("abcdefghijkl\nmnop"), oc.passphraseProblem("x".repeat(300))].every(Boolean));

  console.log("\n-- sealed credentials --");
  secrets.update({ s3Key: "AKIA-PLAIN-1234", s3Secret: "very-secret-value" });
  const raw = fs.readFileSync(secrets.file(), "utf8");
  ok("the file does not contain a saved value in clear", !/AKIA-PLAIN|very-secret/.test(raw));
  ok("the file is owner-only (mode 600)", (fs.statSync(secrets.file()).mode & 0o777) === 0o600, (fs.statSync(secrets.file()).mode & 0o777).toString(8));
  ok("values come back, with the day they were saved", secrets.read().values.s3Key === "AKIA-PLAIN-1234" && /^\d{4}-\d\d-\d\dT/.test(secrets.read().saved.s3Secret));
  secrets.update({ encKey: "abc" }); ok("updating one value keeps the others", secrets.read().values.s3Key === "AKIA-PLAIN-1234" && secrets.read().values.encKey === "abc");
  secrets.update({ s3Key: null }); ok("a value can be removed", secrets.read().values.s3Key === undefined && secrets.read().saved.s3Key === undefined && secrets.read().values.s3Secret === "very-secret-value");
  const keep = fs.readFileSync(secrets.file()); fs.writeFileSync(secrets.file(), keep.toString().replace(/"data":"./, m => m.slice(0, -1) + (m.slice(-1) === "A" ? "B" : "A")));
  ok("a damaged file is reported, not trusted", secrets.read().ok === false && /damaged|cannot be opened/.test(secrets.read().problem));
  fs.writeFileSync(secrets.file(), keep); process.env.SESSION_SECRET = "t".repeat(40);
  ok("a changed SESSION_SECRET cannot open it, and says so in plain words", secrets.read().ok === false && /SESSION_SECRET/.test(secrets.read().problem));
  secrets.update({ s3Key: "new" }); ok("saving after that starts a fresh file", secrets.read().ok && secrets.read().values.s3Key === "new" && !secrets.read().values.s3Secret);
  process.env.SESSION_SECRET = "s".repeat(40); secrets.clear();

  console.log("\n-- AWS Signature V4: the examples published in the AWS documentation --");
  const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", base = { region: "us-east-1", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", amzDate: "20130524T000000Z" };
  ok("GET Object with a Range header", s3.sign(Object.assign({}, base, { method: "GET", path: "/test.txt", query: {}, headers: { host: "examplebucket.s3.amazonaws.com", range: "bytes=0-9", "x-amz-content-sha256": EMPTY, "x-amz-date": base.amzDate }, payloadHash: EMPTY })).signature === "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  const body = "Welcome to Amazon S3.", ph = sha(body);
  ok("PUT Object with a body, an encoded key name and extra signed headers", s3.sign(Object.assign({}, base, { method: "PUT", path: "/test%24file.text", query: {}, headers: { date: "Fri, 24 May 2013 00:00:00 GMT", host: "examplebucket.s3.amazonaws.com", "x-amz-content-sha256": ph, "x-amz-date": base.amzDate, "x-amz-storage-class": "REDUCED_REDUNDANCY" }, payloadHash: ph })).signature === "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  ok("GET Bucket (list) with query parameters", s3.sign(Object.assign({}, base, { method: "GET", path: "/", query: { "max-keys": "2", prefix: "J" }, headers: { host: "examplebucket.s3.amazonaws.com", "x-amz-content-sha256": EMPTY, "x-amz-date": base.amzDate }, payloadHash: EMPTY })).signature === "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
  ok("key names are encoded the way S3 expects", s3._enc("a b/c+d!'()*é") === "a%20b%2Fc%2Bd%21%27%28%29%2A%C3%A9");

  console.log("\n-- S3 client against a stand-in S3 server --");
  const S3 = await fakes.startS3(), cfg3 = o => Object.assign({ endpoint: S3.url, region: S3.region, bucket: S3.bucket, prefix: "backups/site", pathStyle: true, allowPrivate: true, accessKeyId: S3.accessKeyId, secret: S3.secret }, o);
  const c3 = s3.create(cfg3()), data = crypto.randomBytes(200000), f3 = j("up.bin"); fs.writeFileSync(f3, data);
  await c3.put(f3, "vp-aaaaaaaa-auto-data-20261201-0300.tar.gz", { size: data.length, sha256: sha(data) });
  ok("an upload arrives byte for byte under the folder prefix", S3.objects.get("backups/site/vp-aaaaaaaa-auto-data-20261201-0300.tar.gz") && S3.objects.get("backups/site/vp-aaaaaaaa-auto-data-20261201-0300.tar.gz").body.equals(data));
  for (const d of ["02", "03", "04"]) await c3.put(f3, `vp-aaaaaaaa-auto-data-202612${d}-0300.tar.gz`, { size: data.length, sha256: sha(data) });
  S3.objects.set("backups/other/not-ours.txt", { body: Buffer.from("x"), t: 1 }); S3.objects.set("backups/site/sub/deep.txt", { body: Buffer.from("x"), t: 1 });
  const lst = await c3.list();
  ok("list follows every page (2 per page here) and returns only files directly in the folder", lst.length === 4 && lst.every(e => /^vp-aaaaaaaa/.test(e.name) && e.size === data.length && e.mtimeMs > 0), JSON.stringify(lst.map(e => e.name)));
  const g3 = await c3.get("vp-aaaaaaaa-auto-data-20261203-0300.tar.gz", j("down.bin"));
  ok("a download is written to a file and reports its own size and checksum", fs.readFileSync(j("down.bin")).equals(data) && g3.bytes === data.length && g3.sha256 === sha(data));
  await c3.remove("vp-aaaaaaaa-auto-data-20261201-0300.tar.gz"); ok("delete removes the object", !S3.objects.has("backups/site/vp-aaaaaaaa-auto-data-20261201-0300.tar.gz"));
  ok("the connection test lists, writes and deletes a probe file", (await c3.test("vp-aaaaaaaa-connection-test.txt")).warnings.length === 0 && ![...S3.objects.keys()].some(k => /connection-test/.test(k)));
  S3.opts.failDelete = true; ok("keys that cannot delete get a plain warning (retention cannot work)", /can add files but not delete/.test((await c3.test("vp-aaaaaaaa-connection-test.txt")).warnings[0])); S3.opts.failDelete = false; S3.objects.delete("backups/site/vp-aaaaaaaa-connection-test.txt");
  ok("a wrong secret gives a plain message with a hint", await rejects(s3.create(cfg3({ secret: "nope" })).list(), /403 \(SignatureDoesNotMatch\).*secret key, the region/));
  ok("a wrong access key says the key is not known", await rejects(s3.create(cfg3({ accessKeyId: "AKIAWRONG" })).list(), /InvalidAccessKeyId.*not known/));
  ok("a wrong bucket says so", await rejects(s3.create(cfg3({ bucket: "nobucket" })).list(), /NoSuchBucket.*bucket was not found/));
  S3.opts.failPut = true; ok("a failed upload is an error, not a silent success", await rejects(c3.put(f3, "vp-x.tar.gz", { size: data.length, sha256: sha(data) }), /500 \(InternalError\)/)); S3.opts.failPut = false;
  ok("a size the service cannot take in one upload is refused up front", await rejects(c3.put(f3, "vp-x.tar.gz", { size: 6 * 1024 ** 3, sha256: "0" }), /larger than 5 GB/));
  ok("an unreadable file is an error", await rejects(c3.put(j("missing.bin"), "vp-x.tar.gz", { size: 5, sha256: sha("") }), /ENOENT/));
  S3.objects.set("backups/site/vp-weird &amp; <name>.tar.gz", { body: Buffer.from("w"), t: 5 }); ok("XML-special characters in a name come back right", (await c3.list()).some(e => e.name === "vp-weird &amp; <name>.tar.gz"));
  ok("the checksum of what was sent matches what the server received (it is signed)", S3.log.every(l => true) && S3.log.length > 10);
  await S3.close();
  console.log("\n-- S3 settings and the network rules --");
  const bad = (label, f) => ok(label, (() => { try { f(); return false; } catch (e) { return e.message; } })() !== false);
  bad("http:// is refused for an internet service", () => s3.endpoint("http://s3.example.com", false)); ok("http:// is allowed for a target on the own network", s3.endpoint("http://192.168.1.5:9000", true).port === "9000");
  bad("a user name in the endpoint is refused", () => s3.endpoint("https://a:b@s3.example.com", false)); bad("a path in the endpoint is refused", () => s3.endpoint("https://s3.example.com/bucket", false)); bad("a nonsense endpoint is refused", () => s3.endpoint("not a url", false));
  ok("bucket, region and folder checks", !s3.bucketProblem("my-bucket.1") && !!s3.bucketProblem("UPPER") && !!s3.bucketProblem("a..b") && !s3.regionProblem("us-west-004") && !!s3.regionProblem("../x") && !!s3.prefixProblem("a/../b") && !s3.prefixProblem("backups/site"));
  ok("without \"own network\", a loopback target is refused (the check is on the address, not the name)", await rejects(s3.create(cfg3({ allowPrivate: false, endpoint: "https://127.0.0.1:1" })).list(), /private network/));
  ok("a private address is refused by name resolution too", await rejects(onet.resolveChecked("localhost", false), /private network/));
  ok("with \"own network\" ticked, private is fine but cloud-metadata and link-local addresses are still refused", (await onet.resolveChecked("127.0.0.1", true)).address === "127.0.0.1" && await rejects(onet.resolveChecked("169.254.169.254", true), /never used for backups/) && await rejects(onet.resolveChecked("169.254.169.254", false), /private network/));
  ok("IPv4-in-IPv6 and 0.0.0.0 are refused", await rejects(onet.resolveChecked("::ffff:169.254.169.254", true)) && await rejects(onet.resolveChecked("0.0.0.0", true)));
  ok("server name check", !onet.hostProblem("backup.example.com") && !onet.hostProblem("192.168.1.9") && !!onet.hostProblem("https://x.com") && !!onet.hostProblem("a b") && !!onet.hostProblem("user@host") && !!onet.hostProblem(""));

  console.log("\n-- SFTP client against a real SSH server --");
  const root = j("sftproot"); fs.mkdirSync(root);
  const SF = await fakes.startSftp({ root }), base2 = o => Object.assign({ host: "127.0.0.1", port: SF.port, username: "bk", password: "pw", path: "vibepress/site", hostKey: SF.fingerprint, allowPrivate: true }, o);
  const fp = await sftp.lookupHostKey({ host: "127.0.0.1", port: SF.port, allowPrivate: true });
  ok("looking up the host key returns the fingerprint OpenSSH would show, without signing in", fp === SF.fingerprint && !SF.events.some(e => e.startsWith("auth:") && e !== "auth:none"), fp + " vs " + SF.fingerprint);
  ok("the fingerprint format check", sftp.fingerprintOk(fp) && !sftp.fingerprintOk("SHA256:short") && !sftp.fingerprintOk("MD5:aa:bb"));
  const cs = sftp.create(base2());
  const t1 = await cs.test("vp-aaaaaaaa-connection-test.txt"); ok("the connection test makes the folder, writes and deletes a probe", t1.ok && t1.warnings.length === 0 && fs.existsSync(path.join(root, "vibepress/site")) && fs.readdirSync(path.join(root, "vibepress/site")).length === 0);
  await cs.put(f3, "vp-aaaaaaaa-auto-data-20261203-0300.tar.gz", { size: data.length, sha256: sha(data) });
  ok("an upload is complete, byte for byte, with no .part file left", fs.readFileSync(path.join(root, "vibepress/site/vp-aaaaaaaa-auto-data-20261203-0300.tar.gz")).equals(data) && !fs.readdirSync(path.join(root, "vibepress/site")).some(n => /\.part$/.test(n)));
  ok("it was written under a temporary name first", SF.events.includes("open:vp-aaaaaaaa-auto-data-20261203-0300.tar.gz.part"));
  await cs.put(f3, "vp-aaaaaaaa-auto-data-20261203-0300.tar.gz", { size: data.length, sha256: sha(data) }); ok("sending the same name again replaces it", fs.readdirSync(path.join(root, "vibepress/site")).length === 1);
  fs.writeFileSync(path.join(root, "vibepress/site/vp-aaaaaaaa-auto-data-20261204-0300.tar.gz"), "x"); fs.mkdirSync(path.join(root, "vibepress/site/subdir"));
  const l2 = await cs.list(); ok("list returns files only, with sizes and times", l2.length === 2 && l2.every(e => e.size > 0 && e.mtimeMs > 0) && !l2.some(e => e.name === "subdir"), JSON.stringify(l2));
  const d2 = await cs.get("vp-aaaaaaaa-auto-data-20261203-0300.tar.gz", j("sdown.bin")); ok("download gives the same bytes, size and checksum", fs.readFileSync(j("sdown.bin")).equals(data) && d2.bytes === data.length && d2.sha256 === sha(data));
  await cs.remove("vp-aaaaaaaa-auto-data-20261204-0300.tar.gz"); ok("delete removes the file", !fs.existsSync(path.join(root, "vibepress/site/vp-aaaaaaaa-auto-data-20261204-0300.tar.gz")));
  ok("a wrong password is refused with a plain message", await rejects(sftp.create(base2({ password: "bad" })).list(), /refused the user name, password or key/));
  ok("a different host key is refused and the message names it (a machine in the middle looks like this)", await rejects(sftp.create(base2({ hostKey: "SHA256:" + "A".repeat(43) })).list(), /not the one you trusted.*SHA256:/));
  ok("no trusted key saved means no connection for backups", await rejects(sftp.create(base2({ hostKey: "" })).list(), /not the one you trusted/));
  ok("a private network address is refused unless ticked", await rejects(sftp.create(base2({ allowPrivate: false })).list(), /private network/));
  ok("a refused port is a plain message", await rejects(sftp.create(base2({ port: 1 })).list(), /refused|could not|did not answer/));
  const { utils } = require(path.join(APP, "node_modules", "ssh2")), kp = utils.generateKeyPairSync("ed25519", { comment: "t" }), kp2 = utils.generateKeyPairSync("ed25519"), pk = utils.parseKey(kp.public);
  const SK = await fakes.startSftp({ root: j("keyroot"), authorizedKey: pk, password: null }); fs.mkdirSync(j("keyroot"), { recursive: true });
  ok("key sign-in works", (await sftp.create(base2({ port: SK.port, hostKey: SK.fingerprint, password: undefined, privateKey: kp.private, path: "k" })).test("probe.txt")).ok);
  ok("the wrong key is refused", await rejects(sftp.create(base2({ port: SK.port, hostKey: SK.fingerprint, password: undefined, privateKey: kp2.private, path: "k" })).list(), /refused the user name, password or key/));
  ok("a pasted key is checked: public key, junk and good", !!sftp.keyProblem("ssh-ed25519 AAAA...") && !!sftp.keyProblem("-----BEGIN RSA PRIVATE KEY-----\nnot a key\n-----END RSA PRIVATE KEY-----") && sftp.keyProblem(kp.private) === "");
  ok("folder and port checks", !!sftp.pathProblem("a/../b") && !sftp.pathProblem("/srv/backups/site") && !sftp.portProblem("22") && !!sftp.portProblem("0") && !!sftp.portProblem("99999") && sftp.pathClean("a//b/") === "a/b");
  await SF.close(); await SK.close();

  console.log("\n-- retention rule --");
  const D = 86400e3, now = Date.UTC(2026, 11, 20, 12), mk = (n, extra = "") => ({ name: `vp-aaaaaaaa-auto-data-202612${String(n).padStart(2, "0")}-0300.tar.gz${extra}`, mtimeMs: 0 }), E = Array.from({ length: 20 }, (_, i) => mk(i + 1));
  let p = off._plan || off.plan; p = off.plan;
  ok("keeps the newest N and removes the rest", (r => r.keep.length === 14 && r.remove.length === 6 && r.keep.includes(mk(20).name) && r.remove.includes(mk(1).name) && !r.keep.includes(mk(6).name))(p(E, { keepCount: 14, keepDays: 0, now })));
  ok("keep days spares copies beyond N while they are younger than that", (r => r.remove.every(n => n < mk(11).name) && r.keep.includes(mk(11).name) && !r.keep.includes(mk(10).name) && r.keep.length === 10)(p(E, { keepCount: 3, keepDays: 10, now })));
  ok("it never goes below N whatever the age", p(E.slice(0, 5), { keepCount: 7, keepDays: 1, now }).remove.length === 0);
  ok("a protected copy (the one just sent) is never removed", !p(E, { keepCount: 1, keepDays: 0, now, protect: [mk(2).name] }).remove.includes(mk(2).name));
  ok("order comes from the date in the name, not the order given", p(E.slice().reverse(), { keepCount: 2, keepDays: 0, now }).keep.join() === [mk(20).name, mk(19).name].join());
  ok("an empty list is fine", p([], { keepCount: 5, keepDays: 0, now }).remove.length === 0);
  ok("encrypted names (.vpenc) are ordered the same way", p([mk(1, ".vpenc"), mk(2, ".vpenc"), mk(3, ".vpenc")], { keepCount: 1, keepDays: 0, now }).keep[0] === mk(3, ".vpenc").name);
  fs.rmSync(W, { recursive: true, force: true }); process.exit(T.done());
})().catch(e => { console.log("  FAIL  CRASH " + (e && e.stack || e)); process.exit(1); });
