// Turns what happens in the hub into notifications: what each event is called,
// who it is for and when it is over. Whether someone may see it and wants it is
// up to Notifications and the catalog.
const crypto = require('node:crypto');
const { can, canPrinter, same, effective } = require('./permissions');
const { itemName } = require('./jobs');
const recurrence = require('./recurrence');

const MIN = 60 * 1000;
const GB = 1e9;
const LIMITS = {
  error: 10 * 1000, // some printers report an error for a moment and carry on
  lost: 2 * MIN,
  back: 5 * MIN,
  hot: 15 * MIN,
  slot: MIN, // a slot isn't ready while filament is being changed
  stalled: 30 * MIN,
};
const INSTALLMENT_DAYS = 3;
const PRINTING = ['printing', 'heating'];

// "Firefox · Windows", from what the browser says about itself.
function device(userAgent) {
  const find = (list) => list.find(([pattern]) => pattern.test(userAgent || ''))?.[1];
  return [
    find([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]),
    find([[/iPhone|iPad/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'macOS'], [/Linux/, 'Linux']]),
  ].filter(Boolean).join(' · ');
}

class Notifier {
  // `users()` are the public accounts, `printers()` the current printer states
  // and `rolls()` the loaded rolls. The rest are the hub's own stores.
  constructor({ notifications, users, printers, rolls, jobs, requests, library, expenses }) {
    Object.assign(this, { notifications, users, printers, rolls, jobs, requests, library, expenses, db: expenses.db });
    this.scopes = new Map();
    this.seen = new Map(); // printer id -> what it was doing
    this.actions = new Map(); // "printer:action" -> who did it here, and when
    this.positions = this.queuePositions();
  }

  idsWhere(test) { return this.users().filter(test).map((u) => u.id); }
  name(id) { return this.users().find((u) => u.id === id)?.username || null; }
  // Those of `ids` who aren't the person who did it.
  others(ids, actor) { return this.idsWhere((u) => ids.includes(u.id) && u.id !== actor); }
  watchers(printer, claim = 'printers:view', actor = null) {
    return this.idsWhere((u) => u.id !== actor && can(u, claim) && canPrinter(u, printer));
  }

  // Keeps notifications of a lasting condition in step with it: `items` are the
  // ones that hold now. One is raised after `after` ms and resolved once it's
  // no longer listed; `hold` leaves it as it is while there's no telling.
  settle(scope, types, items, now = Date.now()) {
    if (!this.scopes.has(scope))
      this.scopes.set(scope, new Map(types.flatMap((type) => this.notifications.open(type)).map((key) => [key, { open: true }])));
    const known = this.scopes.get(scope);
    const current = new Set(items.map((item) => item.key));
    for (const [key, entry] of known) {
      if (current.has(key)) continue;
      known.delete(key);
      if (entry.open) this.notifications.resolve(key, now);
    }
    for (const { hold, after = 0, users, ...note } of items) {
      if (hold) continue;
      if (!known.has(note.key)) known.set(note.key, { since: now });
      const entry = known.get(note.key);
      if ((!entry.open && now - entry.since < after) || entry.stage === note.stage) continue;
      Object.assign(entry, { open: true, stage: note.stage });
      this.notifications.raise(note, users(), now);
    }
  }

  // ---- Prints and printers -------------------------------------------------------

  // Whoever does something here needn't be told about it.
  acted(printer, action, user) { this.actions.set(`${printer}:${action}`, { user, at: Date.now() }); }
  actor(printer, action, within = 2 * MIN) {
    const last = this.actions.get(`${printer}:${action}`);
    return last && Date.now() - last.at < within ? last.user : null;
  }
  memory(printer) {
    if (!this.seen.has(printer)) this.seen.set(printer, { ready: new Set() });
    return this.seen.get(printer);
  }
  printNote(job, type, more = {}) {
    return {
      type, printer: job.printerId, params: { item: job.item, printer: job.printerName },
      link: `#control/${encodeURIComponent(job.printerId)}`, ...more,
    };
  }

