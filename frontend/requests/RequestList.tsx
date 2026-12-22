import { useEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { RequestCard, stage, stageLabels, type StageId } from '../components/RequestCard';
import { Pagination } from '../finance/StatementEntries';
import { pageSize } from '../finance/types';
import type { RequestItem, User } from '../types';

type Filter = StageId | 'all';
const stageIds = Object.keys(stageLabels) as StageId[];
// Kept while the app is open, so coming back from a request finds the same place.
type Place = { filter: Filter; offset: number };
const places = new Map<string, Place>();

export function RequestList({
  id = 'request-list',
  items,
  user,
  refresh,
  notify,
  repeated,
}: {
  id?: 'request-list' | 'my-request-list';
  items: RequestItem[];
  user: User;
  refresh: () => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  repeated?: (created: RequestItem) => void;
}) {
  const [{ filter, offset }, setPlace] = useState<Place>(() => places.get(id) || { filter: 'all', offset: 0 });
  const top = useRef<HTMLDivElement>(null);
  function go(next: Place) {
    places.set(id, next);
    setPlace(next);
  }
  const counts = new Map<Filter, number>([['all', items.length]]);
  for (const item of items) counts.set(stage(item), (counts.get(stage(item)) || 0) + 1);
  const found = filter === 'all' ? items : items.filter((item) => stage(item) === filter);
  // Reviewing the last request of a page leaves it empty: show the one before.
  const start = Math.min(offset, Math.max(0, Math.ceil(found.length / pageSize) - 1) * pageSize);
  useEffect(() => {
    if (items.length && start !== offset) go({ filter, offset: start });
  }, [items.length, filter, offset, start]);
  if (!items.length) return <p>{i18n.t('No requests yet.')}</p>;
  return (
    <>
      <div className="request-filters" role="group" aria-label={i18n.t('Filter by status')} ref={top}>
        {(['all', ...stageIds] as Filter[])
          .filter((name) => name === 'all' || name === filter || counts.has(name))
          .map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={name === filter}
              onClick={() => go({ filter: name, offset: 0 })}
            >
              {i18n.t(name === 'all' ? 'All requests' : stageLabels[name])} <span>{counts.get(name) || 0}</span>
            </button>
          ))}
      </div>
      <div id={id}>
        {!found.length && <p>{i18n.t('No requests with this status.')}</p>}
        {found.slice(start, start + pageSize).map((item) => (
          <RequestCard key={item.id} item={item} user={user} refresh={refresh} notify={notify} repeated={repeated} />
        ))}
      </div>
      {found.length > pageSize && (
        <Pagination
          label={i18n.t('Request pages')}
          offset={start}
          hasNext={start + pageSize < found.length}
          onChange={(next) => {
            go({ filter, offset: next });
            top.current?.scrollIntoView({ block: 'start' });
          }}
        />
      )}
    </>
  );
}
