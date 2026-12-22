import { useState } from 'react';
import i18n from '../i18n';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';

// Confirms an action, with a reason when one is needed.
export function ReasonDialog({
  title,
  hint,
  confirm,
  reason = true,
  close,
  submit,
}: {
  title: string;
  hint: string;
  confirm: string;
  reason?: boolean;
  close: () => void;
  submit: (reason: string) => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal titleId="reason-title" onClose={close} busy={busy}>
      <Modal.Body>
        <h3 id="reason-title">{title}</h3>
        <p className="dlg-hint">{hint}</p>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            const text = String(new FormData(e.currentTarget).get('reason') || '');
            setBusy(true);
            setError('');
            try {
              await submit(text);
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          {reason && (
            <label>
              {i18n.t('Reason')}
              <input name="reason" required maxLength={300} autoFocus />
            </label>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            <Button onClick={close} disabled={busy}>
              {i18n.t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {confirm}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
