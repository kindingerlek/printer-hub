// Buttons in the hub that ask Home Assistant to do something: turn a printer's
// smart plug on or off, or run an automation. Each one calls a Home Assistant
// webhook or publishes to an MQTT topic; an automation there does the rest.
// Set up in Settings → Home Assistant and kept in data/home-actions.json.
//
// Home Assistant can also tell the hub whether the plug is on: it calls a secret
// address here (POST /api/hooks/power/<token>) or publishes to an MQTT topic.
//
// Who may press what is decided by server.js (lib/permissions.js). What is
// checked here is the printer: cutting the power during a print needs an
// explicit confirmation, and "after the print" waits for it to end and for
// the nozzle to cool down.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ACTIVE = ['preparing', 'heating', 'printing', 'pausing', 'paused', 'cancelling', 'busy'];
const FINISHED = ['idle', 'completed']; // 'error' isn't: someone should look first
const COOL = 50; // °C; below this the hotend no longer needs its fan
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function webhookUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { url = null; }
  if (!url || String(value).length > 500 || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname === '/')
    throw fail('The webhook should look like http://homeassistant.local:8123/api/webhook/your-id');
  return url.toString();
}
function mqttTopic(value) {
  const text = String(value).trim();
  if (text.length > 200 || /[+#\0]/.test(text) || /^[/$]|\/$/.test(text)) throw fail('Enter an MQTT topic without wildcards, such as printer-hub/my-printer/power');
  return text;
}
// { via, target } from the form. The webhook's address is a secret and never
// goes back to the browser, so a blank one keeps what was saved.
function cleanTarget(input, old) {
  if (!plain(input) || !['webhook', 'mqtt'].includes(input.via)) throw fail('Invalid settings');
  const { via } = input;
  const target = String(input.target ?? '').trim() || (old?.via === via ? old.target : '');
  if (!target) throw fail(via === 'webhook' ? 'Enter the webhook address' : 'Enter the MQTT topic');
  return { via, target: via === 'webhook' ? webhookUrl(target) : mqttTopic(target) };
}
// Where the plug's state comes from, or null: { via: 'webhook', token } or { via: 'mqtt', topic }.
function cleanSource(input, old) {
  if (input == null) return null;
  if (!plain(input) || !['webhook', 'mqtt'].includes(input.via)) throw fail('Invalid settings');
  if (input.via === 'webhook') return { via: 'webhook', token: (old?.via === 'webhook' && old.token) || crypto.randomBytes(24).toString('hex') };
  if (!String(input.topic ?? '').trim()) throw fail('Enter the MQTT topic');
  return { via: 'mqtt', topic: mqttTopic(input.topic) };
}
// 'on', 'off' or null from ON, off, true, 1, or JSON such as {"state":"ON"}.
function parseState(value) {
  let v = value;
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (plain(v)) v = v.state;
  const text = String(v ?? '').trim().toLowerCase();
  return ['on', 'true', '1'].includes(text) ? 'on' : ['off', 'false', '0'].includes(text) ? 'off' : null;
}
const shown = ({ via, target }) => (via === 'mqtt' ? { via, target } : { via, target: '', saved: new URL(target).host });

class HomeActions {
  // opts: printer(id) -> its state; openFile(id) -> file of the print in the
  // job log, also while the printer doesn't answer; publish(topic, payload) ->
  // Promise; mayPowerOff(user, id), checked again when a scheduled one is due;
  // changed(id) after a schedule changes.
  constructor(dataDir, opts) {
    this.opts = { timeoutMs: 8000, settleMs: 15000, retryMs: 60000, retries: 5, log: console, ...opts };
    this.file = path.join(dataDir, 'home-actions.json');
    this.data = { power: {}, automations: [], scheduled: {}, states: {} };
    this.waiting = new Map(); // printer -> { since } once its print has ended
    this.errors = new Map(); // printer -> why the scheduled power-off failed
    try {
      this.data = { ...this.data, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
    } catch (err) {
      if (err.code !== 'ENOENT') this.opts.log.warn(`Home Assistant buttons: can't read ${path.basename(this.file)}: ${err.message}`);
    }
  }

  save(next) {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.data = next;
  }

  // ---- Settings ----------------------------------------------------------------

  view() {
    return {
      power: Object.fromEntries(Object.entries(this.data.power).map(([id, t]) => [id, { ...shown(t), state: t.state || null }])),
      automations: this.data.automations.map(({ id, name, printer, ...t }) => ({ id, name, printer, ...shown(t) })),
    };
  }

  configure(input) {
    if (!plain(input) || !plain(input.power) || !Array.isArray(input.automations) || input.automations.length > 100) throw fail('Invalid settings');
    const known = (id) => typeof id === 'string' && !!this.opts.printer(id);
    const power = {};
    for (const [id, target] of Object.entries(input.power)) {
      if (!known(id)) throw fail('Printer not found');
      const old = Object.hasOwn(this.data.power, id) ? this.data.power[id] : null;
      power[id] = { ...cleanTarget(target, old), state: cleanSource(target.state, old?.state) };
    }
    const seen = new Set();
    const automations = input.automations.map((entry) => {
      if (!plain(entry) || !known(entry.printer)) throw fail('Printer not found');
      const name = String(entry.name ?? '').trim();
      if (!name || name.length > 40) throw fail('Give each automation a name of up to 40 characters');
      const old = this.data.automations.find((a) => a.id === entry.id);
      if (old && seen.has(old.id)) throw fail('Invalid settings');
      const id = old?.id || crypto.randomUUID();
      seen.add(id);
      return { id, name, printer: entry.printer, ...cleanTarget(entry, old) };
    });
    // A plug that is no longer set up can't be turned off later either.
    const scheduled = Object.fromEntries(Object.entries(this.data.scheduled).filter(([id]) => Object.hasOwn(power, id)));
    // What was reported stays true only while it comes from the same place.
    const source = (map, id) => JSON.stringify((Object.hasOwn(map, id) && map[id].state) || null);
    const states = Object.fromEntries(Object.entries(this.data.states).filter(([id]) => power[id]?.state && source(power, id) === source(this.data.power, id)));
    this.save({ power, automations, scheduled, states });
    return this.view();
  }

  forget(id) {
    this.waiting.delete(id);
    this.errors.delete(id);
    const { power, automations, scheduled, states } = this.data;
    if (!Object.hasOwn(power, id) && !automations.some((a) => a.printer === id)) return;
    const without = (map) => Object.fromEntries(Object.entries(map).filter(([key]) => key !== id));
    this.save({ power: without(power), automations: automations.filter((a) => a.printer !== id), scheduled: without(scheduled), states: without(states) });
  }

  // ---- What the dashboard shows --------------------------------------------------

  // What Home Assistant last said about the plug: 'on', 'off' or null.
  reported(id) {
    return (Object.hasOwn(this.data.states, id) && this.data.states[id]) || null;
  }

  // A printer that stopped answering may well still be printing, unless its plug is off.
  active(state) {
    if (state.online) return ACTIVE.includes(state.status);
    return this.reported(state.id) !== 'off' && !!this.opts.openFile(state.id);
  }

  // Without a report, a printer that answers (or was printing) must be on.
  on(state) {
    const said = this.reported(state.id);
    return said ? said === 'on' : state.online || this.active(state);
  }

  // The printer's state with its buttons, for printers that have any.
  decorate(state) {
    const automations = this.data.automations.filter((a) => a.printer === state.id).map(({ id, name }) => ({ id, name }));
    const power = Object.hasOwn(this.data.power, state.id)
      ? { on: this.on(state), active: this.active(state), scheduled: Object.hasOwn(this.data.scheduled, state.id), error: this.errors.get(state.id) || null }
      : null;
    return power || automations.length ? { ...state, power, automations } : state;
  }

  // ---- The plug's state ------------------------------------------------------------

  report(id, value) {
    const said = parseState(value);
    if (!said) throw fail('Send the state as on or off');
    if (this.reported(id) === said) return;
    this.save({ ...this.data, states: { ...this.data.states, [id]: said } });
    // Already off, so there's nothing left to turn off later.
    if (said === 'off' && Object.hasOwn(this.data.scheduled, id)) this.unschedule(id);
    else this.opts.changed(id);
  }

  // A call to the hub's own webhook; the token is all that identifies it.
  hook(token, body) {
    const given = Buffer.from(String(token));
    const found = Object.entries(this.data.power).find(([, { state }]) => {
      const known = state?.via === 'webhook' ? Buffer.from(state.token) : null;
      return known && known.length === given.length && crypto.timingSafeEqual(known, given);
    });
    if (!found) throw fail('Not found', 404);
    this.report(found[0], body);
  }

  topics() {
    return [...new Set(Object.values(this.data.power).flatMap(({ state }) => (state?.via === 'mqtt' ? [state.topic] : [])))];
  }

  message(topic, text) {
    for (const [id, { state }] of Object.entries(this.data.power)) {
      if (state?.via !== 'mqtt' || state.topic !== topic) continue;
      try { this.report(id, text); } catch (err) { this.opts.log.warn(`Home Assistant: ignored the power state of ${id}: ${err.message}`); }
    }
  }

  // ---- Buttons -------------------------------------------------------------------

  async send({ via, target }, payload, body) {
    if (via === 'mqtt') return this.opts.publish(target, payload);
    let res;
    try {
      // Redirects aren't followed: the address is a secret meant for one server.
      res = await fetch(target, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(this.opts.timeoutMs),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      await res.body?.cancel();
    } catch {
      throw fail('Home Assistant did not answer the webhook', 502);
    }
    if (!res.ok) throw fail('Home Assistant refused the webhook', 502);
    return undefined;
  }

  plug(id) {
    if (!Object.hasOwn(this.data.power, id)) throw fail('Power control is not set up for this printer', 404);
    return this.data.power[id];
  }

  async switch(id, on, by) {
    const state = this.opts.printer(id);
    await this.send(this.plug(id), on ? 'ON' : 'OFF', { action: on ? 'power_on' : 'power_off', printer: id, name: state?.name || id });
    this.opts.log.log(`Home Assistant: asked to turn ${on ? 'on' : 'off'} ${state?.name || id} (${by})`);
    this.unschedule(id);
  }

  // Turning off a printer that is printing needs `confirm`, so that a page that
  // still shows it as idle can't end a print.
  async off(id, { confirm = false, by = 'hub' } = {}) {
    this.plug(id);
    if (this.active(this.opts.printer(id)) && confirm !== true)
      throw fail('The printer is printing. Confirm to turn it off anyway', 409);
    await this.switch(id, false, by);
  }

  async automation(printer, id, by) {
    const found = this.data.automations.find((a) => a.id === id && a.printer === printer);
    if (!found) throw fail('Automation not found', 404);
    const name = this.opts.printer(printer)?.name || printer;
    await this.send(found, 'PRESS', { action: 'automation', automation: found.name, printer, name });
    this.opts.log.log(`Home Assistant: ran "${found.name}" for ${name} (${by})`);
  }

  // ---- After the print -------------------------------------------------------------

  schedule(id, user) {
    this.plug(id);
    const state = this.opts.printer(id);
    if (!state?.online) throw fail('Printer is offline');
    this.errors.delete(id);
    this.waiting.delete(id);
    const file = this.active(state) ? state.job?.file || null : null;
    this.save({ ...this.data, scheduled: { ...this.data.scheduled, [id]: { user, file, started: !this.active(state) } } });
    this.opts.changed(id);
  }

  unschedule(id, error = null) {
    this.waiting.delete(id);
    if (error) this.errors.set(id, error);
    else this.errors.delete(id);
    if (Object.hasOwn(this.data.scheduled, id)) {
      const { [id]: _gone, ...scheduled } = this.data.scheduled;
      this.save({ ...this.data, scheduled });
    }
    this.opts.changed(id);
  }

  // Every printer update comes through here.
  observe(state, now = Date.now()) {
    const { id } = state;
    if (!Object.hasOwn(this.data.scheduled, id) || !state.online) return;
    const plan = this.data.scheduled[id];
    if (ACTIVE.includes(state.status)) {
      const ended = this.waiting.get(id);
      this.waiting.delete(id);
      const file = state.job?.file || null;
      // Someone started another print: it wasn't what they asked to wait for.
      if (plan.started || (ended && now - ended.since >= this.opts.settleMs) || (plan.file && file && file !== plan.file)) return this.unschedule(id);
      if (!plan.file && file) this.save({ ...this.data, scheduled: { ...this.data.scheduled, [id]: { ...plan, file } } });
      return;
    }
    if (!FINISHED.includes(state.status)) return void this.waiting.delete(id);
    let wait = this.waiting.get(id);
    if (!wait) this.waiting.set(id, (wait = { since: now, tries: 0, next: 0, busy: false }));
    // Printers can report idle for a moment between two stages of a print.
    if (wait.busy || now - wait.since < this.opts.settleMs || now < wait.next) return;
    if ((state.temps?.nozzle?.cur ?? 0) > COOL) return;
    if (!this.opts.mayPowerOff(plan.user, id)) return this.unschedule(id, 'The scheduled power-off was dropped: whoever asked for it no longer has permission');
    wait.busy = true;
    this.pending = this.off(id, { by: 'after the print' }).catch((err) => {
      wait.busy = false;
      wait.tries++;
      wait.next = now + this.opts.retryMs;
      this.opts.log.warn(`Home Assistant: turning off ${state.name || id} after the print failed: ${err.message}`);
      if (wait.tries >= this.opts.retries && this.waiting.get(id) === wait) this.unschedule(id, err.message);
    });
  }
}

module.exports = { HomeActions };
