import i18n from '../i18n';
import { useState } from 'react';
import { api, encodeFile } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { RequestItem } from '../types';
import type { LibraryItem } from './types';

// What to send for a request's file: a library file's current version, or an upload.
export async function requestFile(file: File | null, libraryId: string) {
  if (libraryId) {
    const item = window.LibraryBridge.snapshot().library.find((entry) => entry.id === libraryId);
    return { libraryId, ...(item?.version ? { libraryVersion: item.version } : {}) };
  }
  if (!file) throw new Error(i18n.t('Choose a non-empty file'));
  return { fileName: file.name, fileBase64: await encodeFile(file) };
}

export function LibraryPick({ value, change }: { value: string; change: (id: string) => void }) {
  if (typeof window === 'undefined' || !may('library:view')) return null;
  const items = window.LibraryBridge?.snapshot().library || [];
  if (!items.length) return null;
  return (
    <label>
      {i18n.t('Or use a file from the library')}{' '}
      <select value={value} onChange={(event) => change(event.target.value)}>
        <option value="">{i18n.t('None, upload a file')}</option>
        {items.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
            {item.version && item.version > 1 ? ` · v${item.version}` : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LibraryRequestDialog({
  item,
  version,
  close,
}: {
  item: LibraryItem;
  version: number;
  close: () => void;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <Modal full titleId="lib-request-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="lib-request-title">{i18n.t('Request print')}</h3>
        <p className="dlg-hint">
          {i18n.t('{{name}}, version {{number}}. The request keeps this version even if the library file changes.', {
            name: item.name,
            number: version,
          })}
        </p>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setBusy(true);
            setError('');
            try {
              const created = await api<RequestItem>('/api/print-requests', 'POST', {
                title: data.get('title'),
                notes: data.get('notes'),
                libraryId: item.id,
                libraryVersion: version,
              });
              location.hash = `#request/${encodeURIComponent(created.id)}`;
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Title')}{' '}
            <input
              name="title"
              required
              maxLength={120}
              defaultValue={item.name.replace(/\.[^.]+$/, '').slice(0, 120)}
              autoFocus
            />
          </label>
          <label>
            {i18n.t('Notes')} <textarea name="notes" rows={3} maxLength={4000} />
          </label>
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
              {i18n.t('Submit for review')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
