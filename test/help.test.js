/** The help page (F1) must describe the real app: every map, shortcut and toolbar button. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const help = read('src/help/index.html');
const { PROVIDERS } = require('../src/providers.js');

test('each map is listed with its own shortcut', () => {
  PROVIDERS.forEach((p, i) => {
    assert.ok(help.includes(`<kbd>Ctrl</kbd>+<kbd>${i + 1}</kbd></th><td>${p.name}</td>`), p.name);
  });
});

test('every other shortcut of the main process is listed', () => {
  const main = read('src/main.js');
  const keys = [...main.matchAll(/key === '(F\d+)'/g)].map((m) => `<th><kbd>${m[1]}</kbd>`)
    .concat([...main.matchAll(/key\.toLowerCase\(\) === '(\w)'/g)].map((m) => `<kbd>Ctrl</kbd>+<kbd>${m[1].toUpperCase()}</kbd>`));
  assert.ok(keys.length >= 5);
  for (const key of keys) assert.ok(help.includes(key), key);
});

test('every button and layout of the interface is described', () => {
  const header = read('src/renderer/index.html').split('</header>')[0];
  const icons = [...header.matchAll(/<button id="btn[^>]*>([\s\S]*?)<\/button>/g)]
    .map((m) => m[1].match(/\p{Extended_Pictographic}\uFE0F?/u)).filter(Boolean).map((m) => m[0]);
  assert.ok(icons.length >= 10);
  for (const icon of icons) assert.ok(help.includes(icon), icon);
  for (const m of read('src/renderer/index.html').matchAll(/<\/svg>\s*<span>([^<]+)<\/span>/g)) {
    assert.ok(help.includes(`<th>${m[1]}</th>`), m[1]);
  }
});

test('the coordinate examples are accepted by the search bar', () => {
  const geo = require('../src/geo.js');
  const examples = [...help.split('id="search"')[1].split('</section>')[0].matchAll(/<code>([^<]+)<\/code>/g)]
    .map((m) => m[1]).filter((text) => /\d/.test(text));
  assert.equal(examples.length, 5);
  for (const text of examples) {
    const found = geo.parseCoordinates(text);
    assert.ok(found && Math.abs(found.lat - 48.8584) < 0.001 && Math.abs(found.lng - 2.2945) < 0.001, text);
  }
});

test('links point to a section of the page or open in the browser', () => {
  for (const [, href, rest] of help.matchAll(/<a href="([^"]+)"([^>]*)>/g)) {
    if (href.startsWith('#')) assert.ok(help.includes(`id="${href.slice(1)}"`), href);
    else assert.ok(href.startsWith('https://') && rest.includes('target="_blank"'), href);
  }
});
