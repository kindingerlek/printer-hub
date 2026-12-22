import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { Wizard } from '../components/Wizard';
import { buildRule, formatDay, parseHours, readRule, templates } from './model';
import type { Frequency, Overview, Plan } from './model';

const frequencies: [Frequency, string][] = [
  ['none', 'Does not repeat'],
  ['DAILY', 'Days'],
  ['WEEKLY', 'Weeks'],
  ['MONTHLY', 'Months'],
  ['YEARLY', 'Years'],
  ['custom', 'Custom rule (RRULE)'],
];
type Trigger = 'date' | 'hours' | 'both';
const triggers: [Trigger, string][] = [
  ['date', 'By date'],
  ['hours', 'By hours of printing'],
  ['both', 'Whichever comes first'],
];
const dayReminders = [-30, -14, -7, -3, -1, 0, 1, 7, 14];
const hourReminders = [-50, -20, -10, 0];
export function reminderLabel(unit: 'days' | 'hours', n: number) {
  if (unit === 'hours') return n ? i18n.t('{{count}} h before', { count: -n }) : i18n.t('When the hours are reached');
  if (!n) return i18n.t('On the day');
  return i18n.t(n < 0 ? '{{count}} days before' : '{{count}} days late', { count: Math.abs(n) });
}

// A whole cell to press, lit when chosen and greyed out when not.
function Choice({
  chosen,
  change,
  className = '',
  children,
}: {
  chosen: boolean;
  change: (chosen: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`choice ${className}`}>
      <input type="checkbox" checked={chosen} onChange={(e) => change(e.target.checked)} />
      {children}
    </label>
  );
}
function Reminders({
  title,
  unit,
  options,
  chosen,
  change,
}: {
  title: string;
  unit: 'days' | 'hours';
  options: number[];
  chosen: number[];
  change: (list: number[]) => void;
}) {
  return (
    <div className="reminder-row" role="group" aria-label={i18n.t(title)}>
      <span>{i18n.t(title)}</span>
      <div>
        {options.map((n) => (
          <Choice
            key={n}
            chosen={chosen.includes(n)}
            change={(on) => change(on ? [...chosen, n] : chosen.filter((x) => x !== n))}
          >
            {n && unit === 'days' ? i18n.t('{{count}} days', { count: Math.abs(n) }) : reminderLabel(unit, n)}
          </Choice>
        ))}
      </div>
    </div>
  );
}
const withChosen = (options: number[], chosen: number[]) => [...new Set([...options, ...chosen])].sort((a, b) => a - b);
export function Recipients({
  people,
  owners,
  recipients,
  change,
}: {
  people: { id: string; username: string; avatarUrl?: string | null }[];
  owners: string[];
  recipients: string[] | null;
  change: (recipients: string[] | null) => void;
}) {
  const owning = people.filter((u) => owners.includes(u.id)).map((u) => u.id);
  // Changing anyone while it follows the owners makes it a list of chosen people.
  const chosen = recipients || owning;
  return (
    <div className="recipients" role="group" aria-label={i18n.t('Who is reminded')}>
      <span className="form-label">{i18n.t('Who is reminded')}</span>
      <div className="seg wizard-choice">
        <SlidingThumb />
        <button type="button" aria-pressed={!recipients} onClick={() => change(null)}>
          {i18n.t('Owners of the printer')}
        </button>
        <button type="button" aria-pressed={!!recipients} onClick={() => recipients || change(owning)}>
          {i18n.t('Chosen people')}
        </button>
      </div>
      {!recipients && !owning.length && (
        <p className="finance-caption">
          {i18n.t('This printer has no owners set. Whoever manages maintenance is reminded.')}
        </p>
      )}
      <div className="people">
        {people.map((u) => (
          <Choice
            key={u.id}
            className="person"
            chosen={chosen.includes(u.id)}
            change={(on) => change(on ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))}
          >
            <Avatar id={u.id} name={u.username} src={u.avatarUrl} />
            <span>{u.username}</span>
          </Choice>
        ))}
      </div>
    </div>
  );
}

