const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');

const entry = path.join(__dirname, '..', 'frontend', 'test-entry.tsx');
const output = esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react-dom', 'react-dom/server'],
  write: false,
});
const componentModule = new Module(path.join(__dirname, 'frontend-components.cjs'), module);
componentModule.filename = path.join(__dirname, 'frontend-components.cjs');
componentModule.paths = module.paths;
componentModule._compile(output.outputFiles[0].text, componentModule.filename);
const {
  renderRequest,
  renderActivity,
  renderExpenseDialog,
  renderAtoms,
  renderTimelapses,
  renderPrinter,
  renderSlot,
  renderPrinterFiles,
} = componentModule.exports;

// Components ask the signed-in user what they may do.
const signedIn = (role, render) => {
  const before = global.window;
  global.window = { ...before, HubChrome: { snapshot: () => ({ user: { id: 'u', username: 'u', role } }) } };
  try {
    return render();
  } finally {
    if (before) global.window = before;
    else delete global.window;
  }
};

test('request cards show available G-code estimates', () => {
  const item = {
    id: 'request',
    ownerId: 'owner',
    title: 'Part',
    notes: '',
    status: 'pending',
    fileName: 'part.gcode',
    version: 1,
    createdAt: 0,
    estimate: '2h 5m',
    material: 'PLA',
    grams: 15.7,
  };
  const html = renderRequest(item, { id: 'owner', role: 'member', username: 'owner' });
  assert.match(html, /2h 5m/);
  assert.match(html, /PLA/);
  assert.match(html, /15.7 g/);
});

test('request components expose actions according to role and ownership', () => {
  const item = {
    id: 'request',
    ownerId: 'owner',
    title: '<unsafe>',
    notes: 'A short description',
    status: 'pending',
    fileName: 'part.stl',
    version: 1,
    createdAt: 0,
    decisionReason: null,
  };
  const owner = renderRequest(item, { id: 'owner', role: 'member', username: 'owner' });
  assert.match(owner, /Cancel request/);
  assert.match(owner, /Submit new version/);
  assert.match(owner, /class="request-replace-actions"[\s\S]*Cancel request[\s\S]*Submit new version/);
  assert.doesNotMatch(owner, /aria-label="Approve request"/);
  assert.match(owner, /&lt;unsafe&gt;/);
  const operator = renderRequest(item, { id: 'operator', role: 'operator', username: 'operator' });
  assert.match(operator, /aria-label="Approve request"/);
  assert.match(operator, /aria-label="Reject request"/);
  assert.match(operator, /aria-expanded="false" aria-controls="request-details-request"/);
  assert.match(operator, /id="request-details-request" hidden=""/);
  assert.match(operator, /aria-label="Open 3D preview of part\.stl"/);
  assert.ok(operator.indexOf('A short description') < operator.indexOf('id="request-details-request" hidden'));
  assert.match(operator, /class="request-model-name">part\.stl/);
  assert.doesNotMatch(operator, /request-expand-icon/);
  assert.doesNotMatch(operator, /Request details/);
  assert.doesNotMatch(operator, /Cancel request/);
});

test('statement rows expand to read-only payment and purchase details', () => {
  const { renderEntryDetails } = componentModule.exports;
  const payment = {
    id: 'pay1',
    username: 'Ana',
    kind: 'payment',
    cents: -100,
    description: 'Paid',
    createdAt: 1,
    detail: { type: 'payment', actor: 'Admin', recipient: 'Bob', number: 2, due: '2026-12-01', label: 'Printer X' },
  };
  const purchase = {
    id: 'transfer:1',
    kind: 'transfer',
    description: 'Printer X',
    createdAt: 1,
    cents: 100,
    detail: {
      type: 'transfer',
      movement: {
        kind: 'printer',
        quantity: 10000,
        label: 'Printer X',
        mode: 'pending',
        buyerName: 'Ana',
        sellerName: 'Bob',
        created: 1,
        snapshot: [],
        installments: [{ number: 1, due: '2026-12-01', cents: 100 }],
      },
    },
  };
  for (const row of [payment, purchase]) {
    assert.match(renderActivity([row], 0, false), /aria-expanded="false"/);
    const panel = renderEntryDetails(row);
    for (const text of ['Ana', 'Bob', 'Printer X', '2026-12-01']) assert.ok(panel.includes(text));
    assert.doesNotMatch(panel, /<button/);
  }
  const transferPanel = renderEntryDetails(purchase);
  assert.match(transferPanel, /<table class="table asset-installments"/);
  assert.match(transferPanel, />Due</);
  assert.match(transferPanel, />Pending</);
});

