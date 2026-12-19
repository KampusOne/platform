const { buildSync } = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
module.exports = () => {
  const root = path.resolve(__dirname, "..");
  const [{text}] = buildSync({
    absWorkingDir:root,entryPoints:["scripts/document-reader.mjs"],platform:"browser",
    bundle:true,minify:true,write:false,target:"es2022",external:["node:*","@napi-rs/canvas"]
  }).outputFiles;
  const html = '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><script>' +
    text.replace(/<\/script/gi, "<\\/script") + '</script>';
  const file = path.join(root,"src/lib/study-reader.generated.js");
  const code = "export const studyReaderHtml = " + JSON.stringify(html) + ";\n";
  if (!fs.existsSync(file) || fs.readFileSync(file,"utf8") !== code) fs.writeFileSync(file,code);
};
