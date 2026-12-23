const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { FlashForgeDriver } = require('./drivers/flashforge');
const { AnycubicDriver } = require('./drivers/anycubic');
const { MockDriver } = require('./drivers/mock');
const { MoonrakerDriver } = require('./drivers/moonraker');
const { OctoPrintDriver } = require('./drivers/octoprint');
const { PrusaLinkDriver } = require('./drivers/prusalink');
const { PrinterStore } = require('./lib/printers');
const { Timelapses } = require('./lib/timelapse');
const { storageReport } = require('./lib/storage');
const { JobLog, planFilamentUse } = require('./lib/jobs');
const { Library, folderPath, projectFilaments } = require('./lib/library');
const { checkFile } = require('./lib/compat');
const { SpoolStore } = require('./lib/spools');
const { Spoolman, describePurchase } = require('./lib/spoolman');
const { SpoolmanSync } = require('./lib/spoolman-sync');
const { AuthStore, allowed } = require('./lib/auth');
const { ExpenseStore } = require('./lib/expenses');
const { spoolOutline } = require('./lib/spool-accounts');
const { PrintRequests } = require('./lib/print-requests');
const { RequestCosts } = require('./lib/request-costs');
const { Attempts } = require('./lib/attempts');
const { Closings } = require('./lib/closings');
const { Dispatch } = require('./lib/dispatch');
const { FilamentAssessment } = require('./lib/filament-assessment');
const { validatePrint, validateBalance } = require('./lib/print-validation');
const { FilamentTelemetry } = require('./lib/filament-telemetry');
const { SpoolDebits } = require('./lib/spool-debits');
const { AutoUsage } = require('./lib/auto-usage');
const { readUsage, stoppedUsage } = require('./lib/gcode-usage');
const { LayerPreviews } = require('./lib/layer-preview');
const { PermissionAudit } = require('./lib/permission-audit');
const { Maintenance, MAX_FILE_BYTES } = require('./lib/maintenance');
const recurrence = require('./lib/recurrence');
const { Notifications } = require('./lib/notifications');
const { Push } = require('./lib/push');
const { describeNotification } = require('./lib/notification-text');
const { byType, defaultsFor } = require('./lib/notification-catalog');
const { Notifier } = require('./lib/notifier');
const { can, canAny, allPrinters, canPrinter, covers, CONTROL_ACTIONS } = require('./lib/permissions');
const { HomeAssistant } = require('./lib/homeassistant-settings');
const { HomeActions } = require('./lib/home-actions');
const { version: HUB_VERSION, released: HUB_RELEASED } = require('./package.json');

// Printer types offered in Settings → Printers, in that order.
const DRIVERS = {
  moonraker: MoonrakerDriver,
  octoprint: OctoPrintDriver,
  prusalink: PrusaLinkDriver,
  flashforge: FlashForgeDriver,
  anycubic: AnycubicDriver,
  mock: MockDriver,
};

// ---- Config ------------------------------------------------------------------

const argIdx = process.argv.indexOf('--config');
const configPath = path.resolve(
  __dirname,
  argIdx > -1 ? process.argv[argIdx + 1] : process.env.CONFIG_PATH || 'config.json'
);
if (!fs.existsSync(configPath)) {
  fs.copyFileSync(path.join(__dirname, 'config.example.json'), configPath);
  console.log(`Created ${path.basename(configPath)} from the example.`);
}
// "${NAME}" in config values is replaced by the NAME environment variable
// (empty when unset), so values can come from the environment (e.g. Docker).
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'), (_key, value) => {
  if (typeof value !== 'string') return value;
  return value.replace(/\$\{(\w+)\}/g, (_m, name) => {
    return process.env[name] ?? '';
  });
});
const port = Number(process.env.PORT) || config.port || 3000;

// Job log lives next to the config, e.g. data/ for config.json, data-demo/ for the demo.
const dataDir =
  process.env.DATA_DIR || config.dataDir
    ? path.resolve(__dirname, process.env.DATA_DIR || config.dataDir)
    : path.join(
        __dirname,
        path.basename(configPath) === 'config.json'
          ? 'data'
          : `data-${path.basename(configPath, '.json').replace(/^config\.?/, '') || 'alt'}`
      );
const jobs = new JobLog(dataDir);
const library = new Library(dataDir);
library.startThumbs();
const spools = new SpoolStore(dataDir, jobs);
function resolveBuyer(body) {
  if (body.buyerIds !== undefined && (body.buyerId !== undefined || !Array.isArray(body.buyerIds) || body.buyerIds.length !== 1)) return null;
  const id = body.buyerId ?? body.buyerIds?.[0];
  return auth.listUsers().find(user=>user.id===id && user.role!=='viewer');
}

const spoolman = new Spoolman(process.env.SPOOLMAN_URL || config.spoolmanUrl);
const auth = new AuthStore(dataDir);
const expenses = new ExpenseStore(dataDir);
const permissionAudit = new PermissionAudit(expenses.db);
auth.audit = (entry, save) => permissionAudit.record(entry, save);
if (auth.users.some((u) => u.partner === undefined)) {
  for (const u of auth.users) u.partner ??= u.role !== 'viewer' && expenses.shared.hasAssets(u.id);
  auth.save();
}
library.quota = (id) => {
  const mb = auth.getUser(id)?.quotaMb;
  return mb == null ? null : mb * 1024 * 1024;
};
const isPartner = (id) => auth.getUser(id)?.partner === true && auth.getUser(id).role !== 'viewer';
const partners = () =>
  auth
    .listUsers()
    .filter((u) => u.partner)
    .map(({ id, username }) => ({ id, username }));
const memberName = (id) => auth.getUser(id)?.username || 'Former member';
const seesAllCosts = (user) => can(user, 'costs:view', 'all');
// Printers someone may record costs for: the ones they can see or partly own.
const expensePrinters = (user) =>
  [...printers.values()]
    .map(({ state }) => ({ id: state.id, name: state.name }))
    .filter(
      ({ id }) =>
        seesAllCosts(user) || canPrinter(user, id) || expenses.assets.current(id).owners.some((o) => o.id === user.id)
    );
const filamentAssessment = new FilamentAssessment(expenses.db);
const filamentTelemetry = new FilamentTelemetry(expenses.db);
const spoolDebits = new SpoolDebits(expenses.db, spoolman);
const printRequests = new PrintRequests(expenses.db, (id) => auth.getUser(id)?.username, {
  dispatching: (id) => !!dispatch.activeForRequest(id),
});
const requestCosts = new RequestCosts(expenses.db, printRequests, spoolman);
const dispatch = new Dispatch(expenses.db, printRequests, {
  dequeued: (row) => {
    tell(() => notifier.queueChanged(row.actorId));
    queueNews();
  },
});
const attempts = new Attempts(expenses.db, {
  requests: printRequests, assessment: filamentAssessment, telemetry: filamentTelemetry, debits: spoolDebits,
  name: (id) => auth.getUser(id)?.username,
});
const closings = new Closings(expenses, {
  attempts, costs: requestCosts, debits: spoolDebits, name: (id) => auth.getUser(id)?.username,
});
const followJobs = (work) => {
  try {
    work();
  } catch (err) {
    console.error('Could not keep the record of a print:', err.message);
  }
};
followJobs(() => attempts.follow(jobs.jobs));
jobs.startedAnew = (printerId, file, since) => (dispatch.waiting(printerId, file, Date.now())?.sentAt || 0) > since;
const printerStore = new PrinterStore(dataDir, DRIVERS, config.printers || []);
const timelapses = new Timelapses(dataDir);
const printers = new Map(); // id -> running driver
// The library's copy of the file a job prints, in the version it started with.
function jobFile(job) {
  const ref = job.libraryFile;
  if (ref === null) return null; // a request's own file, not the library's with the same name
  const item = ref ? library.at(library.get(ref.id), ref.version) : library.findByName(job.file);
  return item && item.kind !== 'model' ? item : null;
}
// The STL a job's file was sliced from, for the simulator's camera. Files sliced
// elsewhere are matched to their owner's model of the same name.
const MAX_CAMERA_MODEL = 20 * 1024 * 1024;
function jobModel(job) {
  try {
    const print = jobFile(job), whole = print && library.get(print.id);
    if (!print || whole.plate || whole.copies > 1) return null;
    const stem = print.name.toLowerCase();
    const model = whole.modelId
      ? library.at(library.get(whole.modelId), whole.modelVersion)
      : library.items.find((i) => i.kind === 'model' && i.ownerId === whole.ownerId && /\.stl$/i.test(i.name) && stem.startsWith(`${i.name.slice(0, -4).toLowerCase()}_`));
    if (!model || !/\.stl$/i.test(model.name)) return null;
    const file = library.filePath(model);
    return fs.statSync(file).size <= MAX_CAMERA_MODEL ? { key: `${model.id}-${model.version}`, item: model.id, file } : null;
  } catch {
    return null; // deleted since
  }
}
const layerPreviews = new LayerPreviews(dataDir, {
  libraryFile(job) {
    try {
      const item = jobFile(job);
      const file = item && library.filePath(item);
      return file && fs.existsSync(file) ? { file, name: item.name } : null;
    } catch {
      return null; // deleted since
    }
  },
});
const maintenance = new Maintenance(expenses, dataDir, (id) =>
  jobs.jobs.reduce((sum, j) => (j.printerId === id && !j.manual ? sum + (j.printSeconds || 0) : sum), 0)
);
const push = new Push(expenses.db, {
  sessionAlive: (id, userId) => auth.sessions.some((s) => s.id === id && s.userId === userId && s.expiresAt > Date.now()),
});
const notifications = new Notifications(expenses.db, {
  changed: (users) => broadcast('notifications', users),
  push: sendPush,
  defaults: (user, type) => defaultsFor(auth.getUser(user)?.role, type),
});

// ---- Live updates (Server-Sent Events) ---------------------------------------

const clients = new Map(); // live event stream -> session and user
const mediaStreams = new Map(); // open camera response -> session and user
// Finished jobs cleared from the hub (Clear): printer id -> file. The printer
// shows as ready until it reports something else (a new job, or idle itself).
const cleared = new Map();
const view = (state) => homeActions.decorate(withoutCleared(state));
function withoutCleared(state) {
  const file = cleared.get(state.id);
  if (file === undefined) return state;
  if (state.status !== 'completed' || (state.job?.file || '') !== file) {
    cleared.delete(state.id);
    return state;
  }
  return { ...state, status: 'idle', job: null };
}
const snapshot = () => [...printers.values()].map((p) => view(p.state));

// ---- What each user may see ----------------------------------------------------

const printersFor = (user, list = snapshot()) =>
  can(user, 'printers:view') ? list.filter((p) => canPrinter(user, p.id)).map((p) => withOwnJob(user, p)) : [];
// The print running on a printer, when it's confirmed as made for this user.
function ownJob(user, printerId) {
  const open = jobs.openJob(printerId);
  return open && attempts.owner(open.id) === user.id ? open.id : null;
}
// Tells those who can only stop their own prints whether this is one of them.
function withOwnJob(user, state) {
  if (!can(user, 'print:cancel') || can(user, 'print:cancel', 'all')) return state;
  const id = ownJob(user, state.id);
  return id ? { ...state, ownJob: id } : state;
}
// Who a print is for decides who may stop it, so their page has to know.
const ownerNews = (job) => {
  const printer = job && jobs.openJob(job.printerId)?.id === job.id && printers.get(job.printerId);
  if (printer) broadcast('printer', view(printer.state));
};
// Records tied to a printer. Without a printer (or with one since removed) they
// are only for people who can see every printer.
const onVisiblePrinter = (user, record) => allPrinters(user) || (!!record.printerId && canPrinter(user, record.printerId));
function jobsFor(user, list = jobs.list()) {
  if (!can(user, 'history:view')) return [];
  if (can(user, 'history:view', 'all')) return allPrinters(user) ? list : list.filter((j) => onVisiblePrinter(user, j));
  const own = attempts.jobsOf(user.id); // confirmed as theirs
  return list.filter((j) => own.has(j.id) && onVisiblePrinter(user, j));
}
// Library files are private to their owner, who can share them.
const seesItem = (user, item) =>
  can(user, 'library:view', 'all') || (can(user, 'library:view') && !!library.access(item, user.id));
const ownsItem = (user, item) => item.ownerId === user.id;
const managesItem = (user, item) =>
  can(user, 'library:manage', 'all') || (can(user, 'library:manage') && ownsItem(user, item));
const sharesItem = (user, item) =>
  can(user, 'library:share') && (ownsItem(user, item) || can(user, 'library:manage', 'all'));
// Older versions and who made them: for those who work on the file.
const seesVersions = (user, item) =>
  can(user, 'library:view', 'all') || (can(user, 'library:view') && ['owner', 'edit'].includes(library.access(item, user.id)));
const addsVersions = (user, item) =>
  !item.modelId &&
  can(user, 'library:upload') &&
  (can(user, 'library:manage', 'all') || ['owner', 'edit'].includes(library.access(item, user.id)));
const userName = (id) => auth.getUser(id)?.username || null;
// A library entry as one user may see it: without their colleagues' folders,
// sharing and history, or the names of printers they can't see.
function itemFor(user, item) {
  const { versions, shares, folder, message, versionBy, restoredFrom, pinned, unpinnedAt, plate, ...shown } = item;
  const share = sharesItem(user, item);
  const viaFolder = share && library.folderGrants(item);
  const sharedFolder = library.sharedPlace(item, user.id);
  const own = {
    ...shown,
    ownerName: userName(item.ownerId),
    access: library.access(item, user.id) || 'all',
    can: {
      edit: managesItem(user, item),
      share,
      versions: seesVersions(user, item),
      addVersion: addsVersions(user, item),
    },
    ...(ownsItem(user, item) && folder ? { folder } : {}),
    ...(share && shares ? { shares } : {}),
    ...(viaFolder ? { viaFolder } : {}),
    ...(sharedFolder ? { sharedFolder } : {}),
    // Models on a shared plate that this user can't open are only named, as in the file name.
    ...(plate
      ? {
          plate: plate.map(({ modelId, ...entry }) => {
            const model = library.items.find((i) => i.id === modelId);
            return model && seesItem(user, model) ? { ...entry, modelId } : entry;
          }),
        }
      : {}),
  };
  if (allPrinters(user)) return own;
  const { slicedFor, ...rest } = own;
  return {
    ...rest,
    ...(slicedFor && canPrinter(user, slicedFor) ? { slicedFor } : {}),
    ...(item.sentTo ? { sentTo: item.sentTo.filter((id) => canPrinter(user, id)) } : {}),
    ...(item.fits
      ? { fits: Object.fromEntries(Object.entries(item.fits).filter(([id]) => canPrinter(user, id))) }
      : {}),
  };
}
const libraryFor = (user, list = libraryView()) =>
  list.filter((item) => seesItem(user, item)).map((item) => itemFor(user, item));
// Folders are each person's own.
const foldersFor = (user) => library.folders(user.id);
// What a user's library takes up, against their limit if they have one.
const spaceOf = (id) => ({ used: library.usage(id), quota: library.quota(id) });
// Which of them are shared and with whom, and the folders others share with this user.
function libraryInfo(user) {
  const mine = (library.folderShares[user.id] || []).map(({ folder, everyone, users }) => ({ folder, everyone, users }));
  const own = library.owned(user.id).map((i) => i.shares?.users || {});
  const ids = new Set([...mine.map((s) => s.users), ...own].flatMap((users) => Object.keys(users)));
  return {
    mine,
    names: Object.fromEntries([...ids].map((id) => [id, userName(id)])),
    shared: library.sharedFolders(user.id).map((s) => ({ ...s, ownerName: userName(s.ownerId) })),
    space: spaceOf(user.id),
  };
}
const spoolsFor = (user, list = spools.list()) =>
  can(user, 'spools:view') ? (allPrinters(user) ? list : list.filter((s) => onVisiblePrinter(user, s))) : [];
// Rolls in printer slots this user may see, saying where each one is.
const loadedRolls = (user) =>
  spoolsFor(user).map((s) => ({ ...s, printerName: printers.get(s.printerId)?.state.name || s.printerId }));
const timelapsesFor = (user, list = timelapses.list()) =>
  can(user, 'timelapses:view') ? (allPrinters(user) ? list : list.filter((t) => onVisiblePrinter(user, t))) : [];

