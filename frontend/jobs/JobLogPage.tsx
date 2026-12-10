import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { PastPrintDialog } from './PastPrintDialog';
import { duration, filterJobs, hours, summarizeJobs } from './model';
import type { Job, JobPrinter } from './model';

const labels: Record<string, string> = {
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
  unknown: 'Unknown',
};
const dateTime = (value: number) =>
  new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const date = (value: number) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function ReprintButton({ job, printers }: { job: Job; printers: JobPrinter[] }) {
  const printer = printers.find((entry) => entry.id === job.printerId);
  const ready = !!printer && printer.online && ['idle', 'completed'].includes(printer.status);
  const title = !printer
    ? 'Printer not in the hub'
    : ready
      ? `Print ${job.file} on ${printer.name}`
      : `${printer.name} is ${printer.online ? printer.status : 'offline'}`;
  return (
    <Button
      size="small"
      disabled={!ready}
      title={title}
      onClick={() => window.PrinterFilesBridge.openPrint(job.printerId, job.file)}
    >
      Reprint
    </Button>
  );
}

function JobRow({
  job,
  printers,
  patch,
  remove,
}: {
  job: Job;
  printers: JobPrinter[];
  patch: (job: Job, body: object) => void;
  remove: (job: Job) => void;
}) {
  const printer = printers.find((entry) => entry.id === job.printerId);
  const slots = (job.filament || job.filamentPlan || []).map((entry) =>
    entry.slot == null
      ? `unassigned ${Math.round(entry.grams)} g`
      : `slot ${entry.slot + 1}: ${Math.round(entry.grams)} g`
  );
  const filament =
    job.grams != null
      ? `${Math.round(job.grams)} g`
      : job.filamentPlan
        ? `~${Math.round(job.filamentPlan.reduce((sum, entry) => sum + entry.grams, 0))} g`
        : '—';
  return (
    <tr>
      <td className="nowrap">{dateTime(job.startedAt)}</td>
      <td className="nowrap">{job.printerName}</td>
      <td className="item" title={job.file}>
        {job.item}
        {job.manual && (
          <>
            {' '}
            <span className="tag">manual</span>
          </>
        )}
        {job.endReason && <span className="lib-sub job-reason">{job.endReason}</span>}
      </td>
      <td>
        {job.outcome === 'printing' ? (
          <span className="outcome" data-o="printing">
            Printing {Math.round(printer?.job?.progress ?? job.progress ?? 0)}%
          </span>
        ) : (
          <select
            className="outcome"
            data-o={job.outcome}
            aria-label="Outcome"
            value={job.outcome}
            onChange={(event) => patch(job, { outcome: event.target.value })}
          >
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="num">
        <input
          key={`${job.id}-${job.quantity}-${job.quantitySet}`}
          type="number"
          min="0"
          defaultValue={job.quantity}
          className={`qty${job.quantitySet ? '' : ' unset'}`}
          aria-label="Items per plate"
          title={
            job.quantitySet
              ? ''
              : 'Not set yet — enter how many items this plate makes; it becomes the default for this model'
          }
          onBlur={(event) => {
            if ((event.target.value !== String(job.quantity) || !job.quantitySet) && event.target.validity.valid)
              patch(job, { quantity: event.target.value });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </td>
      <td className="num nowrap">{job.printSeconds ? duration(job.printSeconds) : '—'}</td>
      <td
        className="num nowrap"
        title={
          slots.length
            ? `${job.filament ? 'Used' : 'Planned'}: ${slots.join(', ')}`
            : 'No filament estimate for this job'
        }
      >
        {filament}
      </td>
      <td className="actions">
        <div className="row-actions">
          {!job.manual && job.outcome !== 'printing' && <ReprintButton job={job} printers={printers} />}
          {job.outcome !== 'printing' && (
            <Button size="small" variant="ghost" onClick={() => remove(job)}>
              Delete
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
    const route = () => setItems(location.hash === '#jobs/items');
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
  async function patch(job: Job, body: object) {
    try {
      setError('');
      await api(`/api/jobs/${encodeURIComponent(job.id)}`, 'PATCH', body);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  async function remove(job: Job) {
    if (!confirm(`Delete this ${job.item} job from the log?`)) return;
    try {
      setError('');
      await api(`/api/jobs/${encodeURIComponent(job.id)}`, 'DELETE');
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const list = filterJobs(jobs, period, printer, search),
    totals = summarizeJobs(list);
  return (
    <>
      <div className="toolbar">
        <label>
          Period
          <select value={period} onChange={(event) => setPeriod(event.target.value)}>
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="month">This month</option>
            <option value="year">This year</option>
          </select>
        </label>
        <label>
          Printer
          <select value={printer} onChange={(event) => setPrinter(event.target.value)}>
            <option value="">All printers</option>
            {printers.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Search
          <input
            type="search"
            placeholder="Item or file name"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="toolbar-actions">
          <Button id="add-past" variant="ghost" onClick={() => setDialog(true)}>
            Add past prints…
          </Button>
          <a className="btn ghost" href="/api/jobs.csv" download>
            Export CSV
          </a>
        </div>
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="tiles">
        {[
          ['Items printed', totals.items.toLocaleString()],
          ['Plates completed', totals.plates.toLocaleString()],
          ['Print time', hours(totals.seconds)],
          ['Success rate', totals.rate],
        ].map(([label, value]) => (
          <div className="tile" key={label}>
            <span className="k">{label}</span>
            <span className="tile-v">{value}</span>
          </div>
        ))}
      </div>
      <div className="seg jobs-seg" role="tablist" aria-label="Show">
        <button
          type="button"
          role="tab"
          aria-selected={!items}
          onClick={() => {
            location.hash = '#jobs';
          }}
        >
          All prints
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={items}
          onClick={() => {
            location.hash = '#jobs/items';
          }}
        >
          By item
        </button>
      </div>
      {!items ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Printer</th>
                <th>Item</th>
                <th>Outcome</th>
                <th className="num">Items / plate</th>
                <th className="num">Print time</th>
                <th className="num">Filament</th>
                <th></th>
              </tr>
            </thead>
            <tbody id="jobs-body">
              {list.map((job) => (
                <JobRow key={job.id} job={job} printers={printers} patch={patch} remove={remove} />
              ))}
            </tbody>
          </table>
          {!list.length && (
            <p className="table-empty">No jobs yet. Prints are logged automatically while the hub is running.</p>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Printer</th>
                <th className="num">Items</th>
                <th className="num">Plates</th>
                <th className="num">Items / plate</th>
                <th className="num">Print time</th>
                <th className="num">Filament</th>
                <th className="num">Failed / cancelled</th>
                <th>Last printed</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {totals.rows.map((group) => (
                <tr key={group.item.toLowerCase()}>
                  <td className="item">
                    <button
                      type="button"
                      className="item-link"
                      title="Show these prints"
                      onClick={() => {
                        setSearch(group.item);
                        location.hash = '#jobs';
                      }}
                    >
                      {group.item}
                    </button>
                  </td>
                  <td>{[...group.printers].join(', ')}</td>
                  <td className="num strong">{group.items.toLocaleString()}</td>
                  <td className="num">{group.plates.toLocaleString()}</td>
                  <td className="num">{[...group.quantities].sort((a, b) => a - b).join(', ') || '—'}</td>
                  <td className="num">{hours(group.seconds)}</td>
                  <td className="num nowrap">
                    {group.grams
                      ? group.grams >= 1000
                        ? `${(group.grams / 1000).toFixed(2)} kg`
                        : `${Math.round(group.grams)} g`
                      : '—'}
                  </td>
                  <td className="num">{group.failed || '—'}</td>
                  <td className="nowrap">{group.last ? date(group.last.startedAt) : '—'}</td>
                  <td className="actions">
                    {group.last && !group.last.manual && <ReprintButton job={group.last} printers={printers} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!totals.rows.length && <p className="table-empty">Nothing printed in this period.</p>}
        </div>
      )}
      {dialog && <PastPrintDialog jobs={jobs} printers={printers} close={() => setDialog(false)} added={setNotice} />}
    </>
  );
}
