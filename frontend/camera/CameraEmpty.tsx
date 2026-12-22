import { useState } from 'react';
import i18n from '../i18n';
import { Button } from '../components/Button';

// Shown while there is no picture (styles.css hides it when there is one).
export function CameraEmpty({ onReload }: { onReload: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const reload = async () => {
    setBusy(true);
    try {
      await onReload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cam-empty">
      <span>{i18n.t('No camera')}</span>
      <Button size="small" disabled={busy} onClick={() => void reload()}>
        {busy ? i18n.t('Connecting…') : i18n.t('Reload camera')}
      </Button>
    </div>
  );
}
