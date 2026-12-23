import { Fragment, useState, type ReactNode } from 'react';
import { Person } from '../components/Avatar';
import { Panel } from '../components/Panel';
import { SegmentedControl } from '../components/SegmentedControl';
import { useTooltip } from '../components/Tooltip';
import { formatMoney as money } from '../currency';
import i18n from '../i18n';
import { may } from '../permissions';
import { FilamentColor } from './FilamentInventory';
import { Hint, ItemLink, SpoolName, type Spools } from './ChargeParts';
import {
  chargeHint,
  costHint,
  grams,
  groupCharges,
  type Sum,
  type Charge,
  type ChargeView,
  type Group,
  type Grouping,
} from './charges';

// The name filters the charges below by this person or spool, or stops doing it.
function FilterButton({
  on,
  name,
  pick,
  children,
}: {
  on: boolean;
  name: string;
  pick: () => void;
  children: ReactNode;
}) {
  const { props, tooltip, hide } = useTooltip(
    i18n.t(on ? 'Show all charges hint' : 'Show only charges hint', { name })
  );
  return (
    <>
      <button
        type="button"
        className="summary-pick"
        aria-pressed={on}
        {...props}
        onClick={() => {
          hide();
          pick();
        }}
      >
        {children}
      </button>
      {tooltip}
    </>
  );
}

// Whose filament it was. With `toggle`, opens what the row is made of.
function SourceBar({ group, most, toggle }: { group: Group; most: number; toggle?: Toggle }) {
  const others = group.mg - group.own;
  const figures = i18n.t(!others ? 'Source own hint' : group.own ? 'Source mixed hint' : 'Source others hint', {
    own: grams(group.own),
    others: grams(others),
  });
  const { props, tooltip } = useTooltip(toggle ? `${figures} ${toggle.hint}` : figures);
  const bar = (
    <span className="summary-bar">
      {group.own > 0 && <span className="summary-own" style={{ width: `${(100 * group.own) / most}%` }} />}
      {others > 0 && <span className="summary-others" style={{ width: `${(100 * others) / most}%` }} />}
    </span>
  );
  return (
    <>
      {toggle ? (
        <button
          type="button"
          className="summary-source"
          aria-expanded={toggle.expanded}
          aria-label={`${toggle.label}. ${figures}`}
          onClick={toggle.run}
          {...props}
        >
          {bar}
        </button>
      ) : (
        <span className="summary-source" {...props}>
          {bar}
          <span className="visually-hidden">{figures}</span>
        </span>
      )}
      {tooltip}
    </>
  );
}

type Toggle = { expanded: boolean; label: string; hint: string; run: () => void };
function Figures({ group, most, sum, toggle }: { group: Group; most: number; sum: Sum; toggle?: Toggle }) {
  const amount = (cents: number, hint: string) =>
    group.allFree ? (
      <Hint text={i18n.t('Not charged hint')}>{i18n.t('No charge')}</Hint>
    ) : (
      <Hint text={hint}>{money(cents)}</Hint>
    );
  return (
    <>
      <td role="cell" className="num" data-label={i18n.t('Prints')}>
        {group.prints}
      </td>
      <td role="cell" className="num" data-label={i18n.t('Weight')}>
        {grams(group.mg)}
      </td>
      <td role="cell" className="summary-share" data-label={i18n.t('Filament source')}>
        <SourceBar group={group} most={most} toggle={toggle} />
      </td>
      <td role="cell" className="num" data-label={i18n.t('Material cost')}>
        {amount(group.cents, costHint(sum))}
      </td>
      <td role="cell" className="num" data-label={i18n.t('Original charge')}>
        <span>
          {amount(group.charge, chargeHint(sum, group.own === group.mg))}
          {!group.allFree && group.free > 0 && (
            <small>
              <Hint text={i18n.t('Some not charged hint')}>{i18n.t('Free prints', { count: group.free })}</Hint>
            </small>
          )}
        </span>
      </td>
    </>
  );
}