export function PlanDialog({
  overview,
  plan,
  printer,
  close,
  saved,
}: {
  overview: Overview;
  plan?: Plan;
  printer?: string;
  close: () => void;
  saved: (plan: Plan) => void;
}) {
  const before = readRule(plan?.rrule ?? null);
  const [title, setTitle] = useState(plan?.title || '');
  const [frequency, setFrequency] = useState<Frequency>(plan ? before.frequency : 'MONTHLY');
  const [interval, setIntervalValue] = useState(String(before.interval));
  const [custom, setCustom] = useState(plan?.rrule || 'FREQ=MONTHLY');
  const [trigger, setTrigger] = useState<Trigger>(plan?.dueHours != null ? (plan.dueDate ? 'both' : 'hours') : 'date');
  const [printerId, setPrinterId] = useState(plan?.printer || printer || overview.printers[0]?.id || '');
  const [notes, setNotes] = useState(plan?.notes || '');
  const [notifyAt, setNotifyAt] = useState(plan?.notifyAt || '09:00');
  const [mode, setMode] = useState<Plan['mode']>(plan?.mode || 'fixed');
  const [date, setDate] = useState(plan?.dueDate || overview.today);
  const [hoursEvery, setHoursEvery] = useState(plan?.hoursEvery != null ? String(plan.hoursEvery) : '');
  const [dueHours, setDueHours] = useState(plan?.dueHours != null ? String(plan.dueHours) : '');
  const [remindDays, setRemindDays] = useState(plan?.remindDays || [-7, 0, 7]);
  const [remindHours, setRemindHours] = useState(plan?.remindHours || [-20, 0]);
  const [recipients, setRecipients] = useState<string[] | null>(plan?.recipients ?? null);
  const [dates, setDates] = useState<string[]>([]);
  const [ruleError, setRuleError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const count = /^\d{1,3}$/.test(interval) ? Math.max(1, Number(interval)) : 1;
  const untouched =
    plan && frequency === before.frequency && count === before.interval && mode === plan.mode && date === plan.dueDate;
  const dayOptions = withChosen(dayReminders, remindDays);
  const byDate = trigger !== 'hours';
  const byHours = trigger !== 'date';
  const rrule =
    !byDate || !date
      ? null
      : frequency === 'none'
        ? null
        : frequency === 'custom'
          ? custom
          : untouched
            ? plan.rrule
            : buildRule(frequency, count, mode, date);
  useEffect(() => {
    setDates([]);
    setRuleError('');
    if (!rrule || !date) return;
    let active = true;
    const timer = setTimeout(() => {
      api<{ dates: string[] }>('/api/maintenance/preview', 'POST', { rrule, mode, date })
        .then((r) => active && setDates(r.dates))
        .catch((e: Error) => active && setRuleError(e.message));
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [rrule, mode, date]);

  // Asks the server, as the dates shown may still be of an earlier rule.
  async function checkSchedule() {
    if (byHours) {
      const typed = [hoursEvery, dueHours].filter((value) => value.trim()).map(parseHours);
      if (!typed.length) return i18n.t('Enter a number of printing hours');
      if (typed.some((hours) => !(hours >= 0)) || (hoursEvery.trim() && parseHours(hoursEvery) < 0.1))
        return i18n.t('Invalid number of hours');
    }
    if (rrule)
      try {
        await api('/api/maintenance/preview', 'POST', { rrule, mode, date });
      } catch (e) {
        return (e as Error).message;
      }
  }
  async function save() {
    const hours = (value: string) => (byHours && value.trim() ? parseHours(value) : null);
    const body = {
      title,
      printer: printerId,
      notes,
      rrule,
      mode,
      date: byDate ? date : null,
      hoursEvery: hours(hoursEvery),
      dueHours: hours(dueHours),
      notifyAt,
      remindDays,
      remindHours,
      recipients,
      revision: plan?.revision,
    };
    setBusy(true);
    try {
      saved(
        await (plan
          ? api<Plan>(`/api/maintenance/plans/${plan.id}`, 'PATCH', body)
          : api<Plan>('/api/maintenance/plans', 'POST', body))
      );
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal full className="wide" titleId="plan-title" onClose={close} busy={busy}>
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <h3 id="plan-title">{i18n.t(plan ? 'Edit maintenance' : 'Schedule maintenance')}</h3>
          <Button variant="ghost" size="small" onClick={close} disabled={busy} aria-label={i18n.t('Close')}>
            ✕
          </Button>
        </Modal.Header>
        <Wizard
          busy={busy}
          error={error}
          setError={setError}
          cancel={close}
          submitLabel={i18n.t('Save')}
          finish={save}
          stages={[
            {
              title: 'Maintenance',
              content: (
                <>
                  {!plan && (
                    <label>
                      {i18n.t('Start from a template')}
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const chosen = templates[Number(e.target.value)];
                          if (e.target.value === '' || !chosen) return;
                          setTitle(i18n.t(chosen.title));
                          setFrequency(chosen.frequency);
                          setIntervalValue(String(chosen.interval));
                          setHoursEvery(chosen.hours ? String(chosen.hours) : '');
                          setDueHours('');
                          setTrigger(chosen.hours ? 'both' : 'date');
                          setMode('completion');
                        }}
                      >
                        <option value="">{i18n.t('No template')}</option>
                        {templates.map((item, i) => (
                          <option key={item.title} value={i}>
                            {i18n.t(item.title)}
                          </option>
                        ))}
                      </select>
                      <span className="finance-caption">
                        {i18n.t('Intervals are suggestions. Check the printer’s manual.')}
                      </span>
                    </label>
                  )}
                  <label>
                    {i18n.t('Title')}
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      required
                      pattern=".*\S.*"
                      maxLength={120}
                    />
                  </label>
                  <label>
                    {i18n.t('Printer')}
                    {plan ? (
                      <input value={plan.printerName} readOnly />
                    ) : (
                      <select required value={printerId} onChange={(e) => setPrinterId(e.target.value)}>
                        {overview.printers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                  <label>
                    {i18n.t('Notes')}
                    <textarea rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </label>
                </>
              ),
            },
            {
              title: 'Schedule',
              check: checkSchedule,
              content: (
                <>
                  <div className="seg wizard-choice" role="group" aria-label={i18n.t('Comes due')}>
                    <SlidingThumb />
                    {triggers.map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={trigger === id}
                        onClick={() => {
                          setTrigger(id);
                          setError('');
                        }}
                      >
                        {i18n.t(label)}
                      </button>
                    ))}
                  </div>
                  {byDate && (
                    <>
                      <div className="form-row">
                        <label>
                          {i18n.t(plan ? 'Next date' : 'First date')}
                          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
                        </label>
                        <label>
                          {i18n.t('Repeat every')}
                          <span className="maintenance-interval">
                            {!['none', 'custom'].includes(frequency) && (
                              <input
                                type="number"
                                min={1}
                                max={999}
                                required
                                value={interval}
                                onChange={(e) => setIntervalValue(e.target.value)}
                                aria-label={i18n.t('Interval')}
                              />
                            )}
                            <select
                              value={frequency}
                              onChange={(e) => setFrequency(e.target.value as Frequency)}
                              aria-label={i18n.t('Frequency')}
                            >
                              {frequencies.map(([id, label]) => (
                                <option key={id} value={id}>
                                  {i18n.t(label)}
                                </option>
                              ))}
                            </select>
                          </span>
                        </label>
                      </div>
                      {frequency === 'custom' && (
                        <label>
                          RRULE
                          <input
                            value={custom}
                            onChange={(e) => setCustom(e.target.value)}
                            required
                            maxLength={200}
                            spellCheck={false}
                          />
                        </label>
                      )}
                      {frequency !== 'none' && (
                        <label>
                          {i18n.t('Next date counts from')}
                          <select value={mode} onChange={(e) => setMode(e.target.value as Plan['mode'])}>
                            <option value="fixed">{i18n.t('The calendar, even when done late')}</option>
                            <option value="completion">{i18n.t('The day it was done')}</option>
                          </select>
                        </label>
                      )}
                      {ruleError && (
                        <p className="err" role="alert">
                          {ruleError}
                        </p>
                      )}
                      {!!dates.length && (
                        <p className="finance-caption" aria-live="polite">
                          {i18n.t('Dates:')} {dates.map(formatDay).join(' · ')}
                        </p>
                      )}
                    </>
                  )}
                  {byHours && (
                    <div className="form-row">
                      <label>
                        {i18n.t('Repeat every (hours)')}
                        <input
                          inputMode="decimal"
                          value={hoursEvery}
                          onChange={(e) => setHoursEvery(e.target.value)}
                          placeholder="200"
                        />
                      </label>
                      <label>
                        {i18n.t('Next at (meter hours)')}
                        <input
                          inputMode="decimal"
                          value={dueHours}
                          onChange={(e) => setDueHours(e.target.value)}
                          placeholder={i18n.t('Counted from now')}
                        />
                      </label>
                    </div>
                  )}
                </>
              ),
            },
            {
              title: 'Reminders',
              check: () => (recipients && !recipients.length ? i18n.t('Choose who gets the reminders') : undefined),
              content: (
                <>
                  {byDate && (
                    <>
                      <Reminders
                        title="Before"
                        unit="days"
                        options={dayOptions.filter((n) => n < 0)}
                        chosen={remindDays}
                        change={setRemindDays}
                      />
                      <Reminders
                        title="When due"
                        unit="days"
                        options={[0]}
                        chosen={remindDays}
                        change={setRemindDays}
                      />
                      <Reminders
                        title="When late"
                        unit="days"
                        options={dayOptions.filter((n) => n > 0)}
                        chosen={remindDays}
                        change={setRemindDays}
                      />
                      <label className="reminder-row">
                        <span>{i18n.t('Time of day')}</span>
                        <input type="time" value={notifyAt} onChange={(e) => setNotifyAt(e.target.value)} required />
                      </label>
                    </>
                  )}
                  {byHours && (
                    <Reminders
                      title="By hours"
                      unit="hours"
                      options={withChosen(hourReminders, remindHours)}
                      chosen={remindHours}
                      change={setRemindHours}
                    />
                  )}
                  <Recipients
                    people={overview.people || []}
                    owners={overview.printers.find((p) => p.id === printerId)?.owners || []}
                    recipients={recipients}
                    change={(next) => {
                      setRecipients(next);
                      setError('');
                    }}
                  />
                </>
              ),
            },
          ]}
        />
      </Modal.Body>
    </Modal>
  );
}
