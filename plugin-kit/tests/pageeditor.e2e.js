#!/usr/bin/env node
// The visual page editor in real Chromium behind the admin's real Content-Security-Policy: new page, edit, Markdown conversion, source mode, upload, sandboxing, errors.
//   node plugin-kit/tests/pageeditor.e2e.js     (needs Python 3 with Playwright and Chromium; skips cleanly if missing)
const { spawn, spawnSync } = require("child_process"), path = require("path");
const port = 8000 + Math.floor(Math.random() * 1000);
if (spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status !== 0) { console.log("Skipped: no Python Playwright here, so the real-browser search test cannot run.\n0 passed, 0 failed.\n"); process.exit(0); }
const fs = require("fs"), srv = fs.readFileSync(path.join(__dirname, "..", "..", "app", "server.js"), "utf8");
const want = ["scriptSrc: [\"'self'\", \"https://challenges.cloudflare.com\"]", "frameSrc: [\"https://challenges.cloudflare.com\"]", "styleSrc: [\"'self'\", \"'unsafe-inline'\", \"https://fonts.googleapis.com\"]", "imgSrc: [\"'self'\", \"data:\", \"https:\"]"];
const drift = want.filter(w => !srv.includes(w));
if (drift.length) { console.log("FAIL the admin's Content-Security-Policy in app/server.js changed; update browser/pageeditor.server.js to match: " + drift.join(" | ") + "\n0 passed, 1 failed.\n"); process.exit(1); }
const server = spawn(process.execPath, [path.join(__dirname, "browser", "pageeditor.server.js")], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] });
let out = ""; server.stdout.on("data", d => out += d); server.stderr.on("data", d => out += d);
const ready = () => new Promise((ok, no) => { const t0 = Date.now(); const tick = () => out.includes("READY") ? ok() : Date.now() - t0 > 60000 || out.includes("BUILD FAILED") ? no(new Error("server did not start: " + out.slice(0, 600))) : setTimeout(tick, 200); tick(); });
(async () => {
  try { await ready(); } catch (e) { console.error(e.message); server.kill(); process.exit(1); }
  const r = spawnSync("python3", [path.join(__dirname, "browser", "pageeditor.browser.py"), String(port)], { encoding: "utf8", timeout: 150000 });
  console.log(r.stdout); if (r.stderr) console.error(r.stderr.slice(0, 1500));
  server.kill("SIGTERM");
  let s = { passed: 0, failed: 1 }; try { s = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
  console.log(`\n${s.passed} passed, ${s.failed} failed.\n`); process.exit(r.status === 0 ? 0 : 1);
})();
