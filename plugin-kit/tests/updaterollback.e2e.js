// update.sh end to end with stand-in commands (sudo, systemctl, nginx, npm, rsync, systemd-run) and a stand-in app whose health depends on the
// installed code: safety backup incl. program files, post-restart health check, automatic rollback, "nothing undone" for plain SSH runs,
// --rollback, refusal when no backup is possible, detaching from the app's own service, result file and note.
//   node plugin-kit/tests/updaterollback.e2e.js
const fs = require("fs"), os = require("os"), path = require("path"), { spawn, spawnSync } = require("child_process");
const { makeCounter } = require("./harness");
const ROOT = path.join(__dirname, "..", ".."), T = makeCounter(), ok = T.ok;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-rb-")), put = (f, s, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s, mode ? { mode } : undefined); }, rd = f => fs.readFileSync(f, "utf8"), ex = f => fs.existsSync(f);

/* ---- stand-in commands ---- */
const bin = tmp + "/bin"; fs.mkdirSync(bin);
const sh = (n, body) => put(bin + "/" + n, "#!/bin/sh\n" + body, 0o755);
sh("sudo", 'while [ $# -gt 0 ]; do case "$1" in -E|-n) shift;; -u) shift 2;; *) break;; esac; done\nexec "$@"\n');
sh("systemctl", 'echo "systemctl $*" >> "$STUB_LOG"\ncase "$1" in is-active) grep -q NOSTART "$VIBEPRESS_DIR/app/server.js" && exit 1; exit 0;; esac\nexit 0\n');
sh("nginx", 'exit 0\n'); sh("journalctl", "exit 0\n");
sh("npm", 'echo "npm $*" >> "$STUB_LOG"\nexit 0\n');
sh("systemd-run", 'echo "systemd-run $*" >> "$STUB_LOG"\nwhile [ $# -gt 0 ]; do case "$1" in --setenv=*) export "${1#--setenv=}"; shift;; --*) shift;; *) break;; esac; done\nexec "$@"\n');
put(bin + "/rsync", `#!/usr/bin/env python3
import sys, os, shutil
a = sys.argv[1:]; ex = []; pos = []; i = 0
while i < len(a):
    if a[i] == "--exclude": ex.append(a[i + 1]); i += 2
    elif a[i].startswith("-"): i += 1
    else: pos.append(a[i]); i += 1
src, dst = pos
if not src.endswith("/"): dst = os.path.join(dst, os.path.basename(src))
def skip(rel):
    parts = rel.split(os.sep)
    return any(rel == e or rel.startswith(e + os.sep) or e in parts for e in ex)
for root, dirs, files in os.walk(src):
    rel = os.path.relpath(root, src); rel = "" if rel == "." else rel
    dirs[:] = [d for d in dirs if not skip(os.path.join(rel, d))]
    os.makedirs(os.path.join(dst, rel), exist_ok=True)
    for f in files:
        r = os.path.join(rel, f)
        if not skip(r): shutil.copy2(os.path.join(root, f), os.path.join(dst, r))
`, 0o755);
const REAL_TAR = spawnSync("sh", ["-c", "command -v tar"], { encoding: "utf8" }).stdout.trim();

/* ---- the stand-in app: answers 500 while the installed server.js says BROKEN ---- */
fs.writeFileSync(tmp + "/dir.txt", "");
const HP = 20000 + Math.floor(Math.random() * 30000);
const hs = spawn(process.execPath, ["-e", `const fs=require("fs");require("http").createServer((q,r)=>{let d="";try{d=fs.readFileSync(fs.readFileSync(${JSON.stringify(tmp + "/dir.txt")},"utf8").trim()+"/app/server.js","utf8")}catch{};r.statusCode=/BROKEN/.test(d)?500:302;r.end()}).listen(${HP},"127.0.0.1")`], { stdio: "ignore" }); process.on("exit", () => hs.kill());
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);

