// Permission policy, shared by the server and the browser bundle: the catalog
// of claims, the preset each role starts from, and which claims each API route
// needs. The server enforces it; the browser only uses it to hide controls.
//
// A user's permissions are { claims: { [claim]: 'own' | 'all' }, printers }.
// Claims without an own/all choice are always 'all'. `printers` is 'all' or a
// list of printer ids and limits every claim that touches a printer.

// scoped: can be limited to the person's own records.
// requires: claims that must be granted too ('claim' or 'claim:all').
const GROUPS = [
  {
    id: 'printers',
    label: 'Printers',
    description: 'Limited to the printers selected for this user.',
    claims: [
      { id: 'printers:view', label: 'View printers', description: 'Status, temperatures, current job and cameras.' },
      { id: 'printers:files', label: 'Browse printer files', description: 'File names stored on the printer, including files sent by others.', requires: ['printers:view'] },
      { id: 'printers:light', label: 'Switch the light', description: 'Turn the printer light on or off.', requires: ['printers:view'] },
      { id: 'printers:move', label: 'Move axes', description: 'Jog, home and release the motors.', requires: ['printers:view'], physical: true },
      { id: 'printers:heat', label: 'Heat and cool', description: 'Nozzle and bed temperatures and fans.', requires: ['printers:view'], physical: true },
      { id: 'printers:power-on', label: 'Turn printers on', description: 'Switch the power on through Home Assistant.', requires: ['printers:view'], physical: true },
      { id: 'printers:power-off', label: 'Turn idle printers off', description: 'Switch the power off through Home Assistant while nothing is printing, or once the print ends.', requires: ['printers:view'], physical: true },
      { id: 'printers:power-off-active', label: 'Turn printers off during a print', description: 'Cut the power at once, which ruins the print.', requires: ['printers:power-off'], physical: true, sensitive: true },
      { id: 'printers:automations', label: 'Run automations', description: 'Press the Home Assistant buttons set up for a printer.', requires: ['printers:view'], physical: true },
      { id: 'printers:manage', label: 'Configure printers', description: 'Add, edit and remove printers, crop cameras and set timelapse options.', requires: ['printers:view'], sensitive: true },
    ],
  },
  {
    id: 'printing',
    label: 'Print execution',
    description: 'Limited to the printers selected for this user.',
    claims: [
      { id: 'print:start', label: 'Start prints', description: 'Send files to a printer, print and reprint.', requires: ['printers:view', 'printers:files'], physical: true },
      { id: 'print:control', label: 'Pause and resume', description: 'Pause, resume, change the speed and clear a finished print.', requires: ['printers:view'], physical: true },
      { id: 'print:cancel', label: 'Cancel prints', description: 'Stop a running print. Own covers only prints confirmed as made for the user.', scoped: true, requires: ['printers:view'], physical: true },
    ],
  },
  {
    id: 'requests',
    label: 'Requests and queue',
    claims: [
      { id: 'requests:view', label: 'View requests', description: 'Requests with their files and version history.', scoped: true },
      { id: 'print:submit', label: 'Submit requests', description: 'Create, revise, queue and cancel their own requests.', requires: ['requests:view'] },
      { id: 'print:review', label: 'Review requests', description: 'Approve or reject requests.', requires: ['requests:view:all'] },
      { id: 'queue:view', label: 'View the queue', description: 'Own hides what other people’s requests are.', scoped: true },
      { id: 'queue:manage', label: 'Reorder the queue', description: 'Change the order of approved requests.', requires: ['queue:view:all'] },
      { id: 'queue:withdraw', label: 'Remove any request from the queue', description: 'Those who submit requests can always remove their own.', requires: ['queue:view:all', 'requests:view:all'] },
    ],
  },
  {
    id: 'library',
    label: 'Library and slicing',
    claims: [
      { id: 'library:view', label: 'View and download files', description: 'Own covers their library and what others share with them. All also opens everyone else’s private files.', scoped: true },
      { id: 'library:upload', label: 'Upload files', description: 'Add models, print files and new versions to the library.', requires: ['library:view'] },
      { id: 'library:manage', label: 'Edit and delete files', description: 'Rename, tag, organize in folders, pin versions and delete.', scoped: true, requires: ['library:view'] },
      { id: 'library:share', label: 'Share files', description: 'Let other users open their files or add versions to them.', requires: ['library:view'] },
      { id: 'library:slice', label: 'Slice models', description: 'Turn models into print files.', requires: ['library:view', 'printers:view'] },
      { id: 'slicer:manage', label: 'Manage slicer profiles', description: 'Import and remove presets shared by everyone.', requires: ['printers:view'], sensitive: true },
    ],
  },
  {
    id: 'history',
    label: 'History and timelapses',
    description: 'Limited to the printers selected for this user.',
    claims: [
      { id: 'history:view', label: 'View the job log', description: 'Own shows prints confirmed as made for the user.', scoped: true },
      { id: 'history:manage', label: 'Edit the job log', description: 'Add past prints, correct outcomes, delete entries and say who each print was for.', requires: ['history:view:all'] },
      { id: 'timelapses:view', label: 'View timelapses', description: 'Watch and download videos.' },
      { id: 'timelapses:manage', label: 'Delete timelapses', description: 'Remove recorded videos.', requires: ['timelapses:view'] },
    ],
  },
  {
    id: 'maintenance',
    label: 'Maintenance',
    description: 'Limited to the printers selected for this user.',
    claims: [
      { id: 'maintenance:view', label: 'View maintenance', description: 'What is due and what was done. Costs and attachments are for those who manage maintenance or edit its records, see all costs or own a share of the printer.' },
      { id: 'maintenance:manage', label: 'Manage maintenance', description: 'Plan and record maintenance and correct the hour meter.', requires: ['maintenance:view'] },
      { id: 'maintenance:edit', label: 'Edit maintenance records', description: 'Change and undo what anyone recorded, at any time. Without it, only the author can, up to 2 hours after recording.', requires: ['maintenance:view'] },
    ],
  },
  {
    id: 'filament',
    label: 'Filament',
    claims: [
      { id: 'spools:view', label: 'View loaded rolls', description: 'Rolls in each printer slot and what is left.' },
      { id: 'spools:manage', label: 'Change loaded rolls', description: 'Install, adjust and remove rolls in printer slots.', requires: ['spools:view', 'printers:view'] },
      { id: 'inventory:manage', label: 'Manage the inventory', description: 'Register spools and filaments in Spoolman.' },
      { id: 'inventory:reconcile', label: 'Reconcile usage', description: 'Review the filament each print used and debit spools in Spoolman.', requires: ['history:view:all'] },
    ],
  },
  {
    id: 'costs',
    label: 'Costs and statements',
    claims: [
      { id: 'costs:view', label: 'View costs', description: 'Statements, balances, reserves and ownership.', scoped: true },
      { id: 'costs:expenses', label: 'Record shared expenses', description: 'Add expenses and manage their categories.', requires: ['costs:view'] },
      { id: 'costs:payments', label: 'Record payments and reversals', description: 'Settle debts, reverse entries and identify missing members.', requires: ['costs:view:all'], sensitive: true },
      { id: 'costs:assets', label: 'Manage ownership', description: 'Printer shares, ownership transfers, shared spools and usage assignment.', requires: ['costs:view:all'], sensitive: true },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    claims: [
      { id: 'users:manage', label: 'Manage accounts', description: 'Add and delete users, reset passwords and set partners. Cannot touch accounts with more access than their own.', sensitive: true },
      { id: 'permissions:manage', label: 'Manage permissions', description: 'Grant or revoke any permission, including their own. Equivalent to full control.', sensitive: true },
      { id: 'settings:manage', label: 'Change hub settings', description: 'Display currency and energy tariff.' },
      { id: 'homeassistant:manage', label: 'Manage Home Assistant', description: 'Connect the hub to an MQTT broker, which gets the status of every printer, and set up the power and automation buttons. Pause, resume and cancel buttons also need those permissions.', requires: ['printers:view'], sensitive: true },
      { id: 'storage:view', label: 'View storage', description: 'Disk usage of the hub.' },
    ],
  },
];
const CLAIMS = GROUPS.flatMap((group) => group.claims);
const byId = new Map(CLAIMS.map((claim) => [claim.id, claim]));
const ROLES = ['admin', 'operator', 'member', 'viewer'];

const preset = (list) => ({
  claims: Object.fromEntries(list.map((entry) => entry.split('=')).map(([id, scope]) => [id, scope || 'all'])),
  printers: 'all',
});
const PRESETS = {
  admin: preset(CLAIMS.map((claim) => claim.id)),
  operator: preset([
    'printers:view', 'printers:files', 'printers:light', 'printers:move', 'printers:heat',
    'printers:power-on', 'printers:power-off', 'printers:automations',
    'print:start', 'print:control', 'print:cancel',
    'requests:view', 'print:submit', 'print:review', 'queue:view', 'queue:manage',
    'library:view=own', 'library:upload', 'library:manage=own', 'library:share', 'library:slice',
    'history:view', 'history:manage', 'timelapses:view', 'timelapses:manage',
    'maintenance:view', 'maintenance:manage',
    'spools:view', 'spools:manage', 'inventory:manage', 'inventory:reconcile',
    'costs:view=own', 'costs:expenses',
  ]),
  member: preset(['printers:view', 'print:cancel=own', 'requests:view=own', 'print:submit', 'queue:view=own', 'maintenance:view', 'costs:view=own']),
  viewer: preset([
    'printers:view', 'printers:files', 'requests:view=own', 'queue:view=own', 'library:view=own',
    'history:view', 'timelapses:view', 'maintenance:view', 'spools:view', 'costs:view=own',
  ]),
};
const NONE = { claims: {}, printers: [] };

// What a user can do right now: their own set, or their role's preset.
const effective = (user) => user?.permissions || PRESETS[user?.role] || NONE;

function can(user, claim, scope = 'own') {
  const granted = effective(user).claims[claim];
  return granted === 'all' || (granted === 'own' && scope === 'own');
}
const canAny = (user, claims) => claims.some((claim) => can(user, claim));
const allPrinters = (user) => effective(user).printers === 'all';
const canPrinter = (user, id) => allPrinters(user) || effective(user).printers.includes(id);

// The [claim, scope] pairs a grant depends on. When both can be limited to
// "own", the wider one needs the other to be as wide.
function requirements(id, scope) {
  return (byId.get(id)?.requires || []).map((entry) => {
    if (entry.endsWith(':all')) return [entry.slice(0, -4), 'all'];
    return [entry, byId.get(id).scoped && byId.get(entry).scoped ? scope : 'own'];
  });
}
const satisfies = (claims, id, scope) => claims[id] === 'all' || (scope === 'own' && claims[id] === 'own');

// Checks what was sent and returns a clean copy; throws on anything unknown.
function normalize(input) {
  const plain = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  if (!plain(input) || !plain(input.claims)) throw new Error('Invalid permissions');
  const claims = {};
  for (const [id, scope] of Object.entries(input.claims)) {
    const claim = byId.get(id);
    if (!claim || !(scope === 'all' || (scope === 'own' && claim.scoped))) throw new Error('Invalid permissions');
  }
  for (const { id } of CLAIMS) if (Object.hasOwn(input.claims, id)) claims[id] = input.claims[id];
  for (const [id, scope] of Object.entries(claims))
    if (requirements(id, scope).some(([needed, level]) => !satisfies(claims, needed, level)))
      throw new Error('A permission is missing another one it depends on');
  const { printers } = input;
  if (printers !== 'all' && (!Array.isArray(printers) || printers.length > 1000 || printers.some((p) => typeof p !== 'string' || !p || p.length > 200)))
    throw new Error('Invalid permissions');
  return { claims, printers: printers === 'all' ? 'all' : [...new Set(printers)].sort() };
}

// Grants or changes one claim along with everything it depends on.
function grant(claims, id, scope = 'all') {
  const next = { ...claims, [id]: byId.get(id).scoped ? scope : 'all' };
  for (const [needed, level] of requirements(id, next[id]))
    if (!satisfies(next, needed, level)) Object.assign(next, grant(next, needed, level));
  return prune(next);
}
function revoke(claims, id) {
  const next = { ...claims };
  delete next[id];
  return prune(next);
}
// Drops claims whose dependencies are gone, until nothing changes.
function prune(claims) {
  const kept = Object.fromEntries(
    Object.entries(claims).filter(([id, scope]) => requirements(id, scope).every(([needed, level]) => satisfies(claims, needed, level)))
  );
  return Object.keys(kept).length === Object.keys(claims).length ? kept : prune(kept);
}

const same = (a, b) =>
  JSON.stringify(a.printers) === JSON.stringify(b.printers) &&
  CLAIMS.every(({ id }) => a.claims[id] === b.claims[id]);

// Whether `user` holds everything `other` does. Stops someone who only manages
// accounts from taking over a more powerful one by resetting its password.
function covers(user, other) {
  const mine = effective(user), theirs = effective(other);
  return Object.entries(theirs.claims).every(([id, scope]) => can(user, id, scope)) &&
    (mine.printers === 'all' || (theirs.printers !== 'all' && theirs.printers.every((p) => mine.printers.includes(p))));
}

const PRINTER_GET = {
  camera: 'printers:view', snapshot: 'printers:view', thumb: 'printers:view', layers: 'printers:view', model: 'printers:view',
  files: 'printers:files', 'print-options': 'printers:files', dispatch: 'print:start', timelapse: 'timelapses:view',
};
const PRINTER_POST = {
  pause: ['print:control'], resume: ['print:control'], clear: ['print:control'], cancel: ['print:cancel'],
  light: ['printers:light'], control: ['printers:move', 'printers:heat', 'print:control'],
  power: ['printers:power-on', 'printers:power-off'], automation: ['printers:automations'],
  slots: ['spools:manage'], print: ['print:start'], upload: ['print:start'],
  'request-file': ['print:start'], dispatch: ['print:start'],
};
// /control carries several kinds of command, each with its own claim.
const CONTROL_ACTIONS = {
  jog: 'printers:move', home: 'printers:move', motorsOff: 'printers:move',
  temp: 'printers:heat', fan: 'printers:heat', speed: 'print:control',
};

// The claims that open a route: any one of the list, [] for everyone signed in,
// null when the route is unknown (always refused, so a new route needs an entry
// here). Handlers still check own/all and the printer. `parts` excludes "api".
function routeClaims(method, parts) {
  const get = method === 'GET' || method === 'HEAD';
  const [area, id, sub] = parts;
  switch (area) {
    case 'events': return get ? [] : null;
    case 'notifications': return []; // everyone's own
    case 'maintenance':
      if (get) return ['maintenance:view'];
      // Changing a record: whoever may edit them, or its author for a while.
      return (id === 'records' && sub) || id === 'files' ? ['maintenance:manage', 'maintenance:edit'] : ['maintenance:manage'];
    case 'display-settings': return get ? [] : ['settings:manage'];
    case 'cost-settings': return ['settings:manage'];
    case 'home-assistant': return ['homeassistant:manage'];
    case 'permissions': return ['permissions:manage'];
    case 'users': return ['users:manage', 'permissions:manage'];
    case 'members': return get ? ['costs:view'] : null;
    case 'print-requests':
      if (id === 'queue') return get ? ['queue:view'] : ['queue:manage'];
      if (get) return ['requests:view'];
      if (sub === 'withdraw') return ['print:submit', 'queue:withdraw'];
      return sub === 'decision' ? ['print:review'] : ['print:submit'];
    case 'balance': case 'debts': case 'statement': case 'statement-page': case 'member-statement': case 'expense-history':
      return get && (!id || area === 'member-statement') ? ['costs:view'] : null;
    case 'expenses': case 'expense-options': case 'expense-categories': return ['costs:expenses'];
    case 'debt-parties': case 'financial-entries': return ['costs:payments'];
    case 'printer-assets': return get ? ['costs:view'] : ['costs:assets', 'costs:expenses'];
    case 'asset-transfers': return get ? ['costs:view'] : ['costs:assets', 'costs:payments'];
    case 'spool-usage': return ['inventory:reconcile'];
    case 'spool-accounts': return get ? ['costs:view'] : ['costs:assets'];
    case 'closings': return ['costs:assets'];
    case 'attempts': return get ? ['history:view'] : null;
    case 'jobs.csv': return get ? ['history:view'] : null;
    case 'jobs':
      if (['filament-telemetry', 'spool-debits', 'filament-assessment'].includes(sub)) return ['inventory:reconcile'];
      if (sub === 'attempt' && parts[3] === 'reconcile') return ['inventory:reconcile'];
      return get ? ['history:view'] : ['history:manage'];
    // Totals only; the library and timelapse pages show the free space.
    case 'storage': return get ? ['storage:view', 'library:view', 'timelapses:view'] : null;
    case 'timelapses': return get ? ['timelapses:view'] : ['timelapses:manage'];
    case 'printer-setup': return ['printers:manage'];
    case 'spoolman':
      return get && !id ? ['inventory:manage', 'spools:manage', 'print:start'] : ['inventory:manage'];
    case 'spools': return get ? ['spools:view'] : ['spools:manage'];
    case 'slicer': return get ? ['library:view', 'library:slice', 'slicer:manage'] : ['slicer:manage'];
    case 'library':
      if (id === 'people') return get ? ['library:share'] : null;
      if (get) return ['library:view'];
      if (!id) return ['library:upload'];
      if (sub === 'shares') return ['library:share'];
      if (sub === 'versions') return parts[4] === 'pin' ? ['library:manage'] : ['library:upload'];
      if (sub === 'slice') return ['library:slice'];
      if (sub === 'send') return ['print:start'];
      return ['library:manage'];
    case 'printers':
      if (!id) return get ? ['printers:view'] : null;
      if (get) return PRINTER_GET[sub] ? [PRINTER_GET[sub]] : null;
      return method === 'POST' && Object.hasOwn(PRINTER_POST, sub || '') ? PRINTER_POST[sub] : null;
    default: return null;
  }
}

module.exports = {
  GROUPS, CLAIMS, ROLES, PRESETS, NONE, CONTROL_ACTIONS,
  effective, can, canAny, allPrinters, canPrinter, normalize, grant, revoke, same, covers, routeClaims,
};
