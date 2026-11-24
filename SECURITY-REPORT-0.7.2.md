# VibePress 0.7.2 security report

Scan reviewed: `vibepress-0.7.1.zip`, 125 files, 9,029 lines. Result: grade F, score 0, **37 findings** (13 high, 21 medium, 3 low).
Every finding was opened in the code and checked, not just silenced. Result of that review:

| Outcome | Findings | Meaning |
|---|---|---|
| **Fixed** | 7 | A real weakness, or one that the scanner was right about even though it could not be reached as written. Code changed. |
| **Hardened** | 6 | Not exploitable as written, but cheap to make safer. Code changed. |
| **Accepted** | 4 | Deliberate design with other protections around it. Reason written down and a comment added in the code. |
| **Documented** | 1 | Same, for the dashboard-address cookie. |
| **False positive** | 19 | Not a problem: fixed text, public identifiers, test files, alphabets. No change. |

No finding was rated critical, and none was a remotely exploitable hole in the form the scanner described. The most useful fixes are the **symlink gap in Backup** (a link planted in the backup folder could be downloaded, deleted through, or restored from), the **certificate check that was switched off**, the **pipe-to-shell installer step**, and the **stricter checks on links and labels that reach the page**.

## What changed, file by file

| File | Change | Findings |
|---|---|---|
| `app/backup.js` | New `bfile()` check: name must match the backup pattern, resolve inside the backup folder (`safepath.js`) and be a real file, not a link. Used by list, download, delete, restore and the daily clean-up. | 3, 4, 5 |
| `app/blog.js` | Post file names are built with `safepath.js` for save, read, rename and delete. | 2 |
| `app/maintenance.js` | Removed `rejectUnauthorized: false`; the check now verifies the certificate (site name still sent). | 6 |
| `install.sh` | Replaced `curl ... \| bash -` with: download key, compare against the expected fingerprint (`NODESOURCE_KEY_FPR`, can be overridden), signed apt repository. | 37 |
| `app/render-site.js` | SHA-1 to SHA-256 for the cache stamp. https links may not contain quotes, brackets, backslashes, back-ticks or spaces. Font import uses the same check. Footer button label escaped. | 7, 23, 25 |
| `templates/static/shared/section.js` | Card colour and link validated before use. | 27 |
| `app/plugins/index.js` | Plugin id and collection URL-encoded in four redirects (one more than the scan listed). Comment explaining why open CORS is needed. Setup hint now says `vibepress-0.7.2`. | 17, 18, 20, 16 |
| `app/server.js`, `app/plugins/selftest.js` | Comments only, explaining the dashboard-address cookie and the deliberately hostile test plugin. | 8, 15 |
| `plugin-kit/tests/security.unit.js` | New: 30 checks (see below). Registered in `run-all.js`. | |
| `plugin-kit/tests/backup.unit.js` | Copies `safepath.js` into its test folder (needed by the new `backup.js`). | |
| `VERSION`, `app/package.json`, `app/package-lock.json`, `app/plugins/manifest.js`, `CHANGELOG.md` | Version 0.7.2 and the changelog entry. | |

Also checked and found clean: `npm audit --omit=dev` reports **0 vulnerabilities**.

## Tests

* Before any change: all 21 existing suites passed.
* After: all **22 suites pass** on Node 22 (`node plugin-kit/tests/run-all.js`), including the new `security.unit.js`:
  * Backup: normal download works; `..`, encoded `..`, absolute, backslash, NUL-byte and bare-outside names are refused for download; a link inside the folder is refused and never followed by download or delete; restore with `../` is refused; a normal backup can still be deleted.
  * Blog: a `../` slug cannot overwrite or delete a file outside the posts folder.
  * Maintenance check: a server with an untrusted certificate is reported as an error and not trusted (uses a real self-signed HTTPS server).
  * Brand: quotes, brackets and script tags in a banner, menu link, footer label or font import are dropped or escaped; normal values (including `?a=1&b=2` and the Google Fonts address) still work.
  * Redirects are encoded; `install.sh` has no pipe-to-shell and is valid shell.

## Things to know