export function ConsumptionSummary({
  rows,
  view,
  change,
  ...spools
}: Spools & { rows: Charge[]; view: ChargeView; change: (next: Partial<ChargeView>) => void }) {
  const { by } = view;
  const [open, setOpen] = useState<string[]>([]);
  if (!rows.length) return null;
  const groups = groupCharges(rows, by);
  const inside: Grouping = by === 'spool' ? 'consumer' : 'spool';
  const most = groups[0].mg;
  const seesAll = may('costs:view', 'all');
  const sum = (value: (g: Group) => number) => groups.reduce((total, g) => total + value(g), 0);
  const statement = (r: Charge) =>
    seesAll ? r.partner && `#statement/general/${encodeURIComponent(r.consumer)}` : '#statement/detail';
  return (
    <Panel>
      <div className="panel-head summary-head">
        <Panel.Title>{i18n.t('Consumption and material cost')}</Panel.Title>
        <SegmentedControl
          label={i18n.t('Group by')}
          value={by}
          onChange={(next) => {
            setOpen([]);
            change({ by: next });
          }}
          options={[
            { id: 'consumer', label: i18n.t('By person') },
            { id: 'spool', label: i18n.t('By spool') },
          ]}
        />
      </div>
      <div className="table-wrap">
        <table className={`table finance-table summary-table by-${by}`} role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader">{i18n.t(by === 'spool' ? 'Spool' : 'Person')}</th>
              <th role="columnheader" className="num">
                {i18n.t('Prints')}
              </th>
              <th role="columnheader" className="num">
                {i18n.t('Weight')}
              </th>
              <th role="columnheader">{i18n.t('Filament source')}</th>
              <th role="columnheader" className="num">
                {i18n.t('Material cost')}
              </th>
              <th role="columnheader" className="num">
                {i18n.t('Original charge')}
              </th>
              {by === 'consumer' && (
                <th role="columnheader">
                  <span className="visually-hidden">{i18n.t('View statement')}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {groups.map((group) => {
              const { first, key } = group;
              const expanded = open.includes(key);
              const on = view[by] === key;
              const number = i18n.t('Spool number', { id: first.spool });
              const name = by === 'spool' ? first.roll || number : first.consumerName;
              const filament = spools.rolls.find((s) => s.id === first.spool)?.filament;
              const link = by === 'consumer' && may('costs:view') && statement(first);
              return (
                <Fragment key={key}>
                  <tr role="row" className="summary-row" data-on={on || undefined}>
                    <td role="cell" className="summary-name">
                      <span className="charge-item">
                        <FilterButton on={on} name={name} pick={() => change({ [by]: on ? '' : key })}>
                          {by === 'spool' ? (
                            <span className="charge-roll">
                              {filament && <FilamentColor filament={filament} />}
                              {name}
                            </span>
                          ) : (
                            <Person name={name} id={key} />
                          )}
                        </FilterButton>
                        {by === 'spool' && (
                          <small>
                            {spools.listed(first.spool) ? (
                              <ItemLink to={`#spools/filaments/${first.spool}`}>{number}</ItemLink>
                            ) : (
                              number
                            )}
                          </small>
                        )}
                      </span>
                    </td>
                    <Figures
                      group={group}
                      most={most}
                      sum={by === 'spool' ? 'spool' : 'person'}
                      toggle={{
                        expanded,
                        label: i18n.t(by === 'spool' ? 'People who used {{name}}' : 'Spools used by {{name}}', {
                          name,
                        }),
                        hint: i18n.t(
                          expanded
                            ? 'Click to close'
                            : by === 'spool'
                              ? 'Click to see who used it'
                              : 'Click to see the spools'
                        ),
                        run: () => setOpen(expanded ? open.filter((id) => id !== key) : [...open, key]),
                      }}
                    />
                    {by === 'consumer' && (
                      <td role="cell" className={link ? 'summary-link' : 'summary-link summary-blank'}>
                        {link && <ItemLink to={link}>{i18n.t('View statement')}</ItemLink>}
                      </td>
                    )}
                  </tr>
                  {expanded &&
                    groupCharges(
                      rows.filter((r) => String(r[by]) === key),
                      inside
                    ).map((part) => (
                      <tr role="row" className="summary-part" key={part.key}>
                        <td role="cell" className="summary-name">
                          {inside === 'spool' ? (
                            <SpoolName id={part.first.spool} {...spools} />
                          ) : (
                            <Person name={part.first.consumerName} id={part.key} />
                          )}
                        </td>
                        <Figures group={part} most={most} sum="both" />
                        {by === 'consumer' && <td role="cell" className="summary-blank" />}
                      </tr>
                    ))}
                </Fragment>
              );
            })}
          </tbody>
          {groups.length > 1 && (
            <tfoot role="rowgroup">
              <tr role="row">
                <th role="rowheader">{i18n.t('Total')}</th>
                <td role="cell" className="num" data-label={i18n.t('Prints')}>
                  {new Set(rows.map((r) => r.job)).size}
                </td>
                <td role="cell" className="num" data-label={i18n.t('Weight')}>
                  {grams(sum((g) => g.mg))}
                </td>
                <td role="cell" className="summary-blank" />
                <td role="cell" className="num" data-label={i18n.t('Material cost')}>
                  <Hint text={costHint('list')}>{money(sum((g) => g.cents))}</Hint>
                </td>
                <td role="cell" className="num" data-label={i18n.t('Original charge')}>
                  <Hint text={chargeHint('list')}>{money(sum((g) => g.charge))}</Hint>
                </td>
                {by === 'consumer' && <td role="cell" className="summary-blank" />}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p className="summary-legend">
        <span className="summary-own">{i18n.t('Own filament')}</span>
        <span className="summary-others">{i18n.t('Other people’s filament')}</span>
      </p>
    </Panel>
  );
}
