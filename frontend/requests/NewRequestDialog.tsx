import i18n from '../i18n';
import { useState } from 'react';
import { api } from '../api';
import { LibraryPick, requestFile } from '../library/RequestFromLibrary';
import { Button } from '../components/Button';
import { FileDrop } from '../components/FileDrop';
import { Modal } from '../components/Modal';
import { RequestSubmitButton } from '../components/RequestSubmitButton';
import type { RequestItem } from '../types';

export function NewRequestDialog({
  close,
  created,
  page = false,
}: {
  close: () => void;
  created: (item: RequestItem) => void;
  page?: boolean;
}) {
  const [title, setTitle] = useState(''),
    [notes, setNotes] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [libraryId, setLibraryId] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [resetKey, setResetKey] = useState(0);
  const form = (
    <>
      <h2 className="page-h">{i18n.t('New request')}</h2>
      <div className="form request-create-content">
        <form
          className="form request-create-form"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError('');
            try {
              const item = await api<RequestItem>('/api/print-requests', 'POST', {
                title,
                notes,
                ...(await requestFile(file, libraryId)),
              });
              setTitle('');
              setNotes('');
              setFile(null);
              setLibraryId('');
              setResetKey((value) => value + 1);
              created(item);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Title')}{' '}
            <input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label>
            {i18n.t('Notes')}{' '}
            <textarea rows={3} maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </label>
          {!libraryId && (
            <FileDrop resetKey={resetKey} onChange={setFile} hint={i18n.t('Choose one file')} touchHint="" />
          )}
          <LibraryPick
            value={libraryId}
            change={(id) => {
              setLibraryId(id);
              setFile(null);
            }}
          />
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <div className="dlg-actions">
            <RequestSubmitButton busy={busy}>{i18n.t('Submit for review')}</RequestSubmitButton>
          </div>
        </form>
      </div>
    </>
  );
  if (page) return form;
  return (
    <Modal full titleId="new-request-title" onClose={close} busy={busy} className="wide request-create-dialog">
      <Modal.Body className="form request-create-content">
        <Modal.Header className="request-create-header">
          <h3 id="new-request-title">{i18n.t('New request')}</h3>
        </Modal.Header>
        <form
          className="form request-create-form"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError('');
            try {
              const item = await api<RequestItem>('/api/print-requests', 'POST', {
                title,
                notes,
                ...(await requestFile(file, libraryId)),
              });
              close();
              created(item);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Title')}{' '}
            <input
              required
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              autoFocus
            />
          </label>
          <label>
            {i18n.t('Notes')}{' '}
            <textarea rows={3} maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </label>
          {!libraryId && (
            <FileDrop resetKey={resetKey} onChange={setFile} hint={i18n.t('Choose one file')} touchHint="" />
          )}
          <LibraryPick
            value={libraryId}
            change={(id) => {
              setLibraryId(id);
              setFile(null);
            }}
          />
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <RequestSubmitButton busy={busy}>{i18n.t('Submit for review')}</RequestSubmitButton>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
