// Starts the hub in its own process for integration tests.
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// A real server with simulated printers. Pass `dir` to start again on the same data.
async function startHub({ printers = ['sim'], dir = null, env = {} } = {}) {
  const again = !!dir;
  dir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'hub-hard-'));
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({
      pollIntervalMs: 200,
      printers: printers.map((p) => (typeof p === 'object' ? p : { id: p, name: p === 'sim' ? 'Sim' : p, type: 'mock' })),
    })
  );
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [path.join(__dirname, '..', 'server.js'), '--config', path.join(dir, 'config.json')],
    {
      env: { ...process.env, PORT: String(port), DATA_DIR: path.join(dir, 'data'), SLICER_URL: '', HA_MQTT_URL: '', ...env },
    }
  );
  let log = '';
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  child.stderr.on('data', (d) => {
    log += d;
  });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`hub didn't start:\n${log}`)), 10000);
    child.stdout.on('data', (d) => {
      log += d;
      const m = (again ? /running at (\S+)/ : /setup code (\S+)/).exec(log);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const call = async (p, { method, body, cookie = '' } = {}) => {
    const res = await fetch(base + p, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { Origin: base, ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    return { status: res.status, data: await res.json().catch(() => ({})), cookie: set ? set.split(';')[0] : null };
  };
  // fetch tidies paths, so "//" has to go out by hand.
  const raw = (p, headers = {}) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: p, headers }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        })
        .on('error', reject);
    });
  const admin = again
    ? null
    : (await call('/api/auth/setup', { body: { code, username: 'admin', password: 'admin-password-1' } })).cookie;
  return {
    dir,
    base,
    call,
    raw,
    admin,
    alive: () => !exited,
    // Resolves once the process is gone; `keep` leaves its data for another start.
    stop: async ({ keep = false } = {}) => {
      const gone = exited || new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await gone;
      if (!keep) fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { startHub };