  jobOpened(job, file) {
    // One started from the queue is already tied to its request.
    if (!this.requests.ofJob(job)) this.requests.linkJob(job, file);
    // Checking and leveling can take a while before the print counts as started.
    this.notifications.raise(
      this.printNote(job, 'print.started', { key: `started:${job.id}`, stage: 'started' }),
      this.watchers(job.printerId, 'printers:view', this.actor(job.printerId, 'print', 20 * MIN))
    );
  }
  // Any news about a job. `readers` are the people who may see it in the log.
  jobChanged(job, readers) {
    if (job.manual) return;
    const memory = this.memory(job.printerId);
    const request = this.requests.ofJob(job);
    if (request) this.requestPrint(request, job);
    if (job.outcome === 'printing') {
      if (memory.ended !== job.id) return;
      // It had ended, but the printer carried on.
      memory.ended = null;
      this.notifications.resolve(`job:${job.id}`);
      this.resumed(job);
      return;
    }
    if (!job.endedAt) return;
    memory.ended = job.id;
    memory.failed = job.outcome === 'failed';
    for (const key of ['started', 'resumed']) this.notifications.resolve(`${key}:${job.id}`);
    // The requester hears about their request instead.
    const told = request && this.notifications.wants(request.ownerId, 'request.print').bell ? request.ownerId : null;
    this.notifications.raise(
      this.printNote(job, 'print.finished', {
        key: `job:${job.id}`, stage: String(job.endedAt), link: `#jobs/print/${encodeURIComponent(job.id)}`,
        params: { item: job.item, printer: job.printerName, outcome: job.outcome },
      }),
      readers().filter((id) => id !== told)
    );
  }
  resumed(job, now = Date.now()) {
    this.notifications.raise(
      this.printNote(job, 'print.resumed', { key: `resumed:${job.id}`, stage: String(now) }),
      this.watchers(job.printerId, 'printers:view', this.actor(job.printerId, 'resume')), now
    );
  }

