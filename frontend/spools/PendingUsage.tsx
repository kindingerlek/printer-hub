import { useState } from 'react';
import { Avatar, Person } from '../components/Avatar';
import { Button } from '../components/Button';
import { Picture, RequestPicture } from '../components/RequestCard';
import { SearchPicker, type PickerOption } from '../components/SearchPicker';
import i18n from '../i18n';
import type { User } from '../types';
import { FilamentColor } from './FilamentInventory';
import { filamentName, type InventorySpool } from './SpoolDialog';
import type { Report } from './SpoolsPage';

type Pending = Report['pending'][number];
// Only what went wrong is worth a tag.
const outcomes: Record<string, string> = { failed: 'Failed', cancelled: 'Cancelled' };
const when = (at: number) => new Date(at).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' });

function assignmentOptions(requests: Report['requests'], users: User[]): PickerOption[] {
  return [
    ...users.map((u) => ({
      id: 'user:' + u.id,
      group: i18n.t('Partners'),
      text: u.username,
      content: (
        <>
          <Avatar id={u.id} name={u.username} />
          <span>{u.username}</span>
        </>
      ),
    })),
    ...requests.map((r) => ({
      id: 'request:' + r.id,
      group: i18n.t('Was it for a request?'),
      text: [r.title, r.ownerName, r.fileName].join(' '),
      content: (
        <>
          <RequestPicture item={r} />
          <span className="picker-text">
            <strong>{r.title}</strong>
            <small>
              {r.ownerName} · v{r.version} · {when(r.created)}
            </small>
            <small>{r.fileName}</small>
          </span>
        </>
      ),
    })),
  ];
}

// A print whose filament left a shared spool, until someone confirms who it was for.
export function PendingUsage({
  usage,
  spool,
  requests,
  users,
  busy,
  confirm,
}: {
  usage: Pending;
  spool?: InventorySpool;
  requests: Report['requests'];
  users: User[];
  busy: boolean;
  confirm: (assignment: { request?: string; version?: number; consumer?: string }) => void;
}) {
  const [choice, setChoice] = useState<string>();
  const { print } = usage;
  const matching = requests.filter((r) => usage.matches?.includes(r.id));
  const options = usage.consumer ? [] : assignmentOptions(matching, users);
  const chosen = options.find((option) => option.id === choice);
  const request = matching.find((r) => 'request:' + r.id === choice);
  const what = print?.request?.title || print?.item || i18n.t('Print removed from the log');
  return (
    <form
      className="pending-usage"
      onSubmit={(event) => {
        event.preventDefault();
        if (usage.consumer) confirm({});
        else if (request) confirm({ request: request.id, version: request.version });
        else if (chosen) confirm({ consumer: chosen.id.slice('user:'.length) });
      }}
    >
      <strong className="pending-grams">{usage.grams.toLocaleString(i18n.language)} g</strong>
      <div className="pending-main">
        <div className="pending-spool">
          {spool && <FilamentColor filament={spool.filament} />}
          <span>
            {spool && <strong>{filamentName(spool.filament)}</strong>}
            {spool && ' · '}
            {i18n.t('Spool number', { id: usage.spool })}
          </span>
        </div>
        {usage.consumer ? (
          <Person name={usage.consumerName} id={usage.consumer} />
        ) : (
          <div className="pending-who">
            <SearchPicker
              label={i18n.t('Assign usage')}
              placeholder={i18n.t(matching.length ? 'Search partners or requests' : 'Search partners')}
              none={i18n.t('Nothing found')}
              className="assignment-picker"
              menuClass="assignment-menu"
              options={options}
              value={choice}
              pick={setChoice}
            >
              {chosen ? chosen.content : <span>{i18n.t('Who was it for?')}</span>}
            </SearchPicker>
            {!chosen && <small>{i18n.t('Printed without a linked request. Choose who used the filament.')}</small>}
          </div>
        )}
        <div className="pending-print">
          {print?.request ? (
            <RequestPicture item={print.request} />
          ) : (
            <Picture
              src={
                print?.library
                  ? `/api/library/${encodeURIComponent(print.library.id)}/versions/${print.library.version}/thumb`
                  : undefined
              }
            />
          )}
          <div>
            <span title={print?.file}>{what}</span>
            {print && outcomes[print.outcome] && (
              <span className="outcome" data-o={print.outcome}>
                {i18n.t(outcomes[print.outcome])}
              </span>
            )}
            {print && (
              <>
                <small className="pending-when">
                  <span>
                    {i18n.t('Start')}: {when(print.startedAt)}
                  </span>
                  {print.endedAt && (
                    <span>
                      {i18n.t('End')}: {when(print.endedAt)}
                    </span>
                  )}
                </small>
                <small>{print.printer}</small>
              </>
            )}
          </div>
        </div>
      </div>
      <Button type="submit" variant="primary" disabled={busy || (!usage.consumer && !chosen)}>
        {i18n.t('Confirm usage')}
      </Button>
    </form>
  );
}
