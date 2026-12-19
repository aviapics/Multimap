/** MultiMap.cmd, the file that users double-click. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the Windows launcher keeps CRLF line endings and requires the same Node.js as package.json', () => {
  const launcher = read('MultiMap.cmd');
  assert.doesNotMatch(launcher, /[^\r]\n/);
  assert.equal(JSON.parse(read('package.json')).engines.node, '>=22.12.0');
  assert.match(launcher, /a > 22 \|\| \(a === 22 && b >= 12\)/);
});