  // Every printer update, after the job log has seen it.
  observe(state, now = Date.now()) {
    const memory = this.memory(state.id);
    const job = this.jobs.openJob(state.id);
    if (!state.online) {
      memory.offlineSince ??= now;
    } else {
      if (memory.offlineSince != null && memory.known && now - memory.offlineSince >= LIMITS.back)
        this.notifications.raise(
          { key: `online:${state.id}`, type: 'printer.online', stage: String(now), printer: state.id,
            params: { printer: state.name }, link: `#control/${encodeURIComponent(state.id)}` },
          this.watchers(state.id), now
        );
      memory.offlineSince = null;
      if (state.status === 'error' && memory.status !== 'error') {
        // The failed print was news enough; after a restart, the log tells.
        const last = this.jobs.list().find((j) => j.printerId === state.id && !j.manual);
        memory.covered = !!memory.failed || (!memory.known && last?.outcome === 'failed');
      }
      memory.failed = false;
      memory.status = state.status;
      memory.known = true;
      if (state.status === 'paused' && job) memory.paused = job.id;
      else if (memory.paused && memory.paused !== job?.id) memory.paused = null;
      else if (memory.paused && PRINTING.includes(state.status)) {
        memory.paused = null;
        this.resumed(job, now);
      }
      const progress = [job?.id, state.status, state.job?.progress, state.job?.layer].join('|');
      if (progress !== memory.progress) Object.assign(memory, { progress, movedAt: now });
      for (const slot of state.slots || []) if (slot.ready) memory.ready.add(slot.index);
    }
    this.checkPrinters(now);
  }
  checkPrinters(now = Date.now()) {
    const lists = { paused: [], stalled: [], lost: [], error: [], hot: [], slots: [] };
    for (const state of this.printers()) {
      const memory = this.memory(state.id);
      const job = this.jobs.openJob(state.id);
      const { online, status, temps = {} } = state;
      const base = { printer: state.id, link: `#control/${encodeURIComponent(state.id)}`, users: () => this.watchers(state.id) };
      if (job) {
        const paused = { key: `paused:${job.id}` };
        if (!online) lists.paused.push({ ...paused, hold: true });
        else if (status === 'paused')
          lists.paused.push({
            ...this.printNote(job, 'print.paused'), ...paused, stage: 'paused', action: true,
            users: () => this.watchers(state.id, 'printers:view', this.actor(state.id, 'pause')),
          });
        // Printers that only report whole percents move slowly on a long print.
        const total = ((state.job?.elapsed || 0) + (state.job?.remaining || 0)) * 1000;
        const limit = Math.max(LIMITS.stalled, total * 0.03);
        const stalled = { key: `stalled:${job.id}` };
        if (!online) lists.stalled.push({ ...stalled, hold: true });
        else if (status === 'printing' && now - (memory.movedAt ?? now) >= limit)
          lists.stalled.push({
            ...this.printNote(job, 'print.stalled'), ...stalled, stage: 'stalled', users: base.users,
            params: { item: job.item, printer: state.name, minutes: Math.round(limit / MIN) },
          });
        if (!online)
          lists.lost.push({ ...this.printNote(job, 'printer.lost'), key: `lost:${state.id}`, stage: job.id, after: LIMITS.lost, users: base.users });
      }
      const error = { key: `error:${state.id}` };
      if (!online) lists.error.push({ ...error, hold: true });
      else if (status === 'error' && !job && !memory.covered)
        lists.error.push({ ...base, ...error, type: 'printer.error', stage: 'error', after: LIMITS.error, params: { printer: state.name, error: state.error } });
      const hot = { key: `hot:${state.id}` };
      const on = ['nozzle', 'bed'].filter((heater) => temps[heater]?.target > 0);
      if (!online) lists.hot.push({ ...hot, hold: true });
      else if (['idle', 'completed'].includes(status) && !job && on.length)
        lists.hot.push({
          ...base, ...hot, type: 'printer.hot', stage: 'hot', after: LIMITS.hot, action: true,
          params: { printer: state.name, ...Object.fromEntries(on.map((heater) => [heater, Math.round(temps[heater].cur)])) },
        });
      for (const slot of state.slots || []) {
        if (slot.ready) continue;
        const key = `slot:${state.id}:${slot.index}`;
        // Only one that was ready before, and not the one feeding the print.
        if (!online || !memory.ready.has(slot.index) || (job && state.job?.filamentTelemetry?.slot === slot.index)) lists.slots.push({ key, hold: true });
        else
          lists.slots.push({
            ...base, key, type: 'slot.empty', stage: 'empty', after: LIMITS.slot, params: { printer: state.name, slot: slot.index + 1 },
            users: () => this.watchers(state.id, 'spools:view'),
          });
      }
    }
    this.settle('paused', ['print.paused'], lists.paused, now);
    this.settle('stalled', ['print.stalled'], lists.stalled, now);
    this.settle('lost', ['printer.lost'], lists.lost, now);
    this.settle('error', ['printer.error'], lists.error, now);
    this.settle('hot', ['printer.hot'], lists.hot, now);
    this.settle('slots', ['slot.empty'], lists.slots, now);
  }
  printerChanged(printer, change, actor, now = Date.now()) {
    this.notifications.raise(
      { key: `printer:${printer.id}`, type: 'printer.changed', stage: `${change}:${now}`, printer: printer.id,
        params: { printer: printer.name || printer.id, change, byId: actor, by: this.name(actor) }, link: '#settings/printers' },
      this.watchers(printer.id, 'printers:manage', actor), now
    );
  }

  // ---- Requests and the queue ----------------------------------------------------

