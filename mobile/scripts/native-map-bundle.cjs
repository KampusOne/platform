const {buildSync} = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

// Android must not need the mobile web deployment to render the saved vector map.
// Keep the worker in its own scope. Its blob lives as long as this WebView.
module.exports = function bundleMap() {
  const root = path.resolve(__dirname, '..');
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const bundle = source => buildSync({
    stdin: { contents: source, resolveDir: path.join(root,'public/maps') },
    absWorkingDir: root, write:false, target:'es2022', bundle:true,ignoreAnnotations:true,
    platform:'browser', format:'iife', minify:true, define:{ 'import.meta.url':'document.baseURI' },
  }).outputFiles[0].text;
  const worker = bundle("import '../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs';");
  if (worker.length < 10000) throw Error("Map worker was omitted");
  const viewer = bundle(read('public/maps/view.js')
    .replace("from './maplibre-gl.mjs'", "from 'maplibre-gl'")
    .replace("new URL('./maplibre-gl-worker.mjs',import.meta.url).href",
      () => 'URL.createObjectURL(new Blob(['+JSON.stringify(worker)+'],{type:"text/javascript"}))'));
  const html = read('public/maps/view.html')
    .replace('<link rel="stylesheet" href="/maps/maplibre-gl.css">',()=>'<style>'+read('node_modules/maplibre-gl/dist/maplibre-gl.css')+'</style>')
    .replace('<script type="module" src="/maps/view.js"></script>',()=>'<script>'+viewer.replace(/<\/script/gi,'<\\/script')+'</script>');
  if (html.includes('src="/maps/') || !html.includes('createObjectURL') || !html.includes('kampusone-map')) throw Error('Incomplete native map');
  const file = path.join(root,'src/lib/campus-viewer.generated.js');
  const code = 'export const mapHtml = '+JSON.stringify(html)+';\n';
  if (!fs.existsSync(file) || fs.readFileSync(file,'utf8') !== code) fs.writeFileSync(file,code);
  return html;
};