test('the request list counts each status and shows ten per page', () => {
  const user = { id: 'u', username: 'u', role: 'admin' };
  const request = (n, extra) => ({ id: `r${n}`, ownerId: 'o', ownerName: 'Ana', title: `Part ${n}`, notes: '', status: 'pending',
    fileName: 'a.stl', version: 1, createdAt: 0, decisionReason: null, queued: false, ...extra });
  const items = Array.from({ length: 12 }, (_, n) => request(n, n < 9 ? {} : { status: 'approved', queued: n < 11, printOutcome: n === 11 ? 'completed' : null }));
  const html = componentModule.exports.renderRequestList(items, user);
  assert.equal(html.match(/class="card request-card"|request-card"/g).length, 10);
  assert.match(html, /All requests <span>12<.*In review <span>9<.*In the queue <span>2<.*Printed <span>1</);
  assert.doesNotMatch(html, /Rejected <span>/);
  assert.match(html, /aria-label="Request pages"/);
  assert.doesNotMatch(componentModule.exports.renderRequestList(items.slice(0, 10), user), /aria-label="Request pages"/);
  assert.match(componentModule.exports.renderRequestList([], user), /No requests yet/);
});

test('statement components render escaped entries and pagination controls', () => {
  const html = renderActivity(
    [{ id: 'entry-1', kind: 'payment', description: '<unsafe>', cents: -100, createdAt: 0 }],
    0,
    false
  );
  assert.match(html, /&lt;unsafe&gt;/);
  assert.match(html, /entry-1/);
  assert.match(html, /Payment/);
  assert.match(html, /Page 1/);
  assert.match(html, /disabled/);
  const sourceHeader = html.match(
    /<th[^>]*><span class="finance-th-tools"><button type="button">Source<\/button>[\s\S]*?<\/span><\/th>/
  )[0];
  assert.match(sourceHeader, /finance-filter-icon/);
  const descriptionHeader = html.match(
    /<th[^>]*><span class="finance-th-tools"><button type="button">Description<\/button><\/span><\/th>/
  )[0];
  assert.doesNotMatch(descriptionHeader, /finance-filter-icon/);
  const dateFirst = html.match(/<thead[^>]*>[\s\S]*?<\/thead>/)[0];
  assert.match(dateFirst, /<th[^>]*><span class="finance-th-tools"><button type="button">Date<\/button>/);
  assert.match(html, /<colgroup><col style="width:190px"\/><col style="width:140px"\/>/);
  assert.match(html, /<tr class="finance-entry-row"/);
  const ascending = renderActivity(
    [{ id: 'entry-1', kind: 'payment', description: 'Paid', cents: -100, createdAt: 0 }],
    0,
    false,
    'createdAt',
    'asc'
  );
  const descending = renderActivity(
    [{ id: 'entry-1', kind: 'payment', description: 'Paid', cents: -100, createdAt: 0 }],
    0,
    false,
    'createdAt',
    'desc'
  );
  assert.match(ascending, /<button type="button" data-sort="asc">/);
  assert.match(descending, /<button type="button" data-sort="desc">/);
  assert.match(ascending, /ascending/);
  assert.match(descending, /descending/);
  const expense = renderActivity(
    [{ id: 'expense:test', kind: 'expense', description: 'Repair', createdAt: 0, cents: 200, detail: {} }],
    0,
    false
  );
  assert.match(expense, /aria-expanded="false"/);
  assert.match(expense, /Repair/);
  assert.match(expense, /class="finance-debit">-.*2,00/);
  assert.match(html, /class="finance-credit">\+.*1,00/);
  const reversed = (cents) =>
    renderActivity([{ id: 'r', kind: 'reversal', description: 'Refund', createdAt: 0, cents }], 0, false);
  assert.match(reversed(-100), /class="finance-credit">\+.*1,00/);
  assert.match(reversed(100), /class="finance-debit">-.*1,00/);
  assert.doesNotMatch(reversed(0), /finance-credit|finance-debit|-R\$/);
  assert.match(renderActivity([], 10, true), /Page 2/);
});

test('finance rows reserve two text lines before expanding', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
  assert.match(css, /\.finance-table tbody \.finance-entry-row \{ min-height: calc\(2\.9em \+ 24px\); \}/);
  assert.match(css, /\.finance-table tbody \.finance-entry-row \{ height: calc\(2\.9em \+ 24px\); \}/);
});

test('expense form renders its member table and payer selector', () => {
  const html = renderExpenseDialog([{ id: 'member-1', username: 'alice', role: 'member' }]);
  assert.match(html, /Shared expense/);
  assert.match(html, /Member name/);
  assert.match(html, /Computed value/);
  assert.match(html, /Weight for alice/);
  assert.match(html, /name="paidBy"/);
});

test('atomic components compose semantic elements and preserve attributes', () => {
  const html = renderAtoms();
  assert.match(html, /<section aria-label="Example" class="panel sample">/);
  assert.match(html, /<h3>Title<\/h3>/);
  assert.match(html, /<article class="item">/);
  assert.match(html, /type="button" class="btn primary small"/);
});

test('timelapses page renders its empty state', () => {
  const html = renderTimelapses();
  assert.match(html, /Timelapses/);
  assert.match(html, /No timelapses yet/);
});

test('printer card renders simulated job status and actions', () => {
  global.window = { PrinterDashboard: { recording: () => false } };
  try {
    const html = renderPrinter({ id: 'op', role: 'operator', username: 'op' });
    assert.match(html, /Simulated printer/);
    assert.match(html, /part.gcode/);
    assert.match(html, /35%/);
    assert.match(html, />Pause</);
    assert.match(html, />Cancel</);
  } finally {
    delete global.window;
  }
});

test('power, light and controls keep their order in every state, and the light needs a printer that is on', () => {
  global.window = { PrinterDashboard: { recording: () => false } };
  try {
    const admin = { id: 'a', role: 'admin', username: 'a' };
    const render = (state, on = true) =>
      renderPrinter(admin, {
        light: true, capabilities: { pause: true, resume: true, cancel: true, files: true, light: true },
        power: { on, active: false, scheduled: false, error: null }, ...state,
      });
    const order = (html) => html.match(/device-btn act-\w+/g).map((c) => c.split('act-')[1]);
    const light = (html) => /<button[^>]*act-light[^>]*>/.exec(html)[0];
    for (const status of ['idle', 'preparing', 'heating', 'printing', 'paused', 'completed', 'error']) {
      const html = render({ status });
      assert.deepEqual(order(html), ['power', 'light', 'controls'], status);
      assert.ok(html.indexOf('device-actions') < html.indexOf('class="actions"'), status);
      assert.match(light(html), /aria-checked="true"/);
      assert.doesNotMatch(light(html), /disabled/);
    }
    for (const html of [render({ status: 'offline', online: false }), render({ status: 'offline', online: false, light: null }, false), render({ status: 'idle' }, false)]) {
      assert.deepEqual(order(html), ['power', 'light', 'controls']);
      assert.match(light(html), /aria-checked="false"/);
      assert.match(light(html), /disabled=""/);
    }
    assert.doesNotMatch(render({ capabilities: {} }), /act-light/);
  } finally {
    delete global.window;
  }
});

test('print options explain each slot problem independently', () => {
  const empty = componentModule.exports.renderSlotProblem('PLA', false, 'PLA');
  assert.match(empty, /printer reports that this slot is empty/);
  assert.doesNotMatch(empty, /registered roll material is missing|registered roll is/);
  const missing = componentModule.exports.renderSlotProblem(null, true, 'PLA');
  assert.match(missing, /No roll is registered/);
  const unknown = componentModule.exports.renderSlotProblem('', true, 'PLA');
  assert.match(unknown, /material is missing or not recognized/);
  const mismatch = componentModule.exports.renderSlotProblem('PETG', true, 'PLA');
  assert.match(mismatch, /registered roll is PETG, but the file requires PLA/);
  const deviceMismatch = componentModule.exports.renderSlotProblem('PLA', true, 'PETG');
  assert.match(deviceMismatch, /printer reports PETG in this slot/);
  assert.doesNotMatch(deviceMismatch, /registered roll material is missing/);
});

test('printer file picker renders upload, filtering and confirmation options', () => {
  const html = signedIn('operator', renderPrinterFiles);
  assert.match(html, /Files on Simulator/);
  assert.match(html, /Upload from computer/);
  assert.match(html, /Print after upload/);
  assert.match(html, /Filter files/);
});

test('job log filters and totals preserve completed and failed job accounting', () => {
  const { filterJobs, summarizeJobs } = componentModule.exports;
  const base = {
    printerId: 'sim',
    printerName: 'Simulator',
    file: 'part.gcode',
    item: 'Part',
    startedAt: Date.now(),
    quantity: 2,
    printSeconds: 3600,
    grams: 20,
  };
  const jobs = [
    { ...base, id: '1', outcome: 'completed' },
    { ...base, id: '2', item: 'part', outcome: 'failed', quantity: 3 },
    { ...base, id: '3', outcome: 'printing', quantity: 5 },
    { ...base, id: '4', printerId: 'other', item: 'Other', file: 'other.gcode', outcome: 'completed' },
  ];
  const list = filterJobs(jobs, 'all', 'sim', 'PART');
  assert.equal(list.length, 3);
  const totals = summarizeJobs(list);
  assert.equal(totals.items, 2);
  assert.equal(totals.plates, 1);
  assert.equal(totals.seconds, 7200);
  assert.equal(totals.rate, '50%');
  assert.equal(totals.rows.length, 1);
  assert.equal(totals.rows[0].failed, 1);
  assert.equal(totals.rows[0].grams, 40);
});

test('past print dialog offers the original fields and simulated printer', () => {
  const html = componentModule.exports.renderPastPrintDialog();
  assert.match(html, /Add past prints/);
  assert.match(html, /Items per plate/);
  assert.match(html, /Hours per plate/);
  assert.match(html, /Simulator/);
});

test('library filters nested folders, tags and search without mixing unfiled items', () => {
  const { selectItems, noFolder, sliceSummary } = componentModule.exports;
  const files = [
    { id: 'a', name: 'bracket.stl', folder: 'Parts/Brackets', tags: ['PLA', 'Gift'] },
    { id: 'b', name: 'case.stl', folder: 'Parts', tags: ['PETG'] },
    { id: 'c', name: 'bracket.gcode', tags: ['PLA'] },
  ];
  assert.deepEqual(
    selectItems(files, 'Parts', new Set(['pla']), 'bracket').map((item) => item.id),
    ['a']
  );
  assert.deepEqual(
    selectItems(files, noFolder, new Set(), '').map((item) => item.id),
    ['c']
  );
  assert.match(
    sliceSummary({ sliceSettings: { process: 'Fine @ Printer', options: { infill: 15, brim: true } } }),
    /Fine, 15% infill, brim/
  );
});

test('library edit and folder dialogs expose file metadata and folder context', () => {
  const html = componentModule.exports.renderLibraryDialogs();
  assert.match(html, /Edit file/);
  assert.match(html, /model/);
  assert.match(html, /\.stl/);
  assert.match(html, /Inside Parts/);
  assert.match(html, /Tags/);
});

test('library does not enable sending a file to an incompatible simulated printer', () => {
  assert.doesNotMatch(
    signedIn('viewer', () => componentModule.exports.renderLibraryRow()),
    />Print…<|Delete/
  );
  const html = signedIn('operator', () => componentModule.exports.renderLibraryRow());
  assert.match(html, /disabled=""[^>]*>Print/);
  const dialog = componentModule.exports.renderSend({
    item: { id: 'one', name: 'part.gcode', addedAt: 0, fits: { sim: { ok: false, reason: 'no' } } },
    printers: [{ id: 'sim', name: 'Simulator', online: true, status: 'idle', capabilities: { files: true } }],
  });
  assert.match(dialog, /type="radio"[^>]*disabled=""/);
  assert.match(dialog, /sliced for another printer/);
  assert.match(dialog, /disabled=""[^>]*>Only send/);
  assert.match(dialog, /disabled=""[^>]*>Print/);
});

test('printer control locks movement during simulated printing and for read-only users', () => {
  const printing = componentModule.exports.renderControlPanels('printing', false);
  assert.match(printing, /Movement is locked while a print is running/);
  assert.match(printing, /aria-label="Y plus" aria-disabled="true"/);
  assert.match(printing, /disabled="" aria-label="Z up"/);
  assert.match(printing, /Nozzle target/);
  assert.match(printing, /max="280"/);
  const viewer = componentModule.exports.renderControlPanels('idle', true);
  assert.match(viewer, /aria-label="Y plus" aria-disabled="true"/);
  assert.doesNotMatch(viewer, /New roll/);
  const operator = componentModule.exports.renderControlPanels('idle', false);
  assert.match(operator, /aria-label="Y plus" aria-disabled="false"/);
  assert.match(operator, /New roll/);
});

test('control page tabs name their section and keep one tab in the focus order', () => {
  const html = componentModule.exports.renderControlTabs('files');
  assert.match(html, /role="tablist" aria-label="Printer controls"/);
  assert.match(html, /id="ctl-tab-files"[^>]*aria-selected="true" aria-controls="ctl-section-files" tabindex="0"/i);
  assert.match(html, /id="ctl-tab-move"[^>]*aria-selected="false" aria-controls="ctl-section-move" tabindex="-1"/i);
});

test('printer settings form preserves stored secret without exposing it', () => {
  const html = componentModule.exports.renderPrinterSettingsDialog();
  assert.match(html, /Edit Simulator/);
  assert.match(html, /Saved — leave empty to keep it/);
  assert.match(html, /type="password"/);
  assert.match(html, /Test connection/);
});

test('roll dialog waits for Spoolman before offering a roll choice', () => {
  const html = componentModule.exports.renderRollDialog();
  assert.match(html, /Loaded into Simulator/);
  assert.match(html, /Checking Spoolman/);
  assert.doesNotMatch(html, /name="capacity"/);
});

test('Home Assistant settings hide the password and lock when set by the container', () => {
  const settings = { enabled: true, url: 'mqtt://broker:1883', username: 'hub', passwordSet: true, prefix: 'homeassistant', base: 'printer-hub', hubUrl: '', controls: false };
  const render = (managed, status) => signedIn('admin', () => componentModule.exports.renderHomeAssistant({ managed, settings, status }));
  const open = render(false, { state: 'error', error: 'The broker did not answer' });
  assert.match(open, /Not connected/);
  assert.match(open, /The broker did not answer/);
  assert.match(open, /placeholder="Saved. Leave blank to keep it"/);
  assert.match(open, /Test connection/);
  const locked = render(true, { state: 'connected', error: null });
  assert.match(locked, /HA_MQTT_URL/);
  assert.doesNotMatch(locked, /type="submit"/);
});

test('Home Assistant and shared plate messages from the server are translated', () => {
  const pt = require('../locales/pt-BR.json'),
    en = require('../locales/en.json');
  const source = fs.readFileSync(path.join(__dirname, '../lib/homeassistant-settings.js'), 'utf8');
  const messages = [...source.matchAll(/(?:fail\(|return )(?:'([^']+ [^']+)'|"([^"]+ [^"]+)")/g)].map((m) => m[1] || m[2]);
  assert.ok(messages.length >= 14, String(messages.length));
  for (const text of messages) assert.ok(pt[text] && en[text], text);
});

test('slicing dialog offers the other models of the library for the same plate', () => {
  const library = [
    { id: 'm', name: 'test.stl', kind: 'model' },
    { id: 'c', name: 'clip.stl', kind: 'model', access: 'use', ownerName: 'ana' },
    { id: 'g', name: 'clip.gcode', kind: 'print' },
  ];
  global.window = {
    PrinterDashboard: { list: () => [{ id: 'sim', name: 'Simulator', online: true, status: 'idle' }] },
    LibraryBridge: { snapshot: () => ({ library, slicer: { printers: ['sim'] } }) },
  };
  global.localStorage = { getItem: () => null };
  try {
    const html = componentModule.exports.renderSliceDialog();
    assert.match(html, /Also on this plate/);
    assert.match(html, /<option value="c">clip.stl · ana<\/option>/);
    assert.doesNotMatch(html, /clip.gcode/);
  } finally {
    delete global.window;
    delete global.localStorage;
  }
});

test('slicing dialog presents basic and advanced settings for simulated printer', () => {
  global.window = {
    PrinterDashboard: {
      list: () => [{ id: 'sim', name: 'Simulator', online: true, status: 'idle', capabilities: { files: true } }],
    },
    LibraryBridge: { snapshot: () => ({ slicer: { printers: ['sim'] } }) },
  };
  global.localStorage = { getItem: () => null };
  try {
    const html = componentModule.exports.renderSliceDialog();
    assert.match(html, /Slice test.stl/);
    assert.match(html, /Simulator/);
    assert.match(html, /Infill pattern/);
    assert.match(html, /Vase mode/);
  } finally {
    delete global.window;
    delete global.localStorage;
  }
});

test('React header reflects role, connection, and selected section', () => {
  const admin = componentModule.exports.renderHeader('admin', 'settings');
  assert.match(admin, /class="menu-trigger" href="#settings" aria-current="true"/);
  assert.match(admin, /class="conn live"/);
  assert.match(admin, /alex/);
  const member = componentModule.exports.renderHeader('member', 'printers');
  assert.doesNotMatch(member, /href="#settings"/);
  assert.match(member, /class="menu-trigger" href="#printers" aria-current="true"/);
});

test('upload progress is rendered from React state', () => {
  const html = componentModule.exports.renderUploadProgress();
  assert.match(html, /width:42%/);
  assert.match(html, /Uploading model\.stl… 42%/);
});

test('camera crop frame respects letterboxing and invalid media sizes', () => {
  const { frameBounds } = componentModule.exports;
  assert.deepEqual(frameBounds(1920, 1080, 400, 400), { x: 0, y: 87.5, w: 400, h: 225 });
  assert.equal(frameBounds(0, 1080, 400, 400), null);
});

test('React application owns navigation and renders the active view', () => {
  global.window = {
    HubChrome: {
      snapshot: () => ({ user: { id: 'a', username: 'alex', role: 'admin' }, hub: null, slicer: null, live: false }),
    },
    PrinterDashboard: { list: () => [], recording: () => false },
    ControlBridge: { spools: () => [] },
    LibraryBridge: { snapshot: () => ({ library: [], folders: [], slicer: { available: false, printers: [] } }) },
  };
  global.location = { hash: '#jobs' };
  global.localStorage = { getItem: () => null };
  global.document = { body: { dataset: { role: 'admin' } } };
  try {
    const html = componentModule.exports.renderApp();
    assert.match(html, /class="menu-trigger" href="#printers"><svg.*?<\/svg>Production/);
    assert.match(html, /class="menu-trigger" href="#library"><svg.*?<\/svg>Library/);
    assert.match(html, /data-menu-trigger="management" aria-expanded="false" aria-current="true"/);
    assert.match(html, /data-view="jobs"><div id="fork-jobs"/);
    assert.match(html, /data-view="library" hidden=""/);
    assert.match(html, /Add past prints/);
    global.location.hash = '#spools';
    const spools = componentModule.exports.renderApp();
    assert.match(spools, /data-menu-trigger="management" aria-expanded="false" aria-current="true"/);
    assert.match(spools, /data-view="spools"><header/);
    assert.match(spools, /Register spool/);
    assert.match(spools, /data-view="statement" hidden=""/);
    global.location.hash = '#settings/users';
    const users = componentModule.exports.renderApp();
    assert.match(users, /<section class="view page narrow" data-view="settings"><h2[^>]*>Settings<.*aria-current="page">Users</);
    assert.match(users, /href="#settings" aria-current="true"/);
    global.location.hash = '#statement/assets';
    const assets = componentModule.exports.renderApp();
    assert.match(assets, /<section class="view page finance-page" data-view="statement"><div id="fork-statement">/);
    assert.match(assets, /href="#statement\/assets" aria-current="page"/);
    global.location.hash = '#spools';
    global.window.HubChrome.snapshot = () => ({ user: { id: 'b', username: 'bee', role: 'member' }, live: false });
    const member = componentModule.exports.renderApp();
    assert.match(member, /data-view="spools"><header/);
    assert.doesNotMatch(member, /Register spool/);
    global.location.hash = '#statement';
    const statement = componentModule.exports.renderApp();
    assert.match(statement, /My statement/);
    assert.doesNotMatch(statement, /spools-heading|Register spool/);
  } finally {
    delete global.window;
    delete global.location;
    delete global.localStorage;
    delete global.document;
  }
});

test('modal backdrop detection distinguishes outside clicks from clicks inside and on the edge', () => {
  const { isOutsideDialog } = componentModule.exports;
  const rect = { left: 20, right: 220, top: 30, bottom: 180 };
  assert.equal(isOutsideDialog(rect, 19, 100), true);
  assert.equal(isOutsideDialog(rect, 100, 181), true);
  assert.equal(isOutsideDialog(rect, 100, 100), false);
  assert.equal(isOutsideDialog(rect, 20, 30), false);
});

test('queue drop preserves source order until drop and renumbers a reordered copy', () => {
  const { moveQueueItem, dropIndex } = componentModule.exports;
  const items = [
    { id: 'a', position: 1 },
    { id: 'b', position: 2 },
    { id: 'c', position: 3 },
  ];
  const moved = moveQueueItem(items, 'a', 2);
  assert.deepEqual(
    moved.map(({ id, position }) => [id, position]),
    [
      ['b', 1],
      ['c', 2],
      ['a', 3],
    ]
  );
  assert.deepEqual(
    items.map(({ id }) => id),
    ['a', 'b', 'c']
  );
  assert.equal(moveQueueItem(items, 'missing', 1), items);
  assert.equal(moveQueueItem(items, 'b', 1), items);
  assert.equal(dropIndex([100, 200], 80), 0);
  assert.equal(dropIndex([100, 200], 150), 1);
  assert.equal(dropIndex([100, 200], 250), 2);
});

test('queue exposes accessible handles only when reordering is allowed and marks a pending item', () => {
  const items = [
    { id: 'a', title: 'First', position: 1, ownerId: 'ana', ownerName: 'Ana Lima' },
    { id: 'b', title: 'Second', position: 2 },
  ];
  const operator = componentModule.exports.renderQueue(items, true, 'b');
  assert.match(operator, /aria-label="Reorder First, position 1 of 2"/);
  assert.match(operator, /class="avatar".*AL<.*Ana Lima/);
  assert.match(operator, /is-pending/);
  assert.match(operator, /Saving…/);
  assert.match(operator, /keyboard, press Space/);
  assert.match(operator, /disabled=""[^>]*aria-label="Move First up"/);
  assert.match(operator, /disabled=""[^>]*aria-label="Move Second down"/);
  assert.doesNotMatch(operator, /disabled=""[^>]*aria-label="Move First down"/);
  const member = componentModule.exports.renderQueue([{ position: 1, mine: false }], false);
  assert.match(member, /Another member’s request/);
  assert.doesNotMatch(member, /queue-handle|queue-move|class="avatar"|Ana Lima/);
});

test('queue rows say what a print takes, and offer removal only to those allowed', () => {
  const { renderQueue, renderWithdraw } = componentModule.exports;
  const row = renderQueue(
    [{ position: 1, mine: false, ownerName: 'Ana Lima', estimate: '1h', material: 'PLA', grams: 12.345, filament: 'Acme PLA' }],
    false
  );
  assert.match(row, /Another member’s request.*Ana Lima.*1h.*PLA.*12\.35 g.*Acme PLA/);
  const item = { id: 'a', title: 'First', position: 1, ownerId: 'ana', version: 1 };
  const user = (id, role) => ({ id, username: id, role });
  assert.match(renderWithdraw(item, user('ana', 'member')), /aria-label="Remove from queue: First"/);
  assert.match(renderWithdraw(item, user('root', 'admin')), /Remove from queue/);
  assert.equal(renderWithdraw(item, user('op', 'operator')), '');
  assert.equal(renderWithdraw({ position: 1, mine: false }, user('ana', 'member')), '');
});

test('local request previews support model files and release the temporary source URL', async () => {
  const { supportsFilePreview, createFilePreview } = componentModule.exports;
  assert.equal(supportsFilePreview({ name: 'part.STL', size: 1024 }), true);
  assert.equal(supportsFilePreview({ name: 'part.3mf', size: 1024 }), true);
  assert.equal(supportsFilePreview({ name: 'part.gcode', size: 1024 }), false);
  assert.equal(supportsFilePreview({ name: 'part.stl', size: 21 * 1024 * 1024 }), true);
  const originalCreate = URL.createObjectURL,
    originalRevoke = URL.revokeObjectURL;
  const released = [],
    image = new Blob(['image']);
  URL.createObjectURL = () => 'blob:local-model';
  URL.revokeObjectURL = (url) => released.push(url);
  global.window = {
    Preview: {
      thumbnail: async (item) => {
        assert.equal(item.url, 'blob:local-model');
        assert.equal(item.name, 'part.stl');
        return image;
      },
    },
  };
  try {
    assert.equal(await createFilePreview({ name: 'part.stl', size: 1024 }), image);
    global.window.Preview.thumbnail = async () => {
      throw new Error('Cannot render');
    };
    await assert.rejects(createFilePreview({ name: 'part.stl', size: 1024 }), /Cannot render/);
    assert.deepEqual(released, ['blob:local-model', 'blob:local-model']);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    delete global.window;
  }
});

test('new request dialog contains the request fields, file selection and actions', () => {
  const html = componentModule.exports.renderNewRequestDialog();
  assert.match(html, /aria-labelledby="new-request-title"/);
  assert.match(html, /New request/);
  assert.match(html, /Title/);
  assert.match(html, /Notes/);
  assert.match(html, /Drop a file or click to choose/);
  assert.match(html, /Submit for review/);
  assert.match(html, />Cancel</);
});

test('Portuguese translations cover navigation, printer controls and request dialogs', async () => {
  const { testI18n, renderHeader, renderNewRequestDialog } = componentModule.exports;
  await testI18n.changeLanguage('pt-BR');
  global.window = { PrinterDashboard: { recording: () => false } };
  try {
    assert.match(renderHeader('admin', 'printers'), /Produção/);
    assert.match(renderHeader('admin', 'printers'), /Gestão/);
    assert.match(renderHeader('admin', 'printers'), /Configurações/);
    const printer = renderPrinter({ id: 'op', role: 'operator', username: 'op' });
    assert.match(printer, /Imprimindo/);
    assert.match(printer, />Pausar</);
    assert.match(printer, />Cancelar</);
    const dialog = renderNewRequestDialog();
    assert.match(dialog, /Nova solicitação/);
    assert.match(dialog, /Escolha um arquivo/);
    assert.match(dialog, /Enviar para revisão/);
    assert.equal(testI18n.t('{{count}} printers', { count: 1 }), '1 impressora');
    assert.equal(testI18n.t('{{count}} printers', { count: 2 }), '2 impressoras');
    assert.equal(testI18n.t('Reason:'), 'Motivo:');
  } finally {
    delete global.window;
    await testI18n.changeLanguage('en');
  }
});

test('shortage preview combines colors on the same roll and respects remaining balance', () => {
  const options = {
    colors: [
      { index: 0, grams: 6.5 },
      { index: 1, grams: 4 },
    ],
    slots: [{ index: 1, roll: { id: 'roll', remainingGrams: 10 } }],
  };
  assert.deepEqual(componentModule.exports.shortageDetails(options, { 0: '1', 1: '1' }), [
    { slot: 1, rollId: 'roll', requiredGrams: 10.5, remainingGrams: 10 },
  ]);
});

test('statement shares settings navigation and uses a labelled spool dialog', () => {
  const { settings, statement, spool } = signedIn('admin', () =>
    componentModule.exports.renderStatementControls([{ id: 'a', username: 'Ana' }])
  );
  for (const markup of [settings, statement]) assert.match(markup, /<nav class="seg settings-tabs"/);
  assert.match(settings, /href="#settings\/printers" aria-current="page"/);
  assert.match(settings, /href="#settings\/users"/);
  assert.match(statement, /href="#statement\/detail" aria-current="page"/);
  assert.match(statement, /href="#statement\/assets"/);
  assert.equal((statement.match(/aria-current="page"/g) || []).length, 1);
  assert.doesNotMatch(statement, /aria-pressed/);
  assert.doesNotMatch(statement, /name="grams"/);
  assert.match(spool, /<dialog[^>]*aria-labelledby="spool-dialog-title"/);
  assert.match(spool, /id="spool-dialog-title">Register spool/);
  assert.match(spool, /name="filamentId"/);
  assert.match(spool, /New filament/);
  assert.match(spool, /aria-current="step"/);
  assert.doesNotMatch(spool, /name="spool"|Spoolman spool ID/);
  assert.match(spool, /type="submit"/);
});

test('statement sections are addressable by hash routes', () => {
  global.location = { hash: '#statement/assets' };
  try {
    const { statement } = componentModule.exports.renderStatementControls([]);
    assert.match(statement, /href="#statement\/assets" aria-current="page"/);
    assert.doesNotMatch(statement, /Global settlement/);
  } finally {
    delete global.location;
  }
});

test('printer ownership table shows editable weights, calculated shares and unassigned members', () => {
  const people = ['admin', 'operator', 'member', 'viewer'].map((username) => ({ id: username, username }));
  const render = (weights) => componentModule.exports.renderOwnershipTable(people, weights);
  const equal = render(['1', '1', '1', '1']);
  assert.match(equal, /<table[^>]*aria-label="Set ownership"/);
  assert.equal((equal.match(/scope="row"/g) || []).length, 4);
  assert.equal((equal.match(/>25%<\/td>/g) || []).length, 4);
  for (const { id } of people) {
    assert.ok(equal.includes('name="weight-' + id + '"'));
    assert.ok(equal.includes('aria-label="Weight for ' + id + '"'));
  }
  assert.ok(equal.indexOf('>Share<') < equal.indexOf('>Weight<'));
  assert.equal((equal.match(/readOnly=""/gi) || []).length, 4);
  assert.doesNotMatch(equal, /Save ownership/);
  const unequal = render(['7', '3']);
  assert.match(unequal, />70%<\/td>/);
  assert.match(unequal, />30%<\/td>/);
  assert.equal((unequal.match(/>—<\/td>/g) || []).length, 2);
});

test('shared expense values are entered in currency units with exact cents', () => {
  const { parseAmount } = componentModule.exports;
  for (const [value, cents] of [
    ['24', 2400],
    ['0,01', 1],
    ['1.250,99', 125099],
    ['R$ 1.250,00', 125000],
    ['12.34', 1234],
    ['-10', 0],
    ['1,234', 0],
    ['bad', 0],
  ])
    assert.equal(parseAmount(value), cents);
});

test('spool details show filament data, distinguish empty stock and omit missing fields', () => {
  const { renderSpoolDetails, renderSpoolStock } = componentModule.exports;
  const spool = { id: 42, filament: { id: 7, name: 'Ocean', material: 'PLA', diameter: 1.75, weight: 750 } };
  const empty = renderSpoolDetails({ ...spool, remaining_weight: 0 });
  assert.match(empty, /<section id="spool-details"/);
  assert.doesNotMatch(empty, /<dialog/);
  assert.doesNotMatch(empty, /Ocean|Diameter|Density|Manufacturer|type="color"/);
  assert.doesNotMatch(empty, /<progress/); // the stock is on the line with the spool's name
  assert.match(renderSpoolStock({ ...spool, remaining_weight: 0 }), /<progress[^>]+value="0" max="750".*0 \/ 750 g/);
  assert.match(empty, /Edit · Location/);
  assert.equal((empty.match(/<form hidden="" class="filament-editor"/g) || []).length, 9);
  assert.match(empty, /<input[^>]+aria-label="Location"[^>]+disabled/);
  assert.match(empty, /filament-costs-heading.*Add contributions/);
  assert.match(empty, /No contributions or spending yet/);
  assert.doesNotMatch(empty, /undefined/);
  assert.doesNotMatch(renderSpoolStock(spool), /<progress/);
});

test('spool details separate contributions from material and shared costs for this spool only', () => {
  const html = componentModule.exports.renderSpoolDetails(
    { id: 2, filament: { id: 7, name: 'Ocean' } },
    {
      reserves: [{ spool: 2, owner: 'a', ownerName: 'Alice', paid: 5000, initial: 500000, remaining: 475000 }],
      totals: [{ spool: 2, consumer: 'a', consumerName: 'Alice', mg: 25000, cents: 125 }],
      expenses: [
        { spool: 2, member: 'a', memberName: 'Alice', cents: 250 },
        { spool: 2, member: 'b', memberName: 'Bob', cents: 200 },
        { spool: 3, member: 'c', memberName: 'Carol', cents: 999 },
      ],
    }
  );
  assert.match(html, /Alice.*50,00.*1,25.*2,50.*3,75.*Bob.*2,00/);
  assert.doesNotMatch(html, /Carol|53,75/);
  assert.match(html, /Add contributions/);
});

test('filament color is a picker and the title omits hexadecimal codes', () => {
  const html = componentModule.exports.renderFilamentDetails({
    id: 7, name: 'Ocean', color_hex: '1155aa', diameter: 1.75, density: 1.24,
    vendor: { id: 1, name: 'Example', empty_spool_weight: 150 }, article_number: 'PL-7',
  });
  assert.match(html, /Edit · Diameter \(mm\)/);
  assert.match(html, /Edit · Density \(g\/cm³\)/);
  assert.match(html, /Manufacturer.*Example.*PL-7.*150 g/);
  assert.doesNotMatch(html, /Remaining weight|Total spent/);
  assert.match(html, /type="color"[^>]+value="#1155aa"/);
  assert.equal(html.match(/1155aa/g).length, 1);
  assert.match(html, />Ocean<\/button>/);
});

test('inventory groups physical spools by filament id and sums only active balances', async () => {
  const { testI18n, renderInventory } = componentModule.exports;
  await testI18n.changeLanguage('pt-BR');
  try {
    const filament = { id: 2, name: 'PLA Azul', material: 'PLA' };
    const html = renderInventory([
      { id: 2, filament, remaining_weight: 610 },
      { id: 3, filament: { ...filament, id: 3 }, remaining_weight: 100 },
      { id: 8, filament, remaining_weight: 1000 },
      { id: 9, filament, remaining_weight: 800, archived: true },
    ]);
    assert.equal((html.match(/class="inventory-group"/g) || []).length, 2);
    assert.match(html, /2 bobinas · 1\.610 g disponíveis.*#2.*#8/);
    assert.match(html, /1 bobina · 100 g disponíveis/);
    assert.equal((html.match(/class="spool-thread"/g) || []).length, 2);
    assert.equal((html.match(/aria-expanded="false"/g) || []).length, 2);
    assert.doesNotMatch(html, /#9/);
  } finally {
    await testI18n.changeLanguage('en');
  }
});

test('additional spool contributions are entered inline without repeating the purchase wizard', () => {
  const html = componentModule.exports.renderInlineContributions(
    { id: 2, filament: { id: 7, name: 'Ocean' } },
    [{ id: 'a', username: 'Alice' }]
  );
  assert.match(html, /inline-contributions/);
  assert.match(html, /name="paid-a"/);
  assert.match(html, /Preview allocation/);
  assert.doesNotMatch(html, /<dialog|wizard-steps|name="remainingWeight"/);
});

test('purchase summary keeps recorded buyers, purchase price and contributions distinct', () => {
  const { renderSpoolDetails } = componentModule.exports;
  const spool = { id: 8, filament: { id: 2 }, price: 45, buyers: [{ id: 'a', username: 'Alice' }, { id: 'b', username: 'Bruno' }] };
  const report = { reserves: [{ spool: 8, owner: 'c', ownerName: 'Carol', paid: 1500, initial: 9000, remaining: 9000 }], totals: [] };
  const summary = renderSpoolDetails(spool, report).split('spool-reserves')[0];
  assert.match(summary, /Who bought it.*class="person-label".*Alice.*class="person-label".*Bruno.*Amount paid.*45,00.*Total contributions.*15,00/);
  assert.doesNotMatch(summary, /Carol/);
  assert.match(renderSpoolDetails({ ...spool, price: undefined, buyers: [] }, report), /Not recorded/);
});

test('people are found by any part of the name, ignoring case and accents', () => {
  const { findPeople } = componentModule.exports;
  const people = ['admin', 'João Souza', 'ana.souza'].map((username, i) => ({ id: String(i), username }));
  const names = (query) => findPeople(people, query).map((p) => p.username);
  assert.deepEqual(names('  '), ['admin', 'João Souza', 'ana.souza']);
  assert.deepEqual(names('SOUZA joao'), ['João Souza']);
  assert.deepEqual(names('zé'), []);
});

test('the app can be installed: the hub serves its manifest and every icon', () => {
  const root = require('node:path').join(__dirname, '..');
  const read = (file) => require('node:fs').readFileSync(`${root}/${file}`);
  const served = read('server.js').toString();
  const { icons } = JSON.parse(read('public/manifest.webmanifest'));
  const pages = [read('public/index.html').toString(), read('public/login.html').toString()];
  for (const page of pages) assert.match(page, /rel="manifest" href="\/manifest\.webmanifest"/);
  for (const [src, size] of [...icons.map((i) => [i.src, parseInt(i.sizes)]), ['/icons/apple-touch-icon.png', 180]]) {
    assert.ok(served.includes(`'${src}': ['public${src}', 'image/png']`), src);
    const png = read(`public${src}`);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], src);
  }
});

test('navigation follows custom permissions rather than the role', () => {
  const { renderHeader } = componentModule.exports;
  const none = renderHeader('admin', 'account', { claims: {}, printers: 'all' });
  assert.doesNotMatch(none, /data-menu-trigger|#settings/);
  const storage = renderHeader('member', 'storage', { claims: { 'storage:view': 'all' }, printers: 'all' });
  assert.match(storage, /href="#storage" aria-current="true"/);
  assert.doesNotMatch(storage, /data-menu-trigger/);
});

test('printer card shows only the actions a user was given', () => {
  global.window = { PrinterDashboard: { recording: () => false } };
  try {
    const user = {
      id: 'a',
      username: 'a',
      role: 'member',
      permissions: { claims: { 'printers:view': 'all' }, printers: 'all' },
    };
    assert.doesNotMatch(renderPrinter(user), />Pause<|>Cancel</);
    user.permissions.claims['print:cancel'] = 'all';
    assert.match(renderPrinter(user), />Cancel</);
    assert.doesNotMatch(renderPrinter(user), />Pause</);
  } finally {
    delete global.window;
  }
});

test('permission editor groups every claim and reports changes in words', () => {
  const { renderPermissionGroups, describeChange } = componentModule.exports;
  const { CLAIMS, GROUPS } = require('../lib/permissions');
  const html = renderPermissionGroups({ 'requests:view': 'own', 'print:submit': 'all' });
  assert.equal((html.match(/<details/g) || []).length, GROUPS.length);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.equal((html.match(/type="checkbox"/g) || []).length, CLAIMS.length);
  assert.equal((html.match(/checked=""/g) || []).length, 2);
  assert.match(html, /<option value="own" selected="">Own only/);
  const lines = describeChange(
    {
      before: { role: 'member', claims: { 'requests:view': 'own' }, printers: 'all' },
      after: { role: 'member', claims: { 'requests:view': 'all', 'queue:view': 'own' }, printers: ['x'] },
    },
    [{ id: 'x', name: 'Printer X' }]
  );
  assert.deepEqual(lines, ['+ View requests (All)', '+ View the queue (Own only)', 'Printers: Printer X']);
});

test('built-in categories and closed prints are saved in English and shown in each language', () => {
  const { BUILT_IN_CATEGORIES, categoryName, expenseText, testI18n } = componentModule.exports;
  const en = require('../locales/en.json'), pt = require('../locales/pt-BR.json');
  const { migration } = require('../lib/shared-expenses');
  const saved = [...migration.matchAll(/^ \('\w+','([^']+)','\[\]',NULL\)/gm)].map((m) => m[1]);
  assert.equal(saved.length, 10);
  assert.deepEqual(saved, BUILT_IN_CATEGORIES);
  for (const name of saved) assert.ok(en[name] === name && pt[name], name);
  const closed = { category: null, label: null, description: 'Print: box.gcode', printed: 'box.gcode' };
  assert.equal(expenseText(closed), 'Print: box.gcode');
  const before = testI18n.language;
  testI18n.changeLanguage('pt-BR');
  try {
    assert.equal(categoryName('Tools'), 'Ferramentas');
    assert.equal(categoryName('Delete'), 'Delete'); // someone's own category
    assert.equal(expenseText(closed), 'Impressão: box.gcode');
    assert.equal(expenseText({ category: 'Electricity', label: 'Kobra X', description: 'Print: typed by hand' }), 'Energia elétrica · Kobra X · Print: typed by hand');
  } finally {
    testI18n.changeLanguage(before);
  }
});

test('every permission text is translated', () => {
  const { GROUPS } = require('../lib/permissions');
  const pt = require('../locales/pt-BR.json');
  for (const group of GROUPS)
    for (const { label, description } of [group, ...group.claims])
      for (const text of [label, description]) if (text) assert.ok(pt[text], text);
});

test('user editor offers only the sections the signed-in user may change', () => {
  const { userSections, renderUserNav } = componentModule.exports;
  const as = (claims) => ({ id: 'me', username: 'me', role: 'member', permissions: { claims, printers: 'all' } });
  const admin = { id: 'a', username: 'a', role: 'admin' },
    plain = { id: 'b', username: 'b', role: 'member', permissions: { claims: {}, printers: [] } };
  assert.deepEqual(userSections(admin, plain), ['general', 'permissions', 'security', 'history']);
  assert.deepEqual(userSections(as({ 'users:manage': 'all' }), plain), ['general', 'security']);
  assert.deepEqual(userSections(as({ 'users:manage': 'all' }), admin), []);
  assert.deepEqual(userSections(as({ 'permissions:manage': 'all' }), admin), ['permissions', 'history']);
  const nav = renderUserNav({
    user: plain,
    allowed: ['general', 'security'],
    current: 'security',
    unsaved: { general: true },
  });
  assert.match(nav, /href="#settings\/users\/b\/security" aria-current="page"/);
  assert.equal((nav.match(/Unsaved changes" title/g) || []).length, 1);
  assert.doesNotMatch(nav, /Permissions/);
});

test('library row offers only what the user may do with that file', () => {
  const { renderLibraryRow, inScope } = componentModule.exports;
  const row = (more) => signedIn('operator', () => renderLibraryRow({ version: 3, ...more }));
  const all = { edit: true, share: true, versions: true, addVersion: true },
    none = { edit: false, share: false, versions: false, addVersion: false };
  const mine = row({ access: 'owner', can: all, ownerName: 'me', shares: { users: { a: 'use' } } });
  for (const label of ['Versions…', 'Share…', 'Rename, move or tag…', 'Delete…', 'Download'])
    assert.ok(mine.includes(`>${label}<`), label);
  assert.match(mine, /aria-label="Shared"/);
  assert.match(mine, /<button[^>]*title="Version 3"[^>]*>v3</);
  assert.doesNotMatch(mine, /From me/);
  const theirs = row({ access: 'use', can: none, ownerName: 'ana' });
  assert.match(theirs, /From ana/);
  assert.match(theirs, /<span class="lib-mark" title="Version 3">v3</);
  assert.match(theirs, /Request print…/);
  assert.doesNotMatch(theirs, /Versions…|Share…|Rename|Delete…/);
  assert.deepEqual(
    ['owner', 'edit', 'use', 'all'].map((access) =>
      ['mine', 'shared', 'others'].find((scope) => inScope({ access }, scope))
    ),
    ['mine', 'shared', 'shared', 'others']
  );
});

test('library shows print files under their model, sorted and filtered', () => {
  const { groupItems, sortGroups, duration } = componentModule.exports;
  const files = [
    { id: 'm', name: 'box.stl', kind: 'model', folder: 'A', addedAt: 1, size: 5 },
    { id: 'p', name: 'box_plate.gcode', kind: 'print', modelId: 'm', folder: 'B', tags: ['PETG'], addedAt: 9, estimate: '1h 5m' },
    { id: 'q', name: 'box_two.gcode', kind: 'print', modelId: 'm', folder: 'A', addedAt: 2, estimate: '2h' },
    { id: 'l', name: 'loose.gcode', kind: 'print', modelId: 'gone', addedAt: 5, size: 9 },
  ];
  const list = (...args) =>
    groupItems(files, ...args).map(({ item, prints, forced }) => [item.id, prints.map((p) => p.id).join(''), forced]);
  const none = new Set();
  assert.deepEqual(list('', none, '', 'all'), [['m', 'pq', false], ['l', '', false]]);
  // Browsing a folder that holds only the print file still finds it.
  assert.deepEqual(list('B', none, '', 'all'), [['p', '', false]]);
  // A match among the print files brings their model, with only what matches.
  assert.deepEqual(list('', new Set(['petg']), '', 'all'), [['m', 'p', true]]);
  assert.deepEqual(list('', none, '', 'model'), [['m', 'pq', false]]);
  assert.deepEqual(list('', none, '', 'print').map(([id]) => id), ['p', 'q', 'l']);
  const order = (by, desc) => sortGroups(groupItems(files, '', none, '', 'all'), { by, desc });
  assert.deepEqual(order('date', true)[0].prints.map((p) => p.id), ['p', 'q']);
  assert.equal(order('date', true)[0].item.id, 'm');
  assert.equal(order('size', true)[0].item.id, 'l');
  assert.equal(order('name', true)[0].item.id, 'l');
  // No print time goes last in both directions.
  for (const desc of [true, false]) assert.equal(order('time', desc)[1].item.id, 'l');
  assert.equal(duration('1d 2h 5m'), 93900);
  assert.equal(duration('unknown'), null);
});

test('library sidebar marks one place and counts every kind of file', () => {
  const html = componentModule.exports.renderSidebar({
    items: [
      { id: 'm', name: 'a.stl', kind: 'model', folder: 'A/B', addedAt: 1 },
      { id: 'p', name: 'a.gcode', kind: 'print', addedAt: 1 },
      { id: 's', name: 's.gcode', kind: 'print', access: 'use', addedAt: 1 },
    ],
    folders: ['A', 'A/B'],
    scope: 'mine',
    folder: 'A/B',
    canFolder: true,
  });
  assert.equal((html.match(/aria-current="true"/g) || []).length, 1);
  assert.match(html, /My files<\/span><span class="count">2</);
  assert.match(html, /Shared with me<\/span><span class="count">1</);
  assert.match(html, /aria-label="Actions for folder A\/B"/);
  assert.match(html, /aria-label="Subfolders of A"/);
});

test('bulk tagging adds and removes without repeating tags', () => {
  const { changeTags } = componentModule.exports;
  assert.deepEqual(changeTags(['PLA', 'Gift'], ['pla', 'New'], new Set(['gift'])), ['PLA', 'New']);
});

test('version history shows what is kept, pinned and removed', () => {
  const { renderVersion } = componentModule.exports;
  const item = {
    id: 'm',
    name: 'm.stl',
    addedAt: 0,
    can: { edit: true, share: true, versions: true, addVersion: true },
  };
  const base = {
    version: 1,
    current: false,
    name: 'm.stl',
    size: 10,
    sha256: 'abc',
    thumb: false,
    message: 'Thicker walls',
    by: 'ana',
    at: 1,
    restoredFrom: null,
    pinned: false,
    expiresAt: Date.UTC(2030, 0, 15),
    removedAt: null,
    prints: [],
  };
  const kept = renderVersion({ item, version: base });
  assert.match(kept, /Thicker walls/);
  assert.match(kept, /File kept until Jan 1\d, 2030/);
  assert.match(kept, />Restore</);
  assert.match(kept, />Pin</);
  assert.doesNotMatch(renderVersion({ item, version: { ...base, current: true } }), />Restore</);
  const gone = renderVersion({
    item,
    version: {
      ...base,
      expiresAt: null,
      removedAt: 5,
      prints: [{ id: 'p', name: 'p.gcode', ownerName: 'ana', removedAt: 5 }],
    },
  });
  assert.match(gone, /Thicker walls/);
  assert.match(gone, /p\.gcode · File removed on/);
  assert.doesNotMatch(gone, /download|Restore|>Pin</);
});

test('share dialog lists everyone and each person with their level', () => {
  const html = componentModule.exports.renderShare({
    people: [
      { id: 'a', username: 'ana', library: true },
      { id: 'b', username: 'bia', library: false },
    ],
    everyone: '',
    users: { a: 'edit' },
  });
  assert.equal((html.match(/<select/g) || []).length, 3);
  assert.match(html, /aria-label="Access of ana"[^>]*>.*?<option value="edit" selected="">Collaborate/);
  assert.equal((html.match(/Has no library access yet/g) || []).length, 1);
});

test('maintenance rules are written, read back and described', () => {
  const { buildRule, readRule, describeSchedule } = componentModule.exports;
  const { preview } = require('../lib/recurrence');
  assert.equal(buildRule('MONTHLY', 3, 'completion', '2027-01-31'), 'FREQ=MONTHLY;INTERVAL=3');
  const end = buildRule('MONTHLY', 1, 'fixed', '2027-01-30');
  assert.deepEqual(preview(end, 'fixed', '2027-01-30', 3), ['2027-01-30', '2027-02-28', '2027-03-30']);
  assert.deepEqual(readRule(end), { frequency: 'MONTHLY', interval: 1 });
  const leap = buildRule('YEARLY', 1, 'fixed', '2028-02-29');
  assert.deepEqual(preview(leap, 'fixed', '2028-02-29', 2), ['2028-02-29', '2029-02-28']);
  assert.deepEqual(readRule(leap), { frequency: 'YEARLY', interval: 1 });
  assert.equal(readRule('FREQ=WEEKLY;BYDAY=MO').frequency, 'custom');
  assert.equal(describeSchedule({ rrule: 'FREQ=MONTHLY;INTERVAL=3', hoursEvery: 200 }), 'Every 3 months or every 200 h of printing');
  assert.equal(describeSchedule({ rrule: null, hoursEvery: null }), 'Once');
});

test('maintenance table and notifications show their state', async () => {
  const { renderPlanTable, renderNotice, renderHeader, testI18n } = componentModule.exports;
  const plan = { id: 'p', title: 'Belts', printerName: 'Kobra', rrule: 'FREQ=MONTHLY', hoursEvery: null, dueDate: '2026-12-01', dueHours: null, daysLeft: -20, hoursLeft: null, missed: 2, status: 'overdue' };
  const table = renderPlanTable([plan]);
  for (const text of [/Belts/, /20 days late/, /2 cycles missed/, /Every month/, /data-m="overdue"/]) assert.match(table, text);
  assert.match(table, /aria-expanded="false"/);
  assert.doesNotMatch(table, /type="checkbox"|row-actions/); // only for those who manage it
  const { renderPlanActions } = componentModule.exports;
  const managed = renderPlanActions([plan]);
  assert.match(managed, /<tr id="maintenance-p"[^>]*><td class="maintenance-check"[^>]*>.*?type="checkbox"/);
  for (const label of ['Complete', 'Skip', 'Edit', 'End plan']) assert.match(managed, new RegExp(`aria-label="${label} · Belts"`));
  assert.match(renderPlanActions([plan], { p: 'checked' }), /type="checkbox"[^>]*disabled=""[^>]*checked=""/);
  assert.doesNotMatch(renderPlanActions([{ ...plan, status: 'ended' }]), /type="checkbox"|<svg/);
  assert.doesNotMatch(table, /finance-detail/);
  assert.match(renderPlanTable([plan, { ...plan, id: 'q' }], 'p', 'Plan details'), /aria-expanded="true".*?<\/tr><tr role="row"><td class="finance-detail" role="cell" colSpan="5">Plan details<\/td><\/tr><tr id="maintenance-q"/);
  const notice = { id: 1, type: 'maintenance.due', params: { title: 'Belts', printer: 'Kobra', dueDate: '2026-12-01' }, link: '#maintenance/plan/p', at: 0, read: true, pending: true, resolved: false, archived: false, snoozedUntil: null };
  const html = renderNotice(notice, '2026-12-21');
  for (const text of [/Overdue since/, />Action needed</, /aria-label="Snooze"/, /aria-label="Archive"/, /popover="auto".*>Mute ones like this</]) assert.match(html, text);
  assert.doesNotMatch(html, /Not seen|>Seen</);
  assert.match(renderNotice({ ...notice, read: false }, '2026-12-21'), /class="notice unread".*visually-hidden">Not seen</);
  assert.doesNotMatch(html, /Mark as/);
  assert.match(renderNotice({ ...notice, pending: false, resolved: true }, '2026-12-21'), />Resolved</);
  assert.match(renderHeader('member', 'maintenance'), /Management/);
  await testI18n.changeLanguage('pt-BR');
  try {
    assert.match(renderPlanTable([plan]), /20 dias de atraso.*2 ciclos perdidos/);
    assert.match(renderNotice(notice, '2026-12-21'), /Ação pendente.*Silenciar iguais a esta/);
  } finally { await testI18n.changeLanguage('en'); }
});

test('the event settings list what the account can get, by subject', () => {
  const { NOTIFICATION_GROUPS, defaultsFor } = require('../lib/notification-catalog');
  const pref = (type, own = {}) => ({ type, ...defaultsFor('operator', type), standard: defaultsFor('operator', type), ...own });
  const html = componentModule.exports.renderEvents([pref('print.paused'), pref('print.started'), pref('storage.low')]);
  for (const text of [/scope="rowgroup"><button.*?<span>Prints</, /Print paused/, /Account and system/]) assert.match(html, text);
  assert.doesNotMatch(html, /Your requests|Print resumed/); // nothing of theirs there
  const box = (label) => new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`).exec(html)[0];
  assert.match(box('Print paused · Push'), /checked=""/);
  assert.doesNotMatch(box('Print started · Push'), /checked|disabled/);
  assert.match(box('Little disk space left · Push'), /disabled=""/); // no bell, no push
  // Closed to begin with, with an example in the words of a real one.
  assert.equal((html.match(/aria-expanded="false"/g) || []).length, 2);
  assert.equal((html.match(/<tr hidden=""/g) || []).length, 3);
  assert.match(html, /1 of 1 on|2 of 2 on/);
  assert.match(html, /<strong>Print paused<\/strong><span>Phone stand · Kobra X</);
  const every = NOTIFICATION_GROUPS.flatMap((group) => group.types.map(({ type }) => pref(type)));
  assert.doesNotMatch(componentModule.exports.renderEvents(every), /undefined|NaN|Invalid Date|<span><\/span>/);
});

test('a name suggests a free username', () => {
  const { suggestUsername } = componentModule.exports;
  assert.equal(suggestUsername('Élio Maria Souza'), 'elio.souza');
  assert.equal(suggestUsername('Ana'), 'ana');
  assert.equal(suggestUsername('Carla Dias Mendes', ['carla.mendes']), 'carla.dmendes');
  assert.equal(suggestUsername('Ana Lima', ['ana.lima']), 'ana.lima-00');
  assert.equal(suggestUsername(' 123 '), '');
});

test('a new user sees the color their username gives', () => {
  const { renderColorPreview, userColor } = componentModule.exports;
  const color = userColor('ana.souza');
  assert.match(renderColorPreview(' Ana.Souza '), new RegExp(`background:${color}.*>AS<`));
  assert.doesNotMatch(renderColorPreview('ana.souza'), />[^<]*#/);
  assert.doesNotMatch(renderColorPreview(' '), /background/);
});

test('reminders light up the printer owners, or the chosen people', () => {
  const { initials, renderRecipients, textOn, userColor } = componentModule.exports;
  assert.match(userColor('ana.souza'), /^#[0-9a-f]{6}$/);
  assert.equal(userColor('Ana.Souza'), userColor('ana.souza'));
  assert.notEqual(userColor('ana.souza'), userColor('bruno.lima'));
  assert.deepEqual(['#ffffff', '#ffff00', '#000000', '#0000ff'].map(textOn), ['black', 'black', 'white', 'white']);
  assert.deepEqual(['Ana Lima', 'bruno', 'ana.maria-souza', 'élio', ''].map(initials), ['AL', 'BR', 'AS', 'ÉL', '']);
  const owners = renderRecipients(['0'], null);
  assert.match(owners, /checked=""\/><span class="avatar" aria-hidden="true"[^>]*>AL<.*bruno/);
  assert.equal(owners.match(/checked=""/g).length, 1);
  assert.match(renderRecipients([], null), /no owners set/);
  const chosen = renderRecipients(['0'], ['1']);
  assert.equal(chosen.match(/type="checkbox"/g).length, 2);
  assert.equal(chosen.match(/checked=""/g).length, 1);
});

test('power buttons follow permissions and never offer to end a print without one', () => {
  const { renderPower, renderPowerOff, renderHomeActions } = componentModule.exports;
  const user = (...claims) => ({
    id: 'a', username: 'a', role: 'member',
    permissions: { claims: Object.fromEntries(['printers:view', ...claims].map((c) => [c, 'all'])), printers: 'all' },
  });
  const printer = (state = {}, power = {}) => ({
    id: 'sim', name: 'Sim', online: true, automations: [{ id: 'x', name: 'Exhaust fan' }],
    ...state, power: { on: true, active: false, scheduled: false, error: null, ...power },
  });
  assert.doesNotMatch(renderPower(printer(), user()), /<button/);
  const off = user('printers:power-off');
  assert.match(renderPower(printer(), off), /aria-checked="true"[^>]*Click to turn it off/);
  assert.doesNotMatch(renderPower(printer(), off), /Exhaust fan|disabled/);
  assert.match(renderPower(printer(), user('printers:power-on')), /disabled/);
  assert.match(renderPower(printer(), user('printers:automations')), /Exhaust fan/);
  assert.doesNotMatch(renderPower(printer({}, { on: false }), user('printers:power-on')), /disabled/);
  assert.match(renderPower(printer({}, { on: false }), off), /disabled=""/);
  assert.match(renderPower(printer({}, { active: true, scheduled: true }), off), /after the print.*Keep on/);

  const printing = printer({}, { active: true });
  assert.doesNotMatch(renderPowerOff(printing, off), /Turn off now/);
  assert.match(renderPowerOff(printing, off), /Turn off after the print/);
  assert.match(renderPowerOff(printing, user('printers:power-off', 'printers:power-off-active')), /Turn off now and lose the print/);
  assert.match(renderPowerOff(printer({ temps: { nozzle: { cur: 180 } } }), off), /once it cools/);
  assert.doesNotMatch(renderPowerOff(printer(), off), /once it cools|after the print/);

  const form = renderHomeActions({ power: { sim: { via: 'webhook', target: '', saved: 'ha:8123' } }, automations: [] }, [{ id: 'sim', name: 'Sim' }]);
  assert.match(form, /Saved for ha:8123/);
});

test('Home Assistant button messages from the server are translated', () => {
  const pt = require('../locales/pt-BR.json');
  const source = fs.readFileSync(path.join(__dirname, '../lib/home-actions.js'), 'utf8');
  const messages = [...source.matchAll(/(?:fail\(|unschedule\(id, |[?:] )'([A-Z][^']+ [^']+)'/g)].map((m) => m[1]);
  assert.ok(messages.length >= 14, String(messages.length));
  for (const text of messages) assert.ok(pt[text], text);
});

test('the camera timeline places layers by time, with real times for printed ones', () => {
  const { timeline, frameOf } = componentModule.exports;
  const now = Date.UTC(2026, 11, 22, 12);
  // The last layer takes half the print.
  const plan = { layers: 3, time: [0, 100, 200, 400], z: [0.2, 0.4, 0.6], used: { 0: [0, 10, 20, 30] }, roughGrams: false };
  const info = { job: 'j', status: 'ready', plan, frames: 3, done: 3, times: [[2, now - 60000]], startedAt: now - 200000 };
  const line = timeline(info, { progress: 40, layer: 2, totalLayers: 3, remaining: 480 }, now);
  assert.equal(line.position, 0.4);
  assert.equal(line.grams, 16);
  assert.deepEqual([line.at(0.1).layer, line.at(0.45).layer, line.at(0.9).layer], [1, 2, 3]);
  const past = line.at(0.3);
  assert.deepEqual([past.printed, past.recorded, past.at], [true, true, now - 60000]);
  const next = line.at(0.75);
  assert.deepEqual([next.printed, next.recorded, next.layer, next.grams], [false, false, 3, 30]);
  // 0.1 of the 0.6 that's left, at the printer's own pace.
  assert.equal(Math.round((next.at - now) / 1000), 80);
  assert.deepEqual([frameOf(1, 1342, 300), frameOf(1342, 1342, 300), frameOf(2, 3, 3)], [0, 299, 1]);
});

test('without the G-code the camera timeline goes by what the printer reports', () => {
  const { timeline } = componentModule.exports;
  const now = Date.now();
  const line = timeline({ job: 'j', status: 'none', grams: 40, startedAt: now - 1000000 }, { progress: 50, layer: 50, totalLayers: 100, remaining: 1000 }, now);
  const at = line.at(0.75);
  assert.deepEqual([at.layer, at.grams, at.roughGrams], [75, 30, true]);
  assert.equal(Math.round((at.at - now) / 1000), 480);
  const bare = timeline(null, { progress: 0 }, now);
  assert.deepEqual([bare.current, bare.at(0.5).layer, bare.at(0.5).at], [null, null, null]);
});

test('the camera overlay shows the layer, the machine and whether the roll is enough', async () => {
  const { renderCameraOverlay, testI18n } = componentModule.exports;
  await testI18n.changeLanguage('pt-BR');
  try {
    const now = Date.now();
    const plan = { layers: 2, time: [0, 100, 200], z: [0.2, 0.28], used: { 0: [0, 10, 20] }, roughGrams: false };
    const info = { job: 'j', status: 'ready', plan, frames: 2, done: 2, times: [[1, now - 7200000]], filament: [{ slot: 1, grams: 20 }] };
    const printer = {
      id: 'p', status: 'printing', online: true, temps: { nozzle: { cur: 219.6, target: 220 } }, fans: { part: 80, aux: null },
      slots: [{ index: 1, color: [1, 2, 3], type: 'PLA', ready: true }],
      job: { progress: 50, layer: 1, totalLayers: 2, elapsed: 100, remaining: 100, filamentTelemetry: { slot: 1 } },
    };
    const roll = (remainingGrams, spoolmanId) => [{ printerId: 'p', slot: 1, material: 'PETG', remainingGrams, spoolmanId }];
    const { card, panel } = renderCameraOverlay(printer, info, 0.2, now, roll(12));
    assert.match(card, /Camada 1 de 2/);
    assert.match(card, /layers\/0\?job=j/);
    assert.match(card, /Impressa às/);
    assert.match(card, /há 2h 0m/);
    assert.match(card, /10 \/ 20 g/);
    assert.match(panel, /0,2 \/ 0,28 mm/);
    assert.match(panel, /220°<small> \/ 220°/);
    assert.match(panel, /Suficiente para terminar/);
    // Spoolman still counts what this print has used: 12 g is only 2 g more.
    assert.match(renderCameraOverlay(printer, info, 0.2, now, roll(12, 7)).panel, /Insuficiente para terminar/);
    const none = renderCameraOverlay(printer, { job: 'j', status: 'none' }, 0.9, now);
    assert.doesNotMatch(none.card, /<img|cam-layer-picture/);
    assert.match(none.card, /Horário estimado/);
  } finally {
    await testI18n.changeLanguage('en');
  }
});

test('the camera overlay has layouts for phones, with what matters most first', () => {
  const { layoutFor, renderCameraOverlay } = componentModule.exports;
  assert.deepEqual(
    [[390, 844], [844, 390], [820, 1180], [1440, 810], [600, 500]].map(([w, h]) => layoutFor(w, h)),
    ['tall', 'short', 'wide', 'wide', 'short']
  );
  const now = Date.now();
  const plan = { layers: 2, time: [0, 100, 200], z: [0.2, 0.4], used: { 0: [0, 10, 20] }, roughGrams: false };
  const info = { job: 'j', status: 'ready', plan, frames: 2, done: 2, times: [], filament: [{ slot: 0, grams: 20 }] };
  const printer = { id: 'p', status: 'printing', online: true, job: { progress: 50, layer: 1, totalLayers: 2, remaining: 600 } };
  const roll = [{ printerId: 'p', slot: 0, material: 'PLA', remainingGrams: 100 }];
  const panel = (layout) => renderCameraOverlay(printer, info, 0.2, now, roll, layout).panel;
  assert.match(panel('wide'), /cam-layer-picture/);
  const short = panel('short');
  assert.doesNotMatch(short, /cam-layer-picture/);
  assert.ok(short.indexOf('Enough to finish') < short.indexOf('Height'));
  assert.doesNotMatch(panel('tall'), /cam-layer-picture|<header>/);
});

test('segmented control marks the selected option and places the highlight on it', () => {
  const { renderSegmented } = componentModule.exports;
  const html = renderSegmented('c');
  assert.match(html, /role="group" aria-label="View" style="--segments:3;--at:2"/);
  assert.match(html, /segmented-thumb/);
  assert.match(html, /aria-pressed="false">A<.*aria-pressed="false">B<.*aria-pressed="true">C</);
  assert.doesNotMatch(renderSegmented('x'), /segmented-thumb/);
});

test('cancel is offered on any print or only on the person’s own', () => {
  const { mayStop } = componentModule.exports;
  const user = (scope) => ({ id: 'a', role: 'member', permissions: { claims: scope ? { 'print:cancel': scope } : {}, printers: 'all' } });
  assert.deepEqual(['all', 'own', null].map((scope) => mayStop(user(scope), {})), [true, false, false]);
  assert.deepEqual(['all', 'own', null].map((scope) => mayStop(user(scope), { ownJob: 'j' })), [true, true, false]);
});

test('the request timeline names every step in order', () => {
  const html = componentModule.exports.renderTimeline([
    { kind: 'submitted', at: 1, version: 1, actor: 'ana', file: 'part.gcode', note: 'Thanks' },
    { kind: 'moved', at: 2, version: 1, actor: 'op', from: 3, to: 1, note: 'Urgent' },
    { kind: 'dispatch-sending', at: 3, version: 1, actor: 'op' },
    { kind: 'print-completed', at: 4, version: 1, actor: null },
  ]);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.ok(html.indexOf('Request submitted') < html.indexOf('Position 3 to 1') && html.indexOf('Urgent') < html.indexOf('Print completed'));
});

test('closing a print asks for a decision only when it can be closed', () => {
  const { renderClosing, renderFinalCosts } = componentModule.exports;
  const roll = { roll: 'spool:1', material: 'PLA', spoolmanId: 1, grams: 10, shared: true, stock: 'missing' };
  const data = { closed: null, blocks: ['missing'], revision: 1, consumerName: 'ana', rolls: [roll], otherCents: 90, people: [{ id: 'b', username: 'bia' }] };
  const blocked = renderClosing(data);
  assert.match(blocked, /Not taken from stock/);
  assert.doesNotMatch(blocked, /<form/);
  const ready = renderClosing({ ...data, blocks: [] });
  assert.match(ready, /value="0,90"/);
  assert.match(ready, /name="creditor"/);
  assert.doesNotMatch(ready, /name="reason"/);
  assert.match(renderClosing({ ...data, blocks: [], decide: true }), /name="reason"/);
  assert.match(renderFinalCosts([{ version: 1, outcome: 'completed', state: 'pending' }]), /Awaiting closing/);
});

test('messages about closing and stopping prints are translated', () => {
  const pt = require('../locales/pt-BR.json'), en = require('../locales/en.json');
  const source = fs.readFileSync(path.join(__dirname, '../lib/closings.js'), 'utf8');
  const messages = [...source.matchAll(/fail\('([^']+ [^']+)'/g)].map((m) => m[1]);
  assert.ok(messages.length >= 8, String(messages.length));
  for (const text of [...messages, 'You can only stop your own prints', 'Another print is running now. Check it and try again.'])
    assert.ok(pt[text] && en[text], text);
});

test('the spools page opens the tab in the address, among those the person may see', () => {
  const before = { window: global.window, location: global.location };
  const render = (hash, role) => {
    global.location = { hash };
    return signedIn(role, () => componentModule.exports.renderSpoolsPage());
  };
  try {
    const first = render('#spools', 'admin');
    assert.match(first, /href="#spools\/filaments" aria-current="page"/);
    for (const tab of ['filaments', 'usage', 'expenses']) {
      const html = render('#spools/' + tab, 'admin');
      assert.match(html, new RegExp(`href="#spools/${tab}" aria-current="page"`));
      assert.equal(html.match(/aria-current/g).length, 1);
    }
    const viewer = render('#spools/reserves', 'viewer');
    assert.match(viewer, /href="#spools\/filaments" aria-current="page"/);
    assert.doesNotMatch(viewer, /#spools\/reserves|Register spool/);
  } finally {
    global.window = before.window;
    global.location = before.location;
    if (before.window === undefined) delete global.window;
    if (before.location === undefined) delete global.location;
  }
});

test('spool reserves split each owner into balance, own use and what others printed', () => {
  const { reserveShares, renderSpoolDetails } = componentModule.exports;
  const owner = (id, name, remaining, spool = 5) => ({ spool, owner: id, ownerName: name, paid: 100, initial: 500000, remaining });
  const use = (consumer, name, from, mg, spool = 5) => ({ spool, owner: from, consumer, consumerName: name, mg });
  const report = {
    reserves: [owner('a', 'Alice', 10000), owner('b', 'Bruno', 400000), owner('d', 'Dora', 0), owner('z', 'Zoe', 9000, 6)],
    totals: [],
    usage: [
      use('b', 'Bruno', 'b', 60000),
      use('c', 'Caio', 'b', 30000), // has no reserve of their own
      use('c', 'Caio', 'b', 5000),
      use('a', 'Alice', 'b', 5000),
      use('b', 'Bruno', 'b', 7000, 6),
    ],
  };
  const shares = reserveShares(5, report);
  assert.deepEqual(shares.map((s) => [s.owner, s.remaining, s.own, s.taken, s.total]), [
    ['b', 400000, 60000, 40000, 500000],
    ['a', 10000, 0, 0, 10000],
    ['d', 0, 0, 0, 0],
  ]);
  assert.deepEqual(Array.from(shares[0].others.values()), [{ name: 'Caio', mg: 35000 }, { name: 'Alice', mg: 5000 }]);
  const html = renderSpoolDetails({ id: 5, filament: { id: 1 } }, report);
  assert.match(html, /Filament reserves · 410 g/);
  assert.match(html, /flex-grow:500000.*Bruno.*400 g.*−60 g own prints.*−40 g others’ prints.*flex-grow:10000.*Alice.*10 g/);
  assert.match(html, /No balance: Dora/);
  assert.doesNotMatch(html, /Zoe|NaN/);
});

test('usage awaiting assignment names the filament and the print instead of their ids', () => {
  const { renderPendingUsage, search } = componentModule.exports;
  const usage = {
    job: 'f09181ed-f3db', spool: 4, grams: 62.4, matches: ['r'],
    print: {
      item: 'Spiral vase', file: 'vase.gcode', printer: 'Kobra X', startedAt: 1797768000302, endedAt: 1797780907649,
      seconds: 12848, outcome: 'completed', library: { id: 'lib', version: 2 }, request: null,
    },
  };
  const props = {
    spool: { id: 4, filament: { id: 1, name: 'Ocean', material: 'PLA' } },
    requests: ['r', 'other'].map((id) => ({ id, title: 'Asked ' + id, version: 1, ownerName: 'Bia', fileName: 'vase.stl', created: 1 })),
    users: [{ id: 'a', username: 'alice' }],
  };
  const open = renderPendingUsage({ usage, ...props });
  assert.match(open, /src="\/api\/library\/lib\/versions\/2\/thumb"/);
  assert.match(open, /62\.4 g.*PLA · Ocean.*Spool #4.*Who was it for\?.*Spiral vase.*Start: 12\/\d+\/26.*End: 12\/\d+\/26.*Kobra X/);
  assert.match(open, /Search partners or requests.*disabled=""[^>]*>Confirm usage/);
  assert.doesNotMatch(open, /f09181ed|Completed/);
  const known = renderPendingUsage({ usage: { ...usage, consumer: 'c', consumerName: 'Carla' }, ...props });
  assert.match(known, /62\.4 g.*Spool #4.*Carla.*Spiral vase/);
  assert.doesNotMatch(known, /Search partners|disabled=""/);
  const gone = renderPendingUsage({ usage: { ...usage, print: null }, ...props, spool: undefined });
  assert.match(gone, /Spool #4.*Print removed from the log/);
  const failed = renderPendingUsage({ usage: { ...usage, print: { ...usage.print, outcome: 'failed' } }, ...props });
  assert.match(failed, /Spiral vase.*Failed/);
  const loose = renderPendingUsage({ usage: { ...usage, matches: [] }, ...props });
  assert.match(loose, /Search partners"/);
  assert.match(loose, /Printed without a linked request/);
  assert.deepEqual(search(['Vaso Espiral bia', 'Suporte bia'], 'BIA espirál', (t) => t), ['Vaso Espiral bia']);
});

test('charges name and link the spool and the print, and can be filtered and sorted', () => {
  const { describeCharges, everyCharge, findCharges, renderSpoolUsage } = componentModule.exports;
  const now = new Date(2026, 11, 22, 12).getTime(), day = 86400000;
  const row = (job, spool, consumer, owner, mg, cents, age, print) => ({
    job, spool, consumer, consumerName: consumer, owner, ownerName: owner, mg, cents, created: now - age * day, print,
  });
  const usage = [
    { ...row('job-1', 4, 'ana', 'admin', 52400, 497, 1, { title: 'Star', file: 'star.gcode', printer: 'Kobra X', own: false, listed: true }), request: 'req-1', version: 2 },
    row('job-2', 3, 'ana', 'ana', 36750, 404, 10, { own: false, listed: false }),
    row('job-3', 10, 'carla', 'admin', 4000, 1200, 40),
  ];
  const rolls = [{ id: 4, filament: { id: 1, name: 'Océano', material: 'PLA' } }, { id: 3, archived: true, filament: { id: 2, name: 'Red', material: 'PETG' } }];
  const rows = describeCharges(usage, rolls);
  const jobs = (view) => findCharges(rows, { ...everyCharge, ...view }, now).map((r) => r.job);
  assert.deepEqual(jobs({}), ['job-1', 'job-2', 'job-3']);
  assert.deepEqual(jobs({ sort: 'cost' }), ['job-3', 'job-1', 'job-2']);
  assert.deepEqual(jobs({ sort: 'charge', desc: false }), ['job-2', 'job-1', 'job-3']); // own filament costs nothing
  assert.deepEqual(jobs({ query: 'oceano star' }), ['job-1']);
  assert.deepEqual(jobs({ consumer: 'ana', owner: 'admin' }), ['job-1']);
  assert.deepEqual(jobs({ spool: '3' }), ['job-2']);
  assert.deepEqual(jobs({ period: '30' }), ['job-1', 'job-2']);
  const html = signedIn('admin', () => renderSpoolUsage({ usage, rolls, listed: (id) => id === 4 }));
  assert.match(html, /href="#spools\/filaments\/4">PLA · Océano<.*Spool #4.*href="#jobs\/print\/job-1">Star<.*Kobra X.*href="#request\/req-1">Request v2</);
  assert.match(html, /PETG · Red.*Print removed from the log/);
  assert.match(html, /Someone else’s print/);
  assert.doesNotMatch(html, /filaments\/3|print\/job-[23]|>job-/);
  assert.match(html, /aria-sort="descending"/);
  assert.doesNotMatch(html, /<select/);
  assert.match(html, />Consumer<\/button><span aria-hidden="true">\/<.*>Reserve owner<\/button><\/span><\/th>.*>Material cost<\/button><span aria-hidden="true">\/<.*>Original charge<\/button><\/span><\/th>/);
  assert.match(html, /role="combobox"[^>]*aria-label="Consumer"[^>]*>.*?All consumers.*role="option" aria-selected="true".*?All consumers/);
  assert.match(html, /<tfoot.*93\.15 g/);
});

test('typing in a list goes to the next option that starts with it', () => {
  const { typeAhead } = componentModule.exports;
  const options = ['Todos', 'Ágata', 'admin', 'ana.souza'].map((text) => ({ id: text, text }));
  assert.equal(typeAhead(options, 'a', 1), 1);
  assert.equal(typeAhead(options, 'a', 4), 1); // around the end
  assert.equal(typeAhead(options, 'AN', 1), 3);
  assert.equal(typeAhead(options, 'z', 0), -1);
});

test('consumption adds up by person or spool, apart from what was not charged', () => {
  const { describeCharges, groupCharges, renderSpoolUsage } = componentModule.exports;
  const row = (job, spool, consumer, owner, mg, cents, more) => ({
    job, spool, consumer, consumerName: consumer, owner, ownerName: owner, mg, cents, created: 1, partner: true, print: { title: job, own: consumer === 'ana', listed: true }, ...more,
  });
  const free = { free: true, partner: false };
  const usage = [
    row('one', 3, 'ana', 'admin', 30000, 300), row('one', 3, 'ana', 'ana', 10000, 100), row('two', 4, 'ana', 'admin', 5000, 0, { free: true }),
    row('three', 3, 'diego', 'admin', 20000, 0, free), row('three', 3, 'diego', 'ana', 20000, 0, free),
  ];
  const brief = (by) => groupCharges(describeCharges(usage, []), by).map((g) => [g.key, g.prints, g.mg, g.own, g.cents, g.charge, g.free, g.allFree]);
  assert.deepEqual(brief('consumer'), [['ana', 2, 45000, 10000, 400, 300, 1, false], ['diego', 1, 40000, 0, 0, 0, 1, true]]);
  assert.deepEqual(brief('spool'), [['3', 2, 80000, 10000, 400, 300, 1, false], ['4', 1, 5000, 0, 0, 0, 1, true]]);
  const all = signedIn('admin', () => renderSpoolUsage({ usage, rolls: [], listed: () => true }));
  const summary = all.slice(all.indexOf('summary-table'), all.indexOf('charges-table'));
  assert.match(summary, /aria-expanded="false" aria-label="Spools used by ana\. 10 g came from people’s own filament and 35 g from filament other people paid for\.".*1 not charged.*#statement\/general\/ana">View statement<.*diego.*No charge.*Total.*>3<.*85 g/);
  assert.doesNotMatch(summary, /general\/diego/); // not a partner, so there's no statement
  const own = signedIn('member', () => renderSpoolUsage({ usage, rolls: [], listed: () => true }));
  const mine = own.slice(own.indexOf('summary-table'), own.indexOf('charges-table'));
  assert.match(mine, /ana.*#statement\/detail/);
  assert.doesNotMatch(mine, /diego/); // only part of what others used is known
});


test('filament panel formats floating-point spool weights', () => {
  const { renderFilamentWeight } = componentModule.exports;
  assert.match(renderFilamentWeight(216.10000000000002, 22), /216\.1 g left/);
  assert.match(renderFilamentWeight(216.10000000000002, null), /216\.1 g/);
  assert.match(renderFilamentWeight(null, null), /— g/);
});


test('spool selection and adjustment format fractional weights', () => {
  const { renderSpoolWeightOptions, renderRollAdjustment } = componentModule.exports;
  assert.match(renderSpoolWeightOptions(), /216\.1 g/);
  assert.match(renderRollAdjustment(), /estimated 216\.1 g left of 1,000 g/);
});
