// Every event the hub can tell people about, shared by the server and the
// browser. `access` is the claim someone needs to get it at all (null: anyone,
// about their own account). `bell` and `push` are the roles that get it unless
// the person chooses otherwise under Account. `example` is made-up news, shown
// there in the words of a real one; `dueIn` is a due date that many days away.
const EVERYONE = ['admin', 'operator', 'member', 'viewer'];
const STAFF = ['admin', 'operator']; // run the printers
const PARTNERS = ['admin', 'operator', 'member']; // viewers can't be partners
const ADMIN = ['admin'];
const NOBODY = [];

const NOTIFICATION_GROUPS = [
  {
    id: 'prints',
    label: 'Prints',
    types: [
      { type: 'print.finished', label: 'Prints that end', access: 'history:view', example: { item: 'Phone stand', printer: 'Kobra X', outcome: 'completed' }, bell: ['admin', 'operator', 'viewer'], push: STAFF },
      { type: 'print.paused', label: 'Print paused', access: 'printers:view', example: { item: 'Phone stand', printer: 'Kobra X' }, bell: STAFF, push: STAFF },
      { type: 'print.stalled', label: 'Print possibly stuck', access: 'printers:view', example: { item: 'Phone stand', printer: 'Kobra X', minutes: 30 }, bell: STAFF, push: STAFF },
      { type: 'print.started', label: 'Print started', access: 'printers:view', example: { item: 'Phone stand', printer: 'Kobra X' }, bell: ['operator'], push: NOBODY },
      { type: 'print.resumed', label: 'Print resumed', access: 'printers:view', example: { item: 'Phone stand', printer: 'Kobra X' }, bell: ['operator'], push: NOBODY },
    ],
  },
  {
    id: 'printers',
    label: 'Printers and maintenance',
    types: [
      { type: 'printer.lost', label: 'Printer offline during a print', access: 'printers:view', example: { item: 'Phone stand', printer: 'Kobra X' }, bell: STAFF, push: STAFF },
      { type: 'printer.error', label: 'Printer error', access: 'printers:view', example: { printer: 'Kobra X', error: 'Printer reported an error' }, bell: STAFF, push: STAFF },
      { type: 'printer.hot', label: 'Heaters left on', access: 'printers:view', example: { printer: 'Kobra X', nozzle: 210, bed: 60 }, bell: STAFF, push: STAFF },
      { type: 'printer.online', label: 'Printer back online', access: 'printers:view', example: { printer: 'Kobra X' }, bell: STAFF, push: NOBODY },
      { type: 'printer.changed', label: 'Printer added, changed or removed', access: 'printers:manage', example: { printer: 'Kobra X', change: 'updated', by: 'Ana' }, bell: ADMIN, push: NOBODY },
      { type: 'maintenance.due', label: 'Maintenance due', access: 'maintenance:view', example: { title: 'Lubricate the axes', printer: 'Kobra X', dueIn: 3 }, bell: EVERYONE, push: EVERYONE },
    ],
  },
  {
    id: 'requests',
    label: 'Your requests',
    types: [
      { type: 'request.decided', label: 'Request approved or rejected', access: 'print:submit', example: { title: 'Phone stand', decision: 'approved', position: 2 }, bell: EVERYONE, push: EVERYONE },
      { type: 'request.enqueue', label: 'Approved request to put in the queue', access: 'print:submit', example: { title: 'Phone stand' }, bell: EVERYONE, push: EVERYONE },
      { type: 'queue.moved', label: 'Position in the queue changed', access: 'print:submit', example: { title: 'Phone stand', position: 2 }, bell: EVERYONE, push: NOBODY },
      { type: 'queue.next', label: 'First in the queue', access: 'print:submit', example: { title: 'Phone stand' }, bell: EVERYONE, push: EVERYONE },
      { type: 'request.print', label: 'Request being printed or done', access: 'print:submit', example: { title: 'Phone stand', printer: 'Kobra X', outcome: 'completed' }, bell: EVERYONE, push: EVERYONE },
    ],
  },
  {
    id: 'review',
    label: 'Request review and queue',
    types: [
      { type: 'request.review', label: 'Requests waiting for review', access: 'print:review', example: { title: 'Phone stand', version: 1, owner: 'Ana' }, bell: STAFF, push: STAFF },
      { type: 'request.cancelled', label: 'Request cancelled by its author', access: 'print:review', example: { title: 'Phone stand', owner: 'Ana' }, bell: STAFF, push: NOBODY },
      { type: 'queue.added', label: 'New request in the queue', access: 'queue:manage', example: { title: 'Phone stand', owner: 'Ana' }, bell: STAFF, push: NOBODY },
    ],
  },
  {
    id: 'filament',
    label: 'Filament',
    types: [
      { type: 'spool.short', label: 'Not enough filament for the current print', access: 'spools:view', example: { item: 'Phone stand', printer: 'Kobra X', spool: '#12 PLA', grams: 35 }, bell: STAFF, push: STAFF },
      { type: 'spool.low', label: 'Filament below 10%', access: 'spools:view', example: { spool: '#12 PLA', printer: 'Kobra X', percent: 8 }, bell: ['admin', 'operator', 'viewer'], push: STAFF },
      { type: 'spool.empty', label: 'Roll used up', access: 'spools:view', example: { spool: '#12 PLA', printer: 'Kobra X' }, bell: STAFF, push: STAFF },
      { type: 'slot.empty', label: 'Slot empty or not ready', access: 'spools:view', example: { printer: 'Kobra X', slot: 2 }, bell: STAFF, push: NOBODY },
      { type: 'spool.gone', label: 'Loaded roll archived or missing in Spoolman', access: 'spools:manage', example: { spool: '#12 PLA', printer: 'Kobra X' }, bell: STAFF, push: NOBODY },
      { type: 'usage.uncertain', label: 'Filament usage to review', access: 'inventory:reconcile', example: { item: 'Phone stand', printer: 'Kobra X' }, bell: STAFF, push: NOBODY },
    ],
  },
  {
    id: 'costs',
    label: 'Costs',
    types: [
      { type: 'cost.shared', label: 'New expense shared with you', access: 'costs:view', example: { description: 'New nozzle', cents: 2500, total: 5000 }, bell: PARTNERS, push: PARTNERS },
      { type: 'cost.entry', label: 'Payment or reversal in your statement', access: 'costs:view', example: { kind: 'payment', description: 'Filament', from: 'Ana', to: 'Bruno', cents: 2500 }, bell: PARTNERS, push: PARTNERS },
      { type: 'cost.installment', label: 'Installment due or overdue', access: 'costs:view', example: { label: 'Kobra X', number: 2, cents: 15000, dueIn: 3 }, bell: PARTNERS, push: PARTNERS },
      { type: 'asset.transferred', label: 'Ownership transferred to or from you', access: 'costs:view', example: { label: 'Kobra X', from: 'Ana', to: 'Bruno' }, bell: PARTNERS, push: PARTNERS },
    ],
  },
  {
    id: 'files',
    label: 'Library, slicing and timelapses',
    types: [
      { type: 'library.shared', label: 'File shared with you', access: 'library:view', example: { name: 'phone-stand.stl', owner: 'Ana' }, bell: EVERYONE, push: EVERYONE },
      { type: 'library.version', label: 'New version of a shared file', access: 'library:view', example: { name: 'phone-stand.stl', version: 2, by: 'Ana' }, bell: EVERYONE, push: NOBODY },
      { type: 'slice.finished', label: 'Slicing finished or failed', access: 'library:slice', example: { name: 'phone-stand.gcode', printer: 'Kobra X' }, bell: STAFF, push: STAFF },
      { type: 'timelapse.done', label: 'Timelapse ready or failed', access: 'timelapses:view', example: { item: 'Phone stand', printer: 'Kobra X' }, bell: STAFF, push: NOBODY },
    ],
  },
  {
    id: 'account',
    label: 'Account and system',
    types: [
      { type: 'account.login', label: 'New sign-in to your account', access: null, example: { ip: '192.168.1.20', device: 'Chrome · Android' }, bell: EVERYONE, push: EVERYONE },
      { type: 'account.access', label: 'Password or permissions changed', access: null, example: { by: 'Ana' }, bell: EVERYONE, push: EVERYONE },
      { type: 'storage.low', label: 'Little disk space left', access: 'storage:view', example: { free: 8.5 }, bell: ADMIN, push: ADMIN },
    ],
  },
];
const TYPES = NOTIFICATION_GROUPS.flatMap((group) => group.types);
const byType = new Map(TYPES.map((entry) => [entry.type, entry]));

// What someone with this role gets before choosing for themselves.
const defaultsFor = (role, type) => ({
  bell: !!byType.get(type)?.bell.includes(role),
  push: !!byType.get(type)?.push.includes(role),
});

module.exports = { NOTIFICATION_GROUPS, TYPES: TYPES.map(({ type }) => type), byType, defaultsFor };