  queuePositions() {
    const { items } = this.requests.queue({ role: 'admin' });
    return new Map(items.map((item) => [item.id, item]));
  }
  // After anything that may have changed the queue.
  queueChanged(actor) {
    const before = this.positions;
    this.positions = this.queuePositions();
    for (const id of before.keys())
      if (!this.positions.has(id)) for (const key of ['queue', 'queued']) this.notifications.resolve(`${key}:${id}`);
    for (const [id, { title, ownerId, position }] of this.positions) {
      const old = before.get(id);
      if (!old) {
        this.notifications.raise(
          { key: `queued:${id}`, type: 'queue.added', stage: String(Date.now()), params: { title, ownerId, owner: this.name(ownerId) }, link: '#queue' },
          this.idsWhere((u) => can(u, 'queue:manage') && ![actor, ownerId].includes(u.id))
        );
      } else if (old.position !== position) {
        const next = position === 1 && this.notifications.wants(ownerId, 'queue.next').bell;
        this.notifications.raise(
          { key: `queue:${id}`, type: next ? 'queue.next' : 'queue.moved', stage: `p${position}`, params: { title, position }, link: '#queue' },
          this.others([ownerId], actor)
        );
      }
    }
  }
  // A request after someone acted on it.
  requestChanged(item, actor) {
    const { id, title, ownerId, status, version } = item;
    const link = `#request/${id}`;
    if (status === 'pending')
      this.notifications.raise(
        { key: `request:${id}`, type: 'request.review', stage: `v${version}`, action: true, params: { title, version, ownerId, owner: this.name(ownerId) }, link },
        this.idsWhere((u) => u.id !== ownerId && can(u, 'print:review'))
      );
    else this.notifications.resolve(`request:${id}`);
    this.queueChanged(actor);
    const decided = ['approved', 'rejected'].includes(status) && item.decidedBy === actor && actor !== ownerId;
    // Queued, revised or cancelled: the earlier answer is settled.
    if (!decided) this.notifications.resolve(`decided:${id}`);
    else {
      const waits = status === 'approved' && !item.queued && this.requests.isQueueEligible(item);
      const type = waits && this.notifications.wants(ownerId, 'request.enqueue').bell ? 'request.enqueue' : 'request.decided';
      this.notifications.raise(
        { key: `decided:${id}`, type, stage: `v${version}:${item.decidedAt}`, action: type === 'request.enqueue', link,
          params: { title, decision: status, reason: item.decisionReason || '', position: this.positions.get(id)?.position ?? null } },
        this.others([ownerId], actor)
      );
    }
    if (status === 'cancelled')
      this.notifications.raise(
        { key: `cancelled:${id}`, type: 'request.cancelled', stage: 'cancelled', params: { title, ownerId, owner: this.name(ownerId) }, link },
        this.idsWhere((u) => ![actor, ownerId].includes(u.id) && can(u, 'print:review'))
      );
  }
  requestPrint(request, job) {
    this.notifications.raise(
      { key: `request-print:${request.id}`, type: 'request.print', stage: `${job.id}:${job.outcome}`, link: `#request/${request.id}`,
        params: {
          title: request.title, outcome: job.outcome,
          printer: this.idsWhere((u) => u.id === request.ownerId && can(u, 'printers:view') && canPrinter(u, job.printerId)).length ? job.printerName : null,
        } },
      this.idsWhere((u) => u.id === request.ownerId)
    );
  }
  // Someone said by hand which request a print was for.
  requestAssigned(id, job) {
    if (!job || this.requests.ofJob(job)) return;
    this.requests.assignJob(id, job);
    const request = this.requests.ofJob(job);
    if (request) this.requestPrint(request, job);
  }

  // ---- Filament ----------------------------------------------------------------------

