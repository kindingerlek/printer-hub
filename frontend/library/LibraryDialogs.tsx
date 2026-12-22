import i18n from '../i18n';
import { useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { folderWarning, moveWarning, noInfo } from './folders';
import type { LibraryInfo } from './folders';
import { noFolder } from './types';
import type { LibraryItem } from './types';

// As the server reads it: "Magnets / Oval" is "Magnets/Oval".
const tidy = (folder: string) =>
  folder
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean)
    .join('/');

export function EditDialog({
  item,
  items,
  folders,
  info = noInfo,
  close,
}: {
  item: LibraryItem;
  items: LibraryItem[];
  folders: string[];
  info?: LibraryInfo;
  close: () => void;
}) {
  const mine = !item.access || item.access === 'owner';
  const ext = /\.[^.]+$/.exec(item.name)?.[0] || '';
  const [tags, setTags] = useState((item.tags || []).join(', ')),
    [folder, setFolder] = useState(item.folder || ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const warning = mine ? moveWarning(info, [item], items, tidy(folder)) : '';
  const selected = new Set(tags.split(',').map((tag) => tag.trim().toLowerCase()));
  const suggestions = [
    ...new Map(items.flatMap((entry) => (entry.tags || []).map((tag) => [tag.toLowerCase(), tag] as const))).values(),
  ]
    .filter((tag) => !selected.has(tag.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  return (
    <Modal full titleId="lib-edit-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="lib-edit-title">{i18n.t('Edit file')}</h3>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setBusy(true);
            setError('');
            try {
              await api(`/api/library/${encodeURIComponent(item.id)}`, 'PATCH', {
                name: `${data.get('name')}${ext}`,
                ...(mine ? { folder } : {}),
                tags: tags.split(','),
              });
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Name')}{' '}
            <span className="lib-name-field">
              <input
                name="name"
                required
                maxLength={190}
                defaultValue={ext ? item.name.slice(0, -ext.length) : item.name}
                autoFocus
              />
              <span className="lib-ext">{ext}</span>
            </span>
          </label>
          {!!item.sentTo?.length && (
            <p className="dlg-hint">
              {i18n.t('Copies already on a printer keep the old name there. The next Send or Print uploads this name.')}
            </p>
          )}
          {mine && (
            <>
              <label>
                {i18n.t('Folder')}{' '}
                <input
                  name="folder"
                  list="lib-folder-options"
                  placeholder={i18n.t('No folder')}
                  value={folder}
                  onChange={(event) => setFolder(event.target.value)}
                />
                <datalist id="lib-folder-options">
                  {folders.map((folder) => (
                    <option key={folder} value={folder} />
                  ))}
                </datalist>
              </label>
              <p className="dlg-hint">
                {i18n.t('Pick one or type a new name. Use / for a subfolder, like Magnets/Oval.')}
              </p>
              {warning && (
                <p className="dlg-hint warn" role="status">
                  {warning}
                </p>
              )}
            </>
          )}
          <label>
            {i18n.t('Tags')}{' '}
            <input
              name="tags"
              placeholder={i18n.t('gifts, magnets, PETG')}
              value={tags}
              onChange={(event) => setTags(event.target.value)}
            />
          </label>
          <p className="dlg-hint">{i18n.t('Separate tags with commas.')}</p>
          <div className="lib-tag-suggest">
            {suggestions.map((tag) => (
              <button
                key={tag}
                type="button"
                className="lib-tag"
                onClick={() => setTags([tags.trim().replace(/,$/, ''), tag].filter(Boolean).join(', '))}
              >
                + {tag}
              </button>
            ))}
          </div>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Save')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
export function FolderDialog({
  existing,
  folder,
  folders = [],
  items = [],
  info = noInfo,
  close,
  saved,
}: {
  existing: string | null;
  folder: string;
  folders?: string[];
  items?: LibraryItem[];
  info?: LibraryInfo;
  close: () => void;
  saved: (folder: string) => void;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const parent = existing ? existing.split('/').slice(0, -1).join('/') : folder === noFolder ? '' : folder;
  const [name, setName] = useState(existing?.split('/').pop() || '');
  const warning =
    existing && name.trim() ? folderWarning(info, folders, items, existing, tidy([parent, name].join('/'))) : '';
  return (
    <Modal titleId="lib-folder-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="lib-folder-title">{existing ? i18n.t('Rename folder') : i18n.t('New folder')}</h3>
        <p className="dlg-hint">
          {parent ? i18n.t('Inside {{name}}.', { name: parent }) : i18n.t('At the top level.')}
        </p>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const path = [parent, name].filter(Boolean).join('/');
            setBusy(true);
            setError('');
            try {
              const result = await api<{ folder: string }>(
                '/api/library/folders',
                existing ? 'PATCH' : 'POST',
                existing ? { from: existing, to: path } : { folder: path }
              );
              saved(result.folder);
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Folder name')}{' '}
            <input
              name="folder"
              required
              maxLength={300}
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {warning && (
            <p className="dlg-hint warn" role="status">
              {warning}
            </p>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Save')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
