/**
 * Runs the actual application, unmodified, with a window that is never shown and a throwaway profile.
 * Shared by the site tests (run.js) and the README screenshots (screenshots.js).
 */
const electron = require('electron');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { app, webContents } = electron;
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'multimap-e2e-'));
app.setPath('userData', PROFILE);

let win = null;
class HiddenWindow extends electron.BrowserWindow {
  constructor(options) {
    super({ ...options, show: false });
    this.webContents.setBackgroundThrottling(false);
    win = win || this; // the first window is the app, the next one is the help
  }
}
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request !== 'electron') return load.call(this, request, ...rest);
  return new Proxy(electron, { get: (target, key) => (key === 'BrowserWindow' ? HiddenWindow : target[key]) });
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Runs code in the interface of the app
const host = (code) => win.webContents.executeJavaScript(code);

// WebContents of a map, by provider id
async function guest(id) {
  return webContents.fromId(await host(`webviews.get('${id}').getWebContentsId()`));
}

async function until(check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  let value = await check();
  while (!value && Date.now() < end) {
    await sleep(500);
    value = await check();
  }
  return value;
}

// Starts the app, waits for the end of its startup phase, runs main() and exits with its result
function start(main) {
  app.whenReady().then(async () => {
    let code = 1;
    try {
      await until(() => Boolean(win), 10000);
      await until(() => host('typeof isStartupGracePeriod !== "undefined" && !isStartupGracePeriod').catch(() => false), 20000);
      code = await main();
    } catch (e) {
      console.log('FAIL run aborted:', e);
    }
    app.exit(code);
  });
  app.on('quit', () => { try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {} });
  require('../src/main.js');
}

module.exports = { start, host, guest, sleep, until, getWindow: () => win };