const OLD = "0.9.0", NEW = "0.9.1";
let n = 0;
const install = () => {   // a pretend installed site
  const d = tmp + "/i" + (++n), A = d + "/app";
  put(A + "/server.js", "// OLD program\n"); put(A + "/package.json", JSON.stringify({ name: "vibepress", version: OLD })); put(A + "/package-lock.json", "OLD LOCK");
  put(A + "/render-site.js", "process.exit(0)\n"); put(A + "/.env", `PORT=3100\nADMIN_PATH=/admin-x1\nSITE_URL=https://example.com\nSESSION_SECRET=${"s".repeat(40)}\n`);
  put(A + "/data/blog.json", '[{"title":"OLD DATA"}]'); put(A + "/data/admin.json", "{}");
  put(d + "/site/index.html", "<html>old home</html>"); put(d + "/site/uploads/pic.png", "PNG"); put(d + "/site/scripts/build-index.js", "process.exit(0)\n");
  put(d + "/templates/page.html", "OLD TEMPLATE"); put(d + "/VERSION", OLD + "\n"); put(d + "/CHANGELOG.md", "old log"); put(d + "/brand.json", '{"name":"Mine"}');
  fs.symlinkSync(path.join(ROOT, "app", "node_modules"), A + "/node_modules");
  fs.mkdirSync(d + "/backups"); return d;
};
const release = (o = {}) => {   // the unpacked new release
  const r = tmp + "/r" + (++n);
  put(r + "/update.sh", rd(ROOT + "/update.sh")); put(r + "/VERSION", NEW + "\n");
  put(r + "/app/server.js", o.server || "// NEW program\n"); put(r + "/app/package.json", JSON.stringify({ name: "vibepress", version: NEW })); put(r + "/app/package-lock.json", o.lock || "OLD LOCK");
  put(r + "/app/render-site.js", "process.exit(0)\n");
  for (const f of ["healthcheck.js", "sitecheck.js"]) fs.copyFileSync(ROOT + "/app/" + f, r + "/app/" + f);
  put(r + "/templates/page.html", "NEW TEMPLATE"); put(r + "/templates/static/x.js", "// static");
  put(r + "/nginx/plugins.conf.template", "# __PORT__\n"); put(r + "/nginx/setup-redirects.sh", o.migrate ? '#!/bin/bash\necho \'"NEW FORMAT"\' > "$1/app/data/blog.json"\n' : "#!/bin/bash\nexit 0\n");
  put(r + "/CHANGELOG.md", `# Changes\n\n## ${NEW}\n* technical entry\n`); put(r + "/LICENSE.txt", "L"); put(r + "/THIRD-PARTY-LICENSES.md", "T");
  if (o.note !== false) put(r + "/RELEASE-NOTE.txt", "Fixes a typo in the footer.\nNothing for you to do.\n");
  for (const m of o.markers || []) put(r + "/" + m, "1\n");
  return r;
};
const run = (d, r, args, env) => { fs.writeFileSync(tmp + "/dir.txt", d); const log = d + "/stub.log"; return Object.assign(spawnSync("bash", [r + "/update.sh"].concat(args || []), { encoding: "utf8", cwd: r,
  env: Object.assign({}, process.env, { PATH: bin + ":" + process.env.PATH, VIBEPRESS_DIR: d, STUB_LOG: log, VP_HEALTH_APP: "http://127.0.0.1:" + HP, VP_HEALTH_STEP: "1", VP_HEALTH_WAIT: "3", VP_CGROUP_FILE: tmp + "/cgroup-none" }, env || {}) }), { log: ex(log) ? rd(log) : "", d, r }); };
const st = d => JSON.parse(rd(d + "/backups/last-update.json"));
const ls = (d, re) => fs.readdirSync(d + "/backups").filter(f => re.test(f));
const inTar = (f, member) => { const x = spawnSync(REAL_TAR, ["xzOf", f, member], { encoding: "utf8" }); return x.status === 0 ? x.stdout : null; };
const out = x => x.stdout + x.stderr;

