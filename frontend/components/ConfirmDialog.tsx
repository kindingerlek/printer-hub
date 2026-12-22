import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import i18n from '../i18n';
import { Button } from './Button';
import { Modal } from './Modal';

type Question = {
  message: string;
  // What the button that goes ahead says. It's the heading too, unless there's a title.
  action: string;
  title?: string;
  dismiss?: string;
  danger?: boolean;
};
type Pending = Question & { id: number; answer: (ok: boolean) => void };

let show: ((pending: Pending) => void) | null = null,
  lastId = 0;

// Asks in the hub's own dialog, instead of the browser's confirm(). Resolves to false when dismissed.
export function askConfirm(question: Question): Promise<boolean> {
  return new Promise((resolve) => {
    if (show) show({ ...question, id: ++lastId, answer: resolve });
    else resolve(false);
  });
}

export function ConfirmDialogHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const current = useRef<Pending | null>(null),
    opener = useRef<Element | null>(null);
  const finish = (ok: boolean) => {
    const answered = current.current;
    if (!answered) return;
    current.current = null;
    // Closed before going on, so focus can return to the button that asked.
    flushSync(() => setPending(null));
    if (opener.current instanceof HTMLElement) opener.current.focus();
    answered.answer(ok);
  };
  useEffect(() => {
    show = (next) => {
      current.current?.answer(false);
      current.current = next;
      opener.current = document.activeElement;
      setPending(next);
    };
    // Going to another page leaves the question behind.
    const leave = () => finish(false);
    window.addEventListener('hashchange', leave);
    return () => {
      show = null;
      window.removeEventListener('hashchange', leave);
      current.current?.answer(false);
      current.current = null;
    };
  }, []);
  if (!pending) return null;
  return (
    <Modal key={pending.id} titleId="confirm-title" onClose={() => finish(false)}>
      <Modal.Body>
        <h3 id="confirm-title">{pending.title || pending.action}</h3>
        <p className="confirm-text confirm-message">{pending.message}</p>
        <Modal.Actions>
          <Button variant="ghost" onClick={() => finish(false)}>
            {pending.dismiss || i18n.t('Cancel')}
          </Button>
          <Button variant={pending.danger ? 'danger' : 'primary'} onClick={() => finish(true)}>
            {pending.action}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}
