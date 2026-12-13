/* Image settings (Admin > Images > Settings), kept in data/images.json:
     widths   extra sizes to make besides the main picture (the main picture is at most 1600 px wide), chosen from ALLOWED
     avif     also make AVIF files (smaller, slower to make; browsers that cannot show AVIF get the WebP)
     altMode  "require": the upload form refuses a picture without a description (or the "decorative" tick); "warn": it saves it and shows a warning
     sizes    the HTML "sizes" hint that goes with srcset: how wide the picture is drawn on the page
   Anything read from the file is checked again here, so a hand-edited file can never put odd text into a page. */
const store = require("./store");
const FILE = "images.json";
const ALLOWED = [320, 480, 640, 800, 1024, 1200];
const MAX_WIDTH = 1600;
const DEFAULT_SIZES = "(min-width: 700px) 672px, 100vw";
const DEFAULTS = { widths: [480, 800, 1200], avif: false, altMode: "require", sizes: DEFAULT_SIZES };
const SIZES_OK = /^[A-Za-z0-9 ().,%:+*\/-]{1,160}$/;          // no quotes, angle brackets or ampersands: the value goes into an HTML attribute

const clean = raw => {
  const r = raw && typeof raw === "object" ? raw : {};
  const widths = ALLOWED.filter(w => Array.isArray(r.widths) ? r.widths.map(Number).includes(w) : DEFAULTS.widths.includes(w));
  return {
    widths,
    avif: r.avif === true,
    altMode: r.altMode === "warn" ? "warn" : "require",
    sizes: typeof r.sizes === "string" && SIZES_OK.test(r.sizes.trim()) ? r.sizes.trim() : DEFAULT_SIZES
  };
};
const read = () => clean(store.read(FILE, {}));
const save = raw => { const c = clean(raw); store.write(FILE, c); return c; };
module.exports = { read, save, clean, ALLOWED, MAX_WIDTH, DEFAULTS, DEFAULT_SIZES, SIZES_OK };
