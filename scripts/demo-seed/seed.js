// Fills an empty demo with fictional people, filament, files, prints and costs.
// Runs inside the temporary hub that reset.sh starts, through the hub's own API,
// so every record is one the app could have made. Only for the demo.
const crypto = require('node:crypto');
const { parseToolpath, render, png } = require('/app/slicer/thumbnail');
const { buildForecast } = require('/app/lib/cost-forecast');
const { PRESETS } = require('/app/lib/permissions');
const HUB = 'http://127.0.0.1:3000', SM = 'http://spoolman:8000/api/v1';
const PASS = process.env.SEED_PASSWORD, CODE = process.env.SETUP_CODE;
const START = Date.now(), DAY = 864e5;
const uid = () => crypto.randomUUID();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (ago) => new Date(START - ago * DAY).toISOString().slice(0, 10);
const clock = async (t) => Number(await (await fetch(`http://127.0.0.1:3999/?t=${t || ''}`)).text());
const go = (ago, h, m = 0) => clock(Date.parse(day(ago) + 'T00:00:00Z') + (h * 60 + m) * 6e4);

async function sm(path, body, method = 'POST') {
  const r = await fetch(SM + path, body !== undefined ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!r.ok) throw new Error(`spoolman ${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
const sessions = {}, ids = {};
async function raw(who, method, path, body, type) {
  const now = await clock();
  if (who && !(sessions[who]?.at > now - 20 * DAY)) {
    const r = await fetch(HUB + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Demo' }, body: JSON.stringify({ username: who, password: PASS }) });
    if (!r.ok) throw new Error('login ' + who + ' ' + (await r.text()));
    sessions[who] = { at: now, cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  }
  const buf = Buffer.isBuffer(body);
  return fetch(HUB + path, { method, headers: { ...(who ? { Cookie: sessions[who].cookie } : {}), ...(body !== undefined ? { 'Content-Type': buf ? type || 'application/octet-stream' : 'application/json' } : {}) },
    body: body === undefined ? undefined : buf ? body : JSON.stringify(body) });
}
async function api(who, method, path, body, type) {
  const r = await raw(who, method, path, body, type), text = await r.text();
  if (!r.ok) throw new Error(`${who} ${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const get = (who, path) => api(who, 'GET', path), post = (who, path, body) => api(who, 'POST', path, body);

// ---- Shapes: the same outline makes the G-code, its picture and the STL ----------
const SHAPES = {
  vase: (t, a) => 20 + 8 * Math.sin(t * 4.7) + 2.5 * Math.cos(6 * (a + t * 1.5)),
  gear: (t, a) => 20 + (Math.cos(12 * a) > 0 ? 3.5 : 0),
  box: (t, a) => 20 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))),
  hex: (t, a) => 20 / Math.cos(((a + Math.PI / 6) % (Math.PI / 3)) - Math.PI / 6),
  cone: (t, a) => 24 - 15 * t + Math.cos(3 * a),
  star: (t, a) => 15 + 7 * Math.cos(5 * (a + t * 0.6)),
};
const H = { vase: 60, gear: 12, box: 28, hex: 35, cone: 45, star: 30 };
function gcode({ shape, grams, min, material = 'PLA', color = '#E0883A', printer = 'ad5m', weights }) {
  const kobra = printer === 'kobrax', layers = Math.round(H[shape] / 0.6), n = 72;
  const body = ['M83', 'G90', 'M104 S215', 'M140 S60', 'T0'];
  for (let l = 1; l <= layers; l++) {
    const z = (l * 0.6).toFixed(2), at = (i, inset) => { const a = (i / n) * 2 * Math.PI, r = SHAPES[shape](l / layers, a) - inset; return `X${(110 + r * Math.cos(a)).toFixed(3)} Y${(110 + r * Math.sin(a)).toFixed(3)}`; };
    body.push(';LAYER_CHANGE', `;Z:${z}`, ';HEIGHT:0.6', `G1 Z${z} F600`);
    if (weights && l === Math.round(layers / 2)) body.push('T1');
    for (let ring = 0; ring < (l <= 2 || l === layers ? 14 : 2); ring++) {
      body.push(ring ? ';TYPE:Inner wall' : ';TYPE:Outer wall', ';WIDTH:0.8', `G1 ${at(0, ring * 0.9)} F9000`);
      for (let i = 1; i <= n; i++) body.push(`G1 ${at(i, ring * 0.9)} E.09${i === 1 ? ' F2400' : ''}`);
    }
  }
  const two = !!weights;
  const meta = [`; estimated printing time (normal mode) = ${min >= 60 ? Math.floor(min / 60) + 'h ' : ''}${min % 60}m 0s`, `; total filament used [g] = ${grams}`, `; filament used [g] = ${two ? weights.join(', ') : grams}`,
    `; filament_type = ${two ? 'PLA;PLA' : material}`, `; filament_colour = ${two ? '#EF60A3;#F1F0ED' : color}`, `; filament_settings_id = "Aurora ${material}"`,
    `; printer_model = ${kobra ? 'Anycubic Kobra X' : 'Flashforge Adventurer 5M'}`, '; first_layer_bed_temperature = 60', '; curr_bed_type = Textured PEI Plate', `; total layer number: ${layers}`];
  const text = [...meta, ...body].join('\n');
  const pic = png(300, 300, render(parseToolpath(text), 300, 300)), b64 = pic.toString('base64');
  const thumb = [`; thumbnail begin 300x300 ${b64.length}`, ...b64.match(/.{1,78}/g).map((s) => '; ' + s), '; thumbnail end'];
  return { data: Buffer.from(['; generated by OrcaSlicer 2.3.1 on 2026-11-01', ...thumb, text].join('\n')), pic };
}
function stl(shape, scale = 1) {
  const n = 72, m = 40, tri = [], p = (i, j) => { const a = ((i % n) / n) * 2 * Math.PI, t = j / m, r = SHAPES[shape](t, a) * scale; return [r * Math.cos(a), r * Math.sin(a), t * H[shape] * scale]; };
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) tri.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]);
  for (let i = 0; i < n; i++) tri.push([[0, 0, 0], p(i + 1, 0), p(i, 0)], [[0, 0, H[shape] * scale], p(i, m), p(i + 1, m)]);
  const b = Buffer.alloc(84 + tri.length * 50); b.write('demo'); b.writeUInt32LE(tri.length, 80);
  tri.forEach((t, k) => t.flat().forEach((v, i) => b.writeFloatLE(v, 84 + k * 50 + 12 + i * 4)));
  return b;
}

