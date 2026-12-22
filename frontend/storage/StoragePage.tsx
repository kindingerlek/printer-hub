import { Person } from '../components/Avatar';
import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { SpaceLine, spaceText } from '../library/Space';
import type { Space } from '../library/Space';

interface Storage {
  printFiles: { count: number; bytes: number };
  models: { count: number; bytes: number };
  timelapses: { count: number; bytes: number };
  maintenance?: { count: number; bytes: number };
  other: { bytes: number };
  total: number;
  disk: { size: number; free: number } | null;
  // The signed-in user's own.
  library?: Space;
  users?: ({ id: string; username: string | null; count: number; bytes: number } & Space)[];
}
const bytes = (n: number) =>
  n >= 1073741824
    ? `${(n / 1073741824).toFixed(1)} GB`
    : n >= 1048576
      ? `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`
      : `${Math.max(1, Math.round(n / 1024))} KB`;

export function StoragePage() {
  const [storage, setStorage] = useState<Storage | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Storage>('/api/storage')
      .then((s) => {
        if (active) setStorage(s);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const disk = storage?.disk,
    used = disk ? Math.max(0, disk.size - disk.free) : 0,
    other = storage ? Math.max(0, used - storage.total) : 0;
  const rows = storage
    ? [
        { name: 'Print files', href: '#library', count: storage.printFiles.count, size: storage.printFiles.bytes },
        { name: 'Models', href: '#library', count: storage.models.count, size: storage.models.bytes },
        { name: 'Timelapses', href: '#timelapses', count: storage.timelapses.count, size: storage.timelapses.bytes },
        {
          name: 'Maintenance attachments',
          href: '#maintenance',
          count: storage.maintenance?.count ?? 0,
          size: storage.maintenance?.bytes ?? 0,
        },
        { name: 'Everything else (settings, job log)', count: null, size: storage.other.bytes },
        { name: 'Total', count: null, size: storage.total },
      ]
    : [];
  return (
    <>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {disk && storage && (
        <div>
          <div className="tiles tiles-strip disk-tiles">
            {[
              [i18n.t('In use'), used],
              [i18n.t('Free'), disk.free],
              [i18n.t('Disk size'), disk.size],
            ].map(([label, value]) => (
              <div className="tile" key={label}>
                <span className="k">{label}</span>
                <span className="tile-v">{bytes(value as number)}</span>
              </div>
            ))}
          </div>
          <div
            className="disk-meter"
            role="img"
            aria-label={i18n.t('{{used}} in use, {{percent}}% of {{size}}. {{free}} free.', {
              used: bytes(used),
              percent: Math.round((used / disk.size) * 100),
              size: bytes(disk.size),
              free: bytes(disk.free),
            })}
          >
            <span
              className="disk-hub"
              style={{ width: `${(storage.total / disk.size) * 100}%` }}
              title={`Printer Hub: ${bytes(storage.total)}`}
            />
            <span
              className="disk-other"
              style={{ width: `${(other / disk.size) * 100}%` }}
              title={i18n.t('Everything else on this disk: {{size}}', { size: bytes(other) })}
            />
          </div>
          <ul className="disk-legend">
            <li>
              <span className="disk-key disk-hub" />
              Printer Hub <strong>{bytes(storage.total)}</strong>
            </li>
            <li>
              <span className="disk-key disk-other" />
              {i18n.t('Everything else on this disk')} <strong>{bytes(other)}</strong>
            </li>
            <li>
              <span className="disk-key disk-none" />
              {i18n.t('Free')} <strong>{bytes(disk.free)}</strong>
            </li>
          </ul>
        </div>
      )}
      <div className="table-wrap">
        <table className="table storage-table">
          <thead>
            <tr>
              <th>{i18n.t('What')}</th>
              <th className="num">{i18n.t('Items')}</th>
              <th className="num">{i18n.t('Size on disk')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td>{row.href ? <a href={row.href}>{i18n.t(row.name)}</a> : i18n.t(row.name)}</td>
                <td className="num">{row.count?.toLocaleString()}</td>
                <td className={`num nowrap${row.name === 'Total' ? ' strong' : ''}`}>{bytes(row.size)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {storage?.library && <SpaceLine space={storage.library} />}
      {!!storage?.users?.length && (
        <div className="table-wrap">
          <table className="table storage-table">
            <thead>
              <tr>
                <th>{i18n.t('Library by user')}</th>
                <th className="num">{i18n.t('Items')}</th>
                <th className="num">{i18n.t('Size on disk')}</th>
                <th>{i18n.t('Library limit')}</th>
              </tr>
            </thead>
            <tbody>
              {storage.users.map((user) => (
                <tr key={user.id}>
                  <td>{user.username ? <Person name={user.username} id={user.id} /> : i18n.t('No owner')}</td>
                  <td className="num">{user.count.toLocaleString()}</td>
                  <td className="num nowrap">{bytes(user.bytes)}</td>
                  <td>{user.quota === null ? '—' : spaceText(user)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="dlg-hint">
        {i18n.t("Measured on the disk that holds the hub's data. In Docker, that's the disk behind its volume.")}
      </p>
    </>
  );
}