// What each live event looks like for one user; undefined sends nothing. An
// event missing here reaches nobody.
const EVENTS = {
  printer: (user, state) => printersFor(user, [state])[0],
  printers: (user, list) => (can(user, 'printers:view') ? printersFor(user, list) : undefined),
  job: (user, job) => jobsFor(user, [job])[0],
  jobs: (user, list) => (can(user, 'history:view') ? jobsFor(user, list) : undefined),
  library: (user, list) => (can(user, 'library:view') ? libraryFor(user, list) : undefined),
  folders: (user) => (can(user, 'library:view') ? foldersFor(user) : undefined),
  'library-info': (user) => (can(user, 'library:view') ? libraryInfo(user) : undefined),
  spools: (user, list) => (can(user, 'spools:view') ? spoolsFor(user, list) : undefined),
  timelapses: (user, list) => (can(user, 'timelapses:view') ? timelapsesFor(user, list) : undefined),
  'spoolman-change': (user, data) =>
    canAny(user, ['spools:view', 'inventory:manage', 'print:start']) ? data : undefined,
  // Only says that something changed; the page asks for what it may see.
  maintenance: (user) => (can(user, 'maintenance:view') ? {} : undefined),
  queue: (user) => (can(user, 'queue:view') ? {} : undefined),
  notifications: (user, users) => (users.includes(user.id) ? {} : undefined),
  'display-settings': (_user, data) => data,
};
// Printers as Home Assistant devices (Settings → Home Assistant). Off until set up.
const homeAssistant = new HomeAssistant(dataDir, {
  printers: snapshot,
  // Only reached with the buttons turned on; the same commands as the dashboard's.
  command: (id, action) => {
    const p = printers.get(id);
    if (!p) throw new Error('Printer not found');
    return ACTIONS[action](p, {});
  },
  topics: () => homeActions.topics(),
  received: (topic, text) => homeActions.message(topic, text),
  // The printer's own snapshot URL, when it needs no password, so Home Assistant can show the camera.
  extras: (id) => {
    let src = null;
    try {
      src = printers.get(id)?.snapshotSource();
    } catch {
      /* no camera */
    }
    return { snapshot_url: src?.url && !src.headers ? src.url : null };
  },
});
// Power and automation buttons that call Home Assistant.
const homeActions = new HomeActions(dataDir, {
  printer: (id) => printers.get(id)?.state,
  openFile: (id) => jobs.openJob(id)?.file,
  publish: (topic, payload) => homeAssistant.send(topic, payload),
  mayPowerOff: (userId, id) => {
    const user = auth.publicUser(auth.getUser(userId));
    return !!user && can(user, 'printers:power-off') && canPrinter(user, id);
  },
  changed: (id) => {
    const p = printers.get(id);
    if (p) broadcast('printer', view(p.state));
  },
});
const broadcast = (event, data) => {
  // Home Assistant gets the same printer updates, also while no browser is open.
  if (event === 'printer') homeAssistant.update(data);
  else if (event === 'printers') homeAssistant.sync(data);
  if (!clients.size) return;
  const messages = new Map(); // most people get the same data: write it out once
  for (const [res, client] of clients) {
    // Looked up every time, so a change of permissions counts from the next event.
    const user = auth.publicUser(auth.getUser(client.userId));
    const visible = user && EVENTS[event]?.(user, data);
    if (visible === undefined || visible === null) continue;
    if (!messages.has(visible)) messages.set(visible, `event: ${event}\ndata: ${JSON.stringify(visible)}\n\n`);
    res.write(messages.get(visible));
  }
};
function endStreams(matches) {
  for (const [res, client] of clients)
    if (matches(client)) {
      res.end();
      clients.delete(res);
    }
  for (const [res, client] of mediaStreams)
    if (matches(client)) {
      res.destroy();
      mediaStreams.delete(res);
    }
}
// Signing out (or being removed) ends that session's live streams right away.
auth.on('revoked', (ids) => {
  endStreams((client) => ids.includes(client.sessionId));
  push.endSessions(ids);
});
// After a change of access the browser reconnects and gets only what's allowed now.
auth.on('change', (userId) => endStreams((client) => client.userId === userId));

// ---- Notifications --------------------------------------------------------------

// Checked when a notification is listed and sent, as access can change.
const seesNotification = (user, { type, printer, params }) => {
  const access = byType.get(type)?.access;
  if (access && !can(user, access)) return false;
  if (printer && !canPrinter(user, printer)) return false;
  // A folder or file that was deleted, or is no longer shared with them.
  if (params.folderId) return library.opensShare(params.folderId, user.id);
  if (!params.libraryId) return true;
  const item = library.items.find((i) => i.id === params.libraryId);
  return !!item && seesItem(user, item);
};
const everyone = () => auth.users.map((u) => auth.publicUser(u));
const idsWhere = (test) => everyone().filter(test).map((u) => u.id);

function sendPush(n) {
  const user = auth.publicUser(auth.getUser(n.user));
  if (!user || !seesNotification(user, n) || !notifications.wants(user.id, n.type).push) return;
  const words = user.locale === 'pt-BR' ? require('./locales/pt-BR.json') : {};
  const t = (key, values = {}) => (words[key] || key).replace(/{{(\w+)}}/g, (_m, name) => values[name] ?? '');
  const { title, body } = describeNotification(n, { t, locale: user.locale, today: recurrence.localDay() });
  void push.notify(user.id, { id: n.id, type: n.type, title, body, link: n.link });
}

// The owners unless the plan names people; whoever manages it if nobody is left.
function notifyMaintenance({ plan, stage }) {
  const sees = (u) => can(u, 'maintenance:view') && canPrinter(u, plan.printer);
  const chosen = plan.recipients || expenses.assets.current(plan.printer).owners.map((o) => o.id);
  let users = idsWhere((u) => chosen.includes(u.id) && sees(u));
  if (!users.length) users = idsWhere((u) => can(u, 'maintenance:manage') && sees(u));
  const { title, dueDate, dueHours, printer, printerName } = plan;
  notifications.raise(
    { key: `maintenance:${plan.id}`, type: 'maintenance.due', stage, printer, action: true,
      params: { title, printer: printerName, dueDate, dueHours }, link: `#maintenance/plan/${plan.id}` },
    users
  );
}
function checkMaintenance() {
  try {
    for (const reminder of maintenance.takeReminders((id) => printers.has(id))) notifyMaintenance(reminder);
  } catch (err) {
    console.error('Could not check maintenance:', err.message);
  }
}
const notifier = new Notifier({
  notifications,
  users: everyone,
  printers: () => [...printers.values()].map((p) => p.state),
  rolls: () => spools.list(),
  jobs,
  requests: printRequests,
  library,
  expenses,
});
// Telling people about something must never get in the way of doing it.
const tell = (work) => {
  try {
    work();
  } catch (err) {
    console.error('Could not make a notification:', err.message);
  }
};
let queueRevision = printRequests.queueRevision();
const queueNews = () => {
  const revision = printRequests.queueRevision();
  if (revision !== queueRevision) broadcast('queue', {});
  queueRevision = revision;
};
const noted = (item, actor) => {
  tell(() => notifier.requestChanged(item, actor));
  queueNews();
  return item;
};
// Someone said who a print was for: its request may leave the queue.
function attemptLinked(job, user, link) {
  const { left, previous } = link();
  if (left) tell(() => notifier.queueChanged(user.id));
  queueNews();
  ownerNews(job);
  tell(() => notifier.requestAssigned(job, previous));
}
async function checkDisk() {
  try {
    const { bavail, blocks, bsize } = await fs.promises.statfs(dataDir);
    tell(() => notifier.checkDisk({ free: bavail * bsize, size: blocks * bsize }));
  } catch {
    /* not available on this system */
  }
}

// "1h 23m 4s" / "1d 2h 3m" (slicer headers) -> seconds.
function parseDuration(text) {
  const units = { d: 86400, h: 3600, m: 60, s: 1 };
  let total = 0;
  for (const [, n, u] of String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi))
    total += Number(n) * units[u.toLowerCase()];
  return total || null;
}

function onPrinterUpdate(state) {
  // Before the printer reports a remaining time (e.g. while preparing), use
  // the slicer's estimate from the library copy of the file.
  if (state.job?.file && !state.job.remaining && state.job.estimate === undefined) {
    state.job.estimate = parseDuration(library.findByName(state.job.file)?.estimate);
  }
  // Printers that don't serve a preview themselves can use the library's copy.
  if (state.job?.file && !state.job.thumb) state.job.thumb = !!library.findByName(state.job.file)?.thumb;
  const previousJob = jobs.openJob(state.id);
  jobs.observe(state);
  const observedJob = jobs.openJob(state.id) || previousJob;
  try {
    dispatch.observe(state, jobs.openJob(state.id));
  } catch (err) {
    console.error('Could not follow the start of a print:', err.message);
  }
  if (state.online && observedJob && state.job?.file === observedJob.file && state.job.filamentTelemetry) {
    try {
      filamentTelemetry.observe(observedJob, state.job.filamentTelemetry, spools.list());
    } catch (err) {
      console.error('Could not record filament telemetry:', err.message);
    }
  }
  const driver = printers.get(state.id);
  if (driver) {
    try {
      layerPreviews.observe(driver, jobs.openJob(state.id));
    } catch (err) {
      console.error('Could not follow the layers:', err.message);
    }
    timelapses.observe(driver, state);
    tell(() => notifier.observe(state));
    tell(() => homeActions.observe(state));
  }
  broadcast('printer', view(state));
}

// Drivers start once the server is listening; printers added later start at once.
let started = false;
function attach(cfg) {
  const Driver = DRIVERS[cfg.type];
  if (!Driver) {
    console.warn(`Skipping ${cfg.id}: unknown type "${cfg.type}"`);
    return;
  }
  let driver;
  try {
    driver = new Driver(cfg, { pollIntervalMs: config.pollIntervalMs });
  } catch (err) {
    console.warn(`Skipping ${cfg.id}: ${err.message}`);
    return;
  }
  driver.state.cameraCrop = cfg.cameraCrop || null; // applied by the browser
  driver.on('update', onPrinterUpdate);
  printers.set(cfg.id, driver);
  if (started) driver.start();
}
async function detach(id) {
  const driver = printers.get(id);
  if (!driver) return;
  printers.delete(id);
  driver.removeAllListeners('update');
  await driver.stop().catch(() => {});
}
// Connects with a config from the setup form (saved or not) for up to 10 s
// and reports what the printer said.
async function testPrinter(cfg) {
  let driver;
  try {
    driver = new DRIVERS[cfg.type]({ ...cfg, id: cfg.id || 'setup-test' }, { pollIntervalMs: 2000 });
    const state = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(driver.state), 10000);
      driver.on('update', (s) => {
        if (s.online || s.error) {
          clearTimeout(timer);
          resolve(s);
        }
      });
      Promise.resolve(driver.start()).catch((err) => {
        clearTimeout(timer);
        resolve({ online: false, error: err.message });
      });
    });
    return {
      ok: !!state.online,
      status: state.status || null,
      model: state.model || null,
      firmware: state.firmware || null,
      error: state.online ? null : state.error || 'No answer from the printer within 10 seconds',
    };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    driver?.removeAllListeners('update');
    await driver?.stop().catch(() => {});
  }
}

layerPreviews.tidy(jobs.jobs.filter((j) => j.outcome === 'printing').map((j) => j.id));
for (const cfg of printerStore.all()) attach(cfg);
// True when two printer configs differ only in hub-side settings (camera crop,
// timelapses) that don't need the printer reconnected.
const onlyCropChanged = (a, b) => {
  const strip = ({ cameraCrop, timelapse, timelapseEvery, timelapseLength, ...rest }) => JSON.stringify(rest);
  return !!a && !!b && strip(a) === strip(b);
};

printerStore.on('change', async ({ added, updated, removed, previous }) => {
  // A new crop doesn't need a reconnect: update the running printer in place.
  const running = updated && printers.get(updated.id);
  if (running && onlyCropChanged(updated, previous)) {
    running.cfg = updated;
    running.state.cameraCrop = updated.cameraCrop || null;
    broadcast('printer', view(running.state));
    return;
  }
  if (removed) homeActions.forget(removed);
  if (removed) dispatch.printerRemoved(removed);
  if (removed) layerPreviews.drop(removed);
  if (removed || updated) await detach(removed || updated.id);
  if (added || updated) attach(added || updated);
  broadcast('printers', snapshot());
});
timelapses.on('change', (list) => broadcast('timelapses', list));
timelapses.on('done', (item) => tell(() => notifier.timelapseDone(item)));
jobs.on('opened', (job) => {
  // The version being printed, as the file may be replaced later.
  let sent = null;
  try {
    sent = dispatch.opened(job);
  } catch (err) {
    console.error('Could not tie a print to its start:', err.message);
  }
  const item = sent?.requestId
    ? library.items.find((i) => i.kind === 'print' && i.sha256 === sent.fileSha256 && !i.fileRemovedAt)
    : library.findByName(job.file);
  if (item) job.libraryFile = { id: item.id, version: item.version };
  else if (sent?.requestId) job.libraryFile = null;
  try {
    printers.get(job.printerId)?.useModel?.(jobModel(job));
  } catch (err) {
    console.error(`Could not read the 3D model of ${job.file}:`, err.message);
  }
  try {
    filamentAssessment.observe(job, spools.list());
  } catch (err) {
    console.error('Could not record filament snapshot:', err.message);
  }
  // The library only knows the content if it sent that file to this printer.
  const sha256 = sent ? sent.fileSha256 : item?.sentTo?.includes(job.printerId) ? item.sha256 : null;
  followJobs(() => attempts.opened(job, { dispatch: sent, sha256, name: job.file }));
  ownerNews(job);
  tell(() => notifier.jobOpened(job));
});
// SPOOLMAN_AUTO_RECORD=false leaves every print to be recorded by hand.
const autoUsage =
  spoolman.url && process.env.SPOOLMAN_AUTO_RECORD !== 'false'
    ? new AutoUsage({
        debits: spoolDebits,
        usage: (job) => filamentAssessment.usage(job),
        recorded: () => {
          spools.refreshExternal(spoolman).catch(() => {});
          broadcast('spoolman-change', {});
        },
      })
    : null;
jobs.on('job', (job) => {
  followJobs(() => attempts.sync(job));
  broadcast('job', job);
  tell(() => notifier.jobChanged(job, () => idsWhere((u) => jobsFor(u, [job]).length > 0)));
  if (job.endedAt) checkMaintenance();
  tell(() => notifier.checkRolls());
  void autoUsage?.finished(job).then(() => tell(() => notifier.checkUsage()));
  void measureStop(job);
  // Plan when a job opens; try once more when it ends if no weight was known yet.
  if (!job.filamentPlan && !job.manual) planFilament(job, job.outcome === 'printing' ? 'start' : 'end');
  if (job.filament) broadcast('spools', spools.list()); // a finished job changes roll estimates
});
jobs.on('reset', () => {
  followJobs(() => attempts.follow(jobs.jobs));
  broadcast('jobs', jobs.list());
  broadcast('spools', spools.list());
});
spools.on('change', () => {
  broadcast('spools', spools.list());
  tell(() => notifier.checkRolls());
});
const spoolmanSync = new SpoolmanSync({
  client: spoolman,
  refresh: () => spools.refreshExternal(spoolman),
  notify: () => {
    broadcast('spoolman-change', {});
    void autoUsage?.retry();
  },
});
spoolmanSync.start();

// Printers may report 0 g per color; a file the hub sliced knows the real figures.
function withLibraryGrams(file, colors, item = library.findByName(file)) {
  const known = item?.colors;
  if (!known || !colors) return colors;
  return colors.map((c) => ({ ...c, grams: c.grams || known.find((k) => k.index === c.index)?.grams || 0 }));
}

// Works out how many grams a new job will take from each slot, best source first:
// 1. what the hub knew when it started the print (file colors + chosen slots),
// 2. the file's per-color weights as the printer reports them (slots guessed),
// 3. the file's total weight (library or printer estimate), when it reports no per-color weights.
// What a failed or cancelled print used, from its file and the layer it reached.
// Without either, the job keeps the plan scaled by progress.
const measuring = new Map();
function measureStop(job) {
  if (!['failed', 'cancelled'].includes(job.outcome) || !job.filamentPlan || job.stopUsage || job.progress >= 100) return null;
  const key = `${job.id}:${job.endedAt}`;
  if (!measuring.has(key)) {
    measuring.set(
      key,
      (async () => {
        try {
          // Stopped while heating up: nothing printed yet.
          if (job.step === 'heating' && !job.layer && (job.progress || 0) < 1)
            return jobs.setStopUsage(job.id, job.filamentPlan.map(({ slot }) => ({ slot, grams: 0 })));
          if (!job.layer) return;
          const item = jobFile(job);
          if (!item) return;
          const usage = await readUsage(library.filePath(item), job.layer, job.totalLayers);
          if (usage) jobs.setStopUsage(job.id, stoppedUsage(job.filamentPlan, usage));
        } catch (err) {
          console.error(`Could not measure the filament of ${job.file}:`, err.message);
        }
      })()
    );
  }
  return measuring.get(key);
}

// The running print by layer, for the camera in fullscreen.
function layersOf(printer) {
  const { id, job: now } = printer.state;
  const job = jobs.openJob(id);
  if (!job) return { job: null };
  return {
    ...(layerPreviews.view(id, now?.totalLayers) || { job: job.id, status: 'none', plan: null, frames: 0, done: 0, times: [] }),
    startedAt: job.startedAt,
    grams: library.findByName(job.file)?.grams ?? now?.grams ?? null,
    filament: job.filamentPlan || [],
  };
}

