import { Person } from '../components/Avatar';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { may } from '../permissions';
import { formatMoney, useCurrency } from '../currency';
import { Button } from '../components/Button';
import { SectionTabs } from '../components/SettingsTabs';
import { IconButton, useTooltip } from '../components/Tooltip';
import { PlanDetails, RecordDetails, StatusPill, recordStatus } from './Details';
import { MeterPanel } from './MeterPanel';
import { PlanDialog } from './PlanDialog';
import { ReasonDialog } from './ReasonDialog';
import { RecordDialog } from './RecordDialog';
import { describeSchedule, dueText, formatDay, leftText, newRequestId } from './model';
import type { MaintenanceRecord, Overview, Plan } from './model';

type Tab = 'overdue' | 'upcoming' | 'done';
type Dialog =
  | { kind: 'plan'; plan?: Plan }
  | { kind: 'record'; plan?: Plan }
  | { kind: 'skip' | 'archive'; plan: Plan; requestId: string }
  | { kind: 'undo'; record: MaintenanceRecord };
const closePanel = () => {
  location.hash = '#maintenance';
};
const planTab = (plan: Pick<Plan, 'status'>): Tab => (plan.status === 'overdue' ? 'overdue' : 'upcoming');
const selection = () => {
  const [root, kind, id] = location.hash.slice(1).split('/');
  return root === 'maintenance' && id && (kind === 'plan' || kind === 'record') ? { kind, id } : null;
};

