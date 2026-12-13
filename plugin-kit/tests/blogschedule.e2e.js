#!/usr/bin/env node
// Blog editor schedule box in a real Chromium browser: shown only for Scheduled, browser time zone, saves an exact UTC time, works with scripts off.
//   node plugin-kit/tests/blogschedule.e2e.js     (needs Python 3 with Playwright and Chromium; skips cleanly if missing)
const { spawn, spawnSync } = require("child_process"), path = require("path");
const port = 8000 + Math.floor(Math.random() * 1000);
if (spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status !== 0) { console.log("Skipped: no Python Playwright here, so the real-browser blog schedule test cannot run.\n0 passed, 0 failed.\n"); process.exit(0); }
const server = spawn(process.execPath, [path.join(__dirname, "browser", "blogschedule.server.js")], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] });
let out = ""; server.stdout.on("data", d => out += d); server.stderr.on("data", d => out += d);
const ready = () => new Promise((ok, no) => { const t0 = Date.now(); const tick = () => out.includes("READY") ? ok() : Date.now() - t0 > 30000 ? no(new Error("server did not start: " + out.slice(0, 500))) : setTimeout(tick, 100); tick(); });
(async () => {
  try { await ready(); } catch (e) { console.error(e.message); server.kill(); process.exit(1); }
  const posts = /DATA (\S+)/.exec(out)[1];
  const r = spawnSync("python3", [path.join(__dirname, "browser", "blogschedule.browser.py"), String(port), posts], { encoding: "utf8", timeout: 120000 });
  console.log(r.stdout); if (r.stderr) console.error(r.stderr.slice(0, 1500));
  server.kill("SIGTERM");
  let s = { passed: 0, failed: 1 }; try { s = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
  console.log(`\n${s.passed} passed, ${s.failed} failed.\n`); process.exit(r.status === 0 ? 0 : 1);
})();
