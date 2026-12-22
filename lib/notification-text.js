// A notification in words, for the bell (browser) and push messages (server).
// `t` translates; days are "YYYY-MM-DD".
const FINISHED = { completed: 'Print completed', failed: 'Print failed', cancelled: 'Print cancelled' };

function describeNotification({ type, params: p }, { t, today, locale }) {
  const day = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' });
  switch (type) {
    case 'maintenance.due': {
      const parts = [];
      if (p.dueDate)
        parts.push(p.dueDate < today ? t('Overdue since {{date}}', { date: day(p.dueDate) })
          : p.dueDate === today ? t('Due today') : t('Due on {{date}}', { date: day(p.dueDate) }));
      if (p.dueHours != null) parts.push(t('Due at {{hours}} h of printing', { hours: p.dueHours.toLocaleString(locale) }));
      return { title: `${p.title} · ${p.printer}`, body: parts.join(' · ') };
    }
    case 'request.review':
      return { title: t('Request waiting for review'), body: [p.title, `v${p.version}`, p.owner].filter(Boolean).join(' · ') };
    case 'print.finished':
      return { title: t(FINISHED[p.outcome] || 'Print ended'), body: `${p.item} · ${p.printer}` };
    case 'spool.low':
      return { title: t('Filament running low'), body: [p.spool, p.printer, t('{{percent}}% left', { percent: p.percent })].filter(Boolean).join(' · ') };
    default:
      return { title: 'Printer Hub', body: '' };
  }
}

module.exports = { describeNotification };
