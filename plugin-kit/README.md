# VibePress plugin kit

* `examples/` five working plugins: **hello-world** (page only), **guestbook** (visitors leave messages you approve, no server code), **hit-counter** (sandboxed server code), **comments** (the first-party Comments plugin for blog posts; a ready-to-upload copy is in `packed/`), and **crypto-downloads** (a complete shop: settings page, private files, Bitcoin/Ethereum/TON payments, orders, expiring download links).
* `tests/` the plugin test suites. `node plugin-kit/tests/run-all.js` runs all of them.
* `vp-plugin.js` the author's tool: `new <id>`, `check <folder>`, `pack <folder>`. Needs only Node.
* `PLUGIN-AI-PROMPT.md` paste it into an AI, add your idea, and get a ready-to-pack plugin.
* **Licence:** new plugins start as `AGPL-3.0-or-later` (the same as VibePress). You may choose another licence, such as MIT; see "Choosing a licence for your plugin" in `../docs/PLUGINS.md`.
* Full guide: `../docs/PLUGINS.md`.

Try it: `node vp-plugin.js pack examples/guestbook` then upload the `.vpplugin` file in Admin > Plugins.