const planning = new Set();
async function planFilament(job, phase) {
  const key = `${job.id}:${phase}`;
  if (planning.has(key)) return;
  planning.add(key);
  const p = printers.get(job.printerId);
  if (!p) return;
  const multi = !!p.state.slots?.length;
  let colors = null;
  let slotsKnown = !multi;
  const ls = p.hubStart;
  if (ls && ls.file === job.file && Date.now() - ls.at < 30 * 60 * 1000 && ls.perSlot?.length) {
    colors = ls.perSlot;
    slotsKnown = true;
  }
  if (!colors && multi) {
    try {
      colors = withLibraryGrams(job.file, (await p.printOptions(job.file)).colors);
    } catch {
      /* file details unavailable */
    }
  }
  const plan = planFilamentUse(colors, library.findByName(job.file)?.grams ?? p.state.job?.grams, multi);
  if (plan) jobs.setFilamentPlan(job.id, plan, slotsKnown);
}
jobs.on('progress', () => {
  broadcast('spools', spools.list());
  tell(() => notifier.checkRolls());
});
library.on('change', () => {
  broadcast('library', libraryView());
  broadcast('folders', null);
  broadcast('library-info', null);
});

// Refuses print files sliced for a different printer.
function assertFits(item, printer) {
  const fit = checkFile(item, printer.cfg, printer.state.name);
  if (!fit.ok) throw new Error(`${item.name} ${fit.reason}. Slice it for this printer instead.`);
}

// Library entries as sent to the browser, with per-printer compatibility.
const libraryView = () =>
  library.list().filter((i) => !i.fileRemovedAt).map((i) =>
    i.kind === 'model'
      ? i
      : {
          ...i,
          expiresAt: library.printExpiresAt(i),
          fits: Object.fromEntries(
            [...printers.values()].map((p) => {
              const f = checkFile(i, p.cfg, p.state.name);
              return [p.state.id, { ok: f.ok, unknown: !!f.unknown, reason: f.reason || null }];
            })
          ),
        }
  );

// Sends a library file to a printer's own storage.
async function sendToPrinter(item, printer) {
  if (item.kind === 'model') throw new Error(`${item.name} is a model; slice it first`);
  const data = library.read(item.id);
  assertFits(item, printer);
  await dispatch.uploading(printer.state.id, () => printer.upload(item.name, data));
  library.markSent(item.id, printer.state.id);
}

// New jobs default their item count to the number of copies the hub sliced.
jobs.quantityHint = (file) => library.findByName(file)?.copies ?? null;

// ---- Slicer service (OrcaSlicer CLI in its own container) ---------------------

const SLICER_URL = process.env.SLICER_URL || config.slicerUrl || null;
// The Orca machine preset a printer slices with: its own choice in Settings,
// else its type's default (FlashForge and Anycubic have one).
const slicerProfileFor = (p) => p.cfg.slicer || DRIVERS[p.cfg.type]?.meta?.slicer || null;

async function slicerCall(pathname, body, timeoutMs = 10000) {
  if (!SLICER_URL) throw new Error('No slicer service configured');
  const res = await fetch(new URL(pathname, SLICER_URL), {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Slicer error ${res.status}`);
  return data;
}

let slicerStatus = { available: false, checkedAt: 0 };
let machineList = null; // cached /machines from the slicer
async function slicerHealth() {
  if (!SLICER_URL) return { available: false };
  if (Date.now() - slicerStatus.checkedAt < 30000) return slicerStatus;
  try {
    const h = await slicerCall('/health', null, 3000);
    slicerStatus = { available: true, version: h.version, step: !!h.step, busy: h.busy, checkedAt: Date.now() };
  } catch (err) {
    slicerStatus = { available: false, error: err.message, checkedAt: Date.now() };
  }
  return slicerStatus;
}

const tag = (s) =>
  String(s)
    .replace(/[^A-Za-z0-9.+-]+/g, '_')
    .replace(/^_+|_+$/g, '');

const clampCopies = (n) => Math.max(1, Math.min(64, Math.round(Number(n) || 1)));

// The models on the plate: the one being sliced, then any others from the
// library added to the same plate (body.extras: [{ id, copies }]). Names and
// versions are taken now, as a model may change while this runs.
function plateItems(item, body, user) {
  const extras = Array.isArray(body.extras) ? body.extras : [];
  if (extras.length > 15) throw new Error('At most 16 different models fit in one slice.');
  const entry = (model, copies) => ({ item: model, name: model.name, version: model.version, copies: clampCopies(copies) });
  const plate = [entry(item, body.copies)];
  for (const e of extras) {
    const other = library.get(String(e?.id || ''));
    // Same answer as for a file that doesn't exist.
    if (!seesItem(user, other)) throw new Error('Unknown library file');
    if (other.fileRemovedAt) throw new Error('This file was removed');
    if (other.kind !== 'model') throw new Error('Only models can be sliced');
    const same = plate.find((p) => p.item.id === other.id);
    if (same) same.copies += clampCopies(e.copies);
    else plate.push(entry(other, e.copies));
  }
  const total = plate.reduce((n, p) => n + p.copies, 0);
  if (total > 64) throw new Error('At most 64 objects fit on one plate.');
  if (plate.length > 1) {
    if (body.options?.vase) throw new Error('Vase mode prints one model at a time. Slice the other models separately.');
    // A one-color project is just a model here; several colors need the plate as saved.
    if (plate.some((p) => /\.3mf$/i.test(p.name) && projectFilaments(library.filePath(p.item)).length > 1))
      throw new Error("A multi-color project can't share a plate. Slice it on its own.");
  }
  return { plate, total };
}

// "benchy+cube+clip", or "benchy+cube+3more" for longer plates.
function plateName(plate) {
  const names = plate.map((p) => tag(p.name.replace(/\.[^.]+$/, '')));
  return names.length <= 3 ? names.join('+') : `${names.slice(0, 2).join('+')}+${names.length - 2}more`;
}
const plateKey = (plate) => JSON.stringify((plate || []).map((p) => [p.modelId, p.modelVersion, p.copies]));

async function sliceModel(item, printer, body, user) {
  const { version: modelVersion } = item; // it may get a new version while this runs
  const profile = slicerProfileFor(printer);
  if (!profile) throw new Error(`No slicer profile for ${printer.state.name}`);
  const { plate, total: copies } = plateItems(item, body, user);
  const shared =
    plate.length > 1
      ? plate.map((p) => ({ modelId: p.item.id, modelVersion: p.version, name: p.name, copies: p.copies }))
      : undefined;
  const result = await slicerCall(
    '/slice',
    {
      inputs: plate.map((p) => ({ input: library.filePath(p.item), copies: p.copies })),
      vendor: profile.vendor,
      machine: profile.machine,
      process: body.process,
      filament: body.filament,
      orient: !!body.orient,
      bedType: body.bedType,
      options: body.options || {},
      // A shared plate uses the filament picked; a project alone keeps its own.
      projectFilaments: !shared && /\.3mf$/i.test(item.name) ? projectFilaments(library.filePath(item)) : [],
      paintInfo: printer.cfg.type === 'anycubic',
    },
    25 * 60 * 1000
  );
  try {
    // Stock presets start with their layer height; imported ones may not.
    const layer =
      (/^(\d+\.\d+mm)/.exec(body.process || '') || [])[1] ||
      (result.stats.layerHeight ? `${result.stats.layerHeight.toFixed(2)}mm` : 'custom');
    const material = tag((result.stats.material || 'PLA').split(';')[0]);
    const base = plateName(plate);
    const name = `${base}_${tag(printer.state.id)}_${layer}_${material}${copies > 1 ? `_x${copies}` : ''}.gcode`;
    return await library.addFromStream(
      name,
      fs.createReadStream(result.output),
      {
        modelId: item.id,
        modelVersion,
        ...(shared ? { plate: shared } : {}),
        ownerId: user.id,
        ...(item.folder && ownsItem(user, item) ? { folder: item.folder } : {}),
        ...(item.tags ? { tags: item.tags } : {}),
        copies,
        slicedFor: printer.state.id,
        sliceSettings: {
          process: body.process,
          filament: body.filament,
          bedType: result.stats.bedType,
          options: body.options || {},
        },
        grams: result.stats.grams,
        colors: result.stats.colors,
        estimate: result.stats.time,
        bedType: result.stats.bedType,
        bedTemp: result.stats.bedTemp,
        nozzleTemp: result.stats.nozzleTemp,
      },
      {
        newVersion: true,
        expected: fs.statSync(result.output).size,
        reuse: (i) => ownsItem(user, i) && i.modelId === item.id && i.modelVersion === modelVersion && plateKey(i.plate) === plateKey(shared),
      }
    );
  } finally {
    slicerCall('/cleanup', { id: result.id }).catch(() => {});
  }
}

// ---- HTTP helpers ------------------------------------------------------------

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

function json(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...headers,
  });
  res.end(JSON.stringify(body));
}

// ---- Sign-in -------------------------------------------------------------------

const COOKIE = 'hub_session';
const cookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie || '').split(';').map((c) => {
      const i = c.indexOf('=');
      if (i < 0) return [c.trim(), ''];
      const raw = c.slice(i + 1).trim();
      try {
        return [c.slice(0, i).trim(), decodeURIComponent(raw)];
      } catch {
        return [c.slice(0, i).trim(), raw];
      }
    })
  );
// Behind an HTTPS reverse proxy the cookie gets the Secure flag.
const isHttps = (req) =>
  req.socket.encrypted ||
  String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim() === 'https';
function sessionCookie(req, token, maxAge) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge != null) attrs.push(`Max-Age=${maxAge}`);
  if (isHttps(req)) attrs.push('Secure');
  return attrs.join('; ');
}
const clearCookie = (req) => sessionCookie(req, '', 0);
// Behind a reverse proxy, count failed sign-ins per real client (X-Forwarded-For).
const TRUST_PROXY = process.env.TRUST_PROXY ? process.env.TRUST_PROXY === 'true' : !!config.trustProxy;
const clientIp = (req) =>
  (TRUST_PROXY &&
    String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim()) ||
  req.socket.remoteAddress ||
  '';

// Changes must come from the hub's own pages: browsers send Origin on
// cross-site POSTs, so a page elsewhere can't drive the printers with your cookie.
function sameOrigin(req) {
  const src = req.headers.origin || req.headers.referer;
  if (!src) return true; // non-browser clients (curl, scripts)
  try {
    return new URL(src).host === req.headers.host;
  } catch {
    return false;
  }
}

// What was printed, for whoever says who a usage was for.
function printSummary({ job: id, request }) {
  const job = jobs.jobs.find((j) => j.id === id);
  if (!job) return null;
  const file = job.libraryFile || library.findByName(job.file);
  const asked = request && printRequests.get(request);
  return {
    item: job.item,
    file: job.file,
    printer: job.printerName,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    seconds: job.printSeconds,
    outcome: job.outcome,
    library: file && { id: file.id, version: file.version || 1 },
    request: asked && { id: asked.id, title: asked.title, version: asked.version, fileName: asked.fileName },
  };
}

// Names the prints behind the charges someone sees. Whoever only lent the
// filament isn't told what others printed with it.
function nameCharges(usage, user, all) {
  const byId = new Map(jobs.jobs.map((j) => [j.id, j]));
  const listed = new Set(jobsFor(user).map((j) => j.id));
  const titles = new Map();
  const free = new Set(expenses.db.prepare('SELECT job_id FROM attempt_closings WHERE charged = 0').all().map((c) => c.job_id));
  for (const r of usage) {
    const own = r.consumer === user.id;
    if (!r.cents && free.has(r.job)) r.free = true;
    if (!all && !own) continue;
    r.partner = isPartner(r.consumer);
    if (r.request && !titles.has(r.request)) titles.set(r.request, printRequests.get(r.request)?.title);
    const job = byId.get(r.job);
    r.print = { title: titles.get(r.request) || job?.item, file: job?.file, printer: job?.printerName, own, listed: listed.has(r.job) };
  }
}

// The requests that asked for what a print made.
function requestsLike(id) {
  const job = jobs.jobs.find((j) => j.id === id);
  if (!job) return [];
  const printed = library.items.find((i) => i.id === job.libraryFile?.id) || library.findByName(job.file);
  const model = printed?.modelId && library.items.find((i) => i.id === printed.modelId);
  return attempts.matching(id, [{ name: job.file }, printed, model].filter(Boolean));
}

// /api/auth/* and /api/users/*. Returns true when it handled the request.
async function authRoutes(req, res, url, parts, ctx) {
  const ip = clientIp(req);
  if (url.pathname === '/api/auth/me' && req.method === 'GET') {
    return (
      json(res, 200, {
        user: ctx?.user || null,
        setup: auth.needsSetup(),
        ...(ctx ? { hub: { version: HUB_VERSION, released: HUB_RELEASED } } : {}),
      }),
      true
    );
  }
  if (url.pathname === '/api/auth/setup' && req.method === 'POST') {
    const body = await readBody(req);
    const user = await auth.setup(body, ip);
    console.log(`First admin "${user.username}" created from ${ip}`);
    adoptLibrary();
    const { token, maxAge } = auth.createSession(auth.getUser(user.id), {
      remember: true,
      ip,
      userAgent: req.headers['user-agent'],
    });
    return (json(res, 200, { user }, { 'Set-Cookie': sessionCookie(req, token, maxAge) }), true);
  }
  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      const { token, maxAge, session, first } = await auth.login(body, { ip, userAgent: req.headers['user-agent'] });
      const known = auth.sessions.some(
        (s) => s !== session && s.userId === session.userId && s.ip === session.ip && s.userAgent === session.userAgent
      );
      if (!first && !known) tell(() => notifier.signedIn(session.userId, session));
      return (
        json(
          res,
          200,
          { user: auth.publicUser(auth.getUser(session.userId)) },
          { 'Set-Cookie': sessionCookie(req, token, maxAge) }
        ),
        true
      );
    } catch (err) {
      console.warn(`Failed sign-in for "${String(body.username || '').slice(0, 40)}" from ${ip}`);
      return (json(res, err.status || 400, { error: err.message }), true);
    }
  }
  if (parts[1] !== 'auth' && parts[1] !== 'users') return false;
  if (!ctx) return (json(res, 401, { error: 'Sign in required' }), true);

  if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
    auth.logout(ctx);
    return (json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie(req) }), true);
  }
  if (url.pathname === '/api/auth/password' && req.method === 'POST') {
    const body = await readBody(req);
    await auth.changeOwnPassword(ctx, body.current, body.password);
    tell(() => notifier.accountChanged(ctx.user, ctx.user, ctx.user.id, { password: true }));
    return (json(res, 200, { ok: true }), true);
  }
  if (url.pathname === '/api/auth/profile' && req.method === 'PATCH') {
    const body = await readBody(req);
    const updated = await auth.updateUser(ctx.user.id, { name: body.name, username: body.username }, ctx);
    library.emit('change');
    return (json(res, 200, { user: updated }), true);
  }
  if (url.pathname === '/api/auth/avatar' && req.method === 'PATCH') {
    const body = await readBody(req);
    return (json(res, 200, { user: auth.setAvatar(ctx.user.id, body.photo) }), true);
  }
  if (parts[1] === 'auth' && parts[2] === 'avatar' && parts.length === 4 && req.method === 'GET') {
    const photo = auth.getUser(parts[3])?.avatar;
    // Some records carry only the account ID. Leave their initials visible when no photo exists.
    if (!photo && url.searchParams.has('optional')) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, no-cache' });
      res.end('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
      return true;
    }
    if (!photo) return (json(res, 404, { error: 'Not found' }), true);
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    res.end(Buffer.from(photo, 'base64'));
    return true;
  }
  if (url.pathname === '/api/auth/locale' && req.method === 'PATCH') {
    const body = await readBody(req);
    return (json(res, 200, { user: auth.setLocale(ctx.user.id, body.locale) }), true);
  }
  if (parts[1] === 'auth' && parts[2] === 'sessions') {
    if (req.method === 'GET' && !parts[3]) return (json(res, 200, auth.listSessions(ctx.user.id, ctx.sessionId)), true);
    if (req.method === 'DELETE' && !parts[3]) {
      auth.revokeOthers(ctx);
      return (json(res, 200, { ok: true }), true);
    }
    if (req.method === 'DELETE') {
      auth.revoke(ctx.user.id, parts[3]);
      return (json(res, 200, { ok: true }), true);
    }
  }
  if (parts[1] === 'users') {
    const deny = (error = 'Permission denied') => (json(res, 403, { error }), true);
    const manages = can(ctx.user, 'users:manage'),
      grants = can(ctx.user, 'permissions:manage');
    if (!manages && !grants) return deny();
    if (parts.length > 3) {
      // Someone's signed-in devices: /api/users/:id/sessions[/:session]
      const user = ['sessions', 'library'].includes(parts[3]) && parts.length < 6 && auth.getUser(parts[2]);
      if (!user) return (json(res, 404, { error: 'Not found' }), true);
      if (!manages) return deny();
      if (!grants && !covers(ctx.user, user)) return deny('This account has more access than yours');
      if (parts[3] === 'library') {
        if (req.method !== 'GET' || parts[4]) return (json(res, 404, { error: 'Not found' }), true);
        const files = library.owned(user.id);
        return (json(res, 200, { count: files.length, bytes: files.reduce((sum, i) => sum + (i.size || 0), 0), ...spaceOf(user.id) }), true);
      }
      if (req.method === 'GET' && !parts[4])
        return (json(res, 200, auth.listSessions(user.id, ctx.sessionId)), true);
      if (req.method !== 'DELETE') return (json(res, 404, { error: 'Not found' }), true);
      if (parts[4]) auth.revoke(user.id, parts[4]);
      else auth.revokeOthers({ user, sessionId: ctx.sessionId });
      return (json(res, 200, { ok: true }), true);
    }
    if (!parts[2] && req.method === 'GET') return (json(res, 200, auth.listUsers()), true);
    if (!parts[2] && req.method === 'POST') {
      if (!manages) return deny();
      const body = await readBody(req);
      // A role is a set of permissions, so choosing one is granting access.
      if (!grants && (body.role != null || body.permissions != null)) return deny();
      const access = grants ? {} : { role: 'member', permissions: { claims: {}, printers: [] } };
      return (json(res, 200, await auth.createUser({ ...body, ...access }, ctx)), true);
    }
    const target = parts[2] && auth.getUser(parts[2]);
    if (target && ['PATCH', 'DELETE'].includes(req.method)) {
      const patch = req.method === 'PATCH' ? await readBody(req) : null;
      if (patch && !grants && (patch.role !== undefined || patch.permissions !== undefined)) return deny();
      const account = ['username', 'name', 'locale', 'password', 'partner', 'quotaMb'];
      if (!manages && (!patch || account.some((key) => patch[key] !== undefined))) return deny();
      // Otherwise resetting an admin's password would be a way to become one.
      if (!grants && !covers(ctx.user, target)) return deny('This account has more access than yours');
      if (
        (!patch || patch.partner === false || patch.role === 'viewer') &&
        isPartner(target.id) &&
        expenses.shared.hasAssets(target.id)
      )
        return (json(res, 409, { error: 'Transfer ownership before removing partner status' }), true);
      if (patch) {
        const before = auth.publicUser(target);
        const updated = await auth.updateUser(target.id, patch, ctx);
        tell(() => notifier.accountChanged(before, updated, ctx.user.id, { password: patch.password != null }));
        if (patch.username !== undefined) library.emit('change'); // shown as the owner
        return (json(res, 200, updated), true);
      }
      // Their library is handed on or deleted, as chosen: never silently.
      const { library: choice, to } = await readBody(req);
      const heir = choice === 'transfer' ? auth.getUser(to) : null;
      if (library.owned(target.id).length) {
        if (choice !== 'delete' && choice !== 'transfer')
          return (json(res, 409, { error: 'Choose what happens to this user’s library' }), true);
        if (choice === 'transfer' && (!heir || heir.id === target.id))
          return (json(res, 400, { error: 'Unknown user' }), true);
      }
      if (heir) library.assertRoom(heir.id, library.usage(target.id), 'This library doesn’t fit in the space left for the new owner');
      auth.deleteUser(target.id, ctx);
      library.leave(target.id, heir?.id);
      notifications.forget(target.id);
      return (json(res, 200, { ok: true }), true);
    }
  }
  return (json(res, 404, { error: 'Not found' }), true);
}

// A file with Range support (videos must be seekable).
function sendFile(req, res, file, type, extra = {}) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return json(res, 404, { error: 'Not found' });
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0,
    end = size - 1,
    status = 200;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    status = 206;
  }
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    ...(status === 206 ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    ...SECURITY_HEADERS,
    ...extra,
  });
  fs.createReadStream(file, { start, end })
    .on('error', () => res.destroy())
    .pipe(res);
}

// A preview image from the library (they never change, so browsers may cache them).
function sendThumb(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: 'No preview' });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', ...SECURITY_HEADERS });
    res.end(buf);
  });
}

// Writes an upload to disk, stopping at `limit` bytes.
function saveUpload(req, file, limit) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file);
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        req.destroy();
        out.destroy();
        reject(new Error('That file is too big to be a preset'));
      }
    });
    req.on('error', (err) => {
      out.destroy();
      reject(err);
    });
    out.on('error', reject);
    out.on('finish', resolve);
    req.pipe(out);
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e5) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Invalid JSON');
  }
}

function decodeRequestFile(value) {
  if (typeof value !== 'string' || value.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(value))
    throw new Error('Invalid file encoding');
  const file = Buffer.from(value, 'base64');
  if (file.toString('base64') !== value) throw new Error('Invalid file encoding');
  return file;
}

// A request's file: sent along, taken from one of the person's own requests, or
// from a library version they can open. The request keeps its own copy, so later versions don't change it.
const MAX_REQUEST_BYTES = 100 * 1024 * 1024;
async function requestFile(user, body) {
  if (body.requestId !== undefined) return printRequests.copy(String(body.requestId), user, body.requestVersion);
  if (body.libraryId === undefined) return { file: decodeRequestFile(body.fileBase64) };
  const item = library.items.find((i) => i.id === body.libraryId);
  if (!item || !seesItem(user, item)) throw Object.assign(new Error('Unknown library file'), { status: 404 });
  const version = body.libraryVersion ?? item.version;
  if (version !== item.version && !seesVersions(user, item))
    throw Object.assign(new Error('Unknown version'), { status: 404 });
  const chosen = library.at(item, version);
  if (chosen.removedAt || chosen.fileRemovedAt)
    throw Object.assign(new Error('This file was removed'), { status: 410 });
  if (chosen.size > MAX_REQUEST_BYTES) throw new Error('Files over 100 MB can’t be sent for review');
  const file = await fs.promises.readFile(library.filePath(chosen));
  return { fileName: chosen.name, file, source: { id: item.id, version } };
}

// Disk usage. How much each person's library takes is for those who manage it.
async function storageFor(user) {
  const { users, ...totals } = await storageReport(dataDir, library, timelapses, maintenance);
  const report = can(user, 'library:view') ? { ...totals, library: spaceOf(user.id) } : totals;
  if (!can(user, 'storage:view')) return report;
  // Also who has a limit but no files yet.
  for (const u of auth.users) if (u.quotaMb != null) users[u.id] ||= { count: 0, bytes: 0 };
  const list = Object.entries(users).map(([id, use]) => ({ id, username: userName(id), ...use, ...spaceOf(id) }));
  return { ...report, users: list.sort((a, b) => b.bytes - a.bytes) };
}

// /api/library/:id/versions[/:n[/download|/thumb|/restore|/pin]]
async function versionRoutes(req, res, url, parts, user, item) {
  const get = req.method === 'GET';
  const action = parts[5];
  if (!seesVersions(user, item)) return json(res, 403, { error: 'Permission denied' });
  if (!parts[4] && get) {
    const prints = library.items.filter((i) => i.modelId === item.id && seesItem(user, i));
    return json(
      res,
      200,
      library.versions(item).map((v) => ({
        version: v.version,
        current: !!v.current,
        name: v.name,
        size: v.size,
        sha256: v.sha256,
        thumb: !!v.thumb,
        message: v.message || '',
        byId: v.versionBy,
        by: userName(v.versionBy),
        at: v.versionAt,
        restoredFrom: v.restoredFrom || null,
        pinned: !!v.pinned,
        expiresAt: library.expiresAt(v),
        removedAt: v.removedAt || null,
        prints: prints
          .filter((p) => p.modelVersion === v.version)
          .map((p) => ({ id: p.id, name: p.name, ownerName: userName(p.ownerId), removedAt: p.fileRemovedAt || null })),
      }))
    );
  }
  if (!parts[4] && req.method === 'POST') {
    if (!addsVersions(user, item)) return json(res, 403, { error: 'Permission denied' });
    const added = await library.addVersion(item.id, url.searchParams.get('name'), req, {
      by: user.id,
      message: url.searchParams.get('message') || '',
      base: Number(url.searchParams.get('base')),
    });
    tell(() => notifier.versionAdded(added, user.id));
    return json(res, 200, itemFor(user, added));
  }
  const version = library.at(item, Number(parts[4]));
  if (action === 'thumb' && get) {
    const file = library.thumbPath(version);
    return file ? sendThumb(res, file) : json(res, 404, { error: 'No preview' });
  }
  if (action === 'download' && get) {
    if (version.removedAt) return json(res, 410, { error: 'This file was removed' });
    return sendDownload(res, version);
  }
  if (action === 'restore' && req.method === 'POST') {
    if (!addsVersions(user, item)) return json(res, 403, { error: 'Permission denied' });
    const { base } = await readBody(req);
    const restored = await library.restore(item.id, version.version, { by: user.id, base });
    tell(() => notifier.versionAdded(restored, user.id));
    return json(res, 200, itemFor(user, restored));
  }
  if (action === 'pin' && req.method === 'PUT') {
    if (!managesItem(user, item)) return json(res, 403, { error: 'Permission denied' });
    const { pinned } = await readBody(req);
    return json(res, 200, itemFor(user, library.pin(item.id, version.version, pinned === true)));
  }
  return json(res, 404, { error: 'Not found' });
}

// Streams a library file to the browser.
function sendDownload(res, item) {
  const file = fs.createReadStream(library.filePath(item));
  file.on('error', () =>
    res.headersSent ? res.destroy() : json(res, 404, { error: `${item.name} is missing from the library's storage` })
  );
  file.on('open', () => {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': item.size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}`,
    });
    file.pipe(res);
  });
}

