# VibePress

Your own colorful site with an admin area, blog, apps download page, tools and games listings, feedback form, social post creator, traffic stats, firewall, backups, and more. Everything runs on one small Ubuntu server that you control.

## Editions
A site can run an **edition** (a ready-made brand such as TieDyeSasquatch) and still install the same updates as any VibePress. See `docs/EDITIONS.md`.

## What you need

1. An **Ubuntu 22.04 / 24.04 or Debian 12 / 13** server (a small VPS with 1 GB of memory is enough), or any computer that runs **Docker** (see "Run it in Docker" below).
2. A **domain name** with an **A record** pointing to the server's IP address (give it a few minutes to spread).
3. A normal user on the server with **sudo**, or (Debian) root: the installer then creates a service user. The app itself never runs as root.
4. An **authenticator app** on your phone (Authy, Google Authenticator, 1Password, and so on) for the admin sign-in.
5. **Node.js**: you do not have to install it yourself, the installer does (see below).

### Node.js version (the one place this is stated)

* **Required: Node.js 22.23.4 or newer on the 22 line.** Also fine: Node.js 24.22.1 or newer, 26.12.1 or newer, and later lines. These are the first releases with the fix for CVE-2026-111497, a Brotli decoder bug in Node.js that can allow remote code execution. Node.js 20 and older, 23 and 25 are end of life and will not get the fix, so VibePress no longer accepts them. The installer checks this; if the server's Node.js is missing or too old it installs **Node.js 22** from NodeSource's signed repository. The Docker image is pinned to Node.js 22.23.4 (see `NODE_VERSION` at the top of the `Dockerfile`).
* **Server plugins need Node.js 22.13 or newer** (their sandbox uses Node's permission model); every version listed above has it.
* **Tested on:** Node.js 22 (every release, all test suites). Other versions are not tested. `node -v` shows what a server has.

Every other document points here instead of repeating the numbers.

## Run it in Docker

An image for `linux/amd64` and `linux/arm64` is built from the `Dockerfile`. Your data lives in five volumes; HTTPS comes from a proxy in front (Caddy is included as an option).

```
cp docker/env.example .env            # set VP_SITE_URL, VP_DOMAIN, VP_SITE_NAME
docker compose up -d --build
docker compose exec -it vibepress vp setup-admin
docker compose exec vibepress vp info # shows your admin address
```

Automatic HTTPS: `docker compose -f docker-compose.yml -f docker-compose.https.yml up -d`. Whole backup: `bash docker/backup.sh`; put one back: `bash docker/restore.sh FILE`. Upgrading writes a safety copy first. Full guide: `Documentation/docker-and-debian.html`.

## Install (about 5 minutes)

Download the release (`vibepress-X.Y.Z.zip`, where X.Y.Z is the version number in the file name). On your computer, send it to the server (change the user, the address and the version number):

```
scp vibepress-X.Y.Z.zip youruser@your-server-address:~
```

On the server (the zip unpacks into a folder named `vibepress-X.Y.Z`; if `unzip` is missing, run `sudo apt install unzip` first):

```
unzip vibepress-X.Y.Z.zip
cd vibepress-X.Y.Z
sudo bash install.sh
```

The installer asks three questions (your domain, your email, your site name), then does everything else: installs the web server and Node.js, copies the files, gets a free HTTPS certificate, starts VibePress as a background service, and finally asks you to **create your admin account** (a password and a QR code to scan with your authenticator app).

When it finishes it prints your **site address** and your **hidden admin address**. Bookmark the admin address. It is also saved in `/var/www/vibepress/INSTALL-INFO.txt`.

### The optional note to the developer (off unless you say yes)

At the very end the installer asks whether it may send a **one-time note to the VibePress developer** (`sasquatch@tiedyesasquatch.online`, TieDyeSasquatch). **The default is No**: pressing Enter, answering anything other than `y` or `yes`, or running with no terminal sends nothing.

If you say yes, the note contains exactly three things: **your site's address (the domain), the server's public IP address (looked up through ipify.org), and the VibePress version**. Nothing else is sent, and nothing is sent later. It goes out by `sendmail` or `mail` if the server has one, otherwise through the formsubmit.co mail relay. Sending is for the developer's information only; VibePress works the same either way.

For scripted installs, answer the question in advance and it will not be asked:

```
sudo VP_NOTIFY_INSTALL=yes DOMAIN=example.com EMAIL=me@example.com SITE_NAME="My Site" bash install.sh   # send the note
sudo VP_NOTIFY_INSTALL=no  DOMAIN=example.com EMAIL=me@example.com SITE_NAME="My Site" bash install.sh   # skip it (also the default)
```

> If the installer says your domain does not point at the server yet, create the A record, wait a few minutes, and run it again.

## First 10 minutes after installing

1. Open your admin address and sign in (password, then the 6-digit code).
2. **Footer**: add your contact email, choose which social links show, then press **Create the missing policy pages** to make the Privacy Policy and Cookie Policy.
3. **SEO**: check the health list, then submit `https://your-domain/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
4. **Blog**: write your first post (tag it `games`, `3d` or `tools` to show it on those pages).
5. **Backup**: press **Create backup now** once to see how it works. For a copy that survives losing the server, **Off-site backups** (next to Backup) send an encrypted copy to an SFTP server or an S3-compatible bucket after the daily backup. Every backup holds your saved look (`brand.json`) and your data; the page lists exactly what each kind contains. A data backup also runs by itself every day. To move to a new server: install VibePress there, then restore an **Entire site** backup (it brings back the look, the content and your pictures, and rebuilds the pages).

## Make it yours (branding)

Everything about the look lives in one file: `/var/www/vibepress/brand.json`. Edit it with `nano`, then rebuild the pages:

```
sudo nano /var/www/vibepress/brand.json
cd /var/www/vibepress/app && node render-site.js
```

You can change the name, tagline, colors, font, logo, menu, footer columns, home page cards, section titles, and add a support page (tip links and crypto addresses). Replace the pictures in `/var/www/vibepress/site/shared/img/` (logo, section art, and the share image `og.jpg`) with your own. See `docs/BRANDING.md` for every setting.

## Adding content

* **Blog, Links, Apps, Pages, Social posts, Feedback, Traffic, Firewall, Backup, Maintenance**: all in the admin dashboard. (Maintenance closes the whole site behind your own message while you work.)
* **Settings, Sections, Layout, Changelog**: server IPv4/IPv6 addresses and DNS check; add, rename, reorder and delete sections (names, intros, uploaded pictures) and blog categories; page, card, header, menu and footer layout options; and the release history.
* **Games, 3D Things, Tools**: upload a page or a folder (with an `index.html`) into `/var/www/vibepress/site/games/`, `.../other/` or `.../tools/` and it appears in the listing within 5 minutes. Or build pages straight from the admin **Pages** tool, which has a visual editor (type on the page itself; see `Documentation/page-editor.html`). **Admin > Content** adds posts, pages, links, app listings and pictures from an AI-made zip through an approval checklist, without ever replacing anything (see `Documentation/content-bundles.html`).

* **Plugins**: add features from `.vpplugin` files in **Admin > Plugins**, or make your own with an AI using `plugin-kit/PLUGIN-AI-PROMPT.md`. See `docs/PLUGINS.md` for how they are kept safe.

## Updating

Download the new release (`vibepress-X.Y.Z.zip`), unpack it with `unzip`, and run:

```
cd vibepress-X.Y.Z
sudo bash update.sh
```

It makes a backup first (program files, templates, site, data and `.env`), keeps your settings, data, uploads and custom images, restarts the app and checks the site. Add `--rollback-on-failure` to have it put the backup back if the check fails; `sudo bash update.sh --rollback` puts the newest backup back at any time.

**Home page:** Admin > Home page lets you keep the default home page or upload one complete HTML page of your own (with or without the site header, menu and footer). See `Documentation/home-page.html`.

**Themes:** Admin > Themes installs theme packages (`.vptheme`) through a review screen that shows what a theme changes, lets you switch and go back without touching your content, and shows each theme's licence. Three themes ship with VibePress. See `Documentation/themes.html` and `docs/THEMES.md`.

**Automatic updates (optional, off by default):** Admin > Updates can install patch releases by itself, check the site afterwards and undo the update if the check fails. See `Documentation/automatic-updates.html`. **Publishing a release** that can be installed this way: attach `vibepress-X.Y.Z.zip` **and** `vibepress-X.Y.Z.zip.sha256` (made with `node plugin-kit/release-checksum.js vibepress-X.Y.Z.zip`) to the GitHub release, and keep a short plain-language `RELEASE-NOTE.txt` in the zip.

## Handy commands

```
sudo systemctl status vibepress          # is it running?
sudo journalctl -u vibepress -f          # live log (Ctrl+C to stop)
sudo systemctl restart vibepress         # restart after changing .env
sudo nginx -t && sudo systemctl reload nginx
```

More in `docs/CHEATSHEET.md`.

## Removing VibePress

```
sudo systemctl disable --now vibepress vibepress-firewall.path vibepress-index.timer
sudo rm /etc/systemd/system/vibepress* /etc/nginx/sites-enabled/vibepress /etc/nginx/sites-available/vibepress
sudo systemctl daemon-reload && sudo systemctl reload nginx
sudo rm -r /var/www/vibepress        # deletes your site and data: make a backup first
```

## Good to know

* VibePress's security policy and how to report a problem are in `SECURITY.md`. Your own site can publish a `security.txt` (Admin > SEO > Security contact); see `Documentation/security-policy-and-security-txt.html`.
* **Site search** (Admin > Search) is off until you turn it on. It can also search inside PDF files, which needs the optional `pdfjs-dist` library (installed by `npm install`, about 75 MB). See `Documentation/site-search.html`.
* The current version is in the `VERSION` file and the newest section of `CHANGELOG.md` (also shown in **Admin > Changelog**). The automated tests do not run the installer on a real server, so try it on a fresh test server before you rely on it.
* The font loads from Google Fonts by default (the privacy policy mentions this). Set `"font": {"import": ""}` in brand.json to use your device's fonts instead.
* Section folders (`games`, `other`, `tools`) keep their addresses; you can rename their titles freely.
* VibePress is free software under the AGPL-3.0-or-later (see **Licence** below).

## Documentation
The **`Documentation/`** folder has one HTML page per feature (open `Documentation/index.html` in a browser): what it does, what is included, a use case, step by step instructions and what the messages mean. It starts with **Backup and restore**, and every new feature adds a page. Shorter Markdown references are in `docs/`.

## Licence
VibePress is free software, released under the **GNU Affero General Public License, version 3 or (at your option) any later version (AGPL-3.0-or-later)**. The full terms are in `LICENSE.txt`. In plain words (a summary only, the licence text is what counts):

* You may use VibePress for any site, personal or commercial, and host it for other people.
* You may change it and share your changes, as long as you pass them on under the same licence, keep the copyright and licence notices, and make your version's source available to the people you give it to.
* **The network clause:** if you run a *modified* VibePress so that other people use it over the internet, you must also offer those users the source code of your modified version. Running an unmodified VibePress needs nothing extra.
* There is no warranty.

Libraries VibePress uses keep their own licences, all compatible with the AGPL; they are listed in `THIRD-PARTY-LICENSES.md`. Plugins you write for VibePress may use any licence you like (`AGPL-3.0-or-later` is the suggested default); see `docs/PLUGINS.md`.

**Pictures:** the pictures in the package are plain placeholders (a letter in a rainbow ring and a sample share image) made for VibePress. Replace them with your own (see "Make it yours"). Nothing in the package comes from another brand.

## Credits
See `CREDITS.md`.
