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
  from,
}: {
  close: () => void;
  created: (item: RequestItem) => void;
  from?: RequestItem; // printed before: starts with its details and file
}) {
  const [title, setTitle] = useState(from?.title ?? ''),
    [notes, setNotes] = useState(from?.notes ?? ''),
    [sameFile, setSameFile] = useState(!!from),
    [file, setFile] = useState<File | null>(null),
    [libraryId, setLibraryId] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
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
                ...(from && sameFile
                  ? { requestId: from.id, requestVersion: from.version }
                  : await requestFile(file, libraryId)),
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
          {from && sameFile ? (
            <div className="request-same-file">
              <span>
                <span className="request-detail-label">{i18n.t('Same file as before')}</span>
                <span className="request-model-name">{from.fileName}</span>
              </span>
              <Button variant="ghost" disabled={busy} onClick={() => setSameFile(false)}>
                {i18n.t('Use another file')}
              </Button>
            </div>
          ) : (
            <>
              {!libraryId && <FileDrop onChange={setFile} hint={i18n.t('Choose one file')} touchHint="" />}
              <LibraryPick
                value={libraryId}
                change={(id) => {
                  setLibraryId(id);
                  setFile(null);
                }}
              />
            </>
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
            <RequestSubmitButton busy={busy}>{i18n.t('Submit for review')}</RequestSubmitButton>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