// Pipes an upstream camera/image URL through to the browser, so the page never
// needs direct access to printer ports (and works from outside the LAN via this host).
// `idleMs` ends a response that goes quiet; without it a slow or paused reader can take its time.
function proxy(req, res, source, { timeoutMs = 8000, idleMs = 0 } = {}) {
  if (!source) return json(res, 404, { error: 'Not available' });
  const lib = source.url.startsWith('https') ? https : http;
  // Range is passed through so videos can be seeked.
  const range = req.headers.range ? { Range: req.headers.range } : {};
  const upstream = lib.get(
    source.url,
    { headers: { ...(source.headers || {}), ...range }, rejectUnauthorized: false },
    (up) => {
      const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
      for (const [from, to] of [
        ['content-type', 'Content-Type'],
        ['content-length', 'Content-Length'],
        ['content-range', 'Content-Range'],
        ['accept-ranges', 'Accept-Ranges'],
      ]) {
        if (up.headers[from]) headers[to] = up.headers[from];
      }
      res.writeHead(up.statusCode || 502, headers);
      // A connection that breaks halfway has to break here too, or the browser waits forever.
      up.on('error', () => res.destroy());
      up.on('close', () => {
        if (!up.complete) res.destroy();
      });
      up.pipe(res);
      upstream.setTimeout(idleMs);
    }
  );
  upstream.setTimeout(timeoutMs, () => upstream.destroy(new Error('Upstream timeout')));
  upstream.on('error', (err) => {
    if (!res.headersSent) json(res, 502, { error: err.message });
    else res.destroy();
  });
  res.on('close', () => upstream.destroy());
}

function developmentFooter() {
  if (process.env.NODE_ENV !== 'development') return '';
  const worktree = process.env.HUB_WORKTREE || __dirname;
  let branch = process.env.HUB_BRANCH;
  if (!branch) {
    const git = require('node:child_process').spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: __dirname, encoding: 'utf8' });
    branch = git.stdout?.trim() || 'unknown branch';
  }
  const label = `DEV · ${branch} · v${require('./package.json').version} · ${worktree}`;
  const escaped = label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  return `<aside class="development-footer" title="${escaped}">${escaped}</aside>`;
}

const footer = developmentFooter();
const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/camera.js': ['public/camera.js', 'text/javascript; charset=utf-8'],
  '/files.js': ['public/files.js', 'text/javascript; charset=utf-8'],
  '/control.js': ['public/control.js', 'text/javascript; charset=utf-8'],
  '/account.js': ['public/account.js', 'text/javascript; charset=utf-8'],
  '/theme.js': ['public/theme.js', 'text/javascript; charset=utf-8'],
  '/timelapses.js': ['public/timelapses.js', 'text/javascript; charset=utf-8'],
  '/expense-split.js': ['lib/expense-split.js', 'text/javascript; charset=utf-8'],
  '/build/fork.js': ['public/build/fork.js', 'text/javascript; charset=utf-8'],
  '/build/gcode-worker.js': ['public/build/gcode-worker.js', 'text/javascript; charset=utf-8'],
  '/sw.js': ['public/sw.js', 'text/javascript; charset=utf-8'],
  '/manifest.webmanifest': ['public/manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/icons/icon-192.png': ['public/icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['public/icons/icon-512.png', 'image/png'],
  '/icons/icon-maskable-512.png': ['public/icons/icon-maskable-512.png', 'image/png'],
  '/icons/apple-touch-icon.png': ['public/icons/apple-touch-icon.png', 'image/png'],
  '/login': ['public/login.html', 'text/html; charset=utf-8'],
  '/styles.css': ['public/styles.css', 'text/css; charset=utf-8'],
  '/vendor/mpegts.js': ['node_modules/mpegts.js/dist/mpegts.js', 'text/javascript; charset=utf-8'],
};

// Combine the file's slicer metadata with the current printer and Hub slots.
async function printOptionsWithRolls(printer, filename, known = library.findByName(filename)) {
  const result = await printer.printOptions(filename);
  let colors = result.colors || [];
  if (!colors.length && known?.colors?.length) {
    colors = known.colors.map((c) => ({
      ...c,
      color:
        typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color)
          ? [1, 3, 5].map((i) => parseInt(c.color.slice(i, i + 2), 16))
          : null,
      slot: c.slot ?? (known.colors.length === 1 ? 0 : null),
    }));
  } else if (!colors.length && known?.material && !/[;,]/.test(known.material)) {
    colors = [{ index: 0, material: known.material, color: null, slot: 0 }];
  }
  colors = withLibraryGrams(filename, colors, known);
  const multi = !!printer.state.slots?.length || !!result.slots?.length;
  const sourceSlots = result.slots?.length
    ? result.slots
    : multi
      ? printer.state.slots
      : [{ index: 0, ready: true, type: '', color: null }];
  const rolls = spools.list().filter((roll) => roll.printerId === printer.state.id);
  const slots = sourceSlots.map((slot) => ({ ...slot, roll: rolls.find((roll) => roll.slot === slot.index) || null }));
  // Shown before printing: nothing in the file says it suits this printer.
  const unknownPrinter = !!known && !known.printerModel && !known.slicedFor;
  return { ...result, colors, slots, unknownPrinter };
}

// A queued request's approved file, for someone who may see the request.
function requestToPrint(user, { id, version }) {
  const item = printRequests.get(String(id));
  if (!item || (item.ownerId !== user.id && !can(user, 'requests:view', 'all')))
    throw Object.assign(new Error('Not found'), { status: 404 });
  const asked = dispatch.approved(item.id, version);
  // Slices made here also know their printer and colors.
  const own = library.items.find((i) => i.kind === 'print' && i.sha256 === asked.sha256);
  if (own) Object.assign(asked.known, { slicedFor: own.slicedFor, ...(own.colors?.length ? { colors: own.colors } : {}) });
  return asked;
}
async function sendRequestFile(asked, printer, run = (work) => work()) {
  assertFits(asked.known, printer);
  await run(() => {
    library.overwritten(asked.name, printer.state.id, asked.sha256);
    return printer.upload(asked.name, asked.data);
  });
}

function assertReadyToStart(p) {
  if (printers.get(p.state.id) !== p || !p.state.online || !['idle', 'completed'].includes(view(p.state).status))
    throw new Error('Printer is not ready to start');
}

// Checks the file, the slots and the rolls as they are now. Returns the print
// options and which roll each color uses, with its balance when it was read.
async function checkStart(p, file, body, known) {
  // Files the library knows are checked here; drivers check what the printer
  // itself reports (e.g. the Kobra X's per-file printer_model).
  if (known && known.kind !== 'model') assertFits(known, p);
  const opts = await printOptionsWithRolls(p, file, known);
  validatePrint(opts, body.mapping);
  for (const color of opts.colors) {
    const slot = opts.slots.find((entry) => entry.index === Number(body.mapping[color.index]));
    if (!slot?.roll?.id || body.confirmedRolls?.[color.index] !== slot.roll.id)
      throw new Error('Rolls changed. Review and confirm them again.');
  }
  // Read balances directly at dispatch; a delayed cache must not permit an
  // overdraw or reuse a confirmation for an outdated Spoolman balance.
  const selected = new Set(opts.colors.map((color) => Number(body.mapping[color.index])));
  const readAt = Date.now();
  await Promise.all(
    opts.slots
      .filter((slot) => selected.has(slot.index) && slot.roll?.spoolmanId)
      .map(async (slot) => {
        let latest;
        try {
          latest = await spoolman.spool(slot.roll.spoolmanId);
        } catch {
          throw new Error('Could not verify the current Spoolman roll balance.');
        }
        if (latest.id !== slot.roll.spoolmanId || latest.archived)
          throw new Error('The selected Spoolman roll is no longer available. Choose another roll.');
        slot.balanceAt = Date.now();
        slot.roll = {
          ...slot.roll,
          material: latest.filament?.material || latest.filament?.name || null,
          remainingGrams: Number.isFinite(latest.remaining_weight) ? latest.remaining_weight : null,
        };
      })
  );
  assertReadyToStart(p);
  for (const slot of opts.slots.filter((entry) => selected.has(entry.index))) {
    if (spools.current(p.state.id, slot.index)?.id !== slot.roll?.id)
      throw new Error('Rolls changed. Review and confirm them again.');
  }
  validatePrint(opts, body.mapping);
  try {
    validateBalance(opts, body.mapping, body.confirmedShortages);
  } catch (err) {
    spools.refreshExternal(spoolman).catch(() => {});
    throw err;
  }
  const plan = opts.colors.map((c) => {
    const slot = opts.slots.find((entry) => entry.index === Number(body.mapping[c.index]));
    return {
      color: c.index, rgb: c.color || null, slot: slot.index, rollId: slot.roll.id, spoolmanId: slot.roll.spoolmanId || null,
      material: c.material, grams: c.grams || null, balanceGrams: slot.roll.remainingGrams ?? null, balanceAt: slot.balanceAt || readAt,
    };
  });
  return { opts, plan };
}

