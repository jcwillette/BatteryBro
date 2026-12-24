import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { stampPage, stampScript } from '../scripts/stamp.js';

test('every import and the page\'s own files get the version', () => {
  assert.equal(
    stampScript("import { a } from './store.js';\nimport * as tba from \"./tba.js\";", 'abc123'),
    "import { a } from './store.js?v=abc123';\nimport * as tba from \"./tba.js?v=abc123\";",
  );
  const page = stampPage(readFileSync('public/index.html', 'utf8'), 'abc123');
  assert.match(page, /href="css\/styles\.css\?v=abc123"/);
  assert.match(page, /src="js\/app\.js\?v=abc123"/);
  assert.match(page, /src="img\/outliers-logo\.png"/);
});

test('no script is left importing an unstamped file', () => {
  for (const name of readdirSync('public/js')) {
    const stamped = stampScript(readFileSync(`public/js/${name}`, 'utf8'), 'abc123');
    assert.equal(/from\s+['"]\.\/[^'"?]+['"]/.test(stamped), false, name);
  }
});