console.log("\n-- a good update (run by hand, no options) --");
let d = install(), r = release(), x = run(d, r);
ok("it succeeds, says so, and the new version is in place", x.status === 0 && /Updated to version 0\.9\.1/.test(x.stdout) && rd(d + "/VERSION").trim() === NEW && rd(d + "/app/server.js").includes("NEW program") && rd(d + "/templates/page.html") === "NEW TEMPLATE", out(x).slice(-600));
let b = ls(d, /^before-update-.*\.tar\.gz$/); ok("one safety backup was made, owner-only", b.length === 1 && (fs.statSync(d + "/backups/" + b[0]).mode & 0o777) === 0o600);
const BKF = d + "/backups/" + b[0];
ok("the backup holds the PROGRAM files and templates too (before: only site, data, .env, brand.json), plus those", inTar(BKF, "app/server.js") === "// OLD program\n" && inTar(BKF, "templates/page.html") === "OLD TEMPLATE" && inTar(BKF, "VERSION") === OLD + "\n" && inTar(BKF, "app/data/blog.json").includes("OLD DATA") && inTar(BKF, "app/.env").includes("SESSION_SECRET") && inTar(BKF, "brand.json").includes("Mine") && inTar(BKF, "site/index.html") !== null && inTar(BKF, "app/package-lock.json") === "OLD LOCK");
ok("node_modules is left out of the backup", !spawnSync(REAL_TAR, ["tzf", BKF], { encoding: "utf8" }).stdout.includes("node_modules"));
let s = st(d); ok("the result file says ok, from/to, not automatic, with the backup name", s.state === "ok" && s.from === OLD && s.to === NEW && s.auto === false && s.backup.endsWith(b[0]) && /passed/.test(s.message), JSON.stringify(s));
ok("the result file is owner-only and lives outside app/data and site (a rollback cannot erase it)", (fs.statSync(d + "/backups/last-update.json").mode & 0o777) === 0o600 && !ex(d + "/app/data/last-update.json"));
ok("the plain-language note was kept and marked plain", rd(d + "/backups/last-update-note.txt").startsWith("Fixes a typo in the footer.") && s.noteKind === "plain");
ok("the health check ran after the restart (restart comes first)", /Health check passed/.test(x.stdout) && x.log.indexOf("restart vibepress") >= 0);
ok("the log of the run was kept for the admin page", /Checking the site/.test(rd(d + "/backups/last-update.log")));

console.log("\n-- no plain note in the release: the technical CHANGELOG entry is kept and marked --");
d = install(); r = release({ note: false }); x = run(d, r); s = st(d);
ok("note comes from the CHANGELOG section of the new version only", x.status === 0 && s.noteKind === "technical" && /technical entry/.test(rd(d + "/backups/last-update-note.txt")) && !/old log/.test(rd(d + "/backups/last-update-note.txt")));

