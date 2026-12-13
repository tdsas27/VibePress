#!/usr/bin/env node
/* Post-update health check, run by update.sh after the app is restarted:
     node healthcheck.js --env /var/www/vibepress/app/.env [--wait 90] [--step 3]
   Exit 0 = healthy, 1 = not healthy (the reasons are printed). Uses the same visitor check as Admin > Maintenance (sitecheck.js). */
const fs = require("fs"), path = require("path");
const args = process.argv.slice(2), opt = n => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : undefined; };
const envFile = opt("env"); if (envFile) require("dotenv").config({ path: envFile });
const { waitHealthy } = require("./sitecheck");
const A = "/" + String(process.env.ADMIN_PATH || "admin").replace(/^\/+|\/+$/g, "");
// update.sh runs the NEW release's copy of this file, so "next to me" is the wrong data folder: use the one beside the .env it was given
const dataDir = process.env.VP_DATA_DIR || (envFile ? path.join(path.dirname(path.resolve(envFile)), "data") : path.join(__dirname, "data"));
let maintenanceOn = false;
try { const m = JSON.parse(fs.readFileSync(path.join(dataDir, "maintenance.json"), "utf8")); maintenanceOn = !!m.on && !(m.until && Date.now() >= m.until); } catch { /* no file = open */ }
let host = "localhost"; try { host = new URL(process.env.SITE_URL || "http://localhost").host; } catch { /* default */ }
const appUrl = process.env.VP_HEALTH_APP ? process.env.VP_HEALTH_APP.replace(/\/+$/, "") + A + "/" : `http://127.0.0.1:${process.env.PORT || 3100}${A}/`;
const o = { appUrl, visitorBase: process.env.VP_MAINT_PROBE || "http://127.0.0.1", host, maintenanceOn,
  waitMs: (+opt("wait" ) || +process.env.VP_HEALTH_WAIT || 90) * 1000, stepMs: (+opt("step") || +process.env.VP_HEALTH_STEP || 3) * 1000 };
console.log(`Checking the site (up to ${o.waitMs / 1000} s; maintenance mode is ${maintenanceOn ? "ON" : "off"}) ...`);
waitHealthy(o).then(r => { r.lines.forEach(l => console.log("  " + l)); console.log(r.healthy ? "Health check passed." : "Health check FAILED."); process.exit(r.healthy ? 0 : 1); }).catch(e => { console.log("Health check FAILED: " + e.message); process.exit(1); });
