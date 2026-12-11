import i18n from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { LibraryItem } from '../library/types';
function PreviewDialog({ item, close }: { item: LibraryItem; close: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [message, setMessage] = useState('Loading…'),
    [dimensions, setDimensions] = useState('');
  useEffect(() => {
    if (!canvas.current) return;
    setMessage('Loading…');
    setDimensions('');
    return window.Preview?.mount(item, canvas.current, {
      ready: (value) => {
        setMessage('');
        setDimensions(value);
      },
      error: setMessage,
      fallback: () => {
        close();
        window.dispatchEvent(new CustomEvent('hub:picture', { detail: { id: item.id, name: item.name } }));
      },
    });
  }, [item]);
  return (
    <Modal titleId="preview-title" onClose={close} className="preview-dialog">
      <Modal.Body>
        <div>
          <h3 id="preview-title">{item.name}</h3>
          <div className="pv-stage">
            <canvas ref={canvas} className="pv-canvas" />
            {message && <p className="pv-msg dlg-hint">{message}</p>}
          </div>
          <p className="dlg-hint pv-dims">{dimensions}</p>
        </div>
        <Modal.Actions>
          <Button variant="ghost" onClick={close}>
            {i18n.t('Close')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}
export function PreviewDialogHost() {
  const [item, setItem] = useState<LibraryItem | null>(null);
  useEffect(() => {
    const open = (event: Event) => setItem((event as CustomEvent<LibraryItem>).detail);
    window.addEventListener('hub:preview', open);
    return () => window.removeEventListener('hub:preview', open);
  }, []);
  return item && <PreviewDialog item={item} close={() => setItem(null)} />;
}