  checkRolls(now = Date.now()) {
    const rolls = this.rolls();
    const states = new Map(this.printers().map((state) => [state.id, state]));
    const levels = [], gone = [], short = [];
    for (const roll of rolls) {
      const printer = roll.printerId, name = states.get(printer)?.name || printer;
      const label = [roll.spoolmanId && `#${roll.spoolmanId}`, roll.brand, roll.material].filter(Boolean).join(' ');
      const note = { printer, params: { spool: label, printer: name }, link: `#control/${encodeURIComponent(printer)}/spool/${roll.id}` };
      if (roll.spoolmanMissing || roll.spoolmanArchived)
        gone.push({
          ...note, key: `gone:${roll.id}`, type: 'spool.gone', stage: roll.spoolmanMissing ? 'missing' : 'archived',
          params: { ...note.params, missing: !!roll.spoolmanMissing }, users: () => this.watchers(printer, 'spools:manage'),
        });
      // Told once, and only with a balance to rely on.
      const key = `spool:${roll.id}`;
      if (roll.stale || roll.spoolmanArchived || !(roll.capacityGrams > 0) || !Number.isFinite(roll.remainingGrams)) {
        levels.push({ key, hold: true });
        continue;
      }
      const left = roll.remainingGrams / roll.capacityGrams, empty = roll.remainingGrams < 1;
      if (empty || left < 0.1)
        levels.push({
          ...note, key, type: empty ? 'spool.empty' : 'spool.low', stage: empty ? 'empty' : 'low',
          params: { ...note.params, percent: Math.floor(left * 100) }, users: () => this.watchers(printer, 'spools:view'),
        });
    }
    for (const job of this.jobs.jobs) {
      if (job.outcome !== 'printing') continue;
      const key = `short:${job.id}`, missing = [];
      let unsure = !states.get(job.printerId)?.online;
      const plan = new Map();
      for (const { slot, grams } of job.filamentPlan || []) if (slot != null) plan.set(slot, (plan.get(slot) || 0) + grams);
      for (const [slot, grams] of plan) {
        const roll = rolls.find((r) => r.printerId === job.printerId && r.slot === slot);
        if (!roll || roll.spoolmanArchived || !Number.isFinite(roll.remainingGrams)) continue;
        if (roll.stale) unsure = true;
        // Spoolman's balance only goes down once the print is recorded, so a roll
        // that was there from the start still has to cover all of it.
        const whole = roll.spoolmanId && roll.installedAt <= job.startedAt;
        const needed = whole ? grams : grams * (1 - Math.min(100, job.progress || 0) / 100);
        if (needed - roll.remainingGrams > 1) missing.push({ roll, slot, grams: needed - roll.remainingGrams });
      }
      if (unsure) short.push({ key, hold: true });
      else if (missing.length)
        short.push({
          ...this.printNote(job, 'spool.short'), key, stage: missing.map((m) => m.slot).join(), action: true,
          params: {
            item: job.item, printer: job.printerName, grams: Math.ceil(missing.reduce((sum, m) => sum + m.grams, 0)),
            spool: missing.map(({ roll }) => [roll.spoolmanId && `#${roll.spoolmanId}`, roll.material].filter(Boolean).join(' ')).filter(Boolean).join(', '),
          },
          users: () => this.watchers(job.printerId, 'spools:view'),
        });
    }
    this.settle('rolls', ['spool.low', 'spool.empty'], levels, now);
    this.settle('gone', ['spool.gone'], gone, now);
    this.settle('short', ['spool.short'], short, now);
  }
  checkUsage(now = Date.now()) {
    const rows = this.db.prepare("SELECT DISTINCT job_id id FROM spool_debits WHERE status='uncertain'").all();
    this.settle('usage', ['usage.uncertain'], rows.map(({ id }) => {
      const job = this.jobs.jobs.find((j) => j.id === id);
      return {
        key: `usage:${id}`, type: 'usage.uncertain', stage: 'uncertain', action: true, printer: job?.printerId || null,
        params: { item: job?.item || '', printer: job?.printerName || '' }, link: `#jobs/print/${encodeURIComponent(id)}`,
        users: () => this.idsWhere((u) => can(u, 'inventory:reconcile') && (!job?.printerId || canPrinter(u, job.printerId))),
      };
    }), now);
  }

