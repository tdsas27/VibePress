/* Server side of the contrast checks: the very same file the Theme page runs in the browser (templates/static/shared/contrast.js), so the page and the server can never disagree. */
const path = require("path");
module.exports = require(path.join(process.env.TEMPLATES_DIR || path.join(__dirname, "..", "templates"), "static", "shared", "contrast.js"));
