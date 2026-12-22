import i18n from '../i18n';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../components/Button';
import { RowMenu } from './RowMenu';
import { inScope, noFolder, within } from './types';
import type { LibraryItem, LibraryScope } from './types';

const paths = {
  files: 'M4 5h16v14H4zM4 14h16M16 16.5h1',
  people:
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.200M18 14.5c2 .9 3.5 2.900 3.5 5.5',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  folder: 'M3 6h6l2 2.5h10V19H3z',
  warning: 'M12 4 2.500 20h19zM12 10v4.500M12 17.200v.1',
};
export const Icon = ({ name }: { name: keyof typeof paths }) => (
  <svg className="lib-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
);
export const scopeLabels: Record<LibraryScope, string> = {
  mine: 'My files',
  shared: 'Shared with me',
  others: 'Other users’ files',
};

export function LibrarySidebar({
  id,
  open,
  items,
  folders,
  scope,
  folder,
  seesAll,
  canFolder,
  go,
  move,
  create,
  rename,
  remove,
}: {
  id: string;
  open: boolean;
  items: LibraryItem[];
  folders: string[];
  scope: LibraryScope;
  folder: string;
  seesAll: boolean;
  canFolder: boolean;
  go: (scope: LibraryScope, folder: string) => void;
  move: (ids: string[], folder: string) => void;
  create: () => void;
  rename: (folder: string) => void;
  remove: (folder: string) => void;
}) {
  const [closed, setClosed] = useState(new Set<string>());
  const mine = items.filter((item) => inScope(item, 'mine'));
  const entry = (
    to: LibraryScope,
    value: string,
    label: string,
    count: number,
    icon: ReactNode,
    depth = 0,
    parent = false
  ) => {
    const target = to === 'mine' && canFolder,
      isFolder = !!value && value !== noFolder,
      expanded = !closed.has(value);
    return (
      <li key={`${to}/${value}`} className="lib-place" style={{ paddingLeft: Math.max(0, depth - 1) * 16 }}>
        {parent ? (
          <button
            type="button"
            className="lib-twist"
            aria-expanded={expanded}
            aria-label={i18n.t('Subfolders of {{name}}', { name: value })}
            onClick={() =>
              setClosed((previous) => {
                const next = new Set(previous);
                if (!next.delete(value)) next.add(value);
                return next;
              })
            }
          >
            ▸
          </button>
        ) : (
          !!depth && <span className="lib-twist" />
        )}
        <button
          type="button"
          className="lib-folder"
          title={isFolder ? value : label}
          aria-current={scope === to && folder === value ? 'true' : undefined}
          onClick={() => go(to, value)}
          onDragOver={(event) => {
            if (target && event.dataTransfer.types.includes('application/x-lib-item')) {
              event.preventDefault();
              event.currentTarget.classList.add('over');
            }
          }}
          onDragLeave={(event) => event.currentTarget.classList.remove('over')}
          onDrop={(event) => {
            event.currentTarget.classList.remove('over');
            const ids = event.dataTransfer.getData('application/x-lib-item');
            if (!target || !ids) return;
            event.preventDefault();
            move(JSON.parse(ids), isFolder ? value : '');
          }}
        >
          {icon}
          <span className="lib-folder-name">{label}</span>
          <span className="count">{count || ''}</span>
        </button>
        {canFolder && isFolder && (
          <RowMenu
            label={i18n.t('Actions for folder {{name}}', { name: value })}
            actions={[
              { label: i18n.t('Rename folder…'), run: () => rename(value) },
              { label: i18n.t('Remove folder…'), run: () => remove(value), danger: true },
            ]}
          />
        )}
      </li>
    );
  };
  const visible = folders.filter((value) =>
    value.split('/').every((_, index, parts) => !index || !closed.has(parts.slice(0, index).join('/')))
  );
  return (
    <nav id={id} className={`lib-folders${open ? ' open' : ''}`} aria-label={i18n.t('Library')}>
      <ul>
        {entry('mine', '', i18n.t('My files'), mine.length, <Icon name="files" />)}
        {visible.map((value) => {
          const parts = value.split('/');
          return entry(
            'mine',
            value,
            parts[parts.length - 1],
            mine.filter((item) => within(item, value)).length,
            <Icon name="folder" />,
            parts.length,
            folders.some((other) => other.startsWith(`${value}/`))
          );
        })}
        {!!folders.length &&
          entry(
            'mine',
            noFolder,
            i18n.t('No folder'),
            mine.filter((item) => !item.folder).length,
            <Icon name="folder" />,
            1
          )}
      </ul>
      {canFolder && (
        <Button id="lib-new-folder" size="small" variant="ghost" onClick={create}>
          + {i18n.t('New folder')}
        </Button>
      )}
      <ul className="lib-scopes">
        {entry(
          'shared',
          '',
          i18n.t('Shared with me'),
          items.filter((item) => inScope(item, 'shared')).length,
          <Icon name="people" />
        )}
        {seesAll &&
          entry(
            'others',
            '',
            i18n.t('Other users’ files'),
            items.filter((item) => inScope(item, 'others')).length,
            <Icon name="globe" />
          )}
      </ul>
    </nav>
  );
}