* **Not tested here: the new Node.js installer step.** The test sandbox cannot reach `deb.nodesource.com`, so that code path was only syntax-checked. It runs only on a server whose Ubuntu Node.js is older than 20 (for example Ubuntu 24.04's default). The pinned key fingerprint is `6F71F525282841EEDAF851B42F59B5F99B1BE0B4`, which I took from my knowledge of NodeSource's published key, so please confirm it against NodeSource's own documentation before relying on it. If it does not match, the installer stops with a clear message and nothing is installed (you can install Node.js 20+ yourself, or set `NODESOURCE_KEY_FPR`).
* **A re-scan will not reach zero.** The scanner matches patterns, so it will still flag the accepted and false-positive items (the `vm` call, the hostile test plugin, `innerHTML` with fixed text, test files). The fixed and hardened ones should no longer appear except where the scanner matches the pattern regardless of the new checks (for example `path.join` inside `safepath.js` itself, and the `innerHTML` lines in the header script, which only receive escaped, validated values). `security-ignore.json` (in the release) lists the 28 reviewed items for that purpose, and the patched CodeSweep reads it (see "Re-scan" below).
* The maintenance self-check now needs a valid certificate when it checks over https. The default (`http://127.0.0.1`) is unchanged. If you point `VP_MAINT_PROBE` at an https address with a certificate that does not match your site name, the Maintenance page will say the server could not test itself; maintenance mode itself still works.
* One-time effect: the stylesheet and script version stamp changes (new hash), so browsers fetch fresh copies once.

## Re-scan with CodeSweep

The scanner that produced the original report (`codesweep-standalone.html`) was run on the finished 0.7.2 files with the same rules:

| | Findings | Score |
|---|---|---|
| 0.7.1 (original report) | 37 (13 high, 21 medium, 3 low) | F, 0/100 |
| 0.7.2, ignore list not applied | 28 (8 high, 17 medium, 3 low) | F, 0/100 |
| 0.7.2, `security-ignore.json` applied | 0 (28 hidden, every entry matched) | A, 100/100 |

The 9 findings that disappeared by themselves are the fixed ones the scanner can see: the three backup path findings, the certificate check, the SHA-1 hash, the pipe-to-shell installer line, and the three plugin redirects. One fixed item, the blog file name (finding 2), is still flagged because the scanner cannot follow the call into the new path check, so it is on the ignore list with the reason. The 28 hidden findings are the false positives, the accepted design choices and the hardened items listed below. The raw score stays F because the scanner counts every flagged pattern without regard to the checks around it; the ignore list is the reviewed record of why each one is acceptable.

## All 37 findings

| # | Severity | Where | Scanner title | Outcome | Why |
|---|---|---|---|---|---|
| 2 | high | `app/blog.js:101` | Possible data flow: user input reaches a file path | **Fixed** | `blog.js` built the post file name with a plain `path.join`. The slug was already reduced to `a-z 0-9 -` on save, so this was not reachable, but every read, write, rename and delete now goes through `safepath.js`. |
| 3 | high | `app/backup.js:64` | Request value used as a file path | **Fixed** | Backup download: name now validated, resolved inside the backup folder and required to be a real file (links refused). |
| 4 | high | `app/backup.js:66` | Request value used as a file path | **Fixed** | Backup delete: same check; a link in the folder can no longer be used to delete the file it points at. |
| 5 | high | `app/backup.js:70` | Request value used as a file path | **Fixed** | Backup restore: same check before the file is opened. |
| 6 | high | `app/maintenance.js:72` | TLS certificate verification disabled | **Fixed** | The maintenance self-check turned certificate checking off. It is on now (the site name is still sent so the real certificate is checked). By default the check only talks to 127.0.0.1, so the practical risk was low. |
| 13 | high | `app/plugins/runner.js:29` | Node vm module used as a sandbox | **Accepted (layered)** | `vm` is not relied on as the security boundary. Plugin code runs in a separate child process started with Node's permission model (file reads limited to the plugin's own folder, no network, no child processes), an empty environment, a memory cap and a time limit, with code generation from strings switched off. `vm` only loads the plugin's files inside that process. The sandbox self-test (46 checks) and plugin tests (76 checks) prove the attempts are blocked. |
| 14 | high | `app/plugins/selftest.js:10` | Hard-coded credential or secret | **False positive** | The flagged text is the word FAIL in a test printout, not a credential. |
| 15 | high | `app/plugins/selftest.js:28` | Code built from strings with new Function() | **Accepted** | This is the deliberately hostile test plugin: it tries `new Function`, `eval`, `child_process` and more, to prove the sandbox stops them. It never runs in the main process. Comment added so the reason is clear. |
| 19 | high | `app/plugins/index.js:384` | Possible data flow: user input reaches a file path | **False positive** | The id is checked against a strict pattern and looked up in the registry/database before any file name is built; stored file ids must match `^[A-Za-z0-9_-]{20,64}$`. The flagged line is page text, not a path. Reviewed `plugins/files.js`: every join uses a validated id. |
| 33 | high | `plugin-kit/tests/browser/sitechrome.server.js:9` | Shell command built from variables | **False positive** | `RegExp.exec` on a template string in a test helper, not a shell command. |
| 35 | high | `plugin-kit/tests/browser/guestbook.server.js:7` | Shell command built from variables | **False positive** | Same as 33. |
| 36 | high | `plugin-kit/tests/crypto-downloads.e2e.js:155` | Server fetches a URL taken from the request | **False positive** | Test code calling the plugin `vp.fetch` helper. The real helper in `plugins/host.js` refuses private and internal addresses (checked at connect time, so DNS tricks do not help), follows no redirects and caps size and time; this is covered by existing tests. |
| 37 | high | `install.sh:63` | Remote script piped straight into a shell | **Fixed** | The installer no longer pipes NodeSource's setup script into a shell. It downloads and fingerprint-checks the signing key, then uses a signed apt repository. |
| 1 | medium | `editions/tiedyesasquatch/brand.json:209` | High-entropy string that looks like a secret | **False positive** | The string is a public crypto wallet address shown to visitors on purpose. A public address is not a secret. |
| 7 | medium | `app/render-site.js:78` | Weak hash algorithm (MD5/SHA-1) | **Fixed** | SHA-1 was only used to make a cache-busting stamp for the stylesheet and script. Now SHA-256. |
| 8 | medium | `app/server.js:101` | Session cookie missing a protection flag | **Documented** | This second cookie only holds the dashboard address so the shared header script (browser JavaScript) can show a Dashboard link, so it has to be readable by script. It cannot sign anyone in: the real login session is a separate httpOnly, SameSite=Strict, Secure cookie. Comment added in `server.js`. |
| 12 | medium | `app/feedback.js:112` | Possible data flow: user input decides a redirect target | **False positive** | `back()` returns one of two fixed paths (`/admin/feedback/` or `/admin/feedback/?v=spam`). No request value is used. |
| 16 | medium | `app/plugins/index.js:19` | CORS allows any origin | **Accepted** | Plugin pages are served with a `sandbox` Content-Security-Policy, which gives them an empty origin, so the plugin API must answer any origin or the pages could not use it. No cookies or logins are involved (`*` can never be combined with credentials), visitors are identified by a one-way code, and every route is rate limited. Comment added in `plugins/index.js`. |
| 17 | medium | `app/plugins/index.js:325` | Possible data flow: user input decides a redirect target | **Hardened** | The id comes from the plugin registry (not free text), so this was not exploitable. It is now URL-encoded in the redirect anyway. |
| 18 | medium | `app/plugins/index.js:375` | Possible data flow: user input decides a redirect target | **Hardened** | Same as 17 (settings redirect). |
| 20 | medium | `app/plugins/index.js:393` | Possible data flow: user input decides a redirect target | **Hardened** | Same as 17 (files redirect). A fourth redirect of the same kind in `/files/delete` was found in the review and fixed too. |
| 21 | medium | `app/plugins/validators.js:6` | High-entropy string that looks like a secret | **False positive** | The Base58 alphabet used to validate Bitcoin addresses. Not a key. |
| 22 | medium | `app/plugins/validators.js:18` | High-entropy string that looks like a secret | **False positive** | The Bech32 alphabet used to validate Bitcoin addresses. Not a key. |
| 23 | medium | `templates/shared/tds.template.js:16` | Markup assigned with innerHTML | **Hardened** | Header values are escaped when `render-site.js` writes the script, and links are checked. The link check is now stricter (no quotes, brackets, backslashes, back-ticks or spaces in an https address) so a link cannot break out of an attribute or CSS `url()`. |
| 24 | medium | `templates/shared/tds.template.js:26` | Markup assigned with innerHTML | **False positive** | Sets the button text to a fixed string (Menu / Close). |
| 25 | medium | `templates/shared/tds.template.js:33` | Markup assigned with innerHTML | **Hardened** | Footer values: same stricter link check, and the footer button label was not escaped. Now it is. |
| 26 | medium | `templates/static/shared/section.js:20` | Markup assigned with innerHTML | **False positive** | Fixed text, no data. |
| 27 | medium | `templates/static/shared/section.js:21` | Markup assigned with innerHTML | **Hardened** | Card data comes from the site's own `projects.json`, and text was already escaped. The card colour and link are now validated too. |
| 28 | medium | `templates/static/shared/section.js:26` | Markup assigned with innerHTML | **False positive** | Fixed text, no data. |
| 29 | medium | `plugin-kit/examples/crypto-downloads/server.js:20` | High-entropy string that looks like a secret | **False positive** | An alphabet for payment memo codes in an example plugin. |
| 30 | medium | `plugin-kit/tests/crypto-downloads.unit.js:33` | Predictable random numbers used for a secret | **False positive** | Test data only: fake transaction ids in a unit test. Not used for secrets. |
| 31 | medium | `plugin-kit/tests/crypto-downloads.unit.js:34` | Predictable random numbers used for a secret | **False positive** | Same as 30. |
| 32 | medium | `plugin-kit/tests/crypto-downloads.unit.js:35` | Predictable random numbers used for a secret | **False positive** | Same as 30. |
| 34 | medium | `plugin-kit/tests/browser/sitechrome.server.js:29` | CORS allows any origin | **False positive** | A test web server that answers with an open CORS header to mimic the real `/site.json` (which is public, and deliberately open so sandboxed plugin pages can read it). |
| 9 | low | `app/setup-admin.js:21` | Sensitive value written to logs | **False positive** | The line prints a 'password too short' message. It does not print the password. |
| 10 | low | `app/setup-admin.js:26` | Sensitive value written to logs | **Accepted** | `setup-admin.js` is an interactive command you run once in your own terminal. It shows the 2FA key on screen so you can type it into an authenticator if the QR code does not scan. It is not written to a log file. |
| 11 | low | `app/site.js:31` | Plain HTTP URL | **False positive** | `http://www.sitemaps.org/schemas/sitemap/0.9` is an XML namespace name required by the sitemap format. Nothing connects to it. |