  // ---- Costs ---------------------------------------------------------------------------

  currency() { return this.db.prepare('SELECT currency FROM display_settings WHERE id=1').get()?.currency; }
  expenseShared({ id, description, totalCents: total, paidBy, shares }, actor) {
    const currency = this.currency();
    for (const user of new Set([...shares.map((s) => s.userId), paidBy].filter(Boolean))) {
      const cents = shares.find((s) => s.userId === user)?.cents ?? null;
      this.notifications.raise(
        { key: `expense:${id}:${user}`, type: 'cost.shared', stage: 'shared', params: { description, cents, total, currency }, link: '#statement' },
        this.others([user], actor)
      );
    }
  }
  // A payment or a reversal, for everyone whose balance it changes.
  entryRecorded(id, actor) {
    const entry = this.db.prepare('SELECT * FROM financial_entries WHERE id=?').get(id);
    if (!entry) return;
    let to = entry.recipient_id;
    if (entry.kind === 'reversal') {
      const [first, second] = entry.original_id.split(':');
      to = first === 'expense'
        ? this.db.prepare('SELECT paid_by id FROM expenses WHERE id=?').get(second)?.id
        : this.db.prepare('SELECT recipient_id id FROM financial_entries WHERE id=?').get(first)?.id;
    }
    this.notifications.raise(
      { key: `entry:${id}`, type: 'cost.entry', stage: entry.kind, link: '#statement',
        params: {
          kind: entry.kind, description: entry.description, cents: Math.abs(entry.cents), currency: this.currency(),
          fromId: entry.user_id, toId: to, from: this.name(entry.user_id), to: to && to !== entry.user_id ? this.name(to) : null,
        } },
      this.others([entry.user_id, to], actor)
    );
  }
  ownershipMoved(id, actor) {
    const row = this.db.prepare('SELECT label,seller,buyer FROM asset_transfers WHERE id=?').get(id);
    if (!row) return;
    this.notifications.raise(
      { key: `transfer:${id}`, type: 'asset.transferred', stage: 'moved', link: '#statement/transfers',
        params: { label: row.label, fromId: row.seller, toId: row.buyer, from: this.name(row.seller), to: this.name(row.buyer) } },
      this.others([row.seller, row.buyer], actor)
    );
  }
  checkInstallments(now = Date.now()) {
    const today = recurrence.localDay(now);
    const rows = this.db
      .prepare(`SELECT i.transfer,i.number,i.due,i.cents,t.label,t.buyer FROM installment_status i
        JOIN asset_transfers t ON t.id=i.transfer WHERE i.entry IS NULL AND i.due<=?`)
      .all(recurrence.addDays(today, INSTALLMENT_DAYS));
    const currency = rows.length ? this.currency() : null;
    this.settle('installments', ['cost.installment'], rows.map(({ transfer, number, due, cents, label, buyer }) => ({
      key: `installment:${transfer}:${number}`, type: 'cost.installment', stage: due < today ? 'overdue' : 'due', action: true,
      params: { label, number, cents, currency, dueDate: due }, link: '#statement/transfers',
      users: () => this.idsWhere((u) => u.id === buyer),
    })), now);
  }

  // ---- Library, slicing and timelapses --------------------------------------------------

