# Third-party licences

VibePress itself is licensed under the **GNU Affero General Public License, version 3 or (at your option) any later version** (see `LICENSE.txt`). It uses the open-source libraries below. Each keeps its own licence, and every one of them is compatible with the AGPL-3.0-or-later (MIT, ISC, BSD, 0BSD and Apache-2.0 are permissive; the LGPL-3.0 pieces are only ever used as separate, unmodified programs).

None of these libraries is copied into the VibePress zip. `install.sh` and `update.sh` fetch them with `npm install`, which places each library's own licence file next to it in `app/node_modules/`.

## Libraries VibePress asks for directly (`app/package.json`)

| Library | Version | Licence | What it is used for |
|---|---|---|---|
| bcryptjs | 2.4.3 | MIT | Hashes the admin password |
| cookie-session | 2.1.1 | MIT | Signed sign-in cookies |
| dotenv | 16.6.1 | BSD-2-Clause | Reads the .env settings file |
| express | 4.22.3 | MIT | The web server |
| express-rate-limit | 8.7.4 | MIT | Limits login and feedback attempts |
| helmet | 7.2.0 | MIT | Security headers |
| marked | 12.0.2 | MIT | Turns blog Markdown into HTML |
| maxmind | 4.3.29 | MIT | Reads the country database for the country blocker (optional) |
| multer | 2.5.0 | MIT | Receives uploaded files |
| nodemailer | 10.6.1 | MIT-0 | Sends the optional "a comment is waiting" email to the site owner |
| otplib | 12.0.1 | MIT | Authenticator-app sign-in codes |
| pdfjs-dist | 5.6.205 | Apache-2.0 | Reads the text inside PDF files for the site search (optional) |
| qrcode-terminal | 0.12.0 | Apache-2.0 | Draws the sign-in QR code in the terminal during setup |
| sanitize-html | 2.18.2 | MIT | Cleans HTML before it is shown |
| sharp | 0.35.5 | Apache-2.0 | Resizes and cleans uploaded pictures, makes the extra sizes and optional AVIF files (optional) |
| ssh2 | 1.17.0 | MIT | Signs in to an SFTP server to send off-site backup copies (Admin > Off-site backups) |

## About `sharp` and `libvips` (optional)

`sharp` is optional: VibePress runs without it. When it is installed, npm also installs a prebuilt copy of **libvips** (`@img/sharp-libvips-*`), which is licensed **LGPL-3.0-or-later**. VibePress does not modify it and only calls it through `sharp`. Its source and licence are at https://github.com/lovell/sharp-libvips and https://github.com/libvips/libvips.

## About `ssh2` and what comes with it (off-site backups)

`ssh2` (MIT) is the SSH and SFTP library behind Admin > Off-site backups; it is only used when an administrator sets up an SFTP target. It brings `asn1` (MIT), `bcrypt-pbkdf` (BSD-3-Clause), `safer-buffer` (MIT) and `tweetnacl` (the **Unlicense**, a public-domain dedication, which works with the AGPL-3.0-or-later). It also lists `cpu-features`, `buildcheck` and `nan` (all MIT) as *optional* speed-ups that need a compiler; when they cannot be built, `ssh2` falls back to plain JavaScript and everything still works. The S3 side of off-site backups uses no library: it is written with Node.js's own `https` and `crypto`.

## About `pdfjs-dist` (optional)

`pdfjs-dist` is Mozilla's **pdf.js** (Apache-2.0, which works with the AGPL-3.0-or-later). It is optional: without it the site search still works and only PDF *file names* are searched. VibePress uses only its text reader, in a separate short-lived process (`app/pdftext.js`), and pins it to **5.6.205** because that is the newest release that still runs on the Node.js 20.19 minimum. `pdfjs-dist` lists `@napi-rs/canvas` (MIT, a drawing library with a prebuilt program for each kind of computer) as an optional extra; VibePress never uses it, but npm installs the one that fits the server (about 30 MB) because pdf.js asks for it.

## Loaded by visitors' browsers, not shipped in the zip

| Item | Licence | Where it is used |
|---|---|---|
| Google Fonts offered in **Admin > Theme** (Fredoka, Baloo 2, Nunito, Quicksand, Comfortaa, Poppins, Inter, Space Grotesk, Orbitron, Lora, Merriweather, Righteous) | SIL Open Font License 1.1 | Fetched by the visitor's browser from fonts.googleapis.com unless the site's font import is set to empty. |
| qrcodejs 1.0.0, `https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js` (David Shim) | MIT (as listed by cdnjs) | The support page template (`templates/support.template.html`), for payment QR codes. |

## Code written for VibePress (no outside licence)

* `plugin-kit/examples/crypto-downloads/public/qr.js` is a QR encoder written for VibePress and the payment checks in `app/plugins/validators.js` (Base58Check, Bech32, EIP-55 with Keccak-256, TON CRC16) are VibePress's own implementations. They are covered by the VibePress licence.

## Editor library

