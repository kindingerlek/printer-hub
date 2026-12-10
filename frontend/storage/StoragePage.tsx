import { useEffect, useState } from 'react';
import { api } from '../api';
import { SettingsTabs } from '../components/SettingsTabs';

interface Storage {
  printFiles: { count: number; bytes: number };
  models: { count: number; bytes: number };
  timelapses: { count: number; bytes: number };
  other: { bytes: number };
  total: number;
  disk: { size: number; free: number } | null;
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
        { name: 'Everything else (settings, job log)', count: null, size: storage.other.bytes },
        { name: 'Total', count: null, size: storage.total },
      ]
    : [];
  return (
    <>
      <h2 className="page-h">Settings</h2>
      <SettingsTabs current="storage" />
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {disk && storage && (
        <div>
          <div className="tiles disk-tiles">
            {[
              ['In use', used],
              ['Free', disk.free],
              ['Disk size', disk.size],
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
            aria-label={`${bytes(used)} in use, ${Math.round((used / disk.size) * 100)}% of ${bytes(disk.size)}. ${bytes(disk.free)} free.`}
          >
            <span
              className="disk-hub"
              style={{ width: `${(storage.total / disk.size) * 100}%` }}
              title={`Printer Hub: ${bytes(storage.total)}`}
            />
            <span
              className="disk-other"
              style={{ width: `${(other / disk.size) * 100}%` }}
              title={`Everything else on this disk: ${bytes(other)}`}
            />
          </div>
          <ul className="disk-legend">
            <li>
              <span className="disk-key disk-hub" />
              Printer Hub <strong>{bytes(storage.total)}</strong>
            </li>
            <li>
              <span className="disk-key disk-other" />
              Everything else on this disk <strong>{bytes(other)}</strong>
            </li>
            <li>
              <span className="disk-key disk-none" />
              Free <strong>{bytes(disk.free)}</strong>
            </li>
          </ul>
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>What</th>
              <th className="num">Items</th>
              <th className="num">Size on disk</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td>{row.href ? <a href={row.href}>{row.name}</a> : row.name}</td>
                <td className="num">{row.count?.toLocaleString()}</td>
                <td className={`num nowrap${row.name === 'Total' ? ' strong' : ''}`}>{bytes(row.size)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="dlg-hint">
        Measured on the disk that holds the hub's data. In Docker, that's the disk behind its volume.
      </p>
    </>
  );
}