  // `before` is the file as it was shared until now.
  fileShared(item, before, actor) {
    const had = { ...item, shares: before };
    for (const user of this.idsWhere((u) => can(u, 'library:view'))) {
      const key = `share:${item.id}:${user}`;
      if (!this.library.access(item, user)) this.notifications.resolve(key);
      else if (!this.library.access(had, user))
        this.notifications.raise(
          { key, type: 'library.shared', stage: String(Date.now()), params: { libraryId: item.id, name: item.name, ownerId: item.ownerId, owner: this.name(item.ownerId) }, link: '#library' },
          this.others([user], actor)
        );
    }
  }
  // `had` tells who could already open the folder.
  folderShared(ownerId, { id, folder }, had, actor) {
    for (const user of this.idsWhere((u) => u.id !== ownerId && can(u, 'library:view'))) {
      const key = `share-folder:${id}:${user}`;
      if (!this.library.opensShare(id, user)) this.notifications.resolve(key);
      else if (!had(user))
        this.notifications.raise(
          { key, type: 'library.shared', stage: String(Date.now()), params: { folderId: id, name: folder.split('/').pop(), ownerId, owner: this.name(ownerId) }, link: '#library' },
          this.others([user], actor)
        );
    }
  }
  versionAdded(item, actor) {
    this.notifications.raise(
      { key: `version:${item.id}`, type: 'library.version', stage: `v${item.version}`, link: '#library',
        params: { libraryId: item.id, name: item.name, version: item.version, byId: actor, by: this.name(actor) } },
      this.idsWhere((u) => u.id !== actor && can(u, 'library:view') && !!this.library.access(item, u.id))
    );
  }
  sliced(model, printer, user, { name = null, error = null }) {
    this.notifications.raise(
      { key: `slice:${model.id}:${printer.id}:${user}`, type: 'slice.finished', stage: String(Date.now()), printer: printer.id,
        params: { name: name || model.name, printer: printer.name, error: error && String(error).slice(0, 300) }, link: '#library' },
      this.idsWhere((u) => u.id === user)
    );
  }
  timelapseDone(item) {
    this.notifications.raise(
      { key: `timelapse:${item.id}`, type: 'timelapse.done', stage: item.status, printer: item.printerId,
        params: { item: itemName(item.file), printer: item.printerName, failed: item.status === 'failed' }, link: '#timelapses' },
      this.watchers(item.printerId, 'timelapses:view')
    );
  }

  // ---- Accounts and the system -------------------------------------------------------------

  // Once per device and address, for as long as its notification is kept.
  signedIn(user, { ip, userAgent }) {
    const name = device(userAgent);
    const id = crypto.createHash('sha256').update(`${ip}\n${name}`).digest('hex').slice(0, 16);
    this.notifications.raise(
      { key: `login:${user}:${id}`, type: 'account.login', stage: 'new', params: { ip, device: name }, link: '#account' },
      [user]
    );
  }
  // `before` is the account as it was. A new password is always news.
  accountChanged(before, after, actor, { password = false } = {}) {
    const now = Date.now(), by = actor === after.id ? null : this.name(actor);
    const tell = (key, params) =>
      this.notifications.raise({ key: `${key}:${after.id}`, type: 'account.access', stage: String(now), params: { ...params, by, byId: by && actor }, link: '#account' }, [after.id]);
    if (password) tell('password', { password: true });
    if (actor !== after.id && !same(effective(before), effective(after))) tell('access', { password: false });
  }
  // A big disk with 10% free still has plenty, so both have to be low.
  checkDisk({ free, size }, now = Date.now()) {
    const margin = this.scopes.get('disk')?.size ? 1.2 : 1; // no back and forth at the limit
    const low = free < size * 0.1 * margin && free < 20 * GB * margin;
    this.settle('disk', ['storage.low'], low ? [{
      key: 'storage', type: 'storage.low', stage: free < 2 * GB ? 'critical' : 'low', action: true,
      params: { free: Math.round(free / (GB / 10)) / 10 }, link: '#settings/storage',
      users: () => this.idsWhere((u) => can(u, 'storage:view')),
    }] : [], now);
  }

  // What changes with time alone, or that nothing announces.
  sweep(now = Date.now()) {
    this.checkPrinters(now);
    this.checkRolls(now);
    this.checkUsage(now);
    this.checkInstallments(now);
  }
}

module.exports = { Notifier, LIMITS, device };
