import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { FilamentInventory } from './FilamentInventory';
import { SpoolDetails, SpoolStock, SpoolSummary } from './SpoolDetails';
import { ExpenseDialog } from '../finance/ExpenseDialog';
import { ExpenseHistory } from '../finance/ExpenseHistory';
import { Button } from '../components/Button';
import { SectionTabs } from '../components/SettingsTabs';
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

type Section = 'filaments' | 'usage' | 'expenses';
const sectionFromHash = () => (typeof location === 'undefined' ? '' : location.hash.slice(1).split('/')[1]) || '';

export function SpoolsPage() {
  const admin = may('costs:assets'),
    stock = admin && may('inventory:manage'),
    canExpense = may('costs:expenses');
  const [section, setSection] = useState(sectionFromHash);
  useEffect(() => {
    const route = () => setSection(sectionFromHash());
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, []);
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
  const [inventoryLoaded, setInventoryLoaded] = useState(false);
  const [inventoryError, setInventoryError] = useState('');
  useEffect(() => {
    let active = true;
    let version = 0;
    function refresh() {
      const current = ++version;
      api<{ configured: boolean; spools: InventorySpool[] }>(stock ? '/api/spoolman' : '/api/spool-accounts/spools')
        .then((result) => {
          if (!active || current !== version) return;
          setInventory(result.spools.filter((s) => !s.archived));
          setInventoryLoaded(result.configured);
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
  function details(id: number, data: Report, spool?: InventorySpool) {
    const addExpense = canExpense ? () => setExpense(String(id)) : undefined;
    if (!stock || !spool) return <SpoolSummary id={id} report={data} addExpense={addExpense} />;
    return (
      <SpoolDetails
        spool={spool}
        report={data}
        buyers={users.length ? users : buyers.filter((u) => u.role !== 'viewer')}
        users={users}
        reload={reload}
        addExpense={addExpense}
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
  const pending = admin ? (report?.pending.length ?? 0) : 0;
  const tabs: [Section, string][] = [
    ['filaments', 'Filaments'],
    ['usage', pending ? `${i18n.t('Consumption')} (${pending})` : 'Consumption'],
    ['expenses', 'Expenses'],
  ];
  // Archived spools, or all of them while Spoolman is away, still hold reserves.
  const others =
    report && (inventoryLoaded || inventoryError)
      ? Array.from(new Set(report.reserves.filter((r) => r.remaining > 0).map((r) => r.spool))).filter(
          (id) => !inventory.some((s) => s.id === id)
        )
      : [];
  const tab = (tabs.find(([id]) => id === section) ?? tabs[0])[0];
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
      <SectionTabs current={tab} tabs={tabs} label="Spool sections" hrefFor={(id) => `#spools/${id}`} />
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
              if (tab !== 'filaments') location.hash = '#spools/filaments';
            }
            setDialog(undefined);
            reload();
          }}
        />
      )}
      {inventoryError && <p role="alert">{inventoryError}</p>}
      {tab === 'filaments' && report && inventoryLoaded && !inventoryError && !inventory.length && !others.length && (
        <p className="finance-caption">
          {stock ? i18n.t('No spools in stock yet.') : i18n.t('You have no filament reserves.')}
        </p>
      )}
      {tab === 'filaments' && report && inventory.length > 0 && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Filaments')} · Spoolman</Panel.Title>
          </Panel.Header>
          <FilamentInventory
            inventory={inventory}
            saved={
              stock
                ? (filament) =>
                    setInventory((list) =>
                      list.map((item) => (item.filament.id === filament.id ? { ...item, filament } : item))
                    )
                : undefined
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
                      {s.location && <small className="finance-caption">{s.location}</small>}
                    </button>
                    <SpoolStock spool={s} />
                  </div>
                  {expanded === row && details(s.id, report, s)}
                </div>
              );
            }}
          </FilamentInventory>
        </Panel>
      )}
      {tab === 'filaments' && report && others.length > 0 && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('Other spools with reserves')}</Panel.Title>
          </Panel.Header>
          {others.map((id) => {
            const row = 'reserve-' + id;
            return (
              <div key={id}>
                <div className="finance-debt-row inventory-row">
                  <button type="button" className="inventory-details" {...disclosure(row)}>
                    <strong>{i18n.t('Spool number', { id })}</strong>
                  </button>
                </div>
                {expanded === row && details(id, report)}
              </div>
            );
          })}
        </Panel>
      )}
      {tab === 'usage' && report && !pending && !report.totals.length && !report.usage.length && (
        <p className="finance-caption">{i18n.t('No consumption recorded yet.')}</p>
      )}
      {tab === 'usage' && report && pending > 0 && (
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
      {tab === 'usage' && !!report?.totals.length && (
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
      {tab === 'usage' && !!report?.usage.length && (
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
      {tab === 'expenses' && <ExpenseHistory revision={revision} spools />}
    </>
  );
}
