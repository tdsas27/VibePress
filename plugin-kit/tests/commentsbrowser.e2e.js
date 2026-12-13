#!/usr/bin/env node
// Starts the real comments server and drives it with a real Chromium browser (via Playwright) to prove the Sign-the-comments
// button actually works end to end: node plugin-kit/tests/comments.e2e.js
// Requires Python 3 with the "playwright" package and its Chromium browser installed; skips cleanly if that is not available.
const { spawn, spawnSync } = require("child_process"), path = require("path");
const port = 8000 + Math.floor(Math.random() * 1000);
const pyCheck = spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" });
if (pyCheck.status !== 0) { console.log("Skipped: this environment has no Python Playwright install, so the real-browser comments test cannot run here.\n0 passed, 0 failed.\n"); process.exit(0); }
const server = spawn(process.execPath, [path.join(__dirname, "browser", "comments.server.js")], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] });
let out = "";
server.stdout.on("data", d => out += d); server.stderr.on("data", d => out += d);
const waitReady = () => new Promise((resolve, reject) => {
  const t0 = Date.now(); const tick = () => { if (out.includes("READY")) return resolve(); if (Date.now() - t0 > 15000) return reject(new Error("server did not start: " + out.slice(0, 500))); setTimeout(tick, 200); }; tick();
});
(async () => {
  try { await waitReady(); } catch (e) { console.error(e.message); process.exit(1); }
  const r = spawnSync("python3", [path.join(__dirname, "browser", "comments.browser.py"), String(port), /DATA (\S+)/.exec(out)[1]], { encoding: "utf8", timeout: 120000 });
  console.log(r.stdout); if (r.stderr) console.error(r.stderr);
  server.kill("SIGTERM");
  let summary = { passed: 0, failed: 1 }; try { summary = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
  console.log(`\n${summary.passed} passed, ${summary.failed} failed.\n`);
  process.exit(r.status === 0 ? 0 : 1);
})();