console.log("\n-- a broken new version, update started by Admin > Updates (marker files) --");
d = install(); put(d + "/site/uploads/new-during.png", "KEEP"); r = release({ server: "// BROKEN program\n", migrate: true, markers: ["ROLLBACK_ON_FAILURE", "AUTOMATIC"] }); x = run(d, r);
ok("the site check fails, the old version is put back, exit code 1", x.status === 1 && /Health check FAILED/.test(x.stdout) && /was undone/.test(out(x)), out(x).slice(-900));
ok("program files, templates, VERSION and DATA are the old ones again (the new version had rewritten blog.json)", rd(d + "/app/server.js") === "// OLD program\n" && rd(d + "/templates/page.html") === "OLD TEMPLATE" && rd(d + "/VERSION").trim() === OLD && rd(d + "/app/data/blog.json").includes("OLD DATA"));
ok("nothing is deleted: a file uploaded meanwhile is still there", rd(d + "/site/uploads/new-during.png") === "KEEP");
s = st(d); ok("the result says rolled-back, automatic, which version, and that the old one passed", s.state === "rolled-back" && s.auto === true && s.to === NEW && s.from === OLD && /put back/.test(s.message) && /passed the site check/.test(s.message), JSON.stringify(s));
let f = ls(d, /^failed-update-.*\.tar\.gz$/); ok("the failed update's files are kept in a failed-update copy first", f.length === 1 && inTar(d + "/backups/" + f[0], "app/server.js").includes("BROKEN") && /Health check passed/.test(rd(d + "/backups/last-update.log")));
ok("the service was stopped, then started again", /stop vibepress/.test(x.log) && x.log.lastIndexOf("start vibepress") > x.log.indexOf("stop vibepress"));
ok("the note of the FAILED release is still kept for the page", /Fixes a typo/.test(rd(d + "/backups/last-update-note.txt")));
ok("no dependency reinstall when the lock file did not change", !/npm install/.test(x.log.split("stop vibepress")[1] || ""));
d = install(); r = release({ server: "// BROKEN\n", lock: "NEW LOCK", markers: ["ROLLBACK_ON_FAILURE"] }); x = run(d, r);
ok("when the lock file changed, the old packages are reinstalled after the rollback", x.status === 1 && rd(d + "/app/package-lock.json") === "OLD LOCK" && /npm install/.test(x.log.split("stop vibepress")[1] || ""), x.log);

console.log("\n-- the app does not even start --");
d = install(); r = release({ server: "// NOSTART\n", markers: ["ROLLBACK_ON_FAILURE"] }); x = run(d, r);
ok("is-active fails: rolled back, exit 1, old version running", x.status === 1 && st(d).state === "rolled-back" && /did not start/.test(st(d).message) && rd(d + "/VERSION").trim() === OLD);

console.log("\n-- run over SSH without the option: checks and tells, undoes nothing --");
d = install(); r = release({ server: "// BROKEN\n" }); x = run(d, r); s = st(d);
ok("exit 1, the new version stays, result says failed and gives the exact undo command", x.status === 1 && rd(d + "/VERSION").trim() === NEW && s.state === "failed" && /Nothing was undone/.test(s.message) && /--rollback .*before-update-/.test(s.message), JSON.stringify(s));
ok("no failed-update copy was made", ls(d, /^failed-update/).length === 0);
const x2 = run(d, r, ["--rollback"]);
ok("--rollback puts the newest before-update backup back and reports it", x2.status === 0 && rd(d + "/VERSION").trim() === OLD && rd(d + "/app/server.js") === "// OLD program\n" && st(d).state === "restored" && st(d).to === OLD, out(x2).slice(-500));
d = install(); r = release({ server: "// BROKEN\n" }); run(d, r, ["--rollback-on-failure"]);
ok("--rollback-on-failure does the same as the marker file", rd(d + "/VERSION").trim() === OLD && st(d).state === "rolled-back");
d = install(); x = run(d, r, ["--rollback"]); ok("--rollback with no backup says so and changes nothing", x.status === 1 && /No before-update backup/.test(out(x)) && rd(d + "/VERSION").trim() === OLD);

console.log("\n-- the undo does not work either --");
d = install(); put(d + "/app/server.js", "// BROKEN old\n"); r = release({ server: "// BROKEN\n", markers: ["ROLLBACK_ON_FAILURE"] }); x = run(d, r);
ok("exit 2, result says rollback-failed with the backup and the manual command", x.status === 2 && st(d).state === "rollback-failed" && /--rollback/.test(st(d).message) && ls(d, /^before-update/).length === 1, JSON.stringify(st(d)));

