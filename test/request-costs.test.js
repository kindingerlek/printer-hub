// The cost forecast made at approval, what stays frozen, and the final cost built from it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { PrintRequests } = require('../lib/print-requests');
const { RequestCosts, composeFinal, suggestRoll, POLICY } = require('../lib/request-costs');
const { rollPrice, buildForecast } = require('../lib/cost-forecast');
const { startHub } = require('./start-hub');

const admin = { id: 'admin', role: 'admin' }, operator = { id: 'op', role: 'operator' };
const ana = { id: 'ana', role: 'member' }, bia = { id: 'bia', role: 'member' };
const gcode = (grams = '10', types = 'PLA', colors = '#FF0000') =>
  Buffer.from(`; filament_type = ${types}\n; filament_colour = ${colors}\n; filament used [g] = ${grams}\n; estimated printing time = 1h\nG1 X1\n`);
const spool = (id, more = {}, filament = {}) => ({
  id, price: 90, initial_weight: 1000, remaining_weight: 800, ...more,
  filament: { name: `Roll ${id}`, material: 'PLA', color_hex: 'FF0000', price: 100, weight: 1000, ...filament },
});

async function local(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-costs-'));
  const t = { dir, store: new ExpenseStore(dir) };
  t.spoolman = { url: 'http://spoolman', spools: [spool(1)], money: 'BRL', list: async () => structuredClone(t.spoolman.spools), currency: async () => t.spoolman.money };
  t.open = () => {
    t.db = t.store.db;
    t.requests = new PrintRequests(t.db);
    t.costs = new RequestCosts(t.db, t.requests, t.spoolman);
  };
  t.open();
  t.ask = (file = gcode(), owner = ana) => t.requests.create(owner, { title: 'Part', fileName: 'part.gcode', file });
  t.approve = async (item, cost, more = {}) => {
    const body = { decision: 'approved', reason: '', version: item.version, enqueue: true, cost, ...more };
    const save = await t.costs.prepare(item.id, body, t.loaded || []);
    return t.requests.decide(item.id, admin, body, save);
  };
  try { await run(t); } finally { t.store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}
const pick = (roll = 'spoolman:1', index = 0, manualPrice = null) => ({ index, roll, manualPrice });

test('the approved forecast is frozen whatever happens to the roll later', () =>
  local(async (t) => {
    const item = t.ask();
    const options = await t.costs.options(item, []);
    assert.deepEqual([options.suggested, options.colors[0].grams], [{ 0: 'spoolman:1' }, 10]);
    assert.equal((await t.approve(item, { colors: [pick()], expectedCents: 90 })).queued, true);
    const before = t.costs.approved(item.id, 1);
    const [line] = before.lines;
    assert.deepEqual([before.status, before.totalCents, before.approvedBy, before.fileSha256, before.energy], ['complete', 90, 'admin', item.fileSha256, null]);
    assert.deepEqual([line.roll.spoolmanId, line.price, line.netGrams, line.source, line.evidence.currency], [1, '90', '1000', 'spool', 'BRL']);
    t.spoolman.spools = [spool(1, { price: 500 })];
    t.spoolman.money = 'USD';
    assert.deepEqual(t.costs.approved(item.id, 1), before);
    assert.throws(() => t.db.exec('UPDATE request_forecasts SET total_cents = 1'), /does not change/);
    assert.equal(composeFinal({ approved: before, consumption: [{ spoolmanId: 1, colorIndex: 0, grams: 20 }] }).totalCents, 180);
  }));

test('a price that changed since the page was read is not approved unseen', () =>
  local(async (t) => {
    const item = t.ask();
    t.spoolman.spools = [spool(1, { price: 120 })];
    await assert.rejects(t.approve(item, { colors: [pick()], expectedCents: 90 }), { status: 409 });
    t.spoolman.spools = [];
    await assert.rejects(t.approve(item, { colors: [pick()], expectedCents: 90 }), { status: 409 });
    assert.equal(t.requests.get(item.id).status, 'pending');
  }));

test('price per gram: the roll, then the catalog, zero kept and nothing invented', () => {
  const of = (more, filament, currency = 'BRL') => {
    const { price, netGrams, source, missing } = rollPrice(spool(1, more, filament), currency);
    return [price, netGrams, source, missing];
  };
  assert.deepEqual(of({ price: 90, initial_weight: 750 }), ['90', '750', 'spool', null]);
  assert.deepEqual(of({ price: null }), ['100', '1000', 'catalog', null]);
  assert.deepEqual(of({ initial_weight: 0 }), ['100', '1000', 'catalog', null]);
  assert.deepEqual(of({ price: 0 }), ['0', '1000', 'spool', null]);
  assert.deepEqual(of({ price: 0, initial_weight: null }), ['0', null, 'spool', null]);
  assert.deepEqual(of({ price: null }, { price: 0 }), ['0', '1000', 'catalog', null]);
  assert.deepEqual(of({ price: null }, { price: null }), [null, null, null, 'no-price']);
  assert.deepEqual(of({ price: 90, initial_weight: null }, { weight: null }), [null, null, null, 'no-price']);
  assert.deepEqual(of({ price: -1 }, { price: NaN }), [null, null, null, 'no-price']);
  assert.deepEqual(of({}, {}, 'EUR'), [null, null, null, 'currency']);
  assert.deepEqual(of({}, {}, null), [null, null, null, 'currency']);
});

test('without a usable price: a price in BRL, or an explicit pending approval', () =>
  local(async (t) => {
    t.spoolman.money = 'EUR';
    const cases = [
      [{ colors: [pick()] }, /Enter the missing price/],
      [undefined, /Review the cost forecast/],
      [{ colors: [pick('spoolman:1', 0, '-1')] }, /valid price/],
      [{ colors: [pick('spoolman:1', 3)] }, /Invalid cost forecast/],
    ];
    const item = t.ask();
    for (const [cost, message] of cases) await assert.rejects(t.approve(item, cost), message);
    assert.equal(t.requests.get(item.id).status, 'pending');
    await t.approve(item, { colors: [pick('spoolman:1', 0, '85.5')], expectedCents: 86 });
    const manual = t.costs.approved(item.id, 1);
    assert.deepEqual([manual.lines[0].source, manual.lines[0].price, manual.lines[0].netGrams, manual.lines[0].evidence.currency, manual.totalCents], ['manual', '85.5', '1000', 'EUR', 86]);

    const later = t.ask();
    await t.approve(later, { pending: true, colors: [pick()] });
    const pending = t.costs.approved(later.id, 1);
    assert.deepEqual([pending.status, pending.totalCents, pending.lines[0].missing, pending.lines[0].roll.spoolmanId], ['pending', null, 'currency', 1]);
    const final = composeFinal({ approved: pending, consumption: [{ spoolmanId: 1, colorIndex: 0, grams: 10 }] });
    assert.deepEqual([final.status, final.totalCents, final.reasons[0].code], ['pending', null, 'missing-price']);

    // Spoolman down: only what's loaded can be picked, without a price.
    t.spoolman.list = async () => { throw new Error('down'); };
    t.loaded = [{ id: 'r', spoolmanId: 1, material: 'PLA', color: [255, 0, 0], printerName: 'X', remainingGrams: 5 }];
    const options = await t.costs.options(t.ask(), t.loaded);
    assert.deepEqual([options.unavailable, options.rolls.length, options.rolls[0].pricing.missing], [true, 1, 'unavailable']);
  }));

test('colors on several rolls, on the same roll, and with unknown weights', () =>
  local(async (t) => {
    t.spoolman.spools = [spool(1), spool(2, { price: 50 }, { color_hex: '00FF00' }), spool(3, { price: null }, { price: null })];
    const file = gcode('3.33;0;4.44', 'PLA;PETG;PLA', '#FF0000;#0000FF;#00FF10');
    const several = t.ask(file);
    assert.deepEqual((await t.costs.options(several, [])).suggested, { 0: 'spoolman:1', 2: 'spoolman:2' });
    await t.approve(several, { colors: [pick('spoolman:1', 0), pick('spoolman:2', 2)], expectedCents: 52 }); // 29.97 + 22.2
    assert.deepEqual(t.costs.approved(several.id, 1).lines.map((l) => [l.colorIndex, l.roll.spoolmanId, l.cents]), [[0, 1, 30], [2, 2, 22]]);

    const same = t.ask(file);
    const manual = (a, b) => [pick('spoolman:3', 0, a), pick('spoolman:3', 2, b)];
    await assert.rejects(t.approve(same, { colors: manual('80', '90') }), /same price/);
    await t.approve(same, { colors: manual('100', '100'), expectedCents: 78 }); // 7.77 g
    const approved = t.costs.approved(same.id, 1);
    // Usage by roll only, as the stock debits have it.
    const final = composeFinal({ approved, consumption: [{ spoolmanId: 3, grams: 7.77 }] });
    assert.deepEqual([final.status, final.totalCents, final.differenceCents, final.reasons], ['complete', 78, 0, []]);

    const unknown = t.ask(gcode('7', 'PLA;PLA', '#FF0000;#00FF00'));
    await assert.rejects(t.approve(unknown, { colors: [pick('spoolman:1', 0), pick('spoolman:1', 1)] }), /missing price/);
    await t.approve(unknown, { pending: true });
    assert.equal(t.costs.approved(unknown.id, 1).status, 'pending');
  }));

test('suggestions need the material and a similar color', () => {
  const roll = (key, material, color, more = {}) => ({ key, material, color, remaining: 500, loaded: [], ...more });
  const red = { material: 'PLA', color: '#FF0000', grams: 100 };
  const key = (color, rolls) => suggestRoll(color, rolls)?.key ?? null;
  assert.equal(key(red, [roll('petg', 'PETG', 'FF0000'), roll('blue', 'PLA', '0000FF')]), null);
  assert.equal(key(red, [roll('low', 'PLA', 'FF0000', { remaining: 5 }), roll('ok', 'PLA+', 'F01010')]), 'ok');
  assert.equal(key(red, [roll('shelf', 'PLA', 'FF0000'), roll('loaded', 'PLA', 'FF0000', { loaded: ['X'] })]), 'loaded');
  const plain = { material: 'PLA', color: null, grams: 1 };
  assert.equal(key(plain, [roll('a', 'PLA', null), roll('b', 'PLA', null)]), null);
  assert.equal(key(plain, [roll('a', 'PLA', null), roll('b', 'PLA', null, { loaded: ['X'] })]), 'b');
});

test('cents are rounded once, on the total, and lines always add up to it', () => {
  const line = (index, grams, price, net = 1000) => ({ color: { index, material: 'PLA', color: null, grams }, roll: { spoolmanId: index + 1, pricing: { price, netGrams: String(net), source: 'spool', missing: null } } });
  const make = (rows, energy) => buildForecast({ colors: rows.map((r) => r.color), choices: Object.fromEntries(rows.map((r) => [r.color.index, r])), energy });
  // Three times 0.4 cents: rounding each would give 0.
  const small = make([0, 1, 2].map((i) => line(i, 0.04, '100')));
  assert.deepEqual([small.totalCents, small.lines.map((l) => l.cents)], [1, [1, 0, 0]]);
  assert.equal(make([line(0, 1.005, '1000')]).totalCents, 101); // 100.5, which floats make 100.49…
  const thirds = make([0, 1, 2].map((i) => line(i, 1, '1', 3)), { kwh: '0.1', tariff: '0.2', source: 'manual' });
  assert.deepEqual([thirds.totalCents, thirds.lines.map((l) => l.cents), thirds.energy.cents], [102, [34, 33, 33], 2]);
  assert.equal(make([line(0, 0.1 + 0.2, '0')]).totalCents, 0);
});

test('energy is optional, uses the default tariff and keeps the one approved', () =>
  local(async (t) => {
    assert.throws(() => t.costs.configure(operator, { energyTariff: '1' }), { status: 403 });
    for (const input of [{ energyTariff: 'x' }, {}]) assert.throws(() => t.costs.configure(admin, input), /valid energy tariff/);
    const item = t.ask();
    await assert.rejects(t.approve(item, { colors: [pick()], energy: { kwh: '0.5' } }), /Enter the energy tariff/);
    assert.deepEqual(t.costs.configure(admin, { energyTariff: '0.95' }), { energyTariff: '0.95' });
    await t.approve(item, { colors: [pick()], energy: { kwh: '0.5' }, expectedCents: 138 }); // 90 + 47.5
    t.costs.configure(admin, { energyTariff: null });
    const approved = t.costs.approved(item.id, 1);
    assert.deepEqual(approved.energy, { kwh: '0.5', tariff: '0.95', source: 'default', cents: 48 });
    const consumption = [{ spoolmanId: 1, colorIndex: 0, grams: 10 }];
    assert.equal(composeFinal({ approved, consumption }).lines[1].source, 'forecast');
    const measured = composeFinal({ approved, consumption, energyKwh: 1 });
    assert.deepEqual([measured.totalCents, measured.differenceCents, measured.reasons.map((r) => [r.code, r.cents])], [185, 47, [['energy', 47]]]);
    const without = composeFinal({ approved: { ...approved, energy: null }, consumption, energyKwh: 1 });
    assert.deepEqual([without.status, without.totalCents, without.reasons[0].code], ['pending', null, 'missing-tariff']);
  }));

test('the final cost explains differences and leaves other rolls to a person', () => {
  const roll = (id, price) => ({ spoolmanId: id, rollId: `r${id}`, pricing: { price, netGrams: '1000', source: 'spool', missing: null } });
  const approved = buildForecast({ colors: [{ index: 0, material: 'PLA', grams: 10 }, { index: 1, material: 'PLA', grams: 5 }], choices: { 0: { roll: roll(1, '100') }, 1: { roll: roll(2, '200') } } });
  const use = (spoolmanId, colorIndex, grams) => ({ spoolmanId, colorIndex, grams });
  const same = composeFinal({ approved, consumption: [use(1, 0, 10), use(2, 1, 5)] });
  assert.deepEqual([same.status, same.totalCents, same.forecastCents, same.reasons], ['complete', 200, 200, []]);
  const more = composeFinal({ approved, consumption: [use(1, 0, 12.5), use(2, 1, 4)] });
  assert.deepEqual([more.totalCents, more.differenceCents], [205, 5]);
  assert.deepEqual(more.reasons, [
    { code: 'more-grams', colors: [0], approvedGrams: '10', grams: '12.5', cents: 25 },
    { code: 'fewer-grams', colors: [1], approvedGrams: '5', grams: '4', cents: -20 },
  ]);
  // A roll changed halfway: the part on the other one has no approved price.
  const other = composeFinal({ approved, consumption: [use(1, 0, 6), use(9, 0, 4), use(2, 1, 5)] });
  assert.deepEqual([other.status, other.totalCents, other.knownCents, other.lines[1].missing, other.lines[1].cents], ['needs-decision', null, 160, 'other-roll', null]);
  assert.deepEqual(other.reasons.map((r) => r.code), ['other-roll']);
  // Swapped colors are not what was approved either.
  assert.equal(composeFinal({ approved, consumption: [use(2, 0, 10), use(1, 1, 5)] }).status, 'needs-decision');
  assert.equal(composeFinal({ approved, consumption: [{ rollId: 'r1', colorIndex: 0, grams: 10 }, use(2, 1, 5)] }).status, 'complete');
  assert.equal(composeFinal({ approved, consumption: [use(1, 0, 10), use(2, 1, null)] }).status, 'pending');
  assert.equal(composeFinal({ approved, consumption: [] }).totalCents, null);
  assert.deepEqual(composeFinal({ approved, consumption: [use(1, 0, 10)] }).reasons.map((r) => [r.code, r.cents]), [['not-used', -100]]);
  // Not decided by the partners yet, so nothing is charged by itself.
  assert.deepEqual(POLICY, { failed: 'decide', cancelled: 'decide', maintenanceFund: null });
  for (const outcome of ['failed', 'cancelled', 'unknown'])
    assert.deepEqual([composeFinal({ approved, consumption: [use(1, 0, 1), use(2, 1, 1)], outcome })].map((f) => [f.status, f.totalCents, f.reasons[0].code]), [['needs-decision', null, 'not-completed']]);
  const old = composeFinal({ approved: null, consumption: [use(1, 0, 10)] });
  assert.deepEqual([old.status, old.totalCents, old.reasons.map((r) => r.code)], ['pending', null, ['no-forecast']]);
});

test('a new version drops the forecast with the approval, and a change midway saves nothing', () =>
  local(async (t) => {
    const item = t.ask();
    await t.approve(item, { colors: [pick()], expectedCents: 90 });
    const next = t.requests.replace(item.id, ana, { fileName: 'part.gcode', file: gcode('20'), version: 1, message: 'Bigger' });
    assert.deepEqual([next.status, t.costs.approved(item.id, next.version)], ['pending', null]);
    // Replaced again between reading the prices and approving.
    const body = { decision: 'approved', reason: '', version: 2, enqueue: true, cost: { colors: [pick()], expectedCents: 180 } };
    const save = await t.costs.prepare(item.id, body, []);
    t.requests.replace(item.id, ana, { fileName: 'part.gcode', file: gcode('30'), version: 2, message: 'Again' });
    assert.throws(() => t.requests.decide(item.id, admin, body, save), { status: 409 });
    await t.approve(t.requests.get(item.id), { colors: [pick()], expectedCents: 270 });
    assert.deepEqual([1, 2, 3].map((version) => t.costs.approved(item.id, version)?.totalCents), [90, undefined, 270]);
    // If the forecast can't be saved, the approval isn't either.
    const last = t.ask();
    assert.throws(() => t.requests.decide(last.id, admin, { ...body, version: 1 }, () => { throw new Error('disk'); }), /disk/);
    assert.deepEqual([t.requests.get(last.id).status, t.requests.get(last.id).queued], ['pending', false]);
  }));

test('files that are not print-ready are approved as before', () =>
  local(async (t) => {
    const { id } = t.requests.create(ana, { title: 'Model', fileName: 'part.stl', file: Buffer.from('solid') });
    await t.approve(t.requests.get(id), undefined, { enqueue: false });
    assert.deepEqual([t.requests.get(id).status, t.costs.approved(id, 1)], ['approved', null]);
  }));

test('a database at version 24 keeps its approvals, without a forecast', () =>
  local(async (t) => {
    const { id } = t.ask();
    t.requests.decide(id, admin, { decision: 'approved', reason: '', version: 1, enqueue: true });
    t.db.exec('DROP TABLE request_forecasts; DROP TABLE cost_settings; PRAGMA user_version = 24;');
    for (let i = 0; i < 2; i++) {
      t.store.db.close();
      t.store = new ExpenseStore(t.dir);
      t.open();
      assert.equal(t.db.prepare('PRAGMA user_version').get().user_version, 27);
      assert.deepEqual([t.requests.get(id).status, t.requests.get(id).queued, t.costs.approved(id, 1)], ['approved', true, null]);
      assert.deepEqual(t.costs.settings(), { energyTariff: null });
    }
  }));

test('who sees a forecast', () =>
  local(async (t) => {
    const item = t.ask();
    const noCosts = { ...ana, permissions: { claims: { 'requests:view': 'own' }, printers: 'all' } };
    assert.deepEqual([ana, bia, operator, admin, noCosts].map((user) => t.costs.visible(user, item)), [true, false, false, true, false]);
  }));

test('approving through the hub: options, permissions and what each person gets back', async () => {
  const spools = [spool(1), spool(2, {}, { material: 'PETG' })];
  const fake = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const body = pathname.endsWith('/setting/currency') ? { value: '"BRL"' } : pathname.endsWith('/spool') ? spools : [];
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const hub = await startHub({ env: { SPOOLMAN_URL: `http://127.0.0.1:${fake.address().port}` } });
  try {
    const as = {};
    for (const [username, role] of [['oper', 'operator'], ['ana', 'member'], ['bia', 'member']]) {
      await hub.call('/api/users', { cookie: hub.admin, body: { username, password: 'some-password-1', role } });
      const { cookie } = await hub.call('/api/auth/login', { body: { username, password: 'some-password-1' } });
      as[username] = (p, options = {}) => hub.call(p, { cookie, ...options });
    }
    const { data } = await as.ana('/api/print-requests', { body: { title: 'Part', notes: '', fileName: 'part.gcode', fileBase64: gcode().toString('base64') } });
    const url = `/api/print-requests/${data.id}`;
    assert.equal((await as.ana(`${url}/cost-options`)).status, 403);
    assert.equal((await as.bia(`${url}/cost-options`)).status, 404);
    const options = (await as.oper(`${url}/cost-options`)).data;
    assert.deepEqual([options.suggested, options.rolls.length, options.rolls[0].pricing.price], [{ 0: 'spoolman:1' }, 2, '90']);
    const body = { decision: 'approved', reason: '', version: 1, enqueue: true };
    assert.equal((await as.oper(`${url}/decision`, { body })).status, 400);
    const cost = { colors: [pick()], expectedCents: 90 };
    assert.equal((await as.ana(`${url}/decision`, { body: { ...body, cost } })).status, 403);
    const done = await as.oper(`${url}/decision`, { body: { ...body, cost } });
    assert.deepEqual([done.status, done.data.queued], [200, true]);
    assert.doesNotMatch(JSON.stringify([done.data, (await as.oper('/api/print-requests')).data]), /cents|price/i);
    assert.equal((await as.ana(`${url}/cost`)).data.forecast.totalCents, 90);
    assert.equal((await hub.call(`${url}/cost`, { cookie: hub.admin })).data.forecast.totalCents, 90);
    assert.deepEqual([(await as.oper(`${url}/cost`)).status, (await as.bia(`${url}/cost`)).status], [403, 404]);
    assert.equal((await as.oper(`${url}/cost-options`)).status, 409);
    const tariff = (user, options) => user('/api/cost-settings', options);
    assert.deepEqual([(await tariff(as.oper)).status, (await tariff(as.ana, { method: 'PATCH', body: { energyTariff: '1' } })).status], [403, 403]);
    assert.deepEqual((await hub.call('/api/cost-settings', { cookie: hub.admin, method: 'PATCH', body: { energyTariff: '0.9' } })).data, { energyTariff: '0.9' });
  } finally { await hub.stop(); fake.close(); }
});

test('every message about costs is translated', () => {
  const pt = require('../locales/pt-BR.json'), en = require('../locales/en.json');
  const source = fs.readFileSync(path.join(__dirname, '../lib/request-costs.js'), 'utf8');
  const texts = [...source.matchAll(/(?:fail\(|MAX\.\w+, |CHANGED = )'([^']+)'/g)].map((m) => m[1]).filter((text) => !/pending at this version/.test(text));
  for (const file of ['ApprovalDialog.tsx', 'RequestForecast.tsx', 'costText.ts'])
    for (const [, text] of fs.readFileSync(path.join(__dirname, '../frontend/requests', file), 'utf8').matchAll(/(?:t\(|[?:] )\s*'([A-Z{][^']+)'/g)) if (text !== 'BRL') texts.push(text);
  assert.ok(texts.length >= 30, String(texts.length));
  for (const text of texts) assert.ok(pt[text] && en[text], text);
});
