import i18n from '../i18n';
import { can } from '../permissions';
import type { QueueItem, User } from '../types';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';

// The server decides again; this only hides a button that would be refused.
const canWithdraw = (user: User | null, item: QueueItem) =>
  !!user && !!item.id && (can(user, 'queue:withdraw') || (item.ownerId === user.id && can(user, 'print:submit')));

export function WithdrawButton({
  item,
  user,
  disabled,
  withdraw,
}: {
  item: QueueItem;
  user: User | null;
  disabled: boolean;
  withdraw: (item: QueueItem) => void;
}) {
  if (!canWithdraw(user, item)) return null;
  const name = item.title || i18n.t('request');
  return (
    <Button
      size="small"
      disabled={disabled}
      aria-label={i18n.t('Remove from queue: {{name}}', { name })}
      onClick={async () => {
        if (
          await askConfirm({
            message: i18n.t('Remove “{{name}}” from the queue? It stays approved and can be added again, at the end.', {
              name,
            }),
            action: i18n.t('Remove from queue'),
            danger: true,
          })
        )
          withdraw(item);
      }}
    >
      {i18n.t('Remove from queue')}
    </Button>
  );
}
