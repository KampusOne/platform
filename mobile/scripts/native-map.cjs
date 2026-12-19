const fs = require("node:fs");
const path = require("node:path");

// Ship the same viewer in the APK and on the web. Only the MapLibre distribution
// and provider data are fetched at runtime, relative to our trusted map origin.
module.exports = function nativeMap() {
  const read = (name) => fs.readFileSync(path.join(__dirname, "../public/maps", name), "utf8");
  const script = read("view.js")
    .replace("from './maplibre-gl.mjs'", "from '/maps/maplibre-gl.mjs'")
    .replace("import {createDefaultMapSources} from './providers.js';", () =>
      read("providers.js").replace("export function", "function"),
    )
    .replace(
      "new URL('./maplibre-gl-worker.mjs',import.meta.url)",
      "new URL('/maps/maplibre-gl-worker.mjs',document.baseURI)",
    );
  const page = read("view.html").replace(
    '<script type="module" src="/maps/view.js"></script>',
    () => '<script type="module">' + script + "</script>",
  );
  if (
    !page.includes("function createDefaultMapSources") ||
    page.includes("import.meta.url") ||
    !page.includes("function apply(")
  )
    throw new Error("Map viewer bundle is incomplete");
  return page;
};
