const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');

const entry = path.join(__dirname, '..', 'frontend', 'test-entry.tsx');
const output = esbuild.buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', external: ['react', 'react-dom', 'react-dom/server'], write: false });
const componentModule = new Module(path.join(__dirname, 'frontend-components.cjs'), module);
componentModule.filename = path.join(__dirname, 'frontend-components.cjs');
componentModule.paths = module.paths;
componentModule._compile(output.outputFiles[0].text, componentModule.filename);
const { renderRequest, renderActivity, renderExpenseDialog, renderAtoms, renderTimelapses, renderPrinter, renderSlot, renderPrinterFiles } = componentModule.exports;

test('request cards show available G-code estimates', () => {
  const item = { id: 'request', ownerId: 'owner', title: 'Part', notes: '', status: 'pending', fileName: 'part.gcode', version: 1, createdAt: 0, estimate: '2h 5m', material: 'PLA', grams: 15.7 };
  const html = renderRequest(item, { id: 'owner', role: 'member', username: 'owner' });
  assert.match(html, /2h 5m/);
  assert.match(html, /PLA/);
  assert.match(html, /15.7 g/);
});

test('request components expose actions according to role and ownership', () => {
  const item = { id: 'request', ownerId: 'owner', title: '<unsafe>', notes: 'A short description', status: 'pending', fileName: 'part.stl', version: 1, createdAt: 0, decisionReason: null };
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

test('statement components render escaped entries and pagination controls', () => {
  const html = renderActivity([{ id: 'entry-1', kind: 'payment', description: '<unsafe>', cents: -100, createdAt: 0 }], 0, false);
  assert.match(html, /&lt;unsafe&gt;/);
  assert.match(html, /entry-1/);
  assert.match(html, /Payment/);
  assert.match(html, /Page 1/);
  assert.match(html, /disabled/);
  assert.match(renderActivity([], 10, true), /Page 2/);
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
    const html = renderPrinter();
    assert.match(html, /Simulated printer/);
    assert.match(html, /part.gcode/);
    assert.match(html, /35%/);
    assert.match(html, />Pause</);
    assert.match(html, />Cancel</);
  } finally { delete global.window; }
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
  const html = renderPrinterFiles();
  assert.match(html, /Files on Simulator/);
  assert.match(html, /Upload from computer/);
  assert.match(html, /Print after upload/);
  assert.match(html, /Filter files/);
});

test('job log filters and totals preserve completed and failed job accounting', () => {
  const { filterJobs, summarizeJobs } = componentModule.exports;
  const base = { printerId: 'sim', printerName: 'Simulator', file: 'part.gcode', item: 'Part', startedAt: Date.now(), quantity: 2, printSeconds: 3600, grams: 20 };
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
  assert.deepEqual(selectItems(files, 'Parts', new Set(['pla']), 'bracket').map((item) => item.id), ['a']);
  assert.deepEqual(selectItems(files, noFolder, new Set(), '').map((item) => item.id), ['c']);
  assert.match(sliceSummary({ sliceSettings: { process: 'Fine @ Printer', options: { infill: 15, brim: true } } }), /Fine, 15% infill, brim/);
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
  const html = componentModule.exports.renderLibraryRow();
  assert.match(html, /sliced for another printer/);
  assert.match(html, /disabled=""[^>]*>Send/);
  assert.match(html, /disabled=""[^>]*>Print/);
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

test('slicing dialog presents basic and advanced settings for simulated printer', () => {
  global.window = { PrinterDashboard: { list: () => [{ id: 'sim', name: 'Simulator', online: true, status: 'idle', capabilities: { files: true } }] }, LibraryBridge: { snapshot: () => ({ slicer: { printers: ['sim'] } }) } };
  global.localStorage = { getItem: () => null };
  try {
    const html = componentModule.exports.renderSliceDialog();
    assert.match(html, /Slice test.stl/);
    assert.match(html, /Simulator/);
    assert.match(html, /Infill pattern/);
    assert.match(html, /Vase mode/);
  } finally { delete global.window; delete global.localStorage; }
});

test('React header reflects role, connection, and selected section', () => {
  const admin = componentModule.exports.renderHeader('admin', 'settings');
  assert.match(admin, /class="menu-trigger" href="#settings" aria-current="true"/);
  assert.match(admin, /class="conn live"/);
  assert.match(admin, /alex/);
  const member = componentModule.exports.renderHeader('member', 'printers');
  assert.doesNotMatch(member, /href="#settings"/);
  assert.match(member, /data-menu-trigger="production" aria-expanded="false" aria-current="true"/);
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
    HubChrome: { snapshot: () => ({ user: { id: 'a', username: 'alex', role: 'admin' }, hub: null, slicer: null, live: false }) },
    PrinterDashboard: { list: () => [], recording: () => false },
    ControlBridge: { spools: () => [] },
    LibraryBridge: { snapshot: () => ({ library: [], folders: [], slicer: { available: false, printers: [] } }) },
  };
  global.location = { hash: '#jobs' };
  global.localStorage = { getItem: () => null };
  global.document = { body: { dataset: { role: 'admin' } } };
  try {
    const html = componentModule.exports.renderApp();
    assert.match(html, /data-menu-trigger="production" aria-expanded="false" aria-current="true"/);
    assert.match(html, /data-view="jobs"><div id="fork-jobs"/);
    assert.match(html, /data-view="library" hidden=""/);
    assert.match(html, /Add past prints/);
  } finally { delete global.window; delete global.location; delete global.localStorage; delete global.document; }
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
  const items = [{ id: 'a', position: 1 }, { id: 'b', position: 2 }, { id: 'c', position: 3 }];
  const moved = moveQueueItem(items, 'a', 2);
  assert.deepEqual(moved.map(({ id, position }) => [id, position]), [['b', 1], ['c', 2], ['a', 3]]);
  assert.deepEqual(items.map(({ id }) => id), ['a', 'b', 'c']);
  assert.equal(moveQueueItem(items, 'missing', 1), items);
  assert.equal(moveQueueItem(items, 'b', 1), items);
  assert.equal(dropIndex([100, 200], 80), 0);
  assert.equal(dropIndex([100, 200], 150), 1);
  assert.equal(dropIndex([100, 200], 250), 2);
});

test('queue exposes accessible handles only when reordering is allowed and marks a pending item', () => {
  const items = [{ id: 'a', title: 'First', position: 1 }, { id: 'b', title: 'Second', position: 2 }];
  const operator = componentModule.exports.renderQueue(items, true, 'b');
  assert.match(operator, /aria-label="Reorder First, position 1 of 2"/);
  assert.match(operator, /is-pending/);
  assert.match(operator, /Saving…/);
  assert.match(operator, /keyboard, press Space/);
  const member = componentModule.exports.renderQueue([{ position: 1, mine: false }], false);
  assert.match(member, /Another member’s request/);
  assert.doesNotMatch(member, /queue-handle/);
});

test('local request previews support model files and release the temporary source URL', async () => {
  const { supportsFilePreview, createFilePreview } = componentModule.exports;
  assert.equal(supportsFilePreview({ name: 'part.STL', size: 1024 }), true);
  assert.equal(supportsFilePreview({ name: 'part.3mf', size: 1024 }), true);
  assert.equal(supportsFilePreview({ name: 'part.gcode', size: 1024 }), false);
  assert.equal(supportsFilePreview({ name: 'part.stl', size: 21 * 1024 * 1024 }), true);
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const released = [], image = new Blob(['image']);
  URL.createObjectURL = () => 'blob:local-model';
  URL.revokeObjectURL = (url) => released.push(url);
  global.window = { Preview: { thumbnail: async (item) => { assert.equal(item.url, 'blob:local-model'); assert.equal(item.name, 'part.stl'); return image; } } };
  try {
    assert.equal(await createFilePreview({ name: 'part.stl', size: 1024 }), image);
    global.window.Preview.thumbnail = async () => { throw new Error('Cannot render'); };
    await assert.rejects(createFilePreview({ name: 'part.stl', size: 1024 }), /Cannot render/);
    assert.deepEqual(released, ['blob:local-model', 'blob:local-model']);
  } finally { URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke; delete global.window; }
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
    const printer = renderPrinter();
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
  const options = { colors: [{ index: 0, grams: 6.5 }, { index: 1, grams: 4 }], slots: [{ index: 1, roll: { id: 'roll', remainingGrams: 10 } }] };
  assert.deepEqual(componentModule.exports.shortageDetails(options, { 0: '1', 1: '1' }), [{ slot: 1, rollId: 'roll', requiredGrams: 10.5, remainingGrams: 10 }]);
});
