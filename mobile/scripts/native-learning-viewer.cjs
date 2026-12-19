const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');

// Bundle the private reader into JS, including PDF.js. Never inject the signed
// document link into HTML or depend on a deployment of the public web app.
module.exports = function bundleNativeReader() {
  const root = path.resolve(__dirname, '..');
  const input = fs.readFileSync(path.join(root, 'public/documents/viewer.html'), 'utf8');
  const [{ text }] = buildSync({
    absWorkingDir: root, entryPoints: ['scripts/learning-viewer.mjs'],
    bundle: true, write: false, platform: 'browser', format: 'iife',
    target: 'es2022', minify: true, external: ['node:*', '@napi-rs/canvas']
  }).outputFiles;
  const html = input.replace(/@font-face\{[^}]*\}/, '')
    .replace(/<script src="\/documents\/viewer\.js[^>]*><\/script>/, () => '<script>'+text.replace(/<\/script/gi, '<\\/script')+'</script>');
  if (html.includes('src="/documents/') || !html.includes('openLearningDocument')) throw Error('Missing PDF reader');
  const filename = path.join(root, 'src/lib/learning-viewer.generated.js');
  const output = 'export const learningViewerHtml = '+JSON.stringify(html)+';\n';
  if (!fs.existsSync(filename) || fs.readFileSync(filename,'utf8') !== output) fs.writeFileSync(filename, output);
  return html;
};