// ---- Prints -----------------------------------------------------------------------
const printer = async (id) => (await get('admin', '/api/printers')).find((p) => p.id === id);
async function begin(who, id, query, body, slots) {
  const opts = await get(who, `/api/printers/${id}/print-options?${query}`), mapping = {}, confirmedRolls = {};
  opts.colors.forEach((c, i) => { const s = slots[i] ?? slots[0]; mapping[c.index] = s; confirmedRolls[c.index] = opts.slots.find((x) => x.index === s).roll.id; });
  await post(who, `/api/printers/${id}/print`, { ...body, mapping, confirmedRolls, autoLevel: true });
}
async function finish(who, id, file, stopAt) {
  for (let i = 0; i < 1500; i++) {
    const p = await printer(id);
    if (stopAt && p.status === 'printing' && p.job.progress >= stopAt) { await post(who, `/api/printers/${id}/cancel`, {}); break; }
    if (p.status === 'completed') { await sleep(150); await post(who, `/api/printers/${id}/clear`, {}); break; }
    if (i === 1499) throw new Error('print never ended ' + file);
    await sleep(60);
  }
  await sleep(1200); // stock debit, stop measurement
  const job = (await get('admin', '/api/jobs')).find((j) => j.file === file);
  console.log(`  ${file}: ${job.outcome} ${job.grams ?? '?'} g`);
  return job;
}
async function request(who, { title, notes = '', file, ...g }) {
  const { data } = gcode(g);
  return post(who, '/api/print-requests', { title, notes, fileName: file, fileBase64: data.toString('base64') });
}
async function approve(who, r, { id, slots = [0], kwh = '0.18', enqueue = true, reason = '' }) {
  const o = await get(who, `/api/print-requests/${r.id}/cost-options`), rolls = (await get('admin', '/api/spools')).filter((s) => s.printerId === id);
  const choices = {}, colors = o.colors.map((c, i) => { const roll = o.rolls.find((x) => x.spoolmanId === rolls.find((s) => s.slot === (slots[i] ?? slots[0])).spoolmanId); choices[c.index] = { roll, manualPrice: null }; return { index: c.index, roll: roll.key, manualPrice: null }; });
  const f = buildForecast({ colors: o.colors, choices, energy: { kwh, tariff: o.energyTariff, source: 'default' } });
  return post(who, `/api/print-requests/${r.id}/decision`, { decision: 'approved', reason, version: r.version, enqueue, cost: { colors, energy: { kwh, tariff: null }, expectedCents: f.totalCents, pending: false } });
}
async function printRequest(who, r, id, slots = [0], stopAt) {
  const v = { id: r.id, version: r.version };
  await post(who, `/api/printers/${id}/request-file`, v);
  await begin(who, id, `request=${r.id}&version=${r.version}`, { request: v }, slots);
  return finish(who, id, r.fileName, stopAt);
}
async function close(job, { charge = true, creditor = 'admin', reason = '' } = {}) {
  const p = await get('admin', `/api/closings/${job.id}`);
  if (p.blocks.length) { console.log('  !! not closable', job.file, p.blocks); return; }
  await post('admin', `/api/closings/${job.id}`, { charge, revision: p.revision, ...(charge ? { otherCents: p.otherCents, creditor: p.otherCents ? ids[creditor] : null } : {}), reason });
}
async function upload(who, name, data, folder, extra) {
  const it = await api(who, 'POST', `/api/library?name=${encodeURIComponent(name)}${folder ? '&folder=' + encodeURIComponent(folder) : ''}`, data);
  if (extra?.pic) await api(who, 'POST', `/api/library/${it.id}/thumb`, extra.pic, 'image/png');
  if (extra?.patch) await api(who, 'PATCH', `/api/library/${it.id}`, extra.patch);
  return it;
}
async function libraryPrint(who, it, id, slots = [0], stopAt) {
  await post(who, `/api/library/${it.id}/send`, { printerId: id });
  await begin(who, id, `file=${encodeURIComponent(it.name)}`, { file: it.name }, slots);
  return finish(who, id, it.name, stopAt);
}
const forUser = async (job, who) => post('admin', `/api/jobs/${job.id}/attempt/link`, { to: 'user', user: ids[who], reason: 'Peça pedida no grupo', revision: (await get('admin', `/api/jobs/${job.id}/attempt`)).revision });
async function expense(who, { kind = 'none', asset, cat, by, text, cents }) {
  const o = await get('admin', '/api/expense-options'), a = asset && o.assets.find((x) => x.kind === kind && x.id === asset);
  return post(who, '/api/expenses', { requestId: uid(), kind, ...(a ? { asset, ...(a.revision != null ? { revision: a.revision } : {}) } : {}), categoryId: cat, paidBy: ids[by], description: text, totalCents: cents,
    members: a ? a.ownership : o.partners.map(({ id }) => ({ id, weight: '1' })) });
}
const pay = (from, to, cents, text) => post('admin', '/api/financial-entries', { requestId: uid(), userId: ids[from], kind: 'payment', cents, description: text, recipientId: ids[to] });

