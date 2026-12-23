import { useState } from 'react';
import { Avatar } from '../components/Avatar';
import { Select, type SelectOption } from '../components/Select';
import i18n from '../i18n';
import { may } from '../permissions';
import type { Spools } from './ChargeParts';
import {
  describeCharges,
  everyCharge,
  findCharges,
  periods,
  type ChargeView,
  type Period,
  type Usage,
} from './charges';
import { ConsumptionSummary } from './ConsumptionSummary';
import { FilamentColor } from './FilamentInventory';
import { SpoolCharges } from './SpoolCharges';

// Kept while the app is open, so coming back from a print or a spool finds the same rows.
let lastView = everyCharge;

function Choice({
  label,
  all,
  value,
  options,
  pick,
}: {
  label: string;
  all: string;
  value: string;
  options: Map<string, SelectOption>;
  pick: (value: string) => void;
}) {
  if (options.size < 2 && !value) return null;
  const sorted = [...options.values()].sort((a, b) => a.text.localeCompare(b.text, i18n.language, { numeric: true }));
  return (
    <Select
      label={i18n.t(label)}
      options={[{ id: '', text: i18n.t(all) }, ...sorted]}
      value={value}
      pick={pick}
      active={!!value}
    />
  );
}

const person = (id: string, name: string): SelectOption => ({ id, text: name, icon: <Avatar id={id} name={name} /> });

// Who used which filament and what it cost: added up, then one by one, under the same filters.
export function SpoolUsage({ usage, ...spools }: Spools & { usage: Usage[] }) {
  const { rolls } = spools;
  const [view, setView] = useState(lastView);
  function change(next: Partial<ChargeView>) {
    lastView = { ...view, offset: 0, ...next };
    setView(lastView);
  }
  const all = describeCharges(usage, rolls);
  const found = findCharges(all, view);
  const filtered = !!(view.query.trim() || view.spool || view.consumer || view.owner || view.period !== 'all');
  const clear = () => change({ ...everyCharge, sort: view.sort, desc: view.desc, by: view.by });
  const colors = new Map(rolls.map((s) => [s.id, s.filament]));
  // Its own filter only marks the row, so another one can be picked. Without access to
  // everyone's costs, other people's use is known just in part and isn't added up.
  const added = findCharges(all, { ...view, [view.by]: '' }).filter((r) => may('costs:view', 'all') || r.print?.own);
  return (
    <>
      <div className="lib-toolbar charges-toolbar">
        <input
          type="search"
          aria-label={i18n.t('Search')}
          placeholder={i18n.t('Search spools, prints and people')}
          value={view.query}
          onChange={(event) => change({ query: event.target.value })}
        />
        <Choice
          label="Spool"
          all="All spools"
          value={view.spool}
          options={
            new Map(
              all.map((r) => {
                const filament = colors.get(r.spool);
                const text = [r.roll, '#' + r.spool].filter(Boolean).join(' · ');
                const icon = filament && <FilamentColor filament={filament} />;
                return [String(r.spool), { id: String(r.spool), text, icon }];
              })
            )
          }
          pick={(spool) => change({ spool })}
        />
        <Choice
          label="Consumer"
          all="All consumers"
          value={view.consumer}
          options={new Map(all.map((r) => [r.consumer, person(r.consumer, r.consumerName)]))}
          pick={(consumer) => change({ consumer })}
        />
        <Choice
          label="Reserve owner"
          all="All owners"
          value={view.owner}
          options={new Map(all.map((r) => [r.owner, person(r.owner, r.ownerName)]))}
          pick={(owner) => change({ owner })}
        />
        <Select
          label={i18n.t('Period')}
          options={(['all', '7', '30', 'month', 'year'] as Period[]).map((id) => ({ id, text: i18n.t(periods[id]) }))}
          value={view.period}
          pick={(period) => change({ period })}
          active={view.period !== 'all'}
        />
      </div>
      <p className="charges-count">
        <span role="status">{i18n.t('Charge count', { count: found.length })}</span>
        {filtered && (
          <button type="button" className="linklike" onClick={clear}>
            {i18n.t('Clear filters')}
          </button>
        )}
      </p>
      <ConsumptionSummary rows={added} view={view} change={change} {...spools} />
      <SpoolCharges found={found} view={view} change={change} {...spools} />
    </>
  );
}
