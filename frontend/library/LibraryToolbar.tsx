import i18n from '../i18n';
import { Button } from '../components/Button';
import { Popover } from './RowMenu';
import type { LibraryKind, LibrarySort } from './types';

export function LibraryToolbar({
  query,
  setQuery,
  kind,
  setKind,
  tagNames,
  tags,
  toggleTag,
  sort,
  setSort,
}: {
  query: string;
  setQuery: (value: string) => void;
  kind: LibraryKind;
  setKind: (value: LibraryKind) => void;
  tagNames: string[];
  tags: Set<string>;
  toggleTag: (tag: string) => void;
  sort: LibrarySort;
  setSort: (value: LibrarySort) => void;
}) {
  const active = tagNames.filter((tag) => tags.has(tag.toLowerCase()));
  return (
    <div className="lib-filters">
      <div className="lib-toolbar">
        <input
          type="search"
          aria-label={i18n.t('Search')}
          placeholder={i18n.t('Search files, tags and folders')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          aria-label={i18n.t('Type')}
          value={kind}
          onChange={(event) => setKind(event.target.value as LibraryKind)}
        >
          <option value="all">{i18n.t('All types')}</option>
          <option value="model">{i18n.t('Models')}</option>
          <option value="print">{i18n.t('Print files')}</option>
        </select>
        {!!tagNames.length && (
          <Popover
            className="btn"
            label={i18n.t('Filter by tag')}
            content={`${i18n.t('Tags')}${active.length ? ` (${active.length})` : ''} ▾`}
          >
            {() =>
              tagNames.map((tag) => (
                <label key={tag.toLowerCase()} className="check">
                  <input type="checkbox" checked={tags.has(tag.toLowerCase())} onChange={() => toggleTag(tag)} />
                  {tag}
                </label>
              ))
            }
          </Popover>
        )}
        <span className="lib-sort">
          <select
            aria-label={i18n.t('Sort by')}
            value={sort.by}
            onChange={(event) => {
              const by = event.target.value as LibrarySort['by'];
              setSort({ by, desc: by !== 'name' });
            }}
          >
            <option value="date">{i18n.t('Date')}</option>
            <option value="name">{i18n.t('Name')}</option>
            <option value="size">{i18n.t('Size')}</option>
            <option value="time">{i18n.t('Print time')}</option>
          </select>
          <Button
            className="icon"
            title={i18n.t(sort.desc ? 'Descending' : 'Ascending')}
            aria-label={i18n.t(sort.desc ? 'Descending, reverse the order' : 'Ascending, reverse the order')}
            onClick={() => setSort({ ...sort, desc: !sort.desc })}
          >
            {sort.desc ? '↓' : '↑'}
          </Button>
        </span>
      </div>
      {!!active.length && (
        <div className="lib-active-tags">
          {active.map((tag) => (
            <button
              key={tag.toLowerCase()}
              type="button"
              className="lib-tag on"
              title={i18n.t('Stop filtering by {{tag}}', { tag })}
              aria-label={i18n.t('Stop filtering by {{tag}}', { tag })}
              onClick={() => toggleTag(tag)}
            >
              {tag} ✕
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
