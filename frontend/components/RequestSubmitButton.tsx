import i18n from '../i18n';
import { Button } from './Button';

export function RequestSubmitButton({ busy, children }: { busy: boolean; children: string }) {
  return (
    <Button type="submit" variant="primary" className="request-submit" disabled={busy}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
      </svg>
      <span>{busy ? i18n.t('Submitting…') : children}</span>
    </Button>
  );
}
