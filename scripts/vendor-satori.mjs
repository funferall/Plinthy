// Rebuilds dist/vendor/satori.mjs, the browser bundle card.js uses to draw exhibition cards, and
// dist/vendor/satori-NOTICES.txt with the licence of every package inside it.
// Run after changing the satori version: npm run vendor:satori
import {build} from 'esbuild';
import {readFileSync, readdirSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';

const result = await build({
  stdin:{contents:"export {default} from 'satori';", resolveDir:process.cwd(), loader:'js'},
  bundle:true, format:'esm', platform:'browser', minify:true, legalComments:'none', metafile:true,
  outfile:'dist/vendor/satori.mjs',
});

const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input.replace(/\\/g, '/'));
  if (m) packages.add(m[1]);
}
const notices = [...packages].sort().map(name => {
  const dir = join('node_modules', name);
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = existsSync(dir) && readdirSync(dir).find(f => /^(licen[cs]e|copying)/i.test(f));
  const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `License: ${pkg.license || 'see package'}`;
  return `${name} ${pkg.version}\n\n${text}`;
});
notices.push('Noto Sans (dist/type/sans.ttf)\n\nCopyright 2012 Google Inc. All Rights Reserved.\nLicensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org');
writeFileSync('dist/vendor/satori-NOTICES.txt', notices.join('\n\n-----------------------------------------------------------------\n\n') + '\n');
console.log(`dist/vendor/satori.mjs rebuilt (${packages.size} packages)`);
