// Opens the pages in a real browser at phone and tablet widths: none may be wider than the screen.
// Needs Chrome or Chromium (or CHROME_PATH) and `npm run build:frontend`; skipped without them, except on CI.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { startHub } = require('./start-hub');

const chrome = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
].find((file) => file && fs.existsSync(file));
const built = fs.existsSync(path.join(__dirname, '../public/build/fork.js'));
const missing = !chrome ? 'Chrome not found' : !built ? 'frontend not built' : false;

const WIDTHS = [360, 390, 768];
const PAGES = [
  'printers', 'control/sim', 'library', 'my-requests', 'request-new', 'queue', 'requests', 'jobs', 'jobs/items', 'timelapses', 'spools',
  'maintenance', 'statement', 'statement/general', 'statement/assets', 'statement/transfers', 'settings/printers',
  'settings/users', 'settings/storage', 'settings/profiles', 'settings/home-assistant', 'account',
];

// Just enough of the DevTools protocol to avoid a browser automation dependency.
async function startBrowser() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-chrome-'));
  const child = spawn(chrome, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--disable-gpu',
    ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let socket;
  const stop = async () => {
    const gone = child.exitCode != null || new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await gone;
    // A Chrome helper can outlive it and hold these open, which would keep this process running.
    socket?.close();
    child.stderr.destroy();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const url = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(new Error(`Chrome didn't start:\n${log}`)), 20000);
      child.once('error', reject);
      child.stderr.on('data', (data) => {
        log += data;
        const found = /DevTools listening on (\S+)/.exec(log);
        if (found) {
          clearTimeout(timer);
          resolve(found[1]);
        }
      });
    });
    socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
    });
    let last = 0;
    const waiting = new Map();
    socket.onmessage = ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const reply = waiting.get(id);
      waiting.delete(id);
      if (error) reply?.reject(new Error(error.message));
      else reply?.resolve(result);
    };
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++last;
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`${method} got no answer`));
        }, 15000);
        const done = (settle) => (value) => {
          clearTimeout(timer);
          settle(value);
        };
        waiting.set(id, { resolve: done(resolve), reject: done(reject) });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    return { send, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

// Runs in the page once it has settled: the document's width and what sticks out of it.
const measure = `(async () => {
  const shown = () => document.querySelector('.view:not([hidden])')?.innerText.trim();
  for (let i = 0; i < 100 && !(shown() && document.querySelector('.me')?.innerText.trim()); i++) await new Promise((r) => setTimeout(r, 50));
  let before;
  for (let i = 0; i < 20 && before !== (before = document.body.innerText.length); i++) await new Promise((r) => setTimeout(r, 100));
  const width = screen.width;
  return {
    ready: !!shown(),
    width: document.documentElement.scrollWidth,
    wide: [...document.querySelectorAll('body *')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > width + 1)
      .slice(0, 4).map((e) => e.tagName.toLowerCase() + '.' + e.getAttribute('class')),
  };
})()`;

test('no page is wider than a phone or a tablet', { skip: process.env.CI ? false : missing, timeout: 60000 }, async () => {
  assert.equal(missing, false);
  const hub = await startHub();
  let browser;
  try {
    const cookie = hub.admin;
    const locale = await hub.call('/api/auth/locale', { cookie, method: 'PATCH', body: { locale: 'pt-BR' } }); // the longer language
    assert.equal(locale.status, 200);
    const long = 'suporte_monitor_articulado_versao_final_revisada_PLA_0.2mm.gcode';
    const gcode = '; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X1';
    const upload = await fetch(`${hub.base}/api/library?name=${long}`, { method: 'POST', headers: { Origin: hub.base, Cookie: cookie }, body: gcode });
    assert.equal(upload.status, 200);
    const request = await hub.call('/api/print-requests', {
      cookie,
      body: { title: 'Suporte de parede para fone de ouvido com passagem de cabo', fileName: long, fileBase64: Buffer.from(gcode).toString('base64') },
    });
    assert.equal(request.status, 201);
    assert.equal((await hub.call('/api/jobs', { cookie, body: { file: long, printerId: 'sim', hours: 3 } })).status, 200);

    browser = await startBrowser();
    const [name, value] = cookie.split(/=(.*)/s);
    const problems = [];
    await Promise.all(
      WIDTHS.map(async (width) => {
        // Separate contexts: Chrome shares six connections per host, and every open page keeps some.
        const { browserContextId } = await browser.send('Target.createBrowserContext');
        await browser.send('Storage.setCookies', { browserContextId, cookies: [{ name, value, url: hub.base }] });
        for (const hash of [...PAGES, `request/${request.data.id}`]) {
          // A tab per page: closing it also closes its event stream and camera.
          const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
          const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
          const page = (method, params) => browser.send(method, params, sessionId);
          await page('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: true, screenWidth: width, screenHeight: 800 });
          await page('Emulation.setTouchEmulationEnabled', { enabled: true });
          await page('Page.navigate', { url: `${hub.base}/#${hash}` });
          const { result, exceptionDetails } = await page('Runtime.evaluate', { expression: measure, awaitPromise: true, returnByValue: true });
          if (exceptionDetails) problems.push(`${hash} at ${width}px: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
          else if (!result.value.ready) problems.push(`${hash} at ${width}px: nothing shown`);
          else if (result.value.width > width) problems.push(`${hash} at ${width}px: ${result.value.width}px wide (${result.value.wide.join(', ')})`);
          await browser.send('Target.closeTarget', { targetId });
        }
      })
    );
    assert.deepEqual(problems, []);
  } finally {
    await browser?.stop();
    await hub.stop();
  }
});