// Every start goes through here: the print dialog, printer files, reprints and
// queued requests, which also name the request and the version approved.
async function startPrint(p, body, user) {
  const asked = body.request ? requestToPrint(user, body.request) : null;
  if (!asked && !body.file) throw new Error('file is required');
  const file = asked ? asked.name : String(body.file);
  const { id } = p.state;
  const known = asked ? asked.known : library.findByName(file);
  await dispatch.start(
    {
      printerId: id, actorId: user.id, fileName: file, request: body.request,
      // Only when the copy on the printer is the library's.
      sha256: asked ? asked.sha256 : known?.sentTo?.includes(id) ? known.sha256 : null,
    },
    {
      prepare: async () => {
        assertReadyToStart(p);
        // Sent again even if the dialog did: another file may have taken its name.
        if (asked) await sendRequestFile(asked, p);
        const { opts, plan } = await checkStart(p, file, body, known);
        // Remember grams per slot for this start so the job can charge the right rolls.
        p.hubStart = { file, at: Date.now(), perSlot: withLibraryGrams(file, opts.colors, known).map((c) => ({
          index: c.index, slot: Number(body.mapping[c.index]), grams: c.grams || 0,
        })) };
        return plan;
      },
      send: () => p.startPrint(file, { mapping: body.mapping, autoLevel: body.autoLevel }),
    }
  );
}

function assertJobFinishedForDebit(job) {
  const printer = printers.get(job.printerId);
  if (
    !job.endedAt ||
    !printer?.state.online ||
    !['idle', 'completed', 'error'].includes(view(printer.state).status) ||
    jobs.openJob(job.printerId)
  ) {
    throw new Error('Printer must be online and the job must be finished before recording consumption');
  }
}

// ---- Routes ------------------------------------------------------------------

const ACTIONS = {
  pause: (p) => p.pause(),
  resume: (p) => p.resume(),
  cancel: (p) => p.cancel(),
  clear: async (p) => {
    if (view(p.state).status !== 'completed') throw new Error('There’s no finished print to clear');
    await p.clear();
    cleared.set(p.state.id, p.state.job?.file || '');
    broadcast('printer', view(p.state));
  },
  light: (p, body) => p.setLight(!!body.on),
  control: (p, body) => p.control(body),
  slots: (p) => (p.refreshSlots ? p.refreshSlots() : p.state.slots),
  print: startPrint,
};

// ---- Maintenance and notification routes --------------------------------------

