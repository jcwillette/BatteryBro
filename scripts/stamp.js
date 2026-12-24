// Adds the version to the address of every file the published page loads, and
// writes version.json. Run by the deploy: node scripts/stamp.js public <version>
//
// "js/app.js" becomes "js/app.js?v=<version>", so a browser never mixes files
// from two versions of the page.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Stamp the imports of one script: from './store.js' -> from './store.js?v=abc'. */
export const stampScript = (text, version) =>
  text.replace(/(from\s+['"]\.\/[\w.-]+\.js)(['"])/g, `$1?v=${version}$2`);

/** Stamp the page's own stylesheet and script. */
export const stampPage = (text, version) =>
  text.replace(/((?:href|src)="(?:css|js)\/[\w.-]+\.(?:css|js))"/g, `$1?v=${version}"`);

function main([folder, version]) {
  if (!folder || !/^[\w.-]+$/.test(version ?? '')) throw new Error('Usage: node scripts/stamp.js <folder> <version>');
  const scripts = join(folder, 'js');
  for (const name of readdirSync(scripts).filter((n) => n.endsWith('.js'))) {
    const path = join(scripts, name);
    writeFileSync(path, stampScript(readFileSync(path, 'utf8'), version));
  }
  const page = join(folder, 'index.html');
  writeFileSync(page, stampPage(readFileSync(page, 'utf8'), version));
  writeFileSync(join(folder, 'version.json'), `${JSON.stringify({ v: version })}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
