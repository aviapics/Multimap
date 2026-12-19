/**
 * Builds the ready-to-use Windows version: npm run build
 * Result: dist/MultiMap-<version>-windows-x64.zip, with MultiMap.exe. Users do not need Node.js.
 *
 * @electron/packager is downloaded by npx when needed: as a dependency, it would slow down the
 * installation of everyone who only wants to start the app.
 */
const { execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PACKAGER = '@electron/packager@20.3.1';
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');

const { version } = require('../package.json');
const electronVersion = require('../node_modules/electron/package.json').version;
const run = (file, args) => execFileSync(file, args, { cwd: ROOT, stdio: 'inherit' });

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST);

run(path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/make-icon.ps1', '-Destination', path.join(DIST, 'icon.ico')]);

// Only what the app needs at run time: src, package.json and Leaflet (development dependencies are left out)
execSync([
  `npx --yes ${PACKAGER} . MultiMap --platform=win32 --arch=x64 --asar --out=dist --icon=dist/icon.ico`,
  `--electron-version=${electronVersion} --app-version=${version} --app-copyright="Copyright (C) 2026 aviapics" --win32metadata.CompanyName=MultiMap`,
  '--ignore="^/(?!src(/|$)|node_modules(/|$)|package\\.json$)" --ignore="^/node_modules/leaflet/(src|dist/leaflet-src)"'
].join(' '), { cwd: ROOT, stdio: 'inherit' });

const folder = path.join(DIST, 'MultiMap');
fs.renameSync(path.join(DIST, 'MultiMap-win32-x64'), folder);
fs.rmSync(path.join(DIST, 'icon.ico'));
// The LICENSE file already there is the one of Electron
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(folder, 'LICENSE.MultiMap.txt'));

// tar.exe is part of Windows 10 and 11, and writes ZIP files
const zip = path.join(DIST, `MultiMap-${version}-windows-x64.zip`);
run(path.join(SYSTEM32, 'tar.exe'), ['-a', '-c', '-f', zip, '-C', DIST, 'MultiMap']);
console.log(`${zip} (${Math.round(fs.statSync(zip).size / 1024 / 1024)} MB)`);
