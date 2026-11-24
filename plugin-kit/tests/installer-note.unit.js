// The installer's note to the developer is opt-in: default No, VP_NOTIFY_INSTALL=yes still sends, README says what and to whom.   node plugin-kit/tests/installer-note.unit.js
const fs = require("fs"), os = require("os"), path = require("path"), { spawnSync } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok;
const inst = fs.readFileSync(path.join(ROOT, "install.sh"), "utf8"), readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-note-")), bin = path.join(tmp, "bin"), log = path.join(tmp, "sent.log");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "sendmail"), `#!/bin/bash\ncat >> "${log}"\n`, { mode: 0o755 });   // stand-in mail program: records what would be sent
fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash\necho "curl $*" >> "${log}"\necho 203.0.113.9\n`, { mode: 0o755 });   // stand-in for ipify
const fn = inst.slice(inst.indexOf("notify_install() {"), inst.indexOf("\nnotify_install\n") + 1);
fs.writeFileSync(path.join(tmp, "VERSION"), "9.9.9\n");
const driver = `say(){ echo "== $*"; }; warn(){ echo "$*"; }; SRC="${tmp}"; SCHEME=https; DOMAIN=example.test\n${fn}\nnotify_install\n`;
fs.writeFileSync(path.join(tmp, "drive.sh"), driver);
const env = extra => Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH }, extra);
const sent = () => fs.existsSync(log) && fs.readFileSync(log, "utf8");
const clear = () => fs.rmSync(log, { force: true });
// run with no terminal at all (setsid detaches the controlling tty)
const noTty = extra => spawnSync("setsid", ["-w", "bash", path.join(tmp, "drive.sh")], { env: env(extra), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20000 });
// run with a real pseudo-terminal and type a reply
const withTty = (reply, extra) => spawnSync("python3", ["-c", `
import os, pty, sys, time
env = dict(os.environ); env.pop("VP_NOTIFY_INSTALL", None); env.update(${JSON.stringify(extra || {})}); env["PATH"] = ${JSON.stringify(bin)} + ":" + env["PATH"]
pid, fd = pty.fork()
if pid == 0:
    os.execvpe("bash", ["bash", ${JSON.stringify(path.join(tmp, "drive.sh"))}], env)
out = b""; sent = False
while True:
    try: d = os.read(fd, 4096)
    except OSError: break
    if not d: break
    out += d
    if b"[y/N]" in out and not sent: os.write(fd, ${JSON.stringify(reply)}.encode()); sent = True
os.waitpid(pid, 0); sys.stdout.write(out.decode(errors="replace"))
`], { env: env(), encoding: "utf8", timeout: 20000 });   // a prompt that never appears fails the test instead of hanging
console.log("\n-- the prompt --");
ok("the prompt is [y/N] (capital N: No is the default)", /\[y\/N\]/.test(fn) && !/\[Y\/n\]/.test(fn));
ok("the note says it is optional and off unless you say yes", /Optional: VibePress can send/.test(fn) && /off unless you say yes/.test(fn));
console.log("\n-- interactive answers (real terminal) --");
clear(); let r = withTty("\r");
ok("pressing Enter sends nothing", /\[y\/N\]/.test(r.stdout) && /Not sending it/.test(r.stdout) && !sent(), r.stdout.slice(-200) + r.stderr);
clear(); r = withTty("n\r"); ok("answering n sends nothing", /Not sending it/.test(r.stdout) && !sent(), r.stdout + r.stderr);
clear(); r = withTty("maybe\r"); ok("an unclear answer sends nothing", /Not sending it/.test(r.stdout) && !sent(), r.stdout + r.stderr);
clear(); r = withTty("y\r"); ok("answering y sends the note", /Sent\./.test(r.stdout) && /Subject: VibePress installed: example\.test/.test(sent() || ""), r.stdout.slice(-200) + r.stderr);
clear(); r = withTty("YES\r"); ok("answering YES sends the note", /Sent\./.test(r.stdout) && !!sent(), r.stdout + r.stderr);
console.log("\n-- scripted installs --");
clear(); r = noTty({}); ok("no terminal and no variable: nothing sent, no question asked", /Not sending it/.test(r.stdout) && !sent(), r.stdout + r.stderr);
clear(); r = noTty({ VP_NOTIFY_INSTALL: "yes" }); const msg = sent() || "";
ok("VP_NOTIFY_INSTALL=yes still sends without asking", /Sent\./.test(r.stdout) && !/\[y\/N\]/.test(r.stdout), r.stdout + r.stderr);
ok("the note holds the domain, the public IP and the version, addressed to the developer", /To: sasquatch@tiedyesasquatch\.online/.test(msg) && /Domain:  https:\/\/example\.test/.test(msg) && /IP:      203\.0\.113\.9/.test(msg) && /Version: 9\.9\.9/.test(msg), msg);
clear(); r = noTty({ VP_NOTIFY_INSTALL: "YES" }); ok("VP_NOTIFY_INSTALL=YES (any case) sends", !!sent());
clear(); r = noTty({ VP_NOTIFY_INSTALL: "no" }); ok("VP_NOTIFY_INSTALL=no sends nothing", !sent());
clear(); r = noTty({ VP_NOTIFY_INSTALL: "true" }); ok("any other value (not yes) sends nothing", !sent());
console.log("\n-- documented --");
ok("install.sh header says the note is opt-in and names VP_NOTIFY_INSTALL=yes", /OPT-IN/.test(inst.split("\n").slice(0, 8).join("\n")) && /VP_NOTIFY_INSTALL=yes/.test(inst.split("\n").slice(0, 8).join("\n")));
ok("README says the default is No", /The default is No/.test(readme));
ok("README names what is sent (domain, public IP, version) and to whom (the developer's address)", /your site's address/.test(readme) && /public IP address/.test(readme) && /VibePress version/.test(readme) && readme.includes("sasquatch@tiedyesasquatch.online"));
ok("README documents VP_NOTIFY_INSTALL=yes for scripted installs", /VP_NOTIFY_INSTALL=yes DOMAIN=/.test(readme));
ok("install.sh is still valid shell", spawnSync("bash", ["-n", path.join(ROOT, "install.sh")]).status === 0);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(T.done());