// Reads a small file sent as the request body.
async function readUpload(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Attachments can be up to 10 MB'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function maintenanceRoutes(req, res, url, parts, user) {
  const [, , area, id, action, fileId] = parts;
  const get = req.method === 'GET', post = req.method === 'POST';
  const missing = (message = 'Not found') => json(res, 404, { error: message });
  const manages = can(user, 'maintenance:manage');
  const sees = (printer) => canPrinter(user, printer);
  const edits = can(user, 'maintenance:edit');
  const seesCosts = (printer) =>
    manages || edits || seesAllCosts(user) || expenses.assets.current(printer).owners.some((o) => o.id === user.id);
  const changed = (status, body) => {
    if (shared) tell(() => notifier.expenseShared(shared, user.id));
    broadcast('maintenance', {});
    checkMaintenance();
    return json(res, status, body);
  };
  const named = (ids) => ids?.map((uid) => ({ id: uid, username: memberName(uid) }));
  const planFor = (p) => ({
    ...p,
    recipientIds: p.recipients || expenses.assets.current(p.printer).owners.map((o) => o.id),
    createdById: p.createdBy,
    createdBy: memberName(p.createdBy),
    recipientNames: named(p.recipients || expenses.assets.current(p.printer).owners.map((o) => o.id)).map((r) => r.username),
  });
  const canChange = (r) => (manages || edits) && maintenance.canChange(r, user.id, edits);
  const refuseChange = (r) => {
    if (r.voidedAt) throw Object.assign(new Error('This record was undone, so it can’t be changed'), { status: 409 });
    if (!canChange(r)) throw Object.assign(new Error('Only its author can change this record, up to 2 hours after recording it'), { status: 403 });
  };
  const recordFor = ({ parts: used, extraCents, totalCents, shared, reversed, files, ...r }) => ({
    ...r,
    canChange: canChange(r),
    actorId: r.actor,
    voidedById: r.voidedBy,
    actor: memberName(r.actor),
    voidedBy: r.voidedBy && memberName(r.voidedBy),
    ...(seesCosts(r.printer) ? { parts: used, extraCents, totalCents, shared, reversed, files } : {}),
  });
  // A cost shared through the ledger, split by the printer's current shares.
  // People are told once the whole record is saved.
  let shared = null;
  const sharing = (cost) => {
    if (cost == null) return null;
    if (!can(user, 'costs:expenses')) throw Object.assign(new Error('Permission denied'), { status: 403 });
    return ({ id: record, title, total, printer }) => {
      const { revision, owners } = expenses.assets.current(printer);
      if (!owners.length) throw new Error('Set the printer shares before sharing this cost');
      const { expense, created } = expenses.shared.create(
        { requestId: `maintenance-${record}`, kind: 'printer', asset: printer, revision, members: owners,
          categoryId: cost.categoryId, paidBy: cost.paidBy, description: title, totalCents: total },
        user.id,
        partners(),
        expensePrinters(user)
      );
      if (created) shared = expense;
      return expense.id;
    };
  };
  const printerOf = (pid) => {
    const p = typeof pid === 'string' && sees(pid) && printers.get(pid);
    if (!p) throw Object.assign(new Error('Unknown printer'), { status: 404 });
    return { id: pid, name: p.state.name };
  };

  if (!area && get)
    return json(res, 200, {
      today: recurrence.localDay(),
      plans: maintenance.active().filter((p) => sees(p.printer)).map(planFor),
      printers: [...printers.values()]
        .filter((p) => sees(p.state.id))
        .map((p) => ({ id: p.state.id, name: p.state.name, hours: maintenance.meter(p.state.id), shared: expenses.assets.current(p.state.id).owners.length > 0,
          ...(manages ? { owners: expenses.assets.current(p.state.id).owners.map((o) => o.id) } : {}) })),
      ...(manages
        ? {
            people: auth.users.map(({ id: uid, username }) => ({ id: uid, username })),
            ...(can(user, 'costs:expenses')
              ? { partners: partners(), categories: expenses.shared.categories().filter((c) => !c.scopes.length || c.scopes.includes('printer')) }
              : {}),
          }
        : {}),
    });
  if (area === 'preview' && post && !id) {
    const body = await readBody(req);
    if (!recurrence.isDay(body.date)) throw new Error('Choose the first date');
    return json(res, 200, { dates: recurrence.preview(body.rrule, body.mode, body.date) });
  }
  if (area === 'plans') {
    if (post && !id) {
      const body = await readBody(req);
      return changed(201, planFor(maintenance.create(body, printerOf(body.printer), user.id, (uid) => !!auth.getUser(uid))));
    }
    const plan = id && maintenance.get(id);
    if (!plan || !sees(plan.printer)) return missing('Unknown maintenance');
    if (get && !action) return json(res, 200, planFor(plan));
    if (req.method === 'PATCH' && !action) {
      const result = maintenance.edit(id, await readBody(req), user.id, (uid) => !!auth.getUser(uid));
      if (result.moved) notifications.resolve(`maintenance:${id}`);
      return changed(200, planFor(result.plan));
    }
    if (post && action === 'archive') {
      const ended = maintenance.archive(id, (await readBody(req)).revision, user.id);
      notifications.resolve(`maintenance:${id}`);
      return changed(200, planFor(ended));
    }
    if (post && ['complete', 'skip'].includes(action)) {
      const body = await readBody(req);
      const done = action === 'complete';
      const result = maintenance.record(body, { plan: id, status: done ? 'done' : 'skipped', actor: user.id, share: done ? sharing(body.share) : null });
      if (result.created) notifications.resolve(`maintenance:${id}`);
      return changed(result.created ? 201 : 200, recordFor(result.record));
    }
  }
  if (area === 'records') {
    if (get && !id) {
      const offset = url.searchParams.get('offset') ?? '0';
      if (!/^\d{1,9}$/.test(offset)) throw new Error('Invalid pagination');
      const only = url.searchParams.get('printer');
      if (only && !sees(only)) return json(res, 200, { records: [], more: false });
      const allowed = only ? [only] : allPrinters(user) ? null : [...printers.keys()].filter(sees);
      const rows = maintenance.records({ printers: allowed, plan: url.searchParams.get('plan'), offset: Number(offset), limit: 51 });
      return json(res, 200, { records: rows.slice(0, 50).map(recordFor), more: rows.length > 50 });
    }
    if (post && !id) {
      const body = await readBody(req);
      const result = maintenance.record(body, { printer: printerOf(body.printer), actor: user.id, share: sharing(body.share) });
      return changed(result.created ? 201 : 200, recordFor(result.record));
    }
    const record = id && maintenance.getRecord(id);
    if (!record || !sees(record.printer)) return missing('Unknown maintenance');
    if (get && !action) return json(res, 200, recordFor(record));
    refuseChange(record);
    if (req.method === 'PATCH' && !action) {
      const result = maintenance.editRecord(id, await readBody(req), user.id);
      if (result.moved) notifications.resolve(`maintenance:${record.plan}`);
      return changed(200, recordFor(result.record));
    }
    if (post && action === 'void') return changed(200, recordFor(maintenance.void(id, (await readBody(req)).reason, user.id)));
    if (post && action === 'files' && !fileId)
      return changed(201, recordFor(maintenance.addFile(id, url.searchParams.get('name'), await readUpload(req, MAX_FILE_BYTES), user.id)));
  }
  if (area === 'files' && id && !action) {
    const file = maintenance.file(id);
    const record = file && maintenance.getRecord(file.record);
    if (!record || !sees(record.printer) || !seesCosts(record.printer)) return missing();
    if (get)
      return sendFile(req, res, file.path, file.type, {
        'Cache-Control': 'private, no-store',
        'Content-Disposition': `${file.type.startsWith('image/') ? 'inline' : 'attachment'}; filename="download"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      });
    if (req.method === 'DELETE') {
      refuseChange(record);
      maintenance.removeFile(id, user.id);
      return changed(200, { ok: true });
    }
  }
  if (area === 'meter' && id && !action) {
    const { id: printer } = printerOf(id);
    if (post) maintenance.adjustMeter(printer, await readBody(req), user.id);
    const body = { hours: maintenance.meter(printer), entries: maintenance.meterLog(printer).map((e) => ({ ...e, actorId: e.actor, actor: memberName(e.actor) })) };
    if (get) return json(res, 200, body);
    if (post) return changed(200, body);
  }
  return missing();
}

async function notificationRoutes(req, res, url, parts, ctx) {
  const { user, sessionId } = ctx;
  const [, , id] = parts;
  const post = req.method === 'POST';
  if (parts.length > 3) return json(res, 404, { error: 'Not found' });
  if (!id && req.method === 'GET')
    return json(res, 200, {
      today: recurrence.localDay(),
      ...notifications.list(user.id, url.searchParams.get('filter') || 'inbox', (n) => seesNotification(user, n)),
    });
  if (id === 'settings') {
    const types = (list) => list.filter(({ type }) => !byType.get(type).access || can(user, byType.get(type).access));
    if (req.method === 'GET') return json(res, 200, { publicKey: push.publicKey, types: types(notifications.prefs(user.id)) });
    if (req.method === 'PUT') return json(res, 200, { types: types(notifications.setPrefs(user.id, (await readBody(req)).types)) });
  }
  if (post && id === 'subscribe') {
    push.subscribe(user.id, sessionId, await readBody(req));
    return json(res, 200, { ok: true });
  }
  if (post && id === 'unsubscribe') {
    push.unsubscribe(user.id, (await readBody(req)).endpoint);
    return json(res, 200, { ok: true });
  }
  if (post && id === 'seen') {
    notifications.seen(user.id, (await readBody(req)).items);
    return json(res, 200, { ok: true });
  }
  if (post && /^\d{1,15}$/.test(id || '')) {
    notifications.act(user.id, Number(id), await readBody(req));
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'Not found' });
}

async function handle(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return json(res, 400, { error: 'Bad request' });
  }
  const parts = url.pathname.split('/').filter(Boolean);

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const [file, type] = STATIC[url.pathname];
    return fs.readFile(path.join(__dirname, file), (err, buf) => {
      if (err) return json(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
      if (footer && type.startsWith('text/html')) {
        return res.end(buf.toString().replace('</body>', () => footer + '</body>'));
      }
      res.end(buf);
    });
  }

  if (parts[0] !== 'api') return json(res, 404, { error: 'Not found' });
  if (url.pathname === '/api/health') return json(res, 200, { ok: true });

  // Home Assistant says whether a printer's plug is on. The secret in the address is the sign-in.
  if (parts[1] === 'hooks' && parts[2] === 'power' && parts.length === 4) {
    if (req.method !== 'POST') return json(res, 405, { error: 'Use POST' });
    try {
      homeActions.hook(parts[3], await readBody(req));
      return json(res, 200, { ok: true });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }

  // Everything else under /api needs a signed-in user with a permission that allows it.
  const ctx = auth.resolve(cookies(req)[COOKIE]);
  if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req))
    return json(res, 403, { error: 'Cross-site request refused' });
  try {
    if (await authRoutes(req, res, url, parts, ctx)) return;
  } catch (err) {
    return json(res, err.status || 400, { error: err.message });
  }
  if (!ctx) return json(res, 401, { error: 'Sign in required' }, { 'Set-Cookie': clearCookie(req) });
  if (!allowed(ctx.user, req.method, `/${parts.join('/')}`)) return json(res, 403, { error: 'Permission denied' });
  const { user } = ctx;
  const allCosts = seesAllCosts(user);
  const costViewer = allCosts ? null : user.id;

  if (['maintenance', 'notifications'].includes(parts[1])) {
    try {
      if (parts[1] === 'maintenance') return await maintenanceRoutes(req, res, url, parts, user);
      return await notificationRoutes(req, res, url, parts, ctx);
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }
  // For Users → Permissions: every printer, and the latest changes.
  if (parts[1] === 'permissions' && parts.length === 2 && req.method === 'GET') {
    return json(res, 200, {
      printers: [...printers.values()].map(({ state }) => ({ id: state.id, name: state.name })),
      audit: permissionAudit.list(url.searchParams.get('user')).map((row) => ({ ...row, actorName: userName(row.actor) || row.actorName, targetName: userName(row.target) || row.targetName })),
    });
  }
  // Names for the finance forms, without the rest of the account details.
  if (parts[1] === 'members' && parts.length === 2 && req.method === 'GET') {
    if (!allCosts) return json(res, 403, { error: 'Permission denied' });
    return json(
      res,
      200,
      auth.listUsers().map(({ id, username, partner, role }) => ({ id, username, partner, role }))
    );
  }
  if (parts[1] === 'print-requests') {
    try {
      const actor = ctx.user;
      if (parts.length === 2 && req.method === 'GET') return json(res, 200, printRequests.list(actor, { mine: url.searchParams.get('mine') === '1' }));
      if (parts.length === 3 && parts[2] === 'queue' && req.method === 'GET')
        return json(res, 200, printRequests.queue(actor));
      if (parts.length === 3 && parts[2] === 'queue' && req.method === 'PUT') {
        const queue = printRequests.reorder(actor, await readBody(req));
        tell(() => notifier.queueChanged(actor.id));
        queueNews();
        return json(res, 200, queue);
      }
      if (parts.length === 2 && req.method === 'POST') {
        const body = await readRequestBody(req);
        return json(res, 201, noted(printRequests.create(actor, { ...body, ...(await requestFile(actor, body)) }), actor.id));
      }
      const item = parts[2] && printRequests.get(parts[2]);
      const canRead = item && (item.ownerId === actor.id || can(actor, 'requests:view', 'all'));
      if (!canRead) return json(res, 404, { error: 'Not found' });
      if (parts.length === 3 && req.method === 'GET') return json(res, 200, item);
      if (parts.length === 4 && parts[3] === 'decision' && req.method === 'POST') {
        const body = await readBody(req);
        const saveCost = await requestCosts.prepare(item.id, body, loadedRolls(actor));
        return json(res, 200, noted(printRequests.decide(item.id, actor, body, saveCost), actor.id));
      }
      if (parts.length === 4 && parts[3] === 'cost' && req.method === 'GET') {
        if (!requestCosts.visible(actor, item)) return json(res, 403, { error: 'Permission denied' });
        return json(res, 200, { forecast: requestCosts.approved(item.id, item.version), final: closings.ofRequest(item.id) });
      }
      if (parts.length === 4 && parts[3] === 'cost-options' && req.method === 'GET') {
        if (!can(actor, 'print:review')) return json(res, 403, { error: 'Permission denied' });
        return json(res, 200, await requestCosts.options(item, loadedRolls(actor)));
      }
      if (parts.length === 4 && parts[3] === 'enqueue' && req.method === 'POST')
        return json(res, 200, noted(printRequests.enqueue(item.id, actor, await readBody(req)), actor.id));
      if (parts.length === 4 && parts[3] === 'withdraw' && req.method === 'POST') {
        const withdrawn = printRequests.withdraw(item.id, actor, await readBody(req));
        tell(() => notifier.queueChanged(actor.id));
        queueNews();
        return json(res, 200, withdrawn);
      }
      if (parts.length === 4 && parts[3] === 'cancel' && req.method === 'POST') {
        if (item.ownerId !== actor.id) return json(res, 403, { error: 'Only the owner can cancel this request' });
        return json(res, 200, noted(printRequests.cancel(item.id, actor, (await readBody(req)).version), actor.id));
      }
      if (parts.length === 4 && parts[3] === 'timeline' && req.method === 'GET')
        return json(res, 200, printRequests.timeline(item, dispatch, attempts));
      if (parts.length === 4 && parts[3] === 'history' && req.method === 'GET')
        return json(res, 200, printRequests.history(item.id));
      if (parts.length === 4 && parts[3] === 'file' && req.method === 'PUT') {
        if (item.ownerId !== actor.id) return json(res, 403, { error: 'Only the owner can replace the file' });
        const body = await readRequestBody(req);
        return json(
          res,
          200,
          noted(printRequests.replace(item.id, actor, { ...body, ...(await requestFile(actor, body)) }), actor.id)
        );
      }
      if (parts.length === 4 && parts[3] === 'thumbnail' && req.method === 'GET') {
        if (url.searchParams.get('version') !== String(item.version))
          return json(res, 409, { error: 'Request version changed' });
        const png = printRequests.thumbnail(item.id);
        if (!png) return json(res, 404, { error: 'No preview' });
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': png.length,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS,
        });
        return res.end(png);
      }
      if (parts.length === 4 && parts[3] === 'file' && req.method === 'GET') {
        const requestedVersion = url.searchParams.get('version');
        if (requestedVersion !== null && requestedVersion !== String(item.version))
          return json(res, 409, { error: 'Request version changed' });
        const file = Buffer.from(printRequests.file(item.id));
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(item.fileName)}`,
          'Content-Length': file.length,
          'Cache-Control': 'no-store',
          ...SECURITY_HEADERS,
        });
        return res.end(file);
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }
  if (parts[1] === 'home-assistant') {
    try {
      if (parts.length === 2 && req.method === 'GET') return json(res, 200, homeAssistant.view());
      if (parts.length === 3 && parts[2] === 'actions' && ['GET', 'PUT'].includes(req.method)) {
        if (!allPrinters(user)) return json(res, 403, { error: 'This needs access to every printer' });
        if (req.method === 'GET') return json(res, 200, homeActions.view());
        const saved = homeActions.configure(await readBody(req));
        homeAssistant.listen();
        broadcast('printers', snapshot());
        return json(res, 200, saved);
      }
      const testing = parts.length === 3 && parts[2] === 'test' && req.method === 'POST';
      if (!testing && !(parts.length === 2 && req.method === 'PUT')) return json(res, 404, { error: 'Not found' });
      // Every printer is published, so a user limited to some can't change it.
      if (!allPrinters(user)) return json(res, 403, { error: 'This needs access to every printer' });
      const body = await readBody(req);
      if (testing) return json(res, 200, await homeAssistant.test(body));
      const mayControl = can(user, 'print:control') && can(user, 'print:cancel', 'all');
      return json(res, 200, await homeAssistant.save(body, { mayControl }));
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }
  if (parts[1] === 'cost-settings' && parts.length === 2) {
    try {
      if (req.method === 'GET') return json(res, 200, requestCosts.settings());
      if (req.method === 'PATCH') return json(res, 200, requestCosts.configure(user, await readBody(req)));
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }
  if (parts[1] === 'display-settings' && parts.length === 2) {
    if (req.method === 'GET')
      return json(res, 200, expenses.db.prepare('SELECT currency FROM display_settings WHERE id = 1').get());
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      if (!['BRL', 'USD', 'EUR', 'GBP'].includes(body.currency)) return json(res, 400, { error: 'Invalid currency' });
      expenses.db.prepare('UPDATE display_settings SET currency = ? WHERE id = 1').run(body.currency);
      broadcast('display-settings', { currency: body.currency });
      return json(res, 200, { currency: body.currency });
    }
    return json(res, 404, { error: 'Not found' });
  }

  if (parts[1] === 'asset-transfers' && parts.length === 2) {
    if (req.method === 'GET') return json(res, 200, expenses.transfers.report(costViewer, memberName));
    if (req.method === 'POST') {
      try {
        const body = await readBody(req);
        // A paid sale moves the asset and records its payment.
        const needed =
          body.action === 'pay'
            ? ['costs:payments']
            : ['costs:assets', ...(body.mode === 'paid' ? ['costs:payments'] : [])];
        if (!needed.every((claim) => can(user, claim))) return json(res, 403, { error: 'Permission denied' });
        expenses.transfers.save(body, ctx.user.id, isPartner, (id) => printers.get(id)?.state.name);
        tell(() => {
          if (body.action === 'transfer') notifier.ownershipMoved(body.id, user.id);
          else notifier.entryRecorded(expenses.transfers.payment(body.id, body.number), user.id);
          notifier.checkInstallments();
        });
        return json(res, 200, { ok: true });
      } catch (err) {
        return json(res, err.status || 400, { error: err.message });
      }
    }
  }
  if (parts[1] === 'printer-assets' && parts.length === 2) {
    if (req.method === 'GET') {
      const list = [...printers.values()].map(({ state }) => ({ id: state.id, name: state.name }));
      const result = expenses.assets.report(list, costViewer, memberName);
      // Recording an expense needs the shares of printers owned by others too.
      if (!allCosts && can(user, 'costs:expenses')) {
        result.assets = expensePrinters(user).map((p) => {
          const current = expenses.assets.current(p.id);
          return {
            ...p,
            revision: current.revision,
            owners: current.owners.map((o) => ({ ...o, username: memberName(o.id) })),
          };
        });
      }
      return json(res, 200, result);
    }
    if (req.method === 'POST') {
      try {
        const body = await readBody(req);
        const needed = body.action === 'cost' ? 'costs:expenses' : 'costs:assets';
        if (!can(user, needed)) return json(res, 403, { error: 'Permission denied' });
        if (!expensePrinters(user).some((p) => p.id === body.printer)) return json(res, 404, { error: 'Unknown printer' });
        const exists = isPartner;
        if (body.action === 'ownership') {
          expenses.assets.setOwners(body, ctx.user.id, exists);
          return json(res, 200, { ok: true });
        }
        if (body.action === 'cost') {
          const members = expenses.assets.current(body.printer).owners;
          const result = expenses.shared.create(
            { ...body, kind: 'printer', asset: body.printer, categoryId: body.category, members },
            ctx.user.id,
            partners(),
            expensePrinters(user)
          );
          if (result.created) tell(() => notifier.expenseShared(result.expense, user.id));
          return json(res, result.created ? 201 : 200, result.expense);
        }
        return json(res, 400, { error: 'Invalid printer action' });
      } catch (err) {
        return json(res, err.status || 400, { error: err.message });
      }
    }
  }
  // The rolls behind what someone may see of the costs, without the rest of the inventory.
  if (parts[1] === 'spool-accounts' && parts[2] === 'spools' && parts.length === 3 && req.method === 'GET') {
    if (!spoolman.url) return json(res, 200, { configured: false, spools: [] });
    const seen = expenses.spools.spoolIds(can(user, 'costs:expenses') ? null : costViewer);
    try {
      const spools = (await spoolman.list()).filter((s) => seen.has(s.id)).map(spoolOutline);
      return json(res, 200, { configured: true, spools });
    } catch {
      return json(res, 503, { error: 'Spoolman is unavailable' });
    }
  }
  if (parts[1] === 'spool-accounts' && parts.length === 2) {
    if (req.method === 'GET') {
      const result = expenses.spools.report(costViewer, memberName);
      nameCharges(result.usage, user, allCosts);
      // Pending usage and request titles are only for the person assigning them.
      if (can(user, 'costs:assets')) {
        result.requests = result.requests.filter((r) => isPartner(r.owner_id));
        for (const p of result.pending) p.print = printSummary(p);
        for (const p of result.pending) if (!p.consumer) p.matches = requestsLike(p.job);
        result.requests = result.requests.filter((r) => result.pending.some((p) => p.matches?.includes(r.id)));
        result.expenses = expenses.db
          .prepare(
            `SELECT CAST(c.asset AS INTEGER) spool, s.user_id member, SUM(s.cents) cents
             FROM expense_context c JOIN expense_shares s ON s.expense_id=c.expense
             WHERE c.kind='spool' AND NOT EXISTS (
               SELECT 1 FROM financial_entries f WHERE f.kind='reversal'
               AND f.original_id='expense:'||s.expense_id||':'||s.user_id
             ) GROUP BY c.asset,s.user_id`
          )
          .all()
          .map((row) => ({ ...row, memberName: auth.getUser(row.member)?.username || 'Former member' }));
      } else Object.assign(result, { pending: [], requests: [] });
      return json(res, 200, result);
    }
    if (req.method === 'POST') {
      try {
        const body = await readBody(req);
        const result = expenses.spools.save(body, ctx.user.id, isPartner);
        if (body.action === 'close')
          attemptLinked(jobs.jobs.find((j) => j.id === body.job), ctx.user, () => ({ left: attempts.assigned(body.job, ctx.user.id) }));
        broadcast('jobs', jobs.list()); // an assigned print enters that person's own history
        return json(res, 200, result ?? { ok: true });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }
  if (parts[1] === 'expense-history' && parts.length === 2 && req.method === 'GET') {
    return json(res, 200, expenses.shared.history(costViewer, memberName));
  }
  if (parts.length === 2 && ['expenses', 'expense-options', 'expense-categories'].includes(parts[1])) {
    if (parts[1] === 'expense-options' && req.method === 'GET')
      return json(res, 200, expenses.shared.options(partners(), expensePrinters(user)));
    if (req.method === 'POST') {
      try {
        const body = await readBody(req);
        if (parts[1] === 'expense-categories') {
          const created = expenses.shared.category(body);
          return json(res, 200, { created, categories: expenses.shared.categories() });
        }
        if (parts[1] === 'expenses') {
          const result = expenses.shared.create(body, ctx.user.id, partners(), expensePrinters(user));
          if (result.created) tell(() => notifier.expenseShared(result.expense, user.id));
          return json(res, result.created ? 201 : 200, result.expense);
        }
      } catch (err) {
        return json(res, err.status || 400, { error: err.message });
      }
    }
  }
  if (parts[1] === 'statement-page' && parts.length === 2 && req.method === 'GET') {
    const general = url.searchParams.get('scope') === 'general';
    if ((general || url.searchParams.has('partner')) && !allCosts) return json(res, 403, { error: 'Permission denied' });
    const offset = url.searchParams.get('offset') ?? '0';
    if (!/^\d{1,9}$/.test(offset)) return json(res, 400, { error: 'Invalid pagination' });
    const sort = url.searchParams.get('sort') || 'createdAt';
    const direction = url.searchParams.get('direction') || 'desc';
    if (!['createdAt', 'userId', 'kind', 'description', 'cents'].includes(sort) || !['asc', 'desc'].includes(direction))
      return json(res, 400, { error: 'Invalid sort' });
    const filters = {
      kind: url.searchParams.getAll('kind'),
      description: url.searchParams.getAll('description'),
    };
    if (filters.kind.some((v) => v.length > 80) || filters.description.some((v) => v.length > 180))
      return json(res, 400, { error: 'Invalid filter' });
    const ids = general ? [...new Set(url.searchParams.getAll('partner'))] : [ctx.user.id];
    const name = memberName;
    const rows = expenses.ledger(ids, {
      offset: Number(offset),
      includeAdvances: !general,
      aggregateExpenses: general,
      sort,
      direction,
      filters,
    });
    const entries = expenses.statementDetails(rows, costViewer, name).map((row) => ({
      ...row,
      partnerNames: row.partnerIds ? row.partnerIds.split(',').map(name) : [name(row.userId)],
    }));
    const balances = general
      ? expenses.ledger(ids, { totals: true }).map((row) => ({ ...row, username: name(row.userId) }))
      : undefined;
    const optionRows =
      url.searchParams.get('options') === '1'
        ? expenses.ledger(ids, { sourcesOnly: true, includeAdvances: !general })
        : [];
    return json(res, 200, {
      entries,
      options: {
        kind: optionRows.map((r) => r.kind),
      },
      balances,
      stats: general ? undefined : expenses.printStats(ctx.user.id, jobs.jobs),
    });
  }
  if (parts[1] === 'statement' && parts.length === 2 && req.method === 'GET') {
    const rawOffset = url.searchParams.get('offset') ?? '0';
    const rawLimit = url.searchParams.get('limit') ?? '100';
    if (!/^\d{1,9}$/.test(rawOffset) || !/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100)
      return json(res, 400, { error: 'Invalid pagination' });
    return json(res, 200, expenses.statement(ctx.user.id, Number(rawOffset), Number(rawLimit)));
  }
  if (parts[1] === 'balance' && parts.length === 2 && req.method === 'GET') {
    return json(res, 200, { cents: expenses.balance(ctx.user.id) });
  }
  if (parts[1] === 'debts' && parts.length === 2 && req.method === 'GET') {
    const result = expenses.debts();
    const transfers = result.transfers
      .filter((entry) => allCosts || entry.from === ctx.user.id || entry.to === ctx.user.id)
      .map((entry) => ({
        ...entry,
        fromName: auth.getUser(entry.from)?.username || 'Former member',
        toName: auth.getUser(entry.to)?.username || 'Former member',
      }));
    return json(res, 200, {
      transfers,
      missingExpenses: result.missingExpenses,
      missingPayments: result.missingPayments,
    });
  }
  if (parts[1] === 'debt-parties' && parts.length === 2) {
    if (req.method === 'GET') return json(res, 200, expenses.missingParties());
    if (req.method === 'POST') {
      try {
        expenses.assignParty(await readBody(req), ctx.user.id, isPartner);
        return json(res, 200, { ok: true });
      } catch (err) {
        return json(res, err.status || 400, { error: err.message });
      }
    }
  }
  if (parts[1] === 'member-statement' && parts.length === 3 && req.method === 'GET') {
    if (!allCosts) return json(res, 403, { error: 'Permission denied' });
    if (!auth.getUser(parts[2])) return json(res, 404, { error: 'Unknown member' });
    const rawOffset = url.searchParams.get('offset') ?? '0';
    const rawLimit = url.searchParams.get('limit') ?? '100';
    if (!/^\d{1,9}$/.test(rawOffset) || !/^\d{1,3}$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100)
      return json(res, 400, { error: 'Invalid pagination' });
    return json(res, 200, {
      balance: expenses.balance(parts[2]),
      entries: expenses.statement(parts[2], Number(rawOffset), Number(rawLimit)),
    });
  }
  if (parts[1] === 'financial-entries' && parts.length === 2 && req.method === 'POST') {
    try {
      const entry = await readBody(req);
      const result = expenses.record(
        entry,
        ctx.user.id,
        entry.kind === 'reversal' ? (id) => !!auth.getUser(id) : isPartner
      );
      tell(() => {
        if (result.created) notifier.entryRecorded(result.id, user.id);
        notifier.checkInstallments(); // reversing a payment makes its installment due again
      });
      return json(res, result.created ? 201 : 200, { id: result.id });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }

  if (url.pathname === '/api/printers' && req.method === 'GET') return json(res, 200, printersFor(user));

  if (url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('snapshot', printersFor(user));
    if (can(user, 'history:view')) send('jobs', jobsFor(user));
    if (can(user, 'library:view')) {
      send('library', libraryFor(user));
      send('folders', foldersFor(user));
      send('library-info', libraryInfo(user));
    }
    if (can(user, 'spools:view')) send('spools', spoolsFor(user));
    clients.set(res, { sessionId: ctx.sessionId, userId: user.id });
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clients.delete(res);
      clearInterval(ping);
    });
    return;
  }

  // /api/jobs, /api/jobs/:id, /api/jobs.csv
  if (url.pathname === '/api/jobs.csv' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="print-jobs.csv"',
    });
    return res.end(jobs.csv(jobsFor(user)));
  }
  // Estimated usage of completed prints that nobody has recorded in Spoolman yet.
  if (parts[1] === 'spool-usage' && parts.length === 2) {
    if (req.method === 'GET') {
      if (!spoolman.url) return json(res, 200, []);
      const waiting = jobsFor(user)
        .map((job) => ({
          jobId: job.id,
          spools: spoolDebits.pending(job.id, filamentAssessment.usage(job)),
          review: spoolDebits.list(job.id).some((debit) => debit.status === 'uncertain'),
        }))
        .filter((entry) => entry.spools.length || entry.review);
      return json(res, 200, waiting);
    }
    if (req.method === 'POST') {
      try {
        const body = await readBody(req);
        const [job] = jobsFor(user, jobs.jobs.filter((entry) => entry.id === body.jobId));
        if (!job) return json(res, 404, { error: 'Unknown job' });
        assertJobFinishedForDebit(job);
        const result = await spoolDebits.confirm(job, filamentAssessment.usage(job), body, ctx.user.id);
        tell(() => notifier.checkUsage());
        spools.refreshExternal(spoolman).catch(() => {});
        return json(res, 200, result);
      } catch (err) {
        return json(res, err.status || 400, { error: err.message });
      }
    }
  }
  if (parts[1] === 'closings' && parts.length === 3) {
    try {
      const job = jobs.jobs.find((entry) => entry.id === parts[2]);
      if (!job || !jobsFor(user, [job]).length) return json(res, 404, { error: 'Unknown job' });
      if (req.method === 'POST') {
        const { created } = closings.close(job.id, await readBody(req), user.id, isPartner);
        if (created) broadcast('jobs', jobs.list());
      } else if (req.method !== 'GET') return json(res, 404, { error: 'Not found' });
      return json(res, 200, { ...closings.preview(job.id), people: partners() });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }
  if (parts[1] === 'attempts' && parts.length === 2 && req.method === 'GET')
    return json(res, 200, jobsFor(user).map((job) => attempts.summary(job.id, user)).filter(Boolean));
  if (parts[1] === 'jobs') {
    try {
      if (!parts[2] && req.method === 'GET') return json(res, 200, jobsFor(user));
      if (parts[2]) {
        const target = jobs.jobs.find((entry) => entry.id === parts[2]);
        if (!target || !jobsFor(user, [target]).length) return json(res, 404, { error: 'Unknown job' });
      }
      if (parts[2] && ['filament-telemetry', 'spool-debits'].includes(parts[3])) {
        const job = jobs.jobs.find((entry) => entry.id === parts[2]);
        if (!job) return json(res, 404, { error: 'Unknown job' });
        if (parts.length === 4 && parts[3] === 'filament-telemetry' && req.method === 'GET')
          return json(res, 200, filamentTelemetry.get(job.id));
        if (parts.length === 4 && parts[3] === 'spool-debits' && req.method === 'GET')
          return json(res, 200, spoolDebits.list(job.id));
        if (parts.length === 4 && parts[3] === 'spool-debits' && req.method === 'POST') {
          assertJobFinishedForDebit(job);
          return json(res, 201, spoolDebits.prepare(job, await readBody(req), ctx.user.id));
        }
        if (parts.length === 6 && parts[3] === 'spool-debits' && req.method === 'POST' && /^\d+$/.test(parts[4])) {
          if (parts[5] === 'send') {
            assertJobFinishedForDebit(job);
            const result = await spoolDebits.send(job, parts[4], ctx.user.id);
            tell(() => notifier.checkUsage());
            spools.refreshExternal(spoolman).catch(() => {});
            return json(res, 200, result);
          }
          if (parts[5] === 'resolve') {
            const result = spoolDebits.resolve(job.id, parts[4], await readBody(req), ctx.user.id);
            tell(() => notifier.checkUsage());
            return json(res, 200, result);
          }
        }
        return json(res, 404, { error: 'Not found' });
      }
      if (parts[2] && parts[3] === 'attempt') {
        const job = jobs.jobs.find((entry) => entry.id === parts[2]);
        const people = () => (can(user, 'history:manage') ? auth.listUsers().map(({ id, username }) => ({ id, username })) : []);
        const answer = () => json(res, 200, attempts.detail(job, user, people()));
        await measureStop(job);
        if (parts.length === 4 && req.method === 'GET') return answer();
        if (parts.length !== 5 || req.method !== 'POST' || !['link', 'reconcile'].includes(parts[4]))
          return json(res, 404, { error: 'Not found' });
        const body = await readBody(req);
        if (parts[4] === 'reconcile') attempts.reconcile(job, body, user.id);
        else {
          if (body.to === 'request' && !can(user, 'requests:view', 'all')) return json(res, 403, { error: 'Permission denied' });
          attemptLinked(job, user, () => attempts.link(job, body, user.id, (id) => !!auth.getUser(id)));
        }
        broadcast('jobs', jobs.list()); // it may enter or leave someone's own history
        return answer();
      }
      if (parts.length === 4 && parts[3] === 'filament-assessment' && req.method === 'GET') {
        const job = jobs.jobs.find((entry) => entry.id === parts[2]);
        if (!job) return json(res, 404, { error: 'Unknown job' });
        await measureStop(job);
        return json(res, 200, filamentAssessment.get(job));
      }
      if (!parts[2] && req.method === 'POST') {
        const body = await readBody(req);
        if (!onVisiblePrinter(user, body)) throw new Error('Unknown printer');
        const p = body.printerId && printers.get(body.printerId);
        jobs.addManual({ ...body, printerName: p ? p.state.name : undefined });
        return json(res, 200, { ok: true });
      }
      if (parts[2] && req.method === 'PATCH') {
        const body = await readBody(req);
        if (body.outcome != null && spoolDebits.list(parts[2]).length)
          throw new Error('Cannot change the outcome after preparing a spool debit');
        if (body.outcome != null && closings.get(parts[2])) throw new Error('This print is already closed');
        return json(res, 200, attempts.by(user.id, () => jobs.edit(parts[2], body)));
      }
      if (parts[2] && req.method === 'DELETE') {
        if (spoolDebits.list(parts[2]).length) throw new Error('Cannot delete a job with spool debits');
        if (closings.get(parts[2])) throw new Error('This print is already closed');
        const gone = jobs.jobs.find((j) => j.id === parts[2]);
        if (gone) maintenance.keepHours(gone, user.id);
        attempts.by(user.id, () => jobs.remove(parts[2]));
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }

  if (url.pathname === '/api/storage' && req.method === 'GET')
    return json(res, 200, await storageFor(user));

  // /api/timelapses[/:id[/video|/poster]], /api/timelapses/printers — recorded here, and the printers' own
  if (parts[1] === 'timelapses') {
    try {
      if (!parts[2] && req.method === 'GET') return json(res, 200, timelapsesFor(user));
      if (parts[2] === 'printers' && req.method === 'GET') {
        // Timelapses stored on Klipper (moonraker-timelapse) and OctoPrint printers.
        const out = await Promise.all(
          [...printers.values()]
            .filter((p) => p.listTimelapses && p.state.online && canPrinter(user, p.state.id))
            .map(async (p) => ({
              printerId: p.state.id,
              printerName: p.state.name,
              items: await Promise.race([p.listTimelapses(), new Promise((r) => setTimeout(() => r([]), 6000))]).catch(
                () => []
              ),
            }))
        );
        return json(
          res,
          200,
          out.filter((p) => p.items.length)
        );
      }
      const item = timelapses.get(parts[2]);
      if (!onVisiblePrinter(user, item)) throw new Error('Unknown timelapse');
      if (parts[3] === 'video' && req.method === 'GET') {
        if (item.status !== 'ready') return json(res, 404, { error: 'Not ready' });
        const name = `${(item.file || 'timelapse').replace(/\.[^.]+$/, '')}_timelapse.mp4`;
        return sendFile(
          req,
          res,
          timelapses.videoPath(item),
          'video/mp4',
          url.searchParams.has('download')
            ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }
            : {}
        );
      }
      if (parts[3] === 'poster' && req.method === 'GET')
        return sendFile(req, res, timelapses.posterPath(item), 'image/jpeg');
      if (!parts[3] && req.method === 'DELETE') {
        timelapses.remove(item.id);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // /api/printer-setup[/:id], /types, /test — Settings → Printers
  if (parts[1] === 'printer-setup') {
    try {
      if (parts[2] === 'types' && req.method === 'GET') {
        return json(
          res,
          200,
          Object.entries(DRIVERS).map(([type, D]) => ({ type, ...D.meta }))
        );
      }
      if (parts[2] === 'machines' && req.method === 'GET') {
        // OrcaSlicer's printer presets by vendor, for the "Slice with" picker.
        if (!machineList) machineList = await slicerCall('/machines', null, 20000);
        return json(res, 200, machineList);
      }
      if (parts[2] === 'test' && req.method === 'POST') {
        const body = await readBody(req);
        const prev = body.id && canPrinter(user, body.id) ? printerStore.get(body.id) : null;
        return json(
          res,
          200,
          await testPrinter(printerStore.clean(body, prev && prev.type === body.type ? prev : null))
        );
      }
      if (!parts[2] && req.method === 'GET') return json(
          res,
          200,
          printerStore.list().filter((p) => canPrinter(user, p.id))
        );
      // A new printer is outside any list of selected printers.
      if (!parts[2] && req.method === 'POST' && !allPrinters(user))
        return json(res, 403, { error: 'Adding a printer needs access to all printers' });
      if (parts[2] && !canPrinter(user, parts[2])) throw new Error('Printer not found');
      if (!parts[2] && req.method === 'POST') {
        const added = printerStore.view(printerStore.add(await readBody(req)));
        tell(() => notifier.printerChanged(added, 'added', user.id));
        return json(res, 200, added);
      }
      if (parts[2] && req.method === 'PATCH') {
        const updated = printerStore.view(printerStore.update(parts[2], await readBody(req)));
        tell(() => notifier.printerChanged(updated, 'updated', user.id));
        return json(res, 200, updated);
      }
      if (parts[2] && req.method === 'DELETE') {
        const gone = { id: parts[2], name: printerStore.get(parts[2])?.name };
        printerStore.remove(parts[2]);
        tell(() => notifier.printerChanged(gone, 'removed', user.id));
        auth.forgetPrinter(parts[2], ctx);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  if (parts[1] === 'spoolman' && parts.length === 2 && req.method === 'GET') {
    try {
      return json(res, 200, { configured: !!spoolman.url, spools: spoolman.url ? (await spoolman.list()).map(describePurchase) : [] });
    } catch {
      return json(res, 503, { error: 'Spoolman is unavailable' });
    }
  }

  if (parts[1] === 'spoolman' && parts[2] === 'vendors' && parts.length === 3 && req.method === 'GET') {
    if (!can(user, 'costs:assets')) return json(res, 403, { error: 'Permission denied' });
    try {
      return json(res, 200, await spoolman.listResource('vendor'));
    } catch {
      return json(res, 503, { error: 'Spoolman is unavailable' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'filaments' && parts.length === 4 && req.method === 'PATCH') {
    if (!can(user, 'costs:assets')) return json(res, 403, { error: 'Permission denied' });
    const body = await readBody(req);
    try {
      const id = Number(parts[3]);
      const filament = await spoolman.updateFilament(id, body);
      return json(res, 200, filament);
    } catch (err) {
      if (['Invalid filament color', 'Invalid filament measurement', 'Invalid filament details'].includes(err.message)) return json(res, 400, { error: err.message });
      return json(res, 502, { error: 'Could not update filament' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'filaments' && parts.length === 3 && req.method === 'GET') {
    try {
      return json(res, 200, await spoolman.filaments());
    } catch {
      return json(res, 503, { error: 'Spoolman is unavailable' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'buyers' && parts.length === 3 && req.method === 'GET') {
    return json(
      res,
      200,
      auth.listUsers().filter(user=>user.role!=='viewer').map(({ id, username }) => ({ id, username }))
    );
  }
  if (parts[1] === 'spoolman' && parts[2] === 'catalog' && parts.length === 3 && req.method === 'GET') {
    const query = (url.searchParams.get('query') || '').trim();
    const offset = Number(url.searchParams.get('offset') || 0);
    if (query.length > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000)
      return json(res, 400, { error: 'Invalid search' });
    try {
      return json(res, 200, await spoolman.searchCatalog(query, offset));
    } catch {
      return json(res, 503, { error: 'SpoolmanDB is unavailable' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'custom-filament' && parts.length === 3 && req.method === 'POST') {
    try {
      return json(res, 201, await spoolman.createCustomFilament(await readBody(req)));
    } catch (err) {
      if (err.message === 'Invalid custom filament') return json(res, 400, { error: err.message });
      return json(res, 502, { error: 'Could not confirm filament creation. Check Spoolman before trying again.' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'import-filament' && parts.length === 3 && req.method === 'POST') {
    try {
      return json(res, 200, await spoolman.importFilament((await readBody(req)).id));
    } catch {
      return json(res, 502, { error: 'Could not import filament. Check the Spoolman catalog before trying again.' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'spools' && parts.length === 4 && req.method === 'PATCH') {
    if (!can(user, 'costs:assets')) return json(res, 403, { error: 'Permission denied' });
    const body = await readBody(req);
    try {
      const id = Number(parts[3]);
      if (body.buyerId !== undefined || body.buyerIds !== undefined) {
        const buyer = resolveBuyer(body);
        if (!buyer) return json(res, 400, { error: 'Select a buyer' });
        return json(res, 200, describePurchase(await spoolman.updateSpoolBuyers(id, [buyer])));
      }
      return json(res, 200, describePurchase(await spoolman.updateSpool(id, body)));
    } catch (err) {
      if (/^(Invalid |Select a filament)/.test(err.message)) return json(res, 400, { error: err.message });
      return json(res, 502, { error: 'Could not update spool' });
    }
  }
  if (parts[1] === 'spoolman' && parts[2] === 'spools' && parts.length === 3 && req.method === 'POST') {
    const body = await readBody(req);
    const buyer = resolveBuyer(body);
    if (!buyer) return json(res, 400, { error: 'Select a buyer' });
    try {
      return json(res, 201, await spoolman.createSpool(body, [buyer]));
    } catch (err) {
      if (
        /^(Select a filament|Invalid initial weight|Invalid remaining weight|Invalid price|Invalid location|Invalid spool details)$/.test(
          err.message
        )
      )
        return json(res, 400, { error: err.message });
      return json(res, 502, { error: 'Could not confirm spool creation. Check Spoolman before trying again.' });
    }
  }

  if (parts[1] === 'spools' && parts[2] === 'assignments' && parts.length === 3 && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const targetPrinter = canPrinter(user, body.printerId) && printers.get(body.printerId);
      if (!targetPrinter) throw new Error('Unknown printer');
      if (!Array.isArray(body.assignments) || !body.assignments.length || body.assignments.length > 16)
        throw new Error('Invalid roll assignments');
      const slots = targetPrinter.state.slots?.length ? targetPrinter.state.slots.map((slot) => slot.index) : [0];
      if (body.assignments.some((entry) => !slots.includes(entry.slot))) throw new Error('Unknown printer slot');
      const assignments = await Promise.all(
        body.assignments.map(async (entry) => {
          if (
            !Number.isInteger(entry.slot) ||
            (entry.expectedRollId !== null && typeof entry.expectedRollId !== 'string')
          )
            throw new Error('Invalid roll assignments');
          const spool = await spoolman.spool(entry.spoolmanId);
          if (spool.id !== Number(entry.spoolmanId)) throw new Error('Invalid Spoolman response');
          return { slot: entry.slot, expectedRollId: entry.expectedRollId, spool };
        })
      );
      return json(res, 200, spools.replaceBindings(body.printerId, assignments));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // /api/spools, /api/spools/:id — filament rolls per printer slot
  if (parts[1] === 'spools') {
    try {
      if (!parts[2] && req.method === 'GET') return json(res, 200, spoolsFor(user));
      if (!parts[2] && req.method === 'POST') {
        const body = await readBody(req);
        if (!printers.has(body.printerId) || !canPrinter(user, body.printerId)) throw new Error('Unknown printer');
        if (body.spoolmanId != null) {
          const external = await spoolman.spool(body.spoolmanId);
          if (external.id !== Number(body.spoolmanId)) throw new Error('Invalid Spoolman response');
          if (external.archived) throw new Error('Spoolman spool is archived');
          return json(res, 200, spools.bind(body.printerId, body.slot, external));
        }
        return json(res, 200, spools.install(body));
      }
      if (parts[2] && !spoolsFor(user).some((roll) => roll.id === parts[2]))
        return json(res, 404, { error: 'Unknown roll' });
      if (parts[2] && req.method === 'PATCH')
        return json(res, 200, spools.adjust(parts[2], (await readBody(req)).remainingGrams));
      if (parts[2] && req.method === 'DELETE') {
        spools.remove(parts[2]);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // /api/slicer, /api/slicer/profiles?printerId=
  if (parts[1] === 'slicer') {
    try {
      if (!parts[2]) {
        const h = await slicerHealth();
        const supported = [...printers.values()]
          .filter((p) => slicerProfileFor(p) && canPrinter(user, p.state.id))
          .map((p) => p.state.id);
        return json(res, 200, {
          available: h.available,
          version: h.version || null,
          step: !!h.step,
          error: h.error || null,
          printers: supported,
        });
      }
      if (parts[2] === 'profiles') {
        const p = printers.get(url.searchParams.get('printerId'));
        if (!p || !canPrinter(user, p.state.id)) throw new Error('Unknown printer');
        const profile = slicerProfileFor(p);
        if (!profile) throw new Error(`No slicer profile for ${p.state.name}`);
        return json(
          res,
          200,
          await slicerCall(
            `/profiles?vendor=${encodeURIComponent(profile.vendor)}&machine=${encodeURIComponent(profile.machine)}`
          )
        );
      }
      // Settings → Slicer profiles: presets imported for a printer (changes need slicer:manage).
      if (parts[2] === 'imported' || parts[2] === 'import') {
        const p = printers.get(url.searchParams.get('printerId'));
        if (!p || !canPrinter(user, p.state.id)) throw new Error('Unknown printer');
        const profile = slicerProfileFor(p);
        if (!profile) throw new Error(`No slicer profile for ${p.state.name}`);
        const q = `vendor=${encodeURIComponent(profile.vendor)}&machine=${encodeURIComponent(profile.machine)}`;
        if (parts[2] === 'imported' && req.method === 'GET')
          return json(res, 200, await slicerCall(`/profiles/imported?${q}`));
        if (parts[2] === 'imported' && req.method === 'DELETE') {
          const body = await readBody(req);
          return json(
            res,
            200,
            await slicerCall('/profiles/remove', { vendor: profile.vendor, kind: body.kind, name: body.name })
          );
        }
        if (parts[2] === 'import' && req.method === 'POST') {
          const name = path.basename(String(url.searchParams.get('name') || 'preset.json'));
          if (!/\.(json|3mf|zip|orca_printer|orca_filament)$/i.test(name))
            throw new Error(
              'Choose a preset .json, an Orca preset bundle (.orca_printer, .orca_filament, .zip) or a .3mf project'
            );
          const tmpDir = path.join(dataDir, 'imports');
          fs.mkdirSync(tmpDir, { recursive: true });
          const file = path.join(tmpDir, `${crypto.randomUUID()}${path.extname(name)}`);
          try {
            await saveUpload(req, file, 64 * 1024 * 1024);
            return json(
              res,
              200,
              await slicerCall(
                '/profiles/import',
                { input: file, name, vendor: profile.vendor, machine: profile.machine },
                60000
              )
            );
          } finally {
            fs.rmSync(file, { force: true });
          }
        }
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // /api/library, /api/library/:id[/download|/send|/slice]
  if (parts[1] === 'library') {
    try {
      if (!parts[2] && req.method === 'GET') return json(res, 200, libraryFor(user));
      if (!parts[2] && req.method === 'POST') {
        const folder = folderPath(url.searchParams.get('folder'));
        const added = await library.addFromStream(
          url.searchParams.get('name'),
          req,
          { ownerId: user.id, ...(folder ? { folder } : {}) },
          { reuse: (existing) => ownsItem(user, existing) }
        );
        return json(res, 200, itemFor(user, added));
      }
      if (parts[2] === 'info' && parts.length === 3 && req.method === 'GET') return json(res, 200, libraryInfo(user));
      if (parts[2] === 'folders' && parts[3] === 'shares' && parts.length === 4 && req.method === 'PUT') {
        const { folder, ownerId = user.id, ...shares } = await readBody(req);
        // As for files: the owner, or someone who manages everyone's.
        if (!can(user, 'library:share') || (ownerId !== user.id && !can(user, 'library:manage', 'all')))
          return json(res, 403, { error: 'Permission denied' });
        const had = new Set(idsWhere((u) => !!library.folderAccess(ownerId, folderPath(folder), u.id)));
        const shared = library.setFolderShares(ownerId, folder, shares, (id) => !!auth.getUser(id));
        tell(() => notifier.folderShared(ownerId, shared, (id) => had.has(id), user.id));
        return json(res, 200, { folder: shared.folder });
      }
      if (parts[2] === 'folders') {
        if (parts[3]) return json(res, 404, { error: 'Not found' });
        if (req.method === 'GET') return json(res, 200, foldersFor(user));
        const body = await readBody(req);
        if (req.method === 'POST') return json(res, 200, { folder: library.addFolder(body.folder, user.id) });
        if (req.method === 'PATCH') return json(res, 200, { folder: library.renameFolder(body.from, body.to, user.id) });
        if (req.method === 'DELETE') {
          library.removeFolder(body.folder, user.id);
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'Not found' });
      }
      // Who a file can be shared with. Only names, and whether they can open the library.
      if (parts[2] === 'people' && parts.length === 3 && req.method === 'GET') {
        const people = auth.listUsers().filter((u) => u.id !== user.id);
        return json(
          res,
          200,
          people.map((u) => ({ id: u.id, username: u.username, library: can(u, 'library:view') }))
        );
      }
      const item = library.get(parts[2]);
      // Same answer as for a file that doesn't exist.
      if (!seesItem(user, item)) throw new Error('Unknown library file');
      if (parts[3] === 'shares' && parts.length === 4 && req.method === 'PUT') {
        if (!sharesItem(user, item)) return json(res, 403, { error: 'Permission denied' });
        const body = await readBody(req);
        const before = item.shares;
        const updated = library.setShares(item.id, body, (id) => !!auth.getUser(id));
        tell(() => notifier.fileShared(updated, before, user.id));
        return json(res, 200, itemFor(user, updated));
      }
      if (parts[3] === 'versions') return await versionRoutes(req, res, url, parts, user, item);
      if (item.fileRemovedAt) return json(res, 410, { error: 'This file was removed' });
      const edits = !['slice', 'send'].includes(parts[3]) && !['GET', 'HEAD'].includes(req.method);
      if (edits && !managesItem(user, item)) return json(res, 403, { error: 'Permission denied' });
      if (parts[3] === 'project' && req.method === 'GET') {
        return json(res, 200, /\.3mf$/i.test(item.name) ? projectFilaments(library.filePath(item)) : []);
      }
      if (parts[3] === 'thumb' && req.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > 4 * 1024 * 1024) throw new Error('Preview is too large');
          chunks.push(c);
        }
        // Drawn from a version that has been replaced since.
        if (Number(url.searchParams.get('version') || item.version) !== item.version)
          return json(res, 409, { error: 'This file has a newer version. Refresh and try again.' });
        library.setThumb(item.id, Buffer.concat(chunks));
        return json(res, 200, { ok: true });
      }
      if (parts[3] === 'thumb' && req.method === 'GET') {
        const p = library.thumbPath(item);
        return p ? sendThumb(res, p) : json(res, 404, { error: 'No preview' });
      }
      if (parts[3] === 'download' && req.method === 'GET') {
        return sendDownload(res, item);
      }
      if (parts[3] === 'slice' && req.method === 'POST') {
        const body = await readBody(req);
        const p = canPrinter(user, body.printerId) && printers.get(body.printerId);
        if (!p) throw new Error('Unknown printer');
        if (item.kind !== 'model') throw new Error('Only models can be sliced');
        const on = { id: p.state.id, name: p.state.name };
        try {
          const print = await sliceModel(item, p, body, user);
          tell(() => notifier.sliced(item, on, user.id, { name: print.name }));
          return json(res, 200, itemFor(user, print));
        } catch (err) {
          tell(() => notifier.sliced(item, on, user.id, { error: err.message }));
          throw err;
        }
      }
      if (parts[3] === 'send' && req.method === 'POST') {
        const body = await readBody(req);
        const p = canPrinter(user, body.printerId) && printers.get(body.printerId);
        if (!p) throw new Error('Unknown printer');
        await sendToPrinter(item, p);
        return json(res, 200, { ok: true, file: item.name });
      }
      if (!parts[3] && req.method === 'PATCH') {
        const oldName = item.name;
        const body = await readBody(req);
        if (body.folder != null && !ownsItem(user, item)) throw new Error('Only the owner can move this file to a folder');
        const updated = library.update(item.id, body);
        // The job log goes by file name, so a rename reaches other people's entries.
        if (updated.name !== oldName && can(user, 'library:manage', 'all')) jobs.renamedFile(oldName, updated.name);
        return json(res, 200, itemFor(user, updated));
      }
      if (!parts[3] && req.method === 'DELETE') {
        library.remove(item.id);
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'Not found' });
    } catch (err) {
      return json(res, err.status || 400, { error: err.message });
    }
  }

  // /api/printers/:id/:resource
  const printer = parts[1] === 'printers' && canPrinter(user, parts[2]) && printers.get(parts[2]);
  if (!printer) return json(res, 404, { error: 'Unknown printer' });
  const resource = parts[3];

  try {
    if (req.method === 'GET') {
      if (resource === 'camera') {
        // Kept so that losing access also ends a picture that is already playing.
        mediaStreams.set(res, { sessionId: ctx.sessionId, userId: user.id });
        res.on('close', () => mediaStreams.delete(res));
        if (printer.serveCamera) return printer.serveCamera(req, res);
        const source = printer.cameraSource();
        if (!source) printer.webcamCheckAt = 0; // look for one again now
        return proxy(req, res, source, { idleMs: 30000 });
      }
      if (resource === 'snapshot') return proxy(req, res, printer.snapshotSource());
      if (resource === 'timelapse') {
        const name = url.searchParams.get('name') || '';
        if (!printer.timelapseSource || !name || name.includes('..')) return json(res, 404, { error: 'Not found' });
        return proxy(req, res, printer.timelapseSource(name), { timeoutMs: 30000 });
      }
      if (resource === 'thumb') {
        const source = printer.thumbSource();
        if (source) return proxy(req, res, source);
        const own = library.thumbPath(printer.state.job && library.findByName(printer.state.job.file));
        if (own) return sendThumb(res, own);
        return json(res, 404, { error: 'No preview' });
      }
      if (resource === 'layers' && parts[4]) {
        const file = layerPreviews.framePath(printer.state.id, url.searchParams.get('job'), parts[4]);
        return file ? sendThumb(res, file) : json(res, 404, { error: 'No preview' });
      }
      if (resource === 'layers') return json(res, 200, layersOf(printer));
      // Seeing the camera isn't enough to get someone's model; the rough one shows
      // no more than the pictures of the layers.
      if (resource === 'model') {
        const { own, baked } = printer.modelSources?.() || {};
        const item = own && library.items.find((i) => i.id === own.item);
        const source = own && item && seesItem(user, item) ? own : baked;
        if (!source || (own || baked).key !== url.searchParams.get('key')) return json(res, 404, { error: 'No model' });
        res.writeHead(200, { 'Content-Type': 'model/stl', 'Cache-Control': 'private, no-store', ...SECURITY_HEADERS });
        return void res.end(source.data);
      }
      if (resource === 'files') return json(res, 200, await printer.listFiles());
      if (resource === 'print-options') {
        const request = url.searchParams.get('request');
        const { name, known } = request
          ? requestToPrint(user, { id: request, version: Number(url.searchParams.get('version')) })
          : { name: String(url.searchParams.get('file') || '') };
        return json(res, 200, await printOptionsWithRolls(printer, name, known));
      }
      // The last start, while it's unclear whether it went through.
      if (resource === 'dispatch') {
        const row = dispatch.active(printer.state.id);
        return json(res, 200, row?.state === 'uncertain'
          ? { id: row.id, state: row.state, fileName: row.fileName, by: userName(row.actorId), at: row.sentAt ?? row.createdAt }
          : null);
      }
    }
    // Upload from the browser: kept in the library, then sent to the printer.
    if (req.method === 'POST' && resource === 'upload') {
      if (!can(user, 'library:upload')) return json(res, 403, { error: 'Permission denied' });
      const item = await library.addFromStream(
        url.searchParams.get('name'),
        req,
        { ownerId: user.id },
        { reuse: (existing) => ownsItem(user, existing) }
      );
      if (item.kind === 'model') return json(res, 200, { ok: true, model: true, file: item.name, libraryId: item.id });
      try {
        await sendToPrinter(item, printer);
      } catch (err) {
        throw new Error(`Saved to the library, but the printer didn't take it: ${err.message}`);
      }
      return json(res, 200, { ok: true, file: item.name, libraryId: item.id });
    }
    // Puts a queued request's file on the printer, for the print dialog to read.
    if (req.method === 'POST' && resource === 'request-file') {
      const asked = requestToPrint(user, await readBody(req));
      await sendRequestFile(asked, printer, (work) => dispatch.uploading(printer.state.id, work));
      return json(res, 200, { ok: true, file: asked.name });
    }
    if (req.method === 'POST' && resource === 'dispatch') {
      const { id, started: running } = await readBody(req);
      dispatch.resolve(String(id), printer.state.id, user.id, running);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && resource === 'automation') {
      await homeActions.automation(printer.state.id, String((await readBody(req)).id), user.username);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && resource === 'power') {
      const { action, confirm } = await readBody(req);
      const { id } = printer.state;
      const denied = () => json(res, 403, { error: 'Permission denied' });
      if (!['on', 'off', 'after-print', 'keep-on'].includes(action)) throw new Error('Unknown power action');
      if (!can(user, action === 'on' ? 'printers:power-on' : 'printers:power-off')) return denied();
      if (action === 'on') await homeActions.switch(id, true, user.username);
      else if (action === 'after-print') homeActions.schedule(id, user.id);
      else if (action === 'keep-on') homeActions.unschedule(id);
      else {
        if (homeActions.active(printer.state) && !can(user, 'printers:power-off-active')) return denied();
        await homeActions.off(id, { confirm, by: user.username });
      }
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && ACTIONS[resource]) {
      const body = await readBody(req);
      if (resource === 'control') {
        const needed = Object.hasOwn(CONTROL_ACTIONS, String(body.action)) && CONTROL_ACTIONS[body.action];
        if (!needed || !can(user, needed)) return json(res, 403, { error: 'Permission denied' });
      }
      // Checked after the last wait, against what is on the printer right now.
      if (resource === 'cancel' && !can(user, 'print:cancel', 'all')) {
        const own = ownJob(user, printer.state.id);
        if (!own) return json(res, 403, { error: 'You can only stop your own prints' });
        if (body.job !== own) return json(res, 409, { error: 'Another print is running now. Check it and try again.' });
      }
      if (['print', 'pause', 'resume'].includes(resource)) notifier.acted(printer.state.id, resource, user.id);
      await ACTIONS[resource](printer, body, user);
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: 'Not found' });
  } catch (err) {
    json(res, err.status || 400, { error: err.message });
  }
}

// A request that throws gets an error reply; it must never stop the hub.
const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(`${req.method} ${req.url} failed: ${err.stack || err}`);
    if (!res.headersSent) json(res, 500, { error: 'Something went wrong in the hub' });
    else res.destroy();
  });
});

// HUB_RESET_PASSWORD=<username> sets a new random password for that user at
// startup and prints it to the log (for a forgotten admin password). Remove the
// variable again afterwards.
async function resetFromEnv() {
  const name = process.env.HUB_RESET_PASSWORD;
  if (!name) return;
  const user = auth.users.find((u) => u.username === name.trim().toLowerCase());
  if (!user) return console.warn(`HUB_RESET_PASSWORD: no user "${name}"`);
  const pw = require('node:crypto').randomBytes(9).toString('base64url');
  await auth.updateUser(user.id, { password: pw });
  console.log(`
*** Password for "${user.username}" reset to: ${pw}
*** Sign in, change it under Account, and remove HUB_RESET_PASSWORD.
`);
}

// Everything in the library has an owner. Files from before that go to the
// first person who can manage permissions.
function adoptLibrary() {
  const admins = auth.users.filter((u) => can(u, 'permissions:manage')).sort((a, b) => a.createdAt - b.createdAt);
  if (admins.length) library.adopt(admins[0].id, (id) => !!auth.getUser(id));
}
// Replaced versions lose their file after 30 days.
function purgeLibrary() {
  try {
    const removed = library.purge(printRequests.libraryInUse());
    if (removed) console.log(`Library: removed ${removed} file(s) of versions replaced over 30 days ago`);
  } catch (err) {
    console.error('Library cleanup failed:', err.message);
  }
}
adoptLibrary();
purgeLibrary();
setInterval(purgeLibrary, 6 * 3600 * 1000).unref();

// Requests from before the bell, or for reviewers added since.
for (const { id } of expenses.db.prepare("SELECT id FROM print_requests WHERE status='pending'").all())
  noted(printRequests.get(id), null);
tell(() => notifier.sweep());
checkMaintenance();
notifications.tidy();
notifications.purge();
setInterval(() => {
  notifications.wake();
  notifications.tidy();
  checkMaintenance();
  tell(() => notifier.sweep());
}, 30 * 1000).unref();
setTimeout(checkDisk, 60 * 1000).unref();
setInterval(checkDisk, 10 * 60 * 1000).unref();
setInterval(() => notifications.purge(), 6 * 3600 * 1000).unref();

server.listen(port, async () => {
  console.log(`Printer Hub running at http://localhost:${port}`);
  await resetFromEnv().catch((err) => console.error('Password reset failed:', err.message));
  if (auth.needsSetup())
    console.log(`
*** First run: open the hub and create the admin account with setup code ${auth.issueSetupCode()}
`);
  started = true;
  homeAssistant.start();
  if (!printers.size) console.log('No printers yet: add them in the hub under Settings → Printers.');
  for (const p of printers.values()) {
    console.log(`  - ${p.state.name} (${p.cfg.type}${p.cfg.host ? ' @ ' + p.cfg.host : ''})`);
    p.start();
  }
});

process.on('SIGINT', async () => {
  await homeAssistant.stop().catch(() => {});
  await Promise.all([...printers.values()].map((p) => p.stop()));
  process.exit(0);
});
