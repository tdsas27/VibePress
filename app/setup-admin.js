/* Admin creation on the server (the installer runs it):  npm run setup
   - first run: creates the first administrator (password + authenticator QR + recovery codes).
   - later runs: ADD another administrator (use this if every administrator lost their authenticator), or RESET (deletes ALL users, keeps a copy).
   Other people (editors, authors) are added by an administrator in Admin > Users. */
require("dotenv").config();
const readline = require("readline"), fs = require("fs"), path = require("path");
const qr = require("qrcode-terminal");
const { authenticator } = require("otplib");
authenticator.options = { window: 1 };
const S = require("./userstore");

const ask = (q, secret) => new Promise(res => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (secret) rl._writeToOutput = s => rl.output.write(s.includes(q) ? s : "*");
  rl.question(q, a => { rl.close(); if (secret) console.log(""); res(a.trim()); });
});

(async () => {
  fs.mkdirSync(path.dirname(S.FILE()), { recursive: true, mode: 0o700 });
  const db = S.load();
  let mode = "first";
  if (db && db.users.length) {
    const a = (await ask("Users already exist. Type ADD to add another administrator, or RESET to delete ALL users and start again: ")).toUpperCase();
    if (a === "ADD") mode = "add"; else if (a === "RESET") mode = "reset"; else return console.log("Cancelled.");
  }
  const known = mode === "add" ? db : { users: [] };
  const username = await ask("Admin username: ");
  const ue = S.checkUsername(username, known); if (ue) return console.log(ue + " Nothing saved.");
  const pw = await ask("Password (12+ characters): ", true);
  const pe = S.checkPassword(pw, username);
  if (pe || pw !== await ask("Repeat password: ", true)) return console.log((pe || "The passwords do not match.") + " Nothing saved.");

  const secret = authenticator.generateSecret();
  console.log("\nScan this QR code in your authenticator app (Authy: Add Account > Scan QR Code):\n");
  qr.generate(authenticator.keyuri(username, require("./brand").name, secret), { small: true });
  console.log("Manual key if scanning fails: " + secret + "\n");

  let ok = false;
  for (let i = 0; i < 3 && !ok; i++) ok = authenticator.check((await ask("Enter the 6-digit code now showing in the app: ")).replace(/\s/g, ""), secret);
  if (!ok) return console.log("Code not accepted. Nothing saved. Run setup again.");

  const rc = S.newRecovery();
  const user = { id: S.newId(), username, name: username, role: "admin", hash: S.hashPw(pw), totp: secret, recovery: rc.hashes, lastCode: "", enrolled: true, active: true, sv: 0, created: S.nowIso(), createdBy: "setup" };
  if (mode === "reset") { const stamp = S.nowIso().replace(/[-:]/g, "").slice(0, 15); fs.copyFileSync(S.FILE(), S.FILE() + ".bak-" + stamp); console.log("The old user file was kept as " + path.basename(S.FILE()) + ".bak-" + stamp + " (it holds password hashes; delete it when you are sure)."); S.save({ v: 2, users: [user] }); }
  else { const d = mode === "add" ? S.load() : { v: 2, users: [] }; d.users.push(user); S.save(d); }
  console.log("\nSaved. RECOVERY CODES (each works once; keep them somewhere safe and offline):");
  rc.codes.forEach(c => console.log("   " + c));
})();
