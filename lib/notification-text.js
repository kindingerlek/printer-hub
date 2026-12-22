// A notification in words, for the bell (browser) and push messages (server).
// `t` translates; days are "YYYY-MM-DD".
const FINISHED = { completed: 'Print completed', failed: 'Print failed', cancelled: 'Print cancelled' };
const REQUEST_PRINT = {
  printing: 'Your request is being printed', completed: 'Your request is printed',
  failed: 'The print of your request failed', cancelled: 'The print of your request was cancelled',
};
const CHANGED = { added: 'Printer added', updated: 'Printer settings changed', removed: 'Printer removed' };
const joined = (...parts) => parts.filter(Boolean).join(' · ');

function describeNotification({ type, params: p }, { t, today, locale }) {
  const day = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' });
  const money = (cents) => (cents / 100).toLocaleString(locale, { style: 'currency', currency: p.currency || 'BRL' });
  const due = () => (p.dueDate < today ? t('Overdue since {{date}}', { date: day(p.dueDate) })
    : p.dueDate === today ? t('Due today') : t('Due on {{date}}', { date: day(p.dueDate) }));
  switch (type) {
    case 'maintenance.due': {
      const parts = [];
      if (p.dueDate) parts.push(due());
      if (p.dueHours != null) parts.push(t('Due at {{hours}} h of printing', { hours: p.dueHours.toLocaleString(locale) }));
      return { title: `${p.title} · ${p.printer}`, body: parts.join(' · ') };
    }

    case 'print.finished':
      return { title: t(FINISHED[p.outcome] || 'Print ended'), body: joined(p.item, p.printer) };
    case 'print.started':
      return { title: t('Print started'), body: joined(p.item, p.printer) };
    case 'print.paused':
      return { title: t('Print paused'), body: joined(p.item, p.printer) };
    case 'print.resumed':
      return { title: t('Print resumed'), body: joined(p.item, p.printer) };
    case 'print.stalled':
      return { title: t('Print possibly stuck'), body: joined(p.item, p.printer, t('No progress for {{minutes}} min', { minutes: p.minutes })) };

    case 'printer.lost':
      return { title: t('Printer offline during a print'), body: joined(p.printer, p.item) };
    case 'printer.online':
      return { title: t('Printer back online'), body: p.printer };
    case 'printer.error':
      return { title: t('Printer error'), body: joined(p.printer, p.error && t(p.error)) };
    case 'printer.hot':
      return { title: t('Heaters left on'), body: joined(p.printer, p.nozzle && t('Nozzle at {{degrees}} °C', { degrees: p.nozzle }), p.bed && t('Bed at {{degrees}} °C', { degrees: p.bed })) };
    case 'printer.changed':
      return { title: t(CHANGED[p.change] || 'Printer settings changed'), body: joined(p.printer, p.by) };

    case 'request.review':
      return { title: t('Request waiting for review'), body: joined(p.title, `v${p.version}`, p.owner) };
    case 'request.cancelled':
      return { title: t('Request cancelled by its author'), body: joined(p.title, p.owner) };
    case 'request.decided':
      return {
        title: t(p.decision === 'approved' ? 'Your request was approved' : 'Your request was rejected'),
        body: joined(p.title, p.position && t('Number {{position}} in the queue', { position: p.position }), p.reason),
      };
    case 'request.enqueue':
      return { title: t('Your request was approved: put it in the queue'), body: joined(p.title, p.reason) };
    case 'request.print':
      return { title: t(REQUEST_PRINT[p.outcome] || 'The print of your request ended'), body: joined(p.title, p.printer) };
    case 'queue.added':
      return { title: t('New request in the queue'), body: joined(p.title, p.owner) };
    case 'queue.moved':
      return { title: t('Your position in the queue changed'), body: joined(p.title, t('Number {{position}} in the queue', { position: p.position })) };
    case 'queue.next':
      return { title: t('Your request is next in the queue'), body: p.title };

    case 'spool.low':
      return { title: t('Filament running low'), body: joined(p.spool, p.printer, t('{{percent}}% left', { percent: p.percent })) };
    case 'spool.empty':
      return { title: t('Roll used up'), body: joined(p.spool, p.printer) };
    case 'spool.short':
      return { title: t('Not enough filament for the current print'), body: joined(p.item, p.printer, p.spool, t('{{grams}} g short', { grams: p.grams })) };
    case 'slot.empty':
      return { title: t('Slot empty or not ready'), body: joined(p.printer, t('Slot {{slot}}', { slot: p.slot })) };
    case 'spool.gone':
      return { title: t(p.missing ? 'Loaded roll no longer in Spoolman' : 'Loaded roll archived in Spoolman'), body: joined(p.spool, p.printer) };
    case 'usage.uncertain':
      return { title: t('Filament usage to review'), body: joined(p.item, p.printer) };

    case 'cost.shared':
      return {
        title: t(p.cents == null ? 'New expense paid by you' : 'New expense shared with you'),
        body: joined(p.description, p.cents != null && t('Your share: {{amount}}', { amount: money(p.cents) }), t('Total: {{amount}}', { amount: money(p.total) })),
      };
    case 'cost.entry':
      return { title: t(p.kind === 'reversal' ? 'Entry reversed' : 'Payment recorded'), body: joined(p.description, [p.from, p.to].filter(Boolean).join(' → '), money(p.cents)) };
    case 'cost.installment':
      return { title: t(p.dueDate < today ? 'Installment overdue' : 'Installment due'), body: joined(`${p.label} #${p.number}`, money(p.cents), due()) };
    case 'asset.transferred':
      return { title: t('Ownership transferred'), body: joined(p.label, `${p.from} → ${p.to}`) };

    case 'library.shared':
      return { title: t(p.folderId ? 'Folder shared with you' : 'File shared with you'), body: joined(p.name, p.owner) };
    case 'library.version':
      return { title: t('New version of a shared file'), body: joined(p.name, `v${p.version}`, p.by) };
    case 'slice.finished':
      return { title: t(p.error ? 'Slicing failed' : 'Slicing finished'), body: joined(p.name, p.printer, p.error && t(p.error)) };
    case 'timelapse.done':
      return { title: t(p.failed ? 'Timelapse failed' : 'Timelapse ready'), body: joined(p.item, p.printer) };

    case 'account.login':
      return { title: t('New sign-in to your account'), body: joined(p.ip, p.device) };
    case 'account.access':
      return { title: t(p.password ? 'Your password was changed' : 'Your permissions were changed'), body: p.by || '' };
    case 'storage.low':
      return { title: t('Little disk space left'), body: t('{{free}} GB free', { free: p.free.toLocaleString(locale) }) };
    default:
      return { title: 'Printer Hub', body: '' };
  }
}

module.exports = { describeNotification };
