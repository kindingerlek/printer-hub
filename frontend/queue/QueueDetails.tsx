import i18n from '../i18n';
import type { QueueItem } from '../types';

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <span className="queue-detail">
      <span className={value ? 'request-meta-label' : undefined}>{i18n.t(label)}: </span>
      {value || i18n.t('Not available')}
    </span>
  );
}

// What the print takes, for everyone; the file, notes and approval only with access to the request.
export function QueueDetails({ item }: { item: QueueItem }) {
  const { request, grams } = item;
  return (
    <span className="queue-details">
      {request && <span>{request.fileName}</span>}
      {request?.notes && <span>{request.notes}</span>}
      {request?.decidedAt && (
        <span>
          {i18n.t('Approved on')}: {new Date(request.decidedAt).toLocaleString()}
        </span>
      )}
      <span className="queue-print">
        <Detail label="Estimated time" value={item.estimate} />
        <Detail label="Material" value={item.material} />
        <Detail label="Estimated filament" value={grams == null ? null : `${Number(grams.toFixed(2))} g`} />
        {item.filament && <Detail label="Filament" value={item.filament} />}
      </span>
    </span>
  );
}