// A row that shows its details right below it, like in the statement.
function Row({
  kind,
  id,
  title,
  columns,
  details,
  before,
  className = '',
  children,
}: {
  kind: 'plan' | 'record';
  id: string;
  title: string;
  columns: number;
  details?: ReactNode;
  before?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const open = details !== undefined;
  return (
    <Fragment>
      <tr
        id={`maintenance-${id}`}
        role="row"
        data-link={`#maintenance/${kind}/${id}`}
        className={`finance-expandable ${className}`}
        onClick={() => {
          location.hash = open ? '#maintenance' : `#maintenance/${kind}/${id}`;
        }}
      >
        {before}
        <td className="maintenance-title" role="cell" data-label={i18n.t('Maintenance')}>
          <button type="button" className="finance-toggle" aria-expanded={open}>
            {title}
          </button>
        </td>
        {children}
      </tr>
      {open && (
        <tr role="row">
          <td className="finance-detail" role="cell" colSpan={columns}>
            {details}
          </td>
        </tr>
      )}
    </Fragment>
  );
}
type Expansion = { selected?: string; details?: ReactNode };

// Ticking it completes the maintenance: the check is drawn, then the row leaves.
type Completing = Record<string, 'checked' | 'leaving'>;
function CompleteBox({ plan, checked, complete }: { plan: Plan; checked: boolean; complete: () => void }) {
  const { props, tooltip, hide } = useTooltip(i18n.t('Complete: records it as done today'));
  return (
    <span className="complete-box">
      <input
        {...props}
        type="checkbox"
        checked={checked}
        disabled={checked}
        aria-label={`${i18n.t('Complete')} · ${plan.title}`}
        onChange={() => {
          hide();
          complete();
        }}
      />
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
      </svg>
      {!checked && tooltip}
    </span>
  );
}
type PlanActions = {
  complete: (plan: Plan) => void;
  act: (action: 'skip' | 'edit' | 'archive', plan: Plan) => void;
};

export function PlanTable({
  plans,
  selected,
  details,
  actions,
  completing = {},
}: { plans: Plan[]; actions?: PlanActions; completing?: Completing } & Expansion) {
  return (
    <div className="table-wrap">
      <table className="table finance-table maintenance-table" role="table">
        <thead role="rowgroup">
          <tr role="row">
            {actions && (
              <th className="maintenance-check" role="columnheader">
                <span className="visually-hidden">{i18n.t('Complete')}</span>
              </th>
            )}
            {['Maintenance', 'Printer', 'Due', 'Schedule', 'Status'].map((h) => (
              <th role="columnheader" key={h}>
                {i18n.t(h)}
              </th>
            ))}
            {actions && (
              <th className="maintenance-tools" role="columnheader">
                {i18n.t('Actions')}
              </th>
            )}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {plans.map((p) => (
            <Row
              key={p.id}
              kind="plan"
              id={p.id}
              title={p.title}
              columns={actions ? 7 : 5}
              className={completing[p.id] || ''}
              before={
                actions && (
                  <td
                    className="maintenance-check"
                    role="cell"
                    data-label={i18n.t('Complete')}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {p.status !== 'ended' && (
                      <CompleteBox plan={p} checked={!!completing[p.id]} complete={() => actions.complete(p)} />
                    )}
                  </td>
                )
              }
              details={selected === p.id ? details : undefined}
            >
              <td className="maintenance-printer" role="cell" data-label={i18n.t('Printer')}>
                {p.printerName}
              </td>
              <td className="maintenance-due" role="cell" data-label={i18n.t('Due')}>
                <span>
                  {dueText(p)}
                  <small className="finance-entry-id">
                    {leftText(p)}
                    {!!p.missed && ` · ${i18n.t('{{count}} cycles missed', { count: p.missed })}`}
                  </small>
                </span>
              </td>
              <td className="maintenance-schedule" role="cell" data-label={i18n.t('Schedule')}>
                {describeSchedule(p)}
              </td>
              <td className="maintenance-state" role="cell" data-label={i18n.t('Status')}>
                <StatusPill status={p.status} />
              </td>
              {actions && (
                <td
                  className="maintenance-tools"
                  role="cell"
                  data-label={i18n.t('Actions')}
                  onClick={(e) => e.stopPropagation()}
                >
                  {p.status !== 'ended' && (
                    <div className="row-actions">
                      <IconButton
                        label={`${i18n.t('Skip')} · ${p.title}`}
                        hint={i18n.t('Skip: moves on to the next date without doing it')}
                        disabled={!!completing[p.id]}
                        onClick={() => actions.act('skip', p)}
                      >
                        <path d="M5 5l9 7-9 7zM18 5v14" />
                      </IconButton>
                      <IconButton
                        label={`${i18n.t('Edit')} · ${p.title}`}
                        hint={i18n.t('Edit the plan')}
                        disabled={!!completing[p.id]}
                        onClick={() => actions.act('edit', p)}
                      >
                        <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />
                      </IconButton>
                      <IconButton
                        label={`${i18n.t('End plan')} · ${p.title}`}
                        hint={i18n.t('End the plan: it won’t come due again')}
                        disabled={!!completing[p.id]}
                        onClick={() => actions.act('archive', p)}
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M9 9h6v6H9z" />
                      </IconButton>
                    </div>
                  )}
                </td>
              )}
            </Row>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function RecordTable({ records, selected, details }: { records: MaintenanceRecord[] } & Expansion) {
  return (
    <div className="table-wrap">
      <table className="table finance-table maintenance-table maintenance-records" role="table">
        <thead role="rowgroup">
          <tr role="row">
            {['Maintenance', 'Printer', 'Date', 'By', 'Cost', 'Status'].map((h) => (
              <th role="columnheader" key={h}>
                {i18n.t(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {records.map((r) => (
            <Row
              key={r.id}
              kind="record"
              id={r.id}
              title={r.title}
              columns={6}
              details={selected === r.id ? details : undefined}
            >
              <td role="cell" data-label={i18n.t('Printer')}>
                {r.printerName}
              </td>
              <td className="maintenance-date" role="cell" data-label={i18n.t('Date')}>
                {formatDay(r.doneOn)}
              </td>
              <td role="cell" data-label={i18n.t('By')}>
                <Person name={r.actor} id={r.actorId} />
              </td>
              <td className="maintenance-cost" role="cell" data-label={i18n.t('Cost')}>
                {r.totalCents ? formatMoney(r.totalCents) : '—'}
              </td>
              <td className="maintenance-state" role="cell" data-label={i18n.t('Status')}>
                <StatusPill status={recordStatus(r)} />
              </td>
            </Row>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MaintenancePage() {
  useCurrency();
  const manage = may('maintenance:manage');
  const [data, setData] = useState<Overview>();
  const [tab, setTab] = useState<Tab>();
  const [printer, setPrinter] = useState('');
  const [records, setRecords] = useState<{ records: MaintenanceRecord[]; more: boolean }>();
  const [dialog, setDialog] = useState<Dialog>();
  const [selected, setSelected] = useState(selection);
  const [detail, setDetail] = useState<{ plan?: Plan; record?: MaintenanceRecord }>({});
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState('');
  const [completing, setCompleting] = useState<Completing>({});
  // While rows are leaving, the news of it must not redraw the table.
  const leaving = useRef(0);
  const reload = useCallback(() => {
    if (!leaving.current) setRevision((n) => n + 1);
  }, []);

  useEffect(() => {
    const route = () => setSelected(selection());
    window.addEventListener('hashchange', route);
    window.addEventListener('hub:maintenance', reload);
    window.addEventListener('hub:job', reload);
    return () => {
      window.removeEventListener('hashchange', route);
      window.removeEventListener('hub:maintenance', reload);
      window.removeEventListener('hub:job', reload);
    };
  }, [reload]);
  useEffect(() => {
    let active = true;
    api<Overview>('/api/maintenance')
      .then((d) => {
        if (!active || leaving.current) return;
        setData(d);
        setError('');
        setCompleting({});
        // Start on what needs attention.
        setTab((current) => current ?? (d.plans.some((p) => p.status === 'overdue') ? 'overdue' : 'upcoming'));
      })
      .catch((e: Error) => {
        if (!active) return;
        setError(e.message);
        setCompleting({});
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const query = `/api/maintenance/records?printer=${encodeURIComponent(printer)}`;
  useEffect(() => {
    if (tab !== 'done') return;
    let active = true;
    api<{ records: MaintenanceRecord[]; more: boolean }>(query)
      .then((r) => active && setRecords(r))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [tab, query, revision]);
  useEffect(() => {
    if (!selected) return setDetail({});
    let active = true;
    const path = `/api/maintenance/${selected.kind}s/${encodeURIComponent(selected.id)}`;
    api<Plan | MaintenanceRecord>(path)
      .then((item) => {
        if (!active) return;
        setDetail({ [selected.kind]: item });
        // A link from the bell or from the history may point to another tab.
        setTab(selected.kind === 'record' ? 'done' : planTab(item as Plan));
        setPrinter((current) => (current && current !== item.printer ? '' : current));
      })
      .catch((e: Error) => {
        if (!active) return;
        setError(e.message);
        closePanel();
      });
    return () => {
      active = false;
    };
  }, [selected?.kind, selected?.id, revision]);

  const shown = (data?.plans || []).filter((p) => !printer || p.printer === printer);
  const overdue = shown.filter((p) => p.status === 'overdue');
  const upcoming = shown.filter((p) => p.status !== 'overdue');
  const listed = tab === 'overdue' ? overdue : upcoming;
  const done = () => {
    setDialog(undefined);
    reload();
  };
  async function complete(plan: Plan) {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const mark = (state: Completing[string]) => setCompleting((all) => ({ ...all, [plan.id]: state }));
    leaving.current++;
    setRefused('');
    mark('checked');
    if (selected?.id === plan.id) closePanel();
    try {
      await Promise.all([
        api(`/api/maintenance/plans/${plan.id}/complete`, 'POST', {
          requestId: newRequestId(),
          revision: plan.revision,
        }),
        wait(500),
      ]);
      mark('leaving');
      const message = i18n.t('Maintenance recorded');
      window.dispatchEvent(new CustomEvent('hub:toast', { detail: { message } }));
      await wait(300);
    } catch (e) {
      setRefused((e as Error).message);
      setCompleting(({ [plan.id]: _, ...others }) => others);
    }
    leaving.current--;
    reload();
  }
  const actions: PlanActions | undefined = manage
    ? {
        complete: (plan) => void complete(plan),
        act: (action, plan) =>
          setDialog(action === 'edit' ? { kind: 'plan', plan } : { kind: action, plan, requestId: newRequestId() }),
      }
    : undefined;
  const plan = detail.plan?.id === selected?.id ? detail.plan : undefined;
  const record = detail.record?.id === selected?.id ? detail.record : undefined;
  const loaded = plan?.id ?? record?.id;
  useEffect(() => {
    if (loaded) document.getElementById(`maintenance-${loaded}`)?.scrollIntoView({ block: 'nearest' });
  }, [loaded]);
  // Ended plans and older records aren't listed, but can still be opened by a link.
  const planRows = plan && planTab(plan) === tab && !listed.some((p) => p.id === plan.id) ? [plan, ...listed] : listed;
  const details = plan ? (
    <PlanDetails
      plan={plan}
      revision={revision}
      complete={manage ? () => setDialog({ kind: 'record', plan }) : undefined}
    />
  ) : record ? (
    <RecordDetails
      key={record.id}
      record={record}
      today={data?.today || ''}
      changed={(r) => setDetail({ record: r })}
      undo={() => setDialog({ kind: 'undo', record })}
    />
  ) : (
    <p role="status">{i18n.t('Loading…')}</p>
  );
  const recordRows =
    records && record && !records.records.some((r) => r.id === record.id)
      ? [record, ...records.records]
      : records?.records || [];
  return (
    <>
      <header className="finance-heading maintenance-heading">
        <div>
          <h2 className="page-h">{i18n.t('Maintenance')}</h2>
          <p>{i18n.t('What each printer needs, what is late and what was done.')}</p>
        </div>
        {manage && !!data?.printers.length && (
          <div className="maintenance-actions">
            <Button aria-label={i18n.t('Record maintenance')} onClick={() => setDialog({ kind: 'record' })}>
              <span className="label-wide">{i18n.t('Record maintenance')}</span>
              <span className="label-short">{i18n.t('Record action')}</span>
            </Button>
            <Button
              variant="primary"
              aria-label={i18n.t('Schedule maintenance')}
              onClick={() => setDialog({ kind: 'plan' })}
            >
              <span className="label-wide">{i18n.t('Schedule maintenance')}</span>
              <span className="label-short">{i18n.t('Schedule action')}</span>
            </Button>
          </div>
        )}
      </header>
      {(refused || error) && (
        <p className="err" role="alert">
          {refused || error}
        </p>
      )}
      {!data && !error && <p role="status">{i18n.t('Loading…')}</p>}
      {data && tab && (
        <>
          <div className="toolbar maintenance-bar">
            <SectionTabs
              current={tab}
              label="Maintenance status"
              onSelect={(next) => {
                closePanel();
                setTab(next);
              }}
              tabs={[
                ['overdue', `${i18n.t('Overdue')} (${overdue.length})`],
                ['upcoming', `${i18n.t('Upcoming')} (${upcoming.length})`],
                ['done', i18n.t('Carried out maintenance')],
              ]}
            />
            <label className="maintenance-filter">
              {i18n.t('Printer')}
              <select
                value={printer}
                onChange={(e) => {
                  closePanel();
                  setPrinter(e.target.value);
                }}
              >
                <option value="">{i18n.t('All printers')}</option>
                {data.printers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {tab !== 'done' &&
            (planRows.length ? (
              <PlanTable
                plans={planRows}
                selected={selected?.id}
                details={details}
                actions={actions}
                completing={completing}
              />
            ) : (
              <p className="finance-empty">
                {i18n.t(tab === 'overdue' ? 'Nothing is overdue.' : 'No maintenance scheduled.')}
              </p>
            ))}
          {tab === 'done' && records && (
            <>
              {recordRows.length ? (
                <RecordTable records={recordRows} selected={selected?.id} details={details} />
              ) : (
                <p className="finance-empty">{i18n.t('No maintenance recorded yet.')}</p>
              )}
              {records.more && (
                <Button
                  onClick={() =>
                    api<{ records: MaintenanceRecord[]; more: boolean }>(`${query}&offset=${records.records.length}`)
                      .then((r) => setRecords({ records: [...records.records, ...r.records], more: r.more }))
                      .catch((e: Error) => setError(e.message))
                  }
                >
                  {i18n.t('Show more')}
                </Button>
              )}
            </>
          )}
          <MeterPanel printers={data.printers.filter((p) => !printer || p.id === printer)} />
        </>
      )}
      {data && dialog?.kind === 'plan' && (
        <PlanDialog
          overview={data}
          plan={dialog.plan}
          printer={printer}
          close={() => setDialog(undefined)}
          saved={() => {
            done();
            if (!dialog.plan) setTab('upcoming');
          }}
        />
      )}
      {data && dialog?.kind === 'record' && (
        <RecordDialog
          overview={data}
          plan={dialog.plan}
          printer={printer}
          close={() => setDialog(undefined)}
          saved={() => {
            done();
            closePanel();
            setTab('done');
          }}
        />
      )}
      {dialog?.kind === 'skip' && (
        <ReasonDialog
          title={i18n.t('Skip this maintenance?')}
          hint={i18n.t('It moves on to the next date and stays in the history as skipped.')}
          confirm={i18n.t('Skip')}
          close={() => setDialog(undefined)}
          submit={async (notes) => {
            await api(`/api/maintenance/plans/${dialog.plan.id}/skip`, 'POST', {
              requestId: dialog.requestId,
              revision: dialog.plan.revision,
              notes,
            });
            done();
          }}
        />
      )}
      {dialog?.kind === 'archive' && (
        <ReasonDialog
          title={i18n.t('End this plan?')}
          hint={i18n.t('It won’t come due again. What was done stays in the history.')}
          confirm={i18n.t('End plan')}
          reason={false}
          close={() => setDialog(undefined)}
          submit={async () => {
            await api(`/api/maintenance/plans/${dialog.plan.id}/archive`, 'POST', { revision: dialog.plan.revision });
            done();
            closePanel();
          }}
        />
      )}
      {dialog?.kind === 'undo' && (
        <ReasonDialog
          title={i18n.t('Undo this record?')}
          hint={i18n.t('It stays in the history as undone, and its plan goes back to when it was due.')}
          confirm={i18n.t('Undo')}
          close={() => setDialog(undefined)}
          submit={async (reason) => {
            await api(`/api/maintenance/records/${dialog.record.id}/void`, 'POST', { reason });
            done();
          }}
        />
      )}
    </>
  );
}
