import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { FilamentInventory } from './FilamentInventory';
import { SpoolDetails } from './SpoolDetails';
import { ExpenseDialog } from '../finance/ExpenseDialog';
import { ExpenseHistory } from '../finance/ExpenseHistory';
import { Button } from '../components/Button';
import { SpoolDialog, type InventorySpool } from './SpoolDialog';
import { useEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { may } from '../permissions';
import type { User } from '../types';
import { Panel } from '../components/Panel';
import { formatMoney as money, useCurrency } from '../currency';

type Total = { spool: number; consumer: string; consumerName: string; mg: number; cents: number };
export type Report = {
  contributions?: { spool: number; revision: number; shares: number | null; cents: number }[];
  expenses?: { spool: number; member: string; memberName: string; cents: number }[];
  spoolIds?: number[];
  reserves: {
    spool: number;
    owner: string;
    ownerName: string;
    paid: number;
    initial: number;
    capacity: number;
    remaining: number;
  }[];
  totals: Total[];
  usage: (Total & {
    job: string;
    owner: string;
    ownerName: string;
    created: number;
    request?: string;
    version?: number;
  })[];
  pending: { job: string; spool: number; grams: number; consumer?: string; consumerName?: string }[];
  requests: { id: string; title: string; version: number; owner_id?: string; ownerName: string }[];
};

export function SpoolsPage() {
  const admin = may('costs:assets'),
    stock = admin && may('inventory:manage'),
    canExpense = may('costs:expenses');
  const newSpool = useRef<number | undefined>(undefined);
  const [expanded, setExpanded] = useState<string>();
  function disclosure(row: string) {
    return {
      'aria-expanded': expanded === row,
      'aria-controls': expanded === row ? 'spool-details' : undefined,
      onClick: () => setExpanded((current) => (current === row ? undefined : row)),
    };
  }
  const [expense, setExpense] = useState<string>();
  useCurrency();
  const [buyers, setBuyers] = useState<User[]>([]);
  const users = buyers.filter((u) => u.partner);
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((value) => value + 1);
  const [usersError, setUsersError] = useState('');
  useEffect(() => {
    if (!admin) return;
    let active = true;
    api<User[]>('/api/members')
      .then((list) => {
        if (active) setBuyers(list);
      })
      .catch((e: Error) => {
        if (active) setUsersError(e.message);
      });
    return () => {
      active = false;
    };
  }, [admin]);
  const [dialog, setDialog] = useState<{ preset?: InventorySpool['filament'] }>();
  const [inventory, setInventory] = useState<InventorySpool[]>([]);
  const [inventoryError, setInventoryError] = useState('');
  useEffect(() => {
    if (!stock) return;
    let active = true;
    let version = 0;
    function refresh() {
      const current = ++version;
      api<{ configured: boolean; spools: InventorySpool[] }>('/api/spoolman')
        .then((result) => {
          if (!active || current !== version) return;
          setInventory(result.spools.filter((s) => !s.archived));
          setInventoryError(result.configured ? '' : i18n.t('Spoolman is not configured'));
        })
        .catch((e) => {
          if (active && current === version) setInventoryError(e.message);
        });
    }
    refresh();
    window.addEventListener('hub:spoolman-change', refresh);
    return () => {
      window.removeEventListener('hub:spoolman-change', refresh);
      active = false;
    };
  }, [stock, revision]);
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Report>('/api/spool-accounts')
      .then((data) => {
        if (active) {
          setReport(data);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  function details(spool: InventorySpool, data: Report) {
    return (
      <SpoolDetails
        spool={spool}
        report={data}
        buyers={users.length ? users : buyers.filter((u) => u.role !== 'viewer')}
        users={users}
        reload={reload}
        saved={(updated) => setInventory((list) => list.map((item) => (item.id === updated.id ? updated : item)))}
      />
    );
  }
  async function save(body: object, form: HTMLFormElement) {
    setBusy(true);
    setError('');
    try {
      await api('/api/spool-accounts', 'POST', body);
      form.reset();
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="finance-heading spools-heading">
        <div>
          <h2 className="page-h">{i18n.t('Spools')}</h2>
          <p>{i18n.t('Track filament reserves, consumption and charges by owner.')}</p>
        </div>
        {stock && (
          <Button variant="primary" disabled={busy || !!inventoryError || !buyers.length} onClick={() => setDialog({})}>
            {i18n.t('Register spool')}
          </Button>
        )}
      </header>
      {expense && (
        <ExpenseDialog
          initial={{ kind: 'spool', id: expense }}
          close={() => setExpense(undefined)}
          registered={() => {
            setExpense(undefined);
            reload();
          }}
        />
      )}
      {admin && !users.length && !usersError && report && (
        <p className="finance-caption">{i18n.t('To share costs, mark partners in Settings → Users.')}</p>
      )}
      {usersError && <p role="alert">{usersError}</p>}
      {!report && !error && <p role="status">{i18n.t('Loading…')}</p>}
      {error && <p role="alert">{error}</p>}
      {stock && dialog && (
        <SpoolDialog
          {...dialog}
          users={users}
          buyers={buyers}
          close={() => setDialog(undefined)}
          registered={(id) => {
            if (id) {
              newSpool.current = id;
              setExpanded('inventory-' + id);
            }
            setDialog(undefined);
            reload();
          }}
        />
      )}
      {inventoryError && <p role="alert">{inventoryError}</p>}
      {stock && report && inventory.length > 0 && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Filaments')} · Spoolman</Panel.Title>
          </Panel.Header>
          <FilamentInventory
            inventory={inventory}
            saved={(filament) =>
              setInventory((list) =>
                list.map((item) => (item.filament.id === filament.id ? { ...item, filament } : item))
              )
            }
            add={buyers.length ? (preset) => setDialog({ preset }) : undefined}
          >
            {(s) => {
              const row = 'inventory-' + s.id;

              return (
                <div key={row}>
                  <div className="finance-debt-row inventory-row">
                    <button
                      type="button"
                      className="inventory-details"
                      ref={(node) => {
                        if (node && newSpool.current === s.id) {
                          newSpool.current = undefined;
                          node.focus({ preventScroll: true });
                          node.scrollIntoView({ block: 'nearest' });
                        }
                      }}
                      {...disclosure(row)}
                    >
                      <strong>{i18n.t('Spool number', { id: s.id })}</strong>
                      <span>
                        {s.remaining_weight != null ? s.remaining_weight.toLocaleString(i18n.language) + ' g' : '—'}
                      </span>
                      {s.location && <small className="finance-caption">{s.location}</small>}
                    </button>
                  </div>
                  {expanded === row && details(s, report)}
                </div>
              );
            }}
          </FilamentInventory>
        </Panel>
      )}
      {report && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Filament reserves')}</Panel.Title>
          </Panel.Header>
          {!report.reserves.length && (
            <p className="finance-caption">
              {admin ? i18n.t('No shared spools registered yet.') : i18n.t('You have no filament reserves.')}
            </p>
          )}
          {report.spoolIds
            ?.filter((id) => !report.reserves.some((r) => r.spool === id))
            .map((id) => (
              <div key={id} className="panel-head spool-cost-head">
                <strong>
                  {i18n.t('Spool')} #{id}
                </strong>
                <Button size="small" onClick={() => setExpense(String(id))}>
                  {i18n.t('Add expense')}
                </Button>
              </div>
            ))}
          {report.reserves.map((r, index) => {
            const row = 'reserve-' + r.spool + '-' + r.owner;
            const spool = admin && inventory.find((s) => s.id === r.spool);
            return (
              <div key={r.spool + ':' + r.owner}>
                {canExpense && report.reserves[index - 1]?.spool !== r.spool && (
                  <div className="panel-head spool-cost-head">
                    <strong>
                      {i18n.t('Spool')} #{r.spool}
                    </strong>
                    <Button size="small" onClick={() => setExpense(String(r.spool))}>
                      {i18n.t('Add expense')}
                    </Button>
                  </div>
                )}
                <div className="finance-debt-row spool-reserve">
                  <span>
                    {spool ? (
                      <button className="inventory-details" type="button" {...disclosure(row)}>
                        #{r.spool} · <Person name={r.ownerName} id={r.owner} />
                      </button>
                    ) : (
                      <>
                        #{r.spool} · <Person name={r.ownerName} id={r.owner} />
                      </>
                    )}
                    <small className="finance-caption">
                      {i18n.t('Total contributions')} {money(r.paid)}
                    </small>
                  </span>
                  <strong>
                    {r.remaining / 1000} / {r.capacity / 1000} g
                  </strong>
                </div>
                {spool && expanded === row && details(spool, report)}
              </div>
            );
          })}
        </Panel>
      )}
      {admin && !!report?.pending.length && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Confirmed usage awaiting assignment')}</Panel.Title>
          </Panel.Header>
          {report.pending.map((p) => (
            <form
              className="finance-review-row"
              key={p.job + ':' + p.spool}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const choice = String(new FormData(form).get('assignment') || '');
                const request = report.requests.find((r) => 'request:' + r.id === choice);
                const assignment = request
                  ? { request: request.id, version: request.version }
                  : choice
                    ? { consumer: choice.slice(5) }
                    : {};
                void save({ action: 'close', job: p.job, spool: p.spool, ...assignment }, form);
              }}
            >
              <span>
                #{p.spool} · {p.grams} g · {p.job}
              </span>
              {p.consumerName ? (
                <Person name={p.consumerName} id={p.consumer} />
              ) : (
                <PersonSelect required name="assignment" aria-label={i18n.t('Assign usage')} defaultValue="">
                  <option value="" disabled>
                    {i18n.t('Assign usage')}
                  </option>
                  <optgroup label={i18n.t('Approved requests')}>
                    {report.requests.map((r) => (
                      <option
                        data-person-name={r.ownerName}
                        data-person-id={r.owner_id}
                        key={r.id}
                        value={'request:' + r.id}
                      >
                        {r.title} · v{r.version} · {r.ownerName} · {r.id}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={i18n.t('Without request')}>
                    {users.map((u) => (
                      <option data-person-name={u.username} data-person-id={u.id} key={u.id} value={'user:' + u.id}>
                        {i18n.t('Without request')} · {u.username}
                      </option>
                    ))}
                  </optgroup>
                </PersonSelect>
              )}
              <button disabled={busy} className="btn primary">
                {i18n.t('Confirm usage')}
              </button>
            </form>
          ))}
        </Panel>
      )}
      {!!report?.totals.length && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Consumption and material cost')}</Panel.Title>
          </Panel.Header>
          {report.totals.map((r) => (
            <div key={r.spool + ':' + r.consumer} className="finance-debt-row">
              <span>
                #{r.spool} · <Person name={r.consumerName} id={r.consumer} />
              </span>
              <strong>
                {r.mg / 1000} g · {money(r.cents)}
              </strong>
            </div>
          ))}
        </Panel>
      )}
      {!!report?.usage.length && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Original charges by owner')}</Panel.Title>
          </Panel.Header>
          <div className="table-wrap">
            <table className="table finance-table">
              <thead>
                <tr>
                  {[
                    i18n.t('Date'),
                    i18n.t('Spool / job'),
                    i18n.t('Consumer'),
                    i18n.t('Reserve owner'),
                    'g',
                    i18n.t('Material cost'),
                    i18n.t('Original charge'),
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.usage.map((r) => (
                  <tr key={JSON.stringify([r.job, r.spool, r.owner])}>
                    <td data-label={i18n.t('Date')}>{new Date(r.created).toLocaleString(i18n.language)}</td>
                    <td data-label={i18n.t('Spool / job')}>
                      #{r.spool} · {r.job}
                      {r.request && (
                        <small className="finance-entry-id">
                          {r.request} · v{r.version}
                        </small>
                      )}
                    </td>
                    <td data-label={i18n.t('Consumer')}>
                      <Person name={r.consumerName} id={r.consumer} />
                    </td>
                    <td data-label={i18n.t('Reserve owner')}>
                      <Person name={r.ownerName} id={r.owner} />
                    </td>
                    <td data-label="g">{r.mg / 1000}</td>
                    <td data-label={i18n.t('Material cost')}>{money(r.cents)}</td>
                    <td data-label={i18n.t('Original charge')}>{money(r.owner === r.consumer ? 0 : r.cents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <ExpenseHistory revision={revision} spools />
    </>
  );
}
