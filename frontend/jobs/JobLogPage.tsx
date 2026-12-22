import { AttemptDialog } from './AttemptDialog';
import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { useTooltip } from '../components/Tooltip';
import { PastPrintDialog } from './PastPrintDialog';
import { FilamentAssessmentDialog } from './FilamentAssessmentDialog';
import { duration, filterJobs, hours, summarizeJobs } from './model';
import type { Job, JobPrinter } from './model';

const labels: Record<string, string> = {
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
  unknown: 'Unknown',
};
const periods: Record<string, string> = {
  all: 'All time',
  today: 'Today',
  7: 'Last 7 days',
  30: 'Last 30 days',
  month: 'This month',
  year: 'This year',
};
const dateTime = (value: number) =>
  new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const date = (value: number) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function ReprintButton({ job, printers }: { job: Job; printers: JobPrinter[] }) {
  const printer = printers.find((entry) => entry.id === job.printerId);
  const ready = !!printer && printer.online && ['idle', 'completed'].includes(printer.status);
  const title = !printer
    ? i18n.t('Printer not in the hub')
    : ready
      ? i18n.t('Print {{file}} on {{printer}}', { file: job.file, printer: printer.name })
      : `${printer.name} is ${printer.online ? printer.status : 'offline'}`;
  const { props, tooltip } = useTooltip(ready ? null : title);
  return (
    <>
      <Button
        size="small"
        variant="ghost"
        className="job-icon-button"
        aria-disabled={!ready}
        title={ready ? title : undefined}
        aria-label={i18n.t('Reprint')}
        {...props}
        onClick={() => {
          if (ready) window.PrinterFilesBridge.openPrint(job.printerId, job.file);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 9V3h12v6M6 18H4V9h16v9h-2M6 14h12v7H6zM17 11h1" />
        </svg>
      </Button>
      {tooltip}
    </>
  );
}

export interface SpoolUsage {
  spoolId: number;
  grams: number;
}

interface WaitingUsage {
  jobId: string;
  spools: SpoolUsage[];
  review: boolean;
}

export function RecordUsageButton({ usage, record }: { usage: SpoolUsage[]; record: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const grams = Math.round(usage.reduce((sum, entry) => sum + entry.grams, 0) * 10) / 10;
  return (
    <Button
      size="small"
      disabled={busy}
      title={i18n.t(
        'Subtract the slicer’s estimate in Spoolman: {{spools}}. Only if nothing else records this print.',
        {
          spools: usage.map((entry) => `#${entry.spoolId} ${entry.grams} g`).join(', '),
        }
      )}
      onClick={() => {
        setBusy(true);
        void record().finally(() => setBusy(false));
      }}
    >
      {i18n.t('Record {{grams}} g', { grams })}
    </Button>
  );
}

function JobRow({
  job,
  usage,
  record,
  reviewed,
  printers,
  patch,
  remove,
}: {
  job: Job;
  usage?: WaitingUsage;
  record: (job: Job, usage: SpoolUsage[]) => Promise<void>;
  reviewed: () => void;
  printers: JobPrinter[];
  patch: (job: Job, body: object) => void;
  remove: (job: Job) => void;
}) {
  const canEdit = may('history:manage');
  const [attempt, setAttempt] = useState(false);
  const [review, setReview] = useState(false);
  const printer = printers.find((entry) => entry.id === job.printerId);
  const slots = (job.filament || job.filamentPlan || []).map((entry) =>
    entry.slot == null
      ? i18n.t('unassigned {{grams}} g', { grams: Math.round(entry.grams) })
      : `slot ${entry.slot + 1}: ${Math.round(entry.grams)} g`
  );
  const filament =
    job.grams != null
      ? `${Math.round(job.grams)} g`
      : job.filamentPlan
        ? `~${Math.round(job.filamentPlan.reduce((sum, entry) => sum + entry.grams, 0))} g`
        : '—';
  const filamentTitle = slots.length
    ? `${job.filament ? i18n.t('Used') : i18n.t('Planned')}: ${slots.join(', ')}`
    : i18n.t('No filament estimate for this job');
  return (
    <tr role="row" data-link={`#jobs/print/${encodeURIComponent(job.id)}`}>
      <td className="nowrap fold" role="cell">
        {dateTime(job.startedAt)}
      </td>
      <td className="nowrap fold-first" role="cell">
        {job.printerName}
      </td>
      <td className="item" role="cell" title={job.file}>
        <div className="job-name">
          {job.item}
          {job.manual && (
            <>
              {' '}
              <span className="tag">{i18n.t('manual')}</span>
            </>
          )}
          {job.endReason && <span className="lib-sub job-reason">{job.endReason}</span>}
        </div>
        {/* Narrow screens: stands in for the columns hidden there. */}
        <div className="job-meta">
          <span className="fold-first">{job.printerName}</span>
          <span className="fold">{dateTime(job.startedAt)}</span>
          {!!job.printSeconds && <span className="fold">{duration(job.printSeconds)}</span>}
          {job.quantitySet && (
            <span className="fold-first">{i18n.t('{{quantity}} per plate', { quantity: job.quantity })}</span>
          )}
          {filament !== '—' && (
            <span className="fold" title={filamentTitle}>
              {filament}
            </span>
          )}
        </div>
      </td>
      <td className="job-result" role="cell">
        {job.outcome === 'printing' ? (
          <span className="outcome" data-o="printing">
            {i18n.t('Printing')} {Math.round(printer?.job?.progress ?? job.progress ?? 0)}%
          </span>
        ) : (
          <select
            className="outcome"
            data-o={job.outcome}
            aria-label={i18n.t('Outcome')}
            disabled={!canEdit}
            value={job.outcome}
            onChange={(event) => patch(job, { outcome: event.target.value })}
          >
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {i18n.t(label)}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="num fold-first" role="cell">
        {job.quantitySet ? job.quantity : '—'}
      </td>
      <td className="num nowrap fold" role="cell">
        {job.printSeconds ? duration(job.printSeconds) : '—'}
      </td>
      <td className="num nowrap fold" role="cell" title={filamentTitle}>
        {filament}
      </td>
      <td className="actions" role="cell">
        <div className="row-actions">
          <Button size="small" onClick={() => setAttempt(true)}>
            {i18n.t('Print attempt')}
          </Button>
          {attempt && <AttemptDialog id={job.id} close={() => setAttempt(false)} />}
          {usage?.review ? (
            <Button
              size="small"
              title={i18n.t('Spoolman did not confirm the usage. Open the filament estimate to review it.')}
              onClick={() => setReview(true)}
            >
              {i18n.t('Review usage')}
            </Button>
          ) : (
            usage && <RecordUsageButton usage={usage.spools} record={() => record(job, usage.spools)} />
          )}
          {!job.manual && may('inventory:reconcile') && (
            <Button
              size="small"
              variant="ghost"
              className="job-icon-button"
              title={i18n.t('Filament estimate')}
              aria-label={i18n.t('Filament estimate')}
              onClick={() => setReview(true)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <circle cx="12" cy="12" r="3" />
                <path d="M12 3v6m0 6v6M3 12h6m6 0h6" />
              </svg>
            </Button>
          )}
          {review && (
            <FilamentAssessmentDialog
              job={job}
              close={() => {
                setReview(false);
                reviewed();
              }}
            />
          )}
          {!job.manual && job.outcome !== 'printing' && may('print:start') && (
            <ReprintButton job={job} printers={printers} />
          )}
          {canEdit && job.outcome !== 'printing' && (
            <Button
              size="small"
              variant="ghost"
              className="job-icon-button"
              title={i18n.t('Delete')}
              aria-label={i18n.t('Delete')}
              onClick={() => remove(job)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" />
              </svg>
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

export function JobLogPage() {
  const [jobs, setJobs] = useState<Job[]>([]),
    [printers, setPrinters] = useState<JobPrinter[]>(() => window.PrinterDashboard?.list() || []);
  const [period, setPeriod] = useState('all'),
    [printer, setPrinter] = useState(''),
    [search, setSearch] = useState('');
  const [items, setItems] = useState(() => location.hash === '#jobs/items'),
    [dialog, setDialog] = useState(false),
    [panel, setPanel] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true,
      receivedSnapshot = false;
    const pending = new Map<string, Job>();
    const all = (event: Event) => {
      receivedSnapshot = true;
      setJobs((event as CustomEvent<Job[]>).detail);
    };
    const one = (event: Event) => {
      const job = (event as CustomEvent<Job>).detail;
      pending.set(job.id, job);
      setJobs((previous) =>
        [job, ...previous.filter((entry) => entry.id !== job.id)].sort((a, b) => b.startedAt - a.startedAt)
      );
    };
    const updatePrinters = (event: Event) => setPrinters((event as CustomEvent<JobPrinter[]>).detail);
    const route = () => {
      setItems(location.hash === '#jobs/items');
      // A link to one print shows it whatever was filtered before.
      if (!location.hash.startsWith('#jobs/print/')) return;
      setPeriod('all');
      setPrinter('');
      setSearch('');
    };
    window.addEventListener('hub:jobs', all);
    window.addEventListener('hub:job', one);
    window.addEventListener('hub:printers', updatePrinters);
    window.addEventListener('hashchange', route);
    api<Job[]>('/api/jobs')
      .then((data) => {
        if (active && !receivedSnapshot) {
          setJobs(
            [...pending.values(), ...data.filter((job) => !pending.has(job.id))].sort(
              (a, b) => b.startedAt - a.startedAt
            )
          );
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    setPrinters(window.PrinterDashboard?.list() || []);
    return () => {
      active = false;
      window.removeEventListener('hub:jobs', all);
      window.removeEventListener('hub:job', one);
      window.removeEventListener('hub:printers', updatePrinters);
      window.removeEventListener('hashchange', route);
    };
  }, []);
  const [usage, setUsage] = useState<Map<string, WaitingUsage>>(new Map());
  const loadUsage = useCallback(async () => {
    if (!may('inventory:reconcile')) return;
    const waiting = await api<WaitingUsage[]>('/api/spool-usage');
    setUsage(new Map(waiting.map((entry) => [entry.jobId, entry])));
  }, []);
  // Finished prints are normally recorded by the hub, which then announces a change.
  const outcomes = jobs.map((job) => job.id + job.outcome).join();
  useEffect(() => {
    loadUsage().catch((err: Error) => setError(err.message));
  }, [loadUsage, outcomes]);
  useEffect(() => {
    const refresh = () => void loadUsage().catch(() => {});
    window.addEventListener('hub:spoolman-change', refresh);
    return () => window.removeEventListener('hub:spoolman-change', refresh);
  }, [loadUsage]);
  async function record(job: Job, spools: SpoolUsage[]) {
    try {
      setError('');
      setNotice('');
      const debits = await api<{ status: string }[]>('/api/spool-usage', 'POST', {
        jobId: job.id,
        spools,
        soleWriter: true,
      });
      if (debits.some((debit) => debit.status === 'uncertain'))
        setError(i18n.t('Spoolman did not confirm the usage. Open the filament estimate to review it.'));
      else setNotice(i18n.t('Usage recorded in Spoolman.'));
    } catch (err) {
      setError((err as Error).message);
    }
    await loadUsage().catch(() => {});
  }
  async function patch(job: Job, body: object) {
    try {
      setError('');
      await api(`/api/jobs/${encodeURIComponent(job.id)}`, 'PATCH', body);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function remove(job: Job) {
    if (
      !(await askConfirm({
        message: i18n.t('Delete this {{item}} job from the log?', { item: job.item }),
        action: i18n.t('Delete'),
        danger: true,
      }))
    )
      return;
    try {
      setError('');
      await api(`/api/jobs/${encodeURIComponent(job.id)}`, 'DELETE');
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const list = filterJobs(jobs, period, printer, search),
    totals = summarizeJobs(list);
  const active = [
    period !== 'all' && i18n.t(periods[period]),
    printer && (printers.find((entry) => entry.id === printer)?.name ?? printer),
    search.trim() && `“${search.trim()}”`,
  ].filter(Boolean);
  const clear = () => {
    setPeriod('all');
    setPrinter('');
    setSearch('');
  };
  const filters = (
    <>
      <label>
        {i18n.t('Period')}{' '}
        <select value={period} onChange={(event) => setPeriod(event.target.value)}>
          {Object.entries(periods).map(([value, label]) => (
            <option key={value} value={value}>
              {i18n.t(label)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {i18n.t('Printer')}{' '}
        <select value={printer} onChange={(event) => setPrinter(event.target.value)}>
          <option value="">{i18n.t('All printers')}</option>
          {printers.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grow">
        <span>{i18n.t('Search')}</span>{' '}
        <input
          type="search"
          placeholder={i18n.t('Item or file name')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
    </>
  );
  const actions = (
    <>
      {may('history:manage') && (
        <Button
          variant="ghost"
          onClick={() => {
            setPanel(false);
            setDialog(true);
          }}
        >
          {i18n.t('Add past prints…')}
        </Button>
      )}
      <a className="btn ghost" href="/api/jobs.csv" download>
        {i18n.t('Export CSV')}
      </a>
    </>
  );
  return (
    <>
      <div className="toolbar jobs-toolbar">
        {filters}
        <div className="toolbar-actions">{actions}</div>
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="tiles tiles-strip">
        {[
          [i18n.t('Items printed'), totals.items.toLocaleString()],
          [i18n.t('Plates completed'), totals.plates.toLocaleString()],
          [i18n.t('Print time'), hours(totals.seconds)],
          [i18n.t('Success rate'), totals.rate],
        ].map(([label, value]) => (
          <div className="tile" key={i18n.t(label)}>
            <span className="k">{i18n.t(label)}</span>
            <span className="tile-v">{value}</span>
          </div>
        ))}
      </div>
      <div className="jobs-bar">
        <div className="seg jobs-seg" role="tablist" aria-label={i18n.t('Show')}>
          <SlidingThumb />
          <button
            type="button"
            role="tab"
            aria-selected={!items}
            onClick={() => {
              location.hash = '#jobs';
            }}
          >
            {i18n.t('All prints')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={items}
            onClick={() => {
              location.hash = '#jobs/items';
            }}
          >
            {i18n.t('By item')}
          </button>
        </div>
        <Button className="jobs-filter" aria-haspopup="dialog" onClick={() => setPanel(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h16M7 12h10M10 17h4" />
          </svg>
          {i18n.t('Filters')}
          {!!active.length && <span className="jobs-filter-count">{active.length}</span>}
        </Button>
      </div>
      {!!active.length && (
        <p className="jobs-active">
          <span>{active.join(' · ')}</span>
          <button type="button" className="linklike" onClick={clear}>
            {i18n.t('Clear filters')}
          </button>
        </p>
      )}
      {!items ? (
        <div className="table-wrap">
          <table className="table jobs-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th className="fold" role="columnheader">
                  {i18n.t('Started')}
                </th>
                <th className="fold-first" role="columnheader">
                  {i18n.t('Printer')}
                </th>
                <th role="columnheader">{i18n.t('Item')}</th>
                <th role="columnheader">{i18n.t('Outcome')}</th>
                <th className="num fold-first" role="columnheader">
                  {i18n.t('Items / plate')}
                </th>
                <th className="num fold" role="columnheader">
                  {i18n.t('Print time')}
                </th>
                <th className="num fold" role="columnheader">
                  {i18n.t('Filament')}
                </th>
                <th role="columnheader"></th>
              </tr>
            </thead>
            <tbody role="rowgroup" id="jobs-body">
              {list.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  usage={usage.get(job.id)}
                  record={record}
                  reviewed={() => void loadUsage().catch(() => {})}
                  printers={printers}
                  patch={patch}
                  remove={remove}
                />
              ))}
            </tbody>
          </table>
          {!list.length && (
            <p className="table-empty">
              {i18n.t('No jobs yet. Prints are logged automatically while the hub is running.')}
            </p>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table jobs-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader">{i18n.t('Item')}</th>
                <th className="fold-first" role="columnheader">
                  {i18n.t('Printer')}
                </th>
                <th className="num" role="columnheader">
                  {i18n.t('Items')}
                </th>
                <th className="num fold" role="columnheader">
                  {i18n.t('Plates')}
                </th>
                <th className="num fold-first" role="columnheader">
                  {i18n.t('Items / plate')}
                </th>
                <th className="num fold" role="columnheader">
                  {i18n.t('Print time')}
                </th>
                <th className="num fold" role="columnheader">
                  {i18n.t('Filament')}
                </th>
                <th className="num fold-first" role="columnheader">
                  {i18n.t('Failed / cancelled')}
                </th>
                <th className="fold" role="columnheader">
                  {i18n.t('Last printed')}
                </th>
                <th role="columnheader"></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {totals.rows.map((group) => {
                const printed = [...group.printers].join(', ');
                const quantities = [...group.quantities].sort((a, b) => a - b).join(', ');
                const grams = !group.grams
                  ? '—'
                  : group.grams >= 1000
                    ? `${(group.grams / 1000).toFixed(2)} kg`
                    : `${Math.round(group.grams)} g`;
                return (
                  <tr role="row" key={group.item.toLowerCase()}>
                    <td className="item" role="cell">
                      <button
                        type="button"
                        className="item-link"
                        title={i18n.t('Show these prints')}
                        onClick={() => {
                          setSearch(group.item);
                          location.hash = '#jobs';
                        }}
                      >
                        {group.item}
                      </button>
                      <div className="job-meta">
                        <span className="fold-first">{printed}</span>
                        <span className="fold">
                          {i18n.t('Plates')}: {group.plates.toLocaleString()}
                        </span>
                        {quantities && (
                          <span className="fold-first">
                            {i18n.t('{{quantity}} per plate', { quantity: quantities })}
                          </span>
                        )}
                        <span className="fold">{hours(group.seconds)}</span>
                        {!!group.grams && <span className="fold">{grams}</span>}
                        {!!group.failed && (
                          <span className="fold-first">
                            {i18n.t('Failed / cancelled')}: {group.failed}
                          </span>
                        )}
                        {group.last && (
                          <span className="fold">
                            {i18n.t('Last printed')}: {date(group.last.startedAt)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="fold-first" role="cell">
                      {printed}
                    </td>
                    <td className="num strong job-result" role="cell" data-label={i18n.t('Items')}>
                      {group.items.toLocaleString()}
                    </td>
                    <td className="num fold" role="cell">
                      {group.plates.toLocaleString()}
                    </td>
                    <td className="num fold-first" role="cell">
                      {quantities || '—'}
                    </td>
                    <td className="num fold" role="cell">
                      {hours(group.seconds)}
                    </td>
                    <td className="num nowrap fold" role="cell">
                      {grams}
                    </td>
                    <td className="num fold-first" role="cell">
                      {group.failed || '—'}
                    </td>
                    <td className="nowrap fold" role="cell">
                      {group.last ? date(group.last.startedAt) : '—'}
                    </td>
                    <td className="actions" role="cell">
                      {group.last && !group.last.manual && may('print:start') && (
                        <ReprintButton job={group.last} printers={printers} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!totals.rows.length && <p className="table-empty">{i18n.t('Nothing printed in this period.')}</p>}
        </div>
      )}
      {panel && (
        <Modal className="side-panel" titleId="jobs-panel-title" closeOnBackdrop onClose={() => setPanel(false)}>
          <Modal.Body className="form">
            <Modal.Header className="finance-dialog-head">
              <h3 id="jobs-panel-title">{i18n.t('Filters')}</h3>
              <Button size="small" variant="ghost" aria-label={i18n.t('Close')} onClick={() => setPanel(false)}>
                ✕
              </Button>
            </Modal.Header>
            {filters}
            <Button variant="ghost" disabled={!active.length} onClick={clear}>
              {i18n.t('Clear filters')}
            </Button>
            <section className="side-panel-section">
              <h4>{i18n.t('Job log')}</h4>
              {actions}
              <p className="dlg-hint">{i18n.t('The CSV has the whole log, whatever is filtered.')}</p>
            </section>
          </Modal.Body>
        </Modal>
      )}
      {dialog && <PastPrintDialog jobs={jobs} printers={printers} close={() => setDialog(false)} added={setNotice} />}
    </>
  );
}
