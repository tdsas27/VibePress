#!/usr/bin/env node
// Drop-down menus in real Chromium: every menu style on a desktop, the Menu button on a phone, the keyboard, the screen-reader tree, flat menus unchanged,
// and the Admin > Menu tree editor.  node plugin-kit/tests/menus.e2e.js
// Requires Python 3 with the "playwright" package and its Chromium browser; skips cleanly if that is not available.
const { spawn, spawnSync } = require("child_process"), path = require("path");
const port = 8400 + Math.floor(Math.random() * 400) * 10;
if (spawnSync("python3", ["-c", "import playwright.sync_api"], { stdio: "ignore" }).status !== 0) { console.log("Skipped: this environment has no Python Playwright install, so the real-browser menu test cannot run here.\n0 passed, 0 failed.\n"); process.exit(0); }
const server = spawn(process.execPath, [path.join(__dirname, "browser", "menus.server.js")], { env: Object.assign({}, process.env, { PORT: String(port) }), stdio: ["ignore", "pipe", "pipe"] });
let out = ""; server.stdout.on("data", d => out += d); server.stderr.on("data", d => out += d);
const ready = () => new Promise((res, rej) => { const t0 = Date.now(); const tick = () => { if (out.includes("READY")) return res(); if (Date.now() - t0 > 20000) return rej(new Error("server did not start: " + out.slice(0, 500))); setTimeout(tick, 200); }; tick(); });
(async () => {
  try { await ready(); } catch (e) { console.error(e.message); server.kill("SIGTERM"); process.exit(1); }
  const r = spawnSync("python3", [path.join(__dirname, "browser", "menus.browser.py"), String(port)], { encoding: "utf8", timeout: 170000 });
  console.log(r.stdout); if (r.stderr) console.error(r.stderr);
  server.kill("SIGTERM");
  let s = { passed: 0, failed: 1 }; try { s = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
  console.log(`\n${s.passed} passed, ${s.failed} failed.\n`); process.exit(r.status === 0 ? 0 : 1);
})();
