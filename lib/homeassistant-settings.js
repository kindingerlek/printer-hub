// Where the Home Assistant settings come from, and the running connection.
// HA_MQTT_URL in the environment wins; otherwise they are edited in Settings →
// Home Assistant and kept in data/home-assistant.json.
const fs = require('node:fs');
const path = require('node:path');
const { HomeAssistantBridge, configFromEnv } = require('./homeassistant');

const DEFAULTS = { enabled: false, url: '', username: '', password: '', prefix: 'homeassistant', base: 'printer-hub', hubUrl: '', controls: false };
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// What went wrong, in words that say what to check.
function explain(err) {
  const code = err?.code;
  if ([4, 5, 134, 135].includes(code)) return 'The broker refused the username or password';
  if (code === 'ECONNREFUSED') return 'The broker refused the connection. Check the address and port';
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code)) return 'The broker address was not found';
  if (['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code) || /timeout/i.test(err?.message || '')) return 'The broker did not answer';
  if (/CERT|SSL|TLS|SELF_SIGNED/i.test(String(code))) return "The broker's certificate was not accepted";
  return 'Could not connect to the broker';
}

function brokerUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) throw fail('Enter the broker address');
  let url;
  try { url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `mqtt://${raw}`); } catch { url = null; }
  if (!url?.hostname || raw.length > 300 || !['mqtt:', 'mqtts:', 'ws:', 'wss:'].includes(url.protocol))
    throw fail('The broker address should look like mqtt://192.168.1.20:1883');
  if (url.username || url.password) throw fail('Enter the username and password in their own fields');
  return url.toString().replace(/\/$/, '');
}

function topic(value, fallback) {
  const text = String(value ?? '').trim().replace(/^\/+|\/+$/g, '') || fallback;
  if (text.length > 100 || !/^[\w.-]+(\/[\w.-]+)*$/.test(text)) throw fail('A topic can only have letters, digits, dots, dashes, underscores and slashes');
  return text;
}

function hubAddress(value) {
  const text = String(value ?? '').trim().replace(/\/+$/, '');
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { url = null; }
  if (!url || text.length > 300 || !['http:', 'https:'].includes(url.protocol)) throw fail('The hub address should start with http:// or https://');
  return text;
}

class HomeAssistant {
  // opts: printers() -> every printer's state, command and extras (see
  // HomeAssistantBridge); env, log and connect are for tests.
  constructor(dataDir, opts) {
    this.opts = opts;
    this.log = opts.log || console;
    this.file = path.join(dataDir, 'home-assistant.json');
    this.env = configFromEnv(opts.env || process.env);
    this.settings = { ...DEFAULTS };
    this.bridge = null;
    this.pending = Promise.resolve();
    try {
      this.settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch (err) {
      if (err.code !== 'ENOENT') this.log.warn(`Home Assistant: can't read ${path.basename(this.file)}: ${err.message}`);
    }
  }

  config() {
    if (this.env) return this.env;
    const { enabled, url, username, password, prefix, base, hubUrl, controls } = this.settings;
    return enabled && url ? { url, username: username || undefined, password: password || undefined, prefix, base, controls, hubUrl: hubUrl || null } : null;
  }

  start() {
    const config = this.config();
    if (!config) return;
    const { command, extras, connect, topics, received } = this.opts;
    this.bridge = new HomeAssistantBridge({ ...config, command, extras, connect, topics, received, log: this.log });
    try {
      this.bridge.start();
      this.bridge.sync(this.opts.printers());
    } catch (err) {
      this.bridge.lastError = err;
      this.log.warn(`Home Assistant: ${err.message}`);
    }
  }
  update(state) { this.bridge?.update(state); }
  sync(list) { this.bridge?.sync(list); }
  listen() { this.bridge?.listen(); }
  send(topic, payload) {
    return this.bridge ? this.bridge.send(topic, payload) : Promise.reject(fail('The hub is not connected to the MQTT broker'));
  }
  async stop(options) {
    const { bridge } = this;
    this.bridge = null;
    await bridge?.stop(options);
  }

  // For the browser: never the password.
  view() {
    const { password, ...own } = this.settings;
    const { env, bridge } = this;
    const settings = env
      ? {
          enabled: true, url: new HomeAssistantBridge(env).safeUrl(), username: env.username || '', passwordSet: !!env.password,
          prefix: env.prefix, base: env.base, hubUrl: env.hubUrl || '', controls: env.controls,
        }
      : { ...own, passwordSet: !!password };
    const state = !bridge ? 'off' : bridge.connected ? 'connected' : bridge.lastError ? 'error' : 'connecting';
    return { managed: !!env, settings, status: { state, error: state === 'error' ? explain(bridge.lastError) : null } };
  }

  // Checks form input; what isn't sent stays as it was.
  clean(input) {
    if (this.env) throw fail('Home Assistant is set up with environment variables on the hub container', 409);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Invalid settings');
    const old = this.settings;
    const get = (key) => (input[key] === undefined ? old[key] : input[key]);
    const enabled = get('enabled') === true;
    const next = {
      enabled,
      url: enabled || String(get('url') || '').trim() ? brokerUrl(get('url')) : '',
      username: String(get('username') ?? '').trim(),
      password: String(input.password ?? ''),
      prefix: topic(get('prefix'), DEFAULTS.prefix),
      base: topic(get('base'), DEFAULTS.base),
      hubUrl: hubAddress(get('hubUrl')),
      controls: get('controls') === true,
    };
    if (next.username.length > 200 || next.password.length > 500) throw fail('Invalid settings');
    if (!next.username) next.password = '';
    else if (!next.password && old.password) {
      // A saved password only goes to the broker and user it was entered for.
      if (next.url !== old.url || next.username !== old.username) throw fail('Enter the password again after changing the broker or username');
      next.password = old.password;
    }
    return next;
  }

  // Changes apply one at a time, right away. Whoever turns the buttons on, or
  // decides where they work, must be able to use them here (mayControl).
  save(input, { mayControl = false } = {}) {
    const run = async () => {
      const next = this.clean(input);
      if (next.enabled && next.controls && !mayControl) throw fail('The buttons need permission to pause, resume and cancel prints', 403);
      const old = this.settings;
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
      this.settings = next;
      // Devices published somewhere else, or no longer wanted, are removed there.
      const moved = ['url', 'prefix', 'base'].some((key) => next[key] !== old[key]);
      await this.stop({ clear: moved || !next.enabled });
      this.start();
      return this.view();
    };
    const result = this.pending.then(run);
    this.pending = result.catch(() => {});
    return result;
  }

  // Connects once with these settings, without publishing anything.
  test(input) {
    const { url, username, password } = this.clean({ ...input, enabled: true });
    const connect = this.opts.connect || ((u, o) => require('mqtt').connect(u, o));
    return new Promise((resolve, reject) => {
      const client = connect(url, { username: username || undefined, password: password || undefined, reconnectPeriod: 0, connectTimeout: 8000 });
      let done = false;
      const finish = (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        client.end(true);
        if (err) reject(fail(explain(err)));
        else resolve({ ok: true });
      };
      const timer = setTimeout(() => finish({ code: 'ETIMEDOUT' }), 10000);
      client.on('connect', () => finish());
      client.on('error', finish);
      client.on('close', () => finish({}));
    });
  }
}

module.exports = { HomeAssistant };