console.log("\n-- no safety backup, no automatic update --");
put(tmp + "/bin2/tar", `#!/bin/sh\n[ "$1" = czf ] && exit 2\nexec ${REAL_TAR} "$@"\n`, 0o755);
const noTar = { PATH: tmp + "/bin2:" + bin + ":" + process.env.PATH };
d = install(); r = release({ markers: ["ROLLBACK_ON_FAILURE", "AUTOMATIC"] }); x = run(d, r, [], noTar);
ok("when the backup cannot be made, an update that must be undoable stops before changing anything", x.status === 1 && rd(d + "/VERSION").trim() === OLD && rd(d + "/app/server.js") === "// OLD program\n" && st(d).state === "refused" && /nothing to roll back to/.test(st(d).message), out(x).slice(-400));
d = install(); r = release(); x = run(d, r, [], noTar);
ok("by hand, it warns that an undo will not be possible and carries on", x.status === 0 && /undo will not be possible/.test(x.stdout) && rd(d + "/VERSION").trim() === NEW);
put(tmp + "/bin3/df", "#!/bin/sh\nprintf 'Filesystem 1024-blocks Used Available Capacity Mounted\\nx 10 9 1 90%% /\\n'\n", 0o755);
d = install(); r = release({ markers: ["ROLLBACK_ON_FAILURE"] }); x = run(d, r, [], { PATH: tmp + "/bin3:" + bin + ":" + process.env.PATH });
ok("too little free disk space: refused before anything is changed, with the numbers", x.status === 1 && rd(d + "/VERSION").trim() === OLD && /Not enough free disk space/.test(out(x)) && st(d).state === "refused");

console.log("\n-- started from inside the app's own service --");
fs.writeFileSync(tmp + "/cgroup-vp", "0::/system.slice/vibepress.service\n");
d = install(); r = release({ markers: ["ROLLBACK_ON_FAILURE", "AUTOMATIC"] }); x = run(d, r, [], { VP_CGROUP_FILE: tmp + "/cgroup-vp" });
ok("it hands the whole update to its own systemd unit and returns at once with exit 0", x.status === 0 && /systemd-run --quiet --collect --unit=vibepress-update-\d+ .*--setenv=VP_UPDATE_DETACHED=1/.test(x.log) && /started in the background/.test(x.stdout), x.log + out(x));
ok("...and the update itself then ran to the end in that unit", rd(d + "/VERSION").trim() === NEW && st(d).state === "ok" && st(d).auto === true);
ok("the rollback choice survives the hand-over (env passed on)", /--setenv=VP_ROLLBACK_ON_FAILURE=1/.test(x.log));
d = install(); r = release({ markers: [] }); x = run(d, r, ["--foreground"], { VP_CGROUP_FILE: tmp + "/cgroup-vp" }); ok("--foreground runs in place even inside the service", !/systemd-run/.test(x.log) && rd(d + "/VERSION").trim() === NEW);
d = install(); r = release(); x = run(d, r); ok("outside the service (SSH) it never detaches", !/systemd-run/.test(x.log));
ok("the unit really is outside the app: the detach test is on the service's own cgroup name", /grep -q 'vibepress\\\.service'/.test(rd(ROOT + "/update.sh")));

console.log("\n-- housekeeping --");
d = install(); for (let i = 1; i <= 7; i++) { const f = `${d}/backups/before-update-2026010${i}-000000.tar.gz`; put(f, "x"); fs.utimesSync(f, new Date(Date.now() - (10 - i) * 86400e3), new Date(Date.now() - (10 - i) * 86400e3)); }
r = release(); x = run(d, r); ok("only the newest 5 before-update backups are kept (they are whole sites; automatic updates must not fill the disk)", x.status === 0 && ls(d, /^before-update-/).length === 5 && ls(d, /^before-update-.*-\d{6}\.tar\.gz$/).includes(st(d).backup.split("/").pop()));
ok("update.sh still passes bash -n and keeps the step names the other tests slice on", spawnSync("bash", ["-n", ROOT + "/update.sh"]).status === 0 && /\nsay "Restarting"/.test(rd(ROOT + "/update.sh")) && /say "Setting up maintenance mode"/.test(rd(ROOT + "/update.sh")));

hs.kill(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(T.done());