VibePress 0.7.3 has **no separate editor library**. The blog, page, link and app editors are plain HTML forms. Blog posts are written in Markdown and turned into HTML by `marked` (MIT), then cleaned by `sanitize-html` (MIT). **If a rich-text or code editor is added later, it must be added to this file, with its licence, in the same release.** (`plugin-kit/tests/licence.unit.js` checks that everything in `app/package.json` is listed here.)

## Every package npm installs (from `app/package-lock.json`)

This is the complete list of production packages, including the ones the libraries above depend on. The lock file names the prebuilt `sharp` programs for every kind of computer; npm installs only the one that fits your server.

| Package | Version | Licence |
|---|---|---|
| @emnapi/runtime | 1.11.3 | MIT |
| @img/colour | 1.1.0 | MIT |
| @img/sharp-darwin-arm64 | 0.35.5 | Apache-2.0 |
| @img/sharp-darwin-x64 | 0.35.5 | Apache-2.0 |
| @img/sharp-freebsd-wasm32 | 0.35.5 | Apache-2.0 |
| @img/sharp-libvips-darwin-arm64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-darwin-x64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-arm | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-arm64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-ppc64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-riscv64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-s390x | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linux-x64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linuxmusl-arm64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-libvips-linuxmusl-x64 | 1.3.4 | LGPL-3.0-or-later |
| @img/sharp-linux-arm | 0.35.5 | Apache-2.0 |
| @img/sharp-linux-arm64 | 0.35.5 | Apache-2.0 |
| @img/sharp-linux-ppc64 | 0.35.5 | Apache-2.0 |
| @img/sharp-linux-riscv64 | 0.35.5 | Apache-2.0 |
| @img/sharp-linux-s390x | 0.35.5 | Apache-2.0 |
| @img/sharp-linux-x64 | 0.35.5 | Apache-2.0 |
| @img/sharp-linuxmusl-arm64 | 0.35.5 | Apache-2.0 |
| @img/sharp-linuxmusl-x64 | 0.35.5 | Apache-2.0 |
| @img/sharp-wasm32 | 0.35.5 | Apache-2.0 AND LGPL-3.0-or-later AND MIT |
| @img/sharp-webcontainers-wasm32 | 0.35.5 | Apache-2.0 |
| @img/sharp-win32-arm64 | 0.35.5 | Apache-2.0 AND LGPL-3.0-or-later |
| @img/sharp-win32-ia32 | 0.35.5 | Apache-2.0 AND LGPL-3.0-or-later |
| @img/sharp-win32-x64 | 0.35.5 | Apache-2.0 AND LGPL-3.0-or-later |
| @napi-rs/canvas | 0.1.100 | MIT |
| @napi-rs/canvas-android-arm64 | 0.1.100 | MIT |
| @napi-rs/canvas-darwin-arm64 | 0.1.100 | MIT |
| @napi-rs/canvas-darwin-x64 | 0.1.100 | MIT |
| @napi-rs/canvas-linux-arm-gnueabihf | 0.1.100 | MIT |
| @napi-rs/canvas-linux-arm64-gnu | 0.1.100 | MIT |
| @napi-rs/canvas-linux-arm64-musl | 0.1.100 | MIT |
| @napi-rs/canvas-linux-riscv64-gnu | 0.1.100 | MIT |
| @napi-rs/canvas-linux-x64-gnu | 0.1.100 | MIT |
| @napi-rs/canvas-linux-x64-musl | 0.1.100 | MIT |
| @napi-rs/canvas-win32-arm64-msvc | 0.1.100 | MIT |
| @napi-rs/canvas-win32-x64-msvc | 0.1.100 | MIT |
| @otplib/core | 12.0.1 | MIT |
| @otplib/plugin-crypto | 12.0.1 | MIT |
| @otplib/plugin-thirty-two | 12.0.1 | MIT |
| @otplib/preset-default | 12.0.1 | MIT |
| @otplib/preset-v11 | 12.0.1 | MIT |
| accepts | 1.3.8 | MIT |
| append-field | 1.0.0 | MIT |
| array-flatten | 1.1.1 | MIT |
| asn1 | 0.2.6 | MIT |
| bcrypt-pbkdf | 1.0.2 | BSD-3-Clause |
| bcryptjs | 2.4.3 | MIT |
| body-parser | 1.20.9 | MIT |
| buildcheck | 0.0.7 | MIT |
| busboy | 1.6.0 | MIT |
| bytes | 3.1.2 | MIT |
| call-bind-apply-helpers | 1.0.2 | MIT |
| call-bound | 1.0.4 | MIT |
| content-disposition | 0.5.4 | MIT |
| content-type | 1.0.5 | MIT |
| cookie | 0.7.2 | MIT |
| cookie-session | 2.1.1 | MIT |
| cookie-signature | 1.0.7 | MIT |
| cookies | 0.9.1 | MIT |
| cpu-features | 0.0.10 | MIT |
| dayjs | 1.11.23 | MIT |
| debug | 2.6.9 | MIT |
| debug | 3.2.7 | MIT |
| debug | 4.4.3 | MIT |
| depd | 2.0.0 | MIT |
| destroy | 1.2.0 | MIT |
| detect-libc | 2.1.2 | Apache-2.0 |
| dom-serializer | 3.1.1 | MIT |
| domelementtype | 3.0.0 | BSD-2-Clause |
| domhandler | 6.0.1 | BSD-2-Clause |
| domutils | 4.0.2 | BSD-2-Clause |
| dotenv | 16.6.1 | BSD-2-Clause |
| dunder-proto | 1.0.1 | MIT |
| ee-first | 1.1.1 | MIT |
| encodeurl | 2.0.3 | MIT |
| entities | 8.1.0 | BSD-2-Clause |
| es-define-property | 1.0.1 | MIT |
| es-errors | 1.3.0 | MIT |
| es-object-atoms | 1.1.2 | MIT |
| escape-html | 1.0.3 | MIT |
| escape-string-regexp | 4.0.0 | MIT |
| etag | 1.8.1 | MIT |
| express | 4.22.3 | MIT |
| express-rate-limit | 8.7.4 | MIT |
| finalhandler | 1.3.2 | MIT |
| forwarded | 0.2.0 | MIT |
| fresh | 0.5.2 | MIT |
| function-bind | 1.1.2 | MIT |
| get-intrinsic | 1.3.0 | MIT |
| get-proto | 1.0.1 | MIT |
| gopd | 1.2.0 | MIT |
| has-symbols | 1.1.0 | MIT |
| hasown | 2.0.4 | MIT |
| helmet | 7.2.0 | MIT |
| htmlparser2 | 12.0.0 | MIT |
| http-errors | 2.0.1 | MIT |
| iconv-lite | 0.4.24 | MIT |
| inherits | 2.0.4 | ISC |
| ip-address | 10.7.6 | MIT |
| ipaddr.js | 1.9.1 | MIT |
| is-plain-object | 5.1.0 | MIT |
| keygrip | 1.1.0 | MIT |
| launder | 1.7.2 | MIT |
| marked | 12.0.2 | MIT |
| math-intrinsics | 1.1.0 | MIT |
| maxmind | 4.3.29 | MIT |
| media-typer | 0.3.0 | MIT |
| merge-descriptors | 1.0.3 | MIT |
| methods | 1.1.2 | MIT |
| mime | 1.6.0 | MIT |
| mime-db | 1.52.0 | MIT |
| mime-types | 2.1.35 | MIT |
| mmdb-lib | 2.2.1 | MIT |
| ms | 2.0.0 | MIT |
| ms | 2.1.3 | MIT |
| multer | 2.5.0 | MIT |
| nan | 2.30.0 | MIT |
| nanoid | 3.3.20 | MIT |
| negotiator | 0.6.3 | MIT |
| node-readable-to-web-readable-stream | 0.4.2 | MIT |
| object-inspect | 1.13.4 | MIT |
| on-finished | 2.4.2 | MIT |
| on-headers | 1.1.0 | MIT |
| otplib | 12.0.1 | MIT |
| parse-srcset | 1.0.2 | MIT |
| parseurl | 1.3.3 | MIT |
| path-to-regexp | 0.1.13 | MIT |
| pdfjs-dist | 5.6.205 | Apache-2.0 |
| picocolors | 1.1.1 | ISC |
| postcss | 8.5.33 | MIT |
| proxy-addr | 2.0.8 | MIT |
| qrcode-terminal | 0.12.0 | Apache-2.0 |
| qs | 6.16.2 | BSD-3-Clause |
| range-parser | 1.2.1 | MIT |
| raw-body | 2.5.3 | MIT |
| safe-buffer | 5.2.1 | MIT |
| safer-buffer | 2.1.2 | MIT |
| sanitize-html | 2.18.2 | MIT |
| semver | 7.8.6 | ISC |
| send | 0.19.2 | MIT |
| serve-static | 1.16.3 | MIT |
| setprototypeof | 1.2.0 | ISC |
| sharp | 0.35.5 | Apache-2.0 |
| side-channel | 1.1.1 | MIT |

| side-channel-list | 1.0.1 | MIT |
| side-channel-map | 1.0.1 | MIT |
| side-channel-weakmap | 1.0.2 | MIT |
| source-map-js | 1.2.2 | BSD-3-Clause |
| ssh2 | 1.17.0 | MIT |
| statuses | 2.0.2 | MIT |
| streamsearch | 1.1.0 | MIT |
| thirty-two | 1.0.2 | MIT |
| tiny-lru | 11.3.4 | BSD-3-Clause |
| toidentifier | 1.0.1 | MIT |
| tslib | 2.9.1 | 0BSD |
| tsscmp | 1.0.6 | MIT |
| tweetnacl | 0.14.5 | Unlicense |
| type-is | 1.6.18 | MIT |
| unpipe | 1.0.0 | MIT |
| utils-merge | 1.0.1 | MIT |
| vary | 1.1.2 | MIT |

Total: 158 packages. By licence: 0BSD (1), Apache-2.0 (16), Apache-2.0 AND LGPL-3.0-or-later (3), Apache-2.0 AND LGPL-3.0-or-later AND MIT (1), BSD-2-Clause (5), BSD-3-Clause (3), ISC (4), LGPL-3.0-or-later (10), MIT (115).
