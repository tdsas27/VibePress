# VibePress 0.28.1 security review

Scope: five findings reported by Semgrep on the 0.28.0 code (three path traversal, two vulnerable Node.js in the Dockerfile) and the Node.js requirement of installs without Docker, which has the same cause as the Dockerfile findings.

Method: each finding was traced by reading the code, then fixed or explained, and a test was added where there is behaviour to test. This is a review by the author of the code; it is **not** an outside penetration test. Fix status of the Node.js advisory was taken from the Node.js October 2026 security release notice and the Docker Hub tag list.

**Result: 2 findings fixed (Node.js), 1 hardened although not exploitable, 2 false positives explained in the code. No exploitable path traversal.**

| # | Area | Finding | Outcome |
|---|---|---|---|
| 1 | Docker image | The Dockerfile used the floating tag `node:22-bookworm-slim` (lines 6 and 11). Its patch level cannot be checked, and an image built before 21 October 2026 contains Node.js with the Brotli decoder bug CVE-2026-111497 (out-of-bounds write, possible remote code execution). | **Fixed.** Pinned to Node.js 22.23.4 with one `ARG NODE_VERSION`, used by both stages. Test: `container.unit.js`. |
| 2 | Install without Docker | `install.sh` and `engines` accepted Node.js 20.19 and newer. Node.js 20, 23 and 25 are end of life and will never get the fix. | **Fixed.** Required 22.23.4+, 24.22.1+ or 26.12.1+; one rule `ver_ok` in `install.sh`; a server with an older Node.js gets Node.js 22 from NodeSource. Tests: `container.unit.js`, `docs-consistency.unit.js`. |
| 3 | Theme preview picture (`themes.js:125`) | Semgrep: path traversal. The route builds a path from `req.query.id`. The id must match `^[a-z][a-z0-9-]{2,29}$` and pass `inside()`, and the file name comes from a folder listing and must match `^preview\.(png|jpe?g|webp)$`. Not exploitable. One gap remained in principle: `readFileSync` follows a link, and a link named `preview.png` placed in a theme folder by hand would be followed. The installer never creates links and zip reading refuses them, so this needed access to the server's files. | **Not exploitable; hardened anyway.** The path now goes through `inside()` and `existingFile()` and the resolved file must lie inside the theme folder. Test in `themes.e2e.js` (a link to an outside file answers 404). |
| 4 | Picture upload (`images.js:46`) | Semgrep: path traversal. The file name is 16 random hex characters; the extension is chosen from the picture's own bytes (png, jpg, webp, gif); the path goes through `inside()`. No user text reaches the path. | **False positive.** `nosemgrep` comment with the reason. |
| 5 | New section (`sections.js:182`) | Semgrep: path traversal. The folder name is `slug`, produced by `slugify()` (only `a-z0-9-`) and accepted by `takenReason()`, then passed through `inside()`. Admin-only. | **False positive.** `nosemgrep` comment with the reason. |

## What was checked and found sound

| Question | Answer | Where |
|---|---|---|
| Can Node.js decode attacker-controlled Brotli data in VibePress? | No path was found. The server is Express 4, whose body parsers do not decode Brotli. Outgoing downloads (`safefetch.js`) send `accept-encoding: identity`. `zlib` is used only for gzip (`targz.js`, `untar.js`, `traffic.js`) and raw deflate (`zipwrite.js`). The one `fetch()` (`human.js`) calls Cloudflare Turnstile with a fixed address. | `app/safefetch.js`, `app/human.js`, `app/*.js` (search for `zlib`) |
| Can a theme package contain a link? | No. `zipread.js` refuses link and special entries; `themepkg.readFolder` refuses links; `themestore.install` writes every file from memory with `writeFileSync` inside `inside()`. | `app/zipread.js`, `app/themepkg.js`, `app/themestore.js` |

## What changed in the code for this review

| File | Change |
|---|---|
| `Dockerfile` | `ARG NODE_VERSION=22.23.4`, both stages use it (findings 1). |
| `install.sh` | `ver_ok` and `node_ok`: one version rule for the installed Node.js and the apt candidate (finding 2). |
| `app/package.json`, `app/package-lock.json` | `engines.node` is `>=22.23.4 <23 \|\| >=24.22.1 <25 \|\| >=26.12.1`. |
| `app/themes.js` | `/picture`: `inside()`, `existingFile()`, must stay inside the theme folder (finding 3). |
| `app/images.js`, `app/sections.js` | `nosemgrep` comments with reasons (findings 4 and 5). |
| `README.md` | Section "Node.js version" rewritten. |

## Not covered

- The `nosemgrep` comments are bare (they silence every Semgrep rule on that line). Replace each with `nosemgrep: <rule-id>` using the rule id from the finding page if you want future rules to still report there.
- The image is pinned by version, not by digest. A new Node.js security release needs a one-line change of `NODE_VERSION`.
- Node.js 24 and 26 are accepted by the installer but only Node.js 22 is tested.
- `npm audit` was not run for this release; no library changed.
