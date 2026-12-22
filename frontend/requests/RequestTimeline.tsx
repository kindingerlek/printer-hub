import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import type { RequestItem } from '../types';

export interface TimelineEvent {
  kind: string;
  at: number;
  version: number;
  actor: string | null;
  note?: string;
  file?: string;
  cause?: string;
  from?: number | null;
  to?: number | null;
}
const titles: Record<string, string> = {
  submitted: 'Request submitted',
  revised: 'New version submitted',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Request cancelled',
  entered: 'Entered the queue',
  left: 'Left the queue',
  moved: 'Moved in the queue',
  'dispatch-reserved': 'Print start requested',
  'dispatch-started': 'Printer accepted the start',
  'dispatch-uncertain': 'Start not confirmed',
  'dispatch-failed': 'Start failed',
  'dispatch-released': 'Start discarded',
  'print-started': 'Print started',
  'print-completed': 'Print completed',
  'print-failed': 'Print failed',
  'print-cancelled': 'Print cancelled',
};
const causes: Record<string, string> = {
  replaced: 'A new version replaced it',
  withdrawn: 'Removed from the queue',
  cancelled: 'Request cancelled',
  printing: 'Sent to print',
};

export function TimelineList({ events }: { events: TimelineEvent[] }) {
  // Steps without a title are details of the one before them.
  const shown = events.filter((event) => titles[event.kind]);
  return (
    <ol className="request-timeline">
      {shown.map((event, index) => (
        <li key={index}>
          <strong>{i18n.t(titles[event.kind])}</strong>
          <small>
            {[
              new Date(event.at).toLocaleString(),
              `${i18n.t('Version')} ${event.version}`,
              event.actor,
              event.file,
              event.kind === 'moved' && i18n.t('Position {{from}} to {{to}}', { from: event.from, to: event.to }),
              event.kind === 'left' && event.cause && causes[event.cause] && i18n.t(causes[event.cause]),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
          {event.note && <p>{event.note}</p>}
        </li>
      ))}
    </ol>
  );
}

// Everything that happened to a request, read when it's opened.
export function RequestTimeline({ item }: { item: RequestItem }) {
  const [open, setOpen] = useState(false),
    [events, setEvents] = useState<TimelineEvent[] | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    setError('');
    api<TimelineEvent[]>(`/api/print-requests/${encodeURIComponent(item.id)}/timeline`)
      .then((list) => active && setEvents(list))
      .catch((err: Error) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [open, item]);
  return (
    <details className="request-history" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{i18n.t('Timeline')}</summary>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {!events && !error && <p>{i18n.t('Loading…')}</p>}
      {events && <TimelineList events={events} />}
    </details>
  );
}
