/** The interface is in English: no accented (French) text may reach the user. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const ACCENTS = /[éèêëàâçùûôîïœÉÈÊÀÂÇÔÎ]/;
// Names and labels that must stay as they are
const ALLOWED = [/IGN – Géoplateforme/];

for (const file of ['src/renderer/index.html', 'src/help/index.html']) test(file, () => {
  const lines = read(file).split('\n').filter((l) => ACCENTS.test(l));
  assert.deepEqual(lines, []);
});

for (const file of ['src/renderer/app.js', 'src/renderer/styles.css', 'src/geo.js', 'src/providers.js', 'src/main.js', 'src/webview-preload.js', 'src/tiles/tiles.js']) {
  test(`${file} (comments excluded)`, () => {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
    const lines = code.split('\n').filter((l) => ACCENTS.test(l) && !ALLOWED.some((a) => a.test(l)));
    assert.deepEqual(lines, []);
  });
}
