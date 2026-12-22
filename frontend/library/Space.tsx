import i18n from '../i18n';
import { bytes } from './types';

// `quota` is null without a limit. Older versions count, preview pictures don't.
export type Space = { used: number; quota: number | null };
const size = (value: number) => (value ? bytes(value) : '0 KB');

export function spaceText({ used, quota }: Space) {
  if (quota === null) return i18n.t('{{used}} used, no limit', { used: size(used) });
  return used > quota
    ? i18n.t('{{used}} of {{quota}} used, {{over}} over the limit', {
        used: size(used),
        quota: size(quota),
        over: size(used - quota),
      })
    : i18n.t('{{used}} of {{quota}} used, {{available}} available', {
        used: size(used),
        quota: size(quota),
        available: size(quota - used),
      });
}

export function SpaceLine({ space }: { space: Space }) {
  const { used, quota } = space;
  return (
    <div className="lib-space">
      <p className="storage-line">
        {i18n.t('Your library, with older versions:')} {spaceText(space)}
      </p>
      {quota !== null && (
        <div className="disk-meter" aria-hidden="true">
          <span
            className={`disk-hub${used >= quota ? ' full' : ''}`}
            style={{ width: `${Math.min(100, (used / quota) * 100)}%` }}
          />
        </div>
      )}
      {quota !== null && used >= quota && (
        <p className="dlg-hint warn">
          {i18n.t('Your library is full. Nothing is deleted, but new files and versions are refused.')}
        </p>
      )}
    </div>
  );
}
