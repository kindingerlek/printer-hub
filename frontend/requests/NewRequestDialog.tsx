import i18n from '../i18n';
import { useState } from 'react';
import { api, encodeFile } from '../api';
import { Button } from '../components/Button';
import { FileDrop } from '../components/FileDrop';
import { Modal } from '../components/Modal';
import { RequestSubmitButton } from '../components/RequestSubmitButton';

export function NewRequestDialog({ close, created }: { close: () => void; created: () => void }) {
  const [title, setTitle] = useState(''),
    [notes, setNotes] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <Modal titleId="new-request-title" onClose={close} busy={busy} className="wide request-create-dialog">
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
              if (!file) throw new Error(i18n.t('Choose a file up to 20 MiB'));
              await api('/api/print-requests', 'POST', {
                title,
                notes,
                fileName: file.name,
                fileBase64: await encodeFile(file),
              });
              close();
              created();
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
          <FileDrop onChange={setFile} hint={i18n.t('One file, up to 20 MiB')} />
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