(async () => {
  // ---- People, settings, printers ---------------------------------------------------
  await go(50, 12);
  const first = await raw(null, 'POST', '/api/auth/setup', { code: CODE, username: 'admin', password: PASS });
  if (!first.ok) throw new Error('setup ' + (await first.text()));
  const people = [['ana.souza', 'operator', true], ['bruno.lima', 'operator', true], ['carla.mendes', 'member', true], ['diego.rocha', 'member', false], ['elisa.prado', 'viewer', false]];
  for (const [username, role, partner] of people) await post('admin', '/api/users', { username, password: PASS, role, partner });
  for (const u of await get('admin', '/api/users')) ids[u.username] = u.id;
  await api('admin', 'PATCH', `/api/users/${ids.admin}`, { partner: true });
  await api('admin', 'PATCH', `/api/users/${ids['ana.souza']}`, { quotaMb: 500 });
  await api('admin', 'PATCH', `/api/users/${ids['diego.rocha']}`, { permissions: { ...PRESETS.member, printers: ['kobrax'] } });
  for (const who of Object.keys(ids)) await api(who, 'PATCH', '/api/auth/locale', { locale: 'pt-BR' });
  await api('admin', 'PATCH', '/api/display-settings', { currency: 'BRL' });
  await api('admin', 'PATCH', '/api/cost-settings', { energyTariff: '0.92' });
  const own = (printer, w) => post('admin', '/api/printer-assets', { action: 'ownership', printer, revision: 0, owners: w.map(([u, weight]) => ({ id: ids[u], weight })) });
  await own('ad5m', [['admin', '50'], ['ana.souza', '30'], ['bruno.lima', '20']]);
  await own('kobrax', [['admin', '40'], ['ana.souza', '30'], ['bruno.lima', '30']]);
  await post('admin', '/api/maintenance/meter/ad5m', { kind: 'reading', hours: 412, reason: 'Leitura inicial do painel da impressora' });
  await post('admin', '/api/maintenance/meter/kobrax', { kind: 'reading', hours: 96, reason: 'Leitura inicial do painel da impressora' });
  console.log('people ok');

  // ---- Spoolman -----------------------------------------------------------------------
  await sm('/setting/currency', JSON.stringify('BRL'));
  const V = {}, F = {}, S = {};
  for (const [k, name, comment] of [['a', 'Filamentos Aurora', 'Marca fictícia'], ['p', 'PoliPrint Brasil', 'Marca fictícia'], ['v', 'Voltta 3D', 'Marca fictícia']]) V[k] = (await sm('/vendor', { name, comment, empty_spool_weight: 190 })).id;
  for (const [k, v, name, material, density, price, color, noz, bed, art] of [
    ['white', 'a', 'PLA Branco Neve', 'PLA', 1.24, 99.9, 'F1F0ED', 210, 60, 'AUR-PLA-001'], ['pink', 'a', 'PLA Matte Rosa', 'PLA', 1.24, 119.9, 'EF60A3', 215, 60, 'AUR-PLA-014'],
    ['gray', 'p', 'PLA+ Cinza Grafite', 'PLA', 1.24, 109.9, '9EA6B4', 215, 60, 'POL-PLP-007'], ['orange', 'p', 'PLA Laranja', 'PLA', 1.24, 94.9, 'E0883A', 210, 60, 'POL-PLA-003'],
    ['blue', 'a', 'PLA Azul Oceano', 'PLA', 1.24, 99.9, '1976D2', 210, 60, 'AUR-PLA-006'], ['green', 'v', 'PLA Verde Folha', 'PLA', 1.24, 89.9, '43A047', 205, 60, 'VOL-PLA-002'],
    ['petg', 'v', 'PETG Preto', 'PETG', 1.27, 104.9, '252525', 240, 75, 'VOL-PTG-001'], ['petgc', 'v', 'PETG Translúcido', 'PETG', 1.27, 114.9, 'BFE3EE', 240, 75, 'VOL-PTG-009'],
    ['tpu', 'p', 'TPU 95A Vermelho', 'TPU', 1.21, 169.9, 'D32F2F', 225, 50, 'POL-TPU-001'], ['abs', 'v', 'ABS Natural', 'ABS', 1.04, 92.9, 'E8DFC8', 245, 100, 'VOL-ABS-004'],
  ]) F[k] = (await sm('/filament', { name, vendor_id: V[v], material, density, diameter: 1.75, weight: 1000, spool_weight: 190, price, color_hex: color, settings_extruder_temp: noz, settings_bed_temp: bed, article_number: art })).id;
  const roll = async (k, f, buyer, price, remaining, location, lot, owners, comment) => {
    S[k] = (await post('admin', '/api/spoolman/spools', { filamentId: F[f], initialWeight: 1000, remainingWeight: remaining, price, location, lotNumber: lot, spoolWeight: 190, comment, buyerId: ids[buyer] })).id;
    if (owners) await post('admin', '/api/spool-accounts', { action: 'register', spool: S[k], grams: remaining, owners: owners.map(([u, paid]) => ({ id: ids[u], paid })) });
  };
  await roll('white', 'white', 'admin', 99.9, 1000, 'Kobra X', 'A2610-11', [['admin', 4995], ['ana.souza', 4995]]);
  await roll('pink', 'pink', 'ana.souza', 119.9, 260, 'Kobra X', 'A2609-32', [['ana.souza', 3117]], 'Bobina no fim: já comprar outra');
  await roll('gray', 'gray', 'bruno.lima', 109.9, 1000, 'Kobra X', 'P7781', [['bruno.lima', 5495], ['admin', 5495]]);
  await roll('orange', 'orange', 'admin', 94.9, 1000, 'Adventurer 5M', 'P7802', [['admin', 9490]]);
  await roll('petg', 'petg', 'bruno.lima', 104.9, 1000, 'Caixa seca 1', 'V0091', [['bruno.lima', 6294], ['ana.souza', 4196]]);
  await roll('tpu', 'tpu', 'admin', 169.9, 730, 'Caixa seca 1', 'P5520', null, 'Secar 6 h a 50 °C antes de usar');
  await roll('blue', 'blue', 'carla.mendes', 99.9, 1000, 'Armário A', 'A2611-02', [['carla.mendes', 9990]]);
  await roll('green', 'green', 'ana.souza', 89.9, 640, 'Armário A', 'V0107', null);
  await roll('petgc', 'petgc', 'admin', 114.9, 1000, 'Armário B', 'V0112', null, 'Lacrada');
  await roll('abs', 'abs', 'bruno.lima', 92.9, 415, 'Armário B', 'V0066', null);
  await roll('old', 'orange', 'admin', 94.9, 0, 'Armário B', 'P7410', null, 'Bobina vazia');
  await sm(`/spool/${S.old}`, { archived: true }, 'PATCH');
  const load = (printerId, slot, k) => post('admin', '/api/spools', { printerId, slot, spoolmanId: S[k] });
  await load('kobrax', 0, 'white'); await load('kobrax', 1, 'pink'); await load('kobrax', 3, 'gray'); await load('ad5m', 0, 'orange');
  console.log('spoolman ok');

  // ---- Library -------------------------------------------------------------------------
  await go(49, 13);
  const lib = {}, model = (who, name, shape, folder, tags) => upload(who, name, stl(shape), folder, { pic: gcode({ shape, grams: 1, min: 60 }).pic, patch: { tags } });
  await model('ana.souza', 'Vaso espiral.stl', 'vase', 'Decoração', ['decoração', 'vaso']);
  await model('ana.souza', 'Luminaria estrela.stl', 'star', 'Decoração/Luminárias', ['decoração', 'luz']);
  const gearModel = await model('bruno.lima', 'Engrenagem 12 dentes.stl', 'gear', 'Peças técnicas', ['mecânica']);
  await model('admin', 'Porta canetas hexagonal.stl', 'hex', 'Escritório', ['organização']);
  await model('admin', 'Caixa organizadora.stl', 'box', 'Escritório', ['organização']);
  const file = async (key, who, name, g, folder, tags) => { lib[key] = await upload(who, name, gcode(g).data, folder, { patch: { tags } }); };
  await file('vaso', 'ana.souza', 'Vaso espiral_AD5M_PLA.gcode', { shape: 'vase', grams: 62.4, min: 215 }, 'Decoração', ['vaso', 'pla']);
  await file('hex', 'admin', 'Porta canetas hexagonal_AD5M_PLA.gcode', { shape: 'hex', grams: 48.1, min: 160 }, 'Escritório', ['organização']);
  await file('gear', 'bruno.lima', 'Engrenagem 12 dentes_AD5M_PETG.gcode', { shape: 'gear', grams: 21.7, min: 75, material: 'PETG', color: '#252525' }, 'Peças técnicas', ['mecânica', 'petg']);
  await file('bi', 'admin', 'benchy_bicolor_KobraX.gcode', { shape: 'cone', grams: 18.6, min: 70, printer: 'kobrax', weights: [12.4, 6.2] }, 'Calibração', ['teste', 'multicor']);
  await file('caixa', 'admin', 'Caixa organizadora_KobraX_PLA.gcode', { shape: 'box', grams: 73.5, min: 245, printer: 'kobrax', color: '#9EA6B4' }, 'Escritório', ['organização']);
  await api('ana.souza', 'PUT', '/api/library/folders/shares', { folder: 'Decoração', everyone: 'use', users: {} });
  await api('bruno.lima', 'PUT', `/api/library/${gearModel.id}/shares`, { users: { [ids['ana.souza']]: 'edit', [ids.admin]: 'use' } });
  console.log('library ok');

  // ---- Maintenance plans (made early, so they have a history) ----------------------------
  await go(48, 12);
  const plan = (printer, title, o) => post('admin', '/api/maintenance/plans', { printer, title, ...o });
  const pLub = await plan('ad5m', 'Lubrificar eixos lineares', { notes: 'Limpar com álcool isopropílico e aplicar óleo leve.', date: day(40), rrule: 'FREQ=MONTHLY' });
  const pNoz = await plan('ad5m', 'Trocar bico 0,4 mm', { notes: 'Conferir desgaste após PETG.', hoursEvery: 40 });
  const pBelt = await plan('kobrax', 'Verificar tensão das correias', { date: day(34), rrule: 'FREQ=WEEKLY;INTERVAL=2' });
  await plan('kobrax', 'Limpar o caminho do filamento', { notes: 'Soprar o hub de 4 cores.', date: day(-6), rrule: 'FREQ=MONTHLY;INTERVAL=2' });
  await plan('kobrax', 'Trocar tubo PTFE', { hoursEvery: 60 });
  const planNow = (p) => get('admin', `/api/maintenance/plans/${p.id}`);
  const done = async (p, body, action = 'complete') => post('admin', `/api/maintenance/plans/${p.id}/${action}`, { requestId: uid(), revision: (await planNow(p)).revision, ...body });

  // ---- Seven weeks of use --------------------------------------------------------------
  const flow = async (who, reviewer, g, id, slots, o = {}) => {
    let r = await request(who, { ...g, printer: id });
    await clock((await clock()) + 40 * 6e4);
    r = await approve(reviewer, r, { id, slots, reason: o.reason || '' });
    const job = await printRequest(reviewer, r, id, slots, o.stopAt);
    return { r, job };
  };
  await go(46, 12);
  let j = await libraryPrint('admin', lib.bi, 'kobrax', [1, 0]); await forUser(j, 'admin'); await close(j);
  await go(45, 11);
  let x = await flow('carla.mendes', 'admin', { title: 'Suporte para fone de ouvido', notes: 'Pode ser na cor que estiver na máquina.', file: 'suporte_fone.gcode', shape: 'cone', grams: 54.2, min: 185 }, 'ad5m', [0]); await close(x.job);
  await go(43, 13);
  j = await libraryPrint('ana.souza', lib.vaso, 'ad5m'); await forUser(j, 'ana.souza'); await close(j);
  await go(42, 14); await expense('admin', { cat: 'energy', by: 'admin', text: 'Conta de luz da oficina, outubro', cents: 14380 });
  await go(40, 17); await done(pLub, { notes: 'Eixos X e Y limpos.', parts: [{ name: 'Óleo lubrificante 100 ml', quantity: 1, unitCents: 2890 }], share: { categoryId: 'preventive', paidBy: ids['ana.souza'] } });
  await go(38, 12);
  x = await flow('diego.rocha', 'ana.souza', { title: 'Chaveiros do evento (x6)', notes: 'Seis unidades, para sexta-feira.', file: 'chaveiros_x6.gcode', shape: 'star', grams: 27.8, min: 95 }, 'kobrax', [0]); await close(x.job, { charge: false, reason: 'Cortesia da oficina para o evento' });
  await api('admin', 'PATCH', `/api/jobs/${x.job.id}`, { quantity: 6, notes: 'Entregue ao Diego' }).catch(() => api('admin', 'PATCH', `/api/jobs/${x.job.id}`, { quantity: 6 }));
  await go(36, 12); await load('ad5m', 0, 'petg');
  j = await libraryPrint('bruno.lima', lib.gear, 'ad5m'); await forUser(j, 'bruno.lima'); await close(j);
  await go(35, 12);
  x = await flow('bruno.lima', 'admin', { title: 'Suporte do motor de passo', file: 'suporte_nema17.gcode', shape: 'box', grams: 66.9, min: 230, material: 'PETG', color: '#252525' }, 'ad5m', [0], { stopAt: 58 });
  await api('admin', 'PATCH', `/api/jobs/${x.job.id}`, { outcome: 'failed', notes: 'Descolou da mesa no meio da impressão' });
  await go(34, 15); await done(pBelt, { notes: 'Correia Y levemente folgada, ajustada.' });
  await go(34, 18);
  await post('bruno.lima', `/api/print-requests/${x.r.id}/enqueue`, { version: x.r.version }).catch((e) => console.log('  requeue:', e.message));
  j = await printRequest('admin', x.r, 'ad5m'); await close(j, { creditor: 'admin' });
  await go(31, 12);
  x = await flow('carla.mendes', 'ana.souza', { title: 'Organizador de gaveta', file: 'organizador_gaveta.gcode', shape: 'box', grams: 88.3, min: 290 }, 'kobrax', [3]); await close(x.job, { creditor: 'ana.souza' });
  await go(30, 13); await expense('ana.souza', { kind: 'printer', asset: 'kobrax', cat: 'upgrade', by: 'ana.souza', text: 'Placa PEI texturizada extra', cents: 18900 });
  await go(29, 14);
  const rev = (await get('admin', '/api/printer-assets')).assets.find((a) => a.id === 'kobrax').revision, sale = uid();
  await post('admin', '/api/asset-transfers', { action: 'transfer', id: sale, kind: 'printer', asset: 'kobrax', seller: ids.admin, buyer: ids['carla.mendes'], quantity: 2500, revision: rev, effective: day(29), mode: 'installments', cents: 36000, count: 4, firstDue: day(28) });
  await go(28, 16); await post('admin', '/api/asset-transfers', { action: 'pay', id: sale, number: 1 });
  await go(27, 12); await load('ad5m', 0, 'orange');
  j = await libraryPrint('admin', lib.hex, 'ad5m'); await forUser(j, 'admin'); await close(j);
  await go(26, 12); await pay('bruno.lima', 'admin', 3595, 'Pix: parte da conta de luz');
  await go(24, 12);
  x = await flow('ana.souza', 'admin', { title: 'Topo de bolo', notes: 'Rosa, por favor!', file: 'topo_de_bolo.gcode', shape: 'star', grams: 31.5, min: 110, color: '#EF60A3' }, 'kobrax', [1]); await close(x.job);
  await go(22, 12);
  let r2 = await request('diego.rocha', { title: 'Réplica de troféu', file: 'trofeu_v1.gcode', printer: 'kobrax', shape: 'vase', grams: 240.5, min: 780 });
  await go(22, 15); await post('ana.souza', `/api/print-requests/${r2.id}/decision`, { decision: 'rejected', reason: 'Consome filamento demais. Dá para reduzir a escala para 50%?', version: 1 });
  await go(21, 12);
  r2 = await api('diego.rocha', 'PUT', `/api/print-requests/${r2.id}/file`, { version: 1, message: 'Reduzido para 50% da escala', fileName: 'trofeu_v2.gcode', fileBase64: gcode({ shape: 'vase', grams: 58.7, min: 200, printer: 'kobrax', color: '#9EA6B4' }).data.toString('base64') });
  await go(21, 14); r2 = await approve('ana.souza', r2, { id: 'kobrax', slots: [3], reason: 'Agora sim!' });
  j = await printRequest('ana.souza', r2, 'kobrax', [3]); await close(j, { charge: false, reason: 'Projeto coletivo do grupo' });
  await go(20, 15); await done(pBelt, { notes: 'Sem folga.' });
  await go(19, 15);
  await api('bruno.lima', 'POST', `/api/library/${gearModel.id}/versions?name=${encodeURIComponent('Engrenagem 12 dentes.stl')}&message=${encodeURIComponent('Furo central ajustado para eixo de 5 mm')}&base=1`, stl('gear', 1.05));
  await api('bruno.lima', 'POST', `/api/library/${gearModel.id}/thumb`, gcode({ shape: 'gear', grams: 1, min: 60 }).pic, 'image/png');
  await go(18, 12); await done(pNoz, { notes: 'Bico de latão trocado, Z-offset recalibrado.', parts: [{ name: 'Bico latão 0,4 mm', quantity: 2, unitCents: 1590 }], extraCents: 1200, share: { categoryId: 'part', paidBy: ids['bruno.lima'] } });
  await go(17, 12); await post('ana.souza', '/api/maintenance/records', { requestId: uid(), printer: 'kobrax', title: 'Desentupir extrusor', notes: 'Resto de PLA matte no hotend. Resolvido com cold pull.' });
  const rec = await post('admin', '/api/maintenance/records', { requestId: uid(), printer: 'ad5m', title: 'Trocar ventoinha da peça', notes: 'Ventoinha com ruído.', parts: [{ name: 'Ventoinha 5015 24 V', quantity: 1, unitCents: 3450 }] });
  await api('admin', 'POST', `/api/maintenance/records/${rec.id}/files?name=${encodeURIComponent('ventoinha.png')}`, gcode({ shape: 'gear', grams: 1, min: 10 }).pic, 'image/png');
  const dup = await post('admin', '/api/maintenance/records', { requestId: uid(), printer: 'ad5m', title: 'Trocar ventoinha da peça' });
  await post('admin', `/api/maintenance/records/${dup.id}/void`, { reason: 'Registro duplicado' });
  await go(16, 12); await expense('bruno.lima', { cat: 'tools', by: 'bruno.lima', text: 'Alicate de corte e espátula', cents: 7640 });
  await go(15, 12);
  x = await flow('carla.mendes', 'bruno.lima', { title: 'Vaso para suculenta', file: 'vaso_suculenta.gcode', shape: 'vase', grams: 45.6, min: 150 }, 'ad5m', [0]); await close(x.job);
  await go(13, 12);
  const wrong = await expense('admin', { cat: 'shipping', by: 'admin', text: 'Frete dos filamentos (valor errado)', cents: 24900 });
  await go(13, 13);
  for (const s of wrong.shares) await post('admin', '/api/financial-entries', { requestId: uid(), userId: s.userId, kind: 'reversal', originalId: `expense:${wrong.id}`, description: 'Estorno: valor digitado errado' });
  await expense('admin', { cat: 'shipping', by: 'admin', text: 'Frete dos filamentos', cents: 2490 });
  await go(12, 12); await expense('admin', { cat: 'energy', by: 'admin', text: 'Conta de luz da oficina, novembro', cents: 16720 });
  const spoolRev = 0;
  await post('admin', '/api/asset-transfers', { action: 'transfer', id: uid(), kind: 'spool', asset: String(S.blue), seller: ids['carla.mendes'], buyer: ids['ana.souza'], quantity: 250000, revision: spoolRev, effective: day(12), mode: 'gift', cents: 0 });
  await go(10, 12);
  x = await flow('bruno.lima', 'ana.souza', { title: 'Capa para controle remoto', file: 'capa_controle.gcode', shape: 'hex', grams: 37.2, min: 130 }, 'kobrax', [0], { stopAt: 34 });
  await go(9, 12); await pay('ana.souza', 'admin', 5000, 'Pix: acerto parcial');
  j = await libraryPrint('admin', lib.caixa, 'kobrax', [3]); await forUser(j, 'ana.souza'); await close(j);
  await go(8, 12); await post('admin', '/api/jobs', { file: 'Ganchos de parede', printerId: 'ad5m', plates: 2, quantity: 8, hours: 1.5, date: day(8) + 'T10:00:00Z' });
  await go(7, 12);
  const gone = await request('carla.mendes', { title: 'Enfeite de porta', file: 'enfeite_porta.gcode', shape: 'star', grams: 40.2, min: 140 });
  await go(7, 16); await post('carla.mendes', `/api/print-requests/${gone.id}/cancel`, { version: 1 });
  await go(6, 12); await done(pBelt, { notes: 'Impressora ocupada, verificação adiada.' }, 'skip');
  await go(5, 12);
  x = await flow('ana.souza', 'bruno.lima', { title: 'Lembrancinhas de Natal (x4)', file: 'lembrancinhas_x4.gcode', shape: 'star', grams: 52.4, min: 180 }, 'ad5m', [0]); await close(x.job);
  // Two people ask for the same file; it's printed once below, without saying for whom.
  const coaster = { file: 'porta_copos.gcode', shape: 'hex', grams: 26.4, min: 90 };
  await go(4, 12);
  for (const [who, title] of [['carla.mendes', 'Porta-copos para a sala'], ['bruno.lima', 'Porta-copos da oficina']])
    await approve('admin', await request(who, { ...coaster, title }), { id: 'ad5m', enqueue: false });
  await go(3, 12);
  x = await flow('carla.mendes', 'admin', { title: 'Estrela para árvore de Natal', file: 'estrela_natal.gcode', shape: 'star', grams: 34.9, min: 120 }, 'kobrax', [0]); // left to close
  await go(2, 12); await libraryPrint('ana.souza', lib.vaso, 'ad5m'); // left without an owner
  await go(2, 17);
  await file('coaster', 'ana.souza', coaster.file, coaster, 'Decoração', ['pla']);
  await libraryPrint('ana.souza', lib.coaster, 'ad5m'); // could be for either request
  // ---- Open requests -------------------------------------------------------------------
  await go(1, 12);
  const q = [];
  for (const [who, g, id, slots] of [
    ['carla.mendes', { title: 'Suporte para celular', file: 'suporte_celular.gcode', shape: 'cone', grams: 29.4, min: 100 }, 'ad5m', [0]],
    ['diego.rocha', { title: 'Peças do jogo de tabuleiro', notes: 'Pode ser cinza.', file: 'pecas_tabuleiro.gcode', shape: 'hex', grams: 41.8, min: 145, color: '#9EA6B4' }, 'kobrax', [3]],
    ['ana.souza', { title: 'Porta-velas de Natal', notes: 'Preciso até dia 24.', file: 'porta_velas.gcode', shape: 'vase', grams: 38.3, min: 125, color: '#F1F0ED' }, 'kobrax', [0]],
  ]) q.push(await approve('admin', await request(who, { ...g, printer: id }), { id, slots }));
  const queue = await get('admin', '/api/print-requests/queue'), order = queue.items.map((i) => i.id);
  await api('admin', 'PUT', '/api/print-requests/queue', { revision: queue.revision, order: [order[2], order[0], order[1]], reason: 'Porta-velas tem prazo até o Natal' });
  await go(1, 18);
  await approve('ana.souza', await request('bruno.lima', { title: 'Tampa da caixa elétrica', file: 'tampa_caixa.gcode', printer: 'ad5m', shape: 'box', grams: 35.1, min: 115 }), { id: 'ad5m', enqueue: false, reason: 'Aprovado, coloque na fila quando quiser' });
  await clock(START - 5 * 36e5);
  await request('carla.mendes', { title: 'Miniatura de dragão', notes: 'Com suporte em árvore, se der.', file: 'dragao_miniatura.gcode', printer: 'kobrax', shape: 'cone', grams: 22.6, min: 165, color: '#EF60A3' });
  await clock(START - 2 * 36e5);
  await request('diego.rocha', { title: 'Adaptador de mangueira', file: 'adaptador_mangueira.gcode', printer: 'kobrax', shape: 'gear', grams: 19.3, min: 70, color: '#F1F0ED' });
  await sleep(4000); // timelapses still encoding
  for (const who of Object.keys(sessions)) await post(who, '/api/auth/logout', {});
  // Spoolman stamps use with the real time; put the dates where the prints were.
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync('/data/kobra-x.sqlite', { readOnly: true });
  for (const u of db.prepare("SELECT spool_id id, MIN(updated_at) a, MAX(updated_at) b FROM spool_debits WHERE status='applied' GROUP BY spool_id").all())
    await sm(`/spool/${u.id}`, { first_used: new Date(u.a).toISOString(), last_used: new Date(u.b).toISOString() }, 'PATCH');
  if ((await clock()) > Date.now()) throw new Error('The simulated clock ran past today');
  console.log('SEED OK', new Date(await clock()).toISOString());
})().catch((e) => { console.error('SEED FAILED', e.stack); process.exit(1); });
