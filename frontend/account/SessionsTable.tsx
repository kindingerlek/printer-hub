import i18n from '../i18n';
import { Button } from '../components/Button';

export interface Session {
  id: string;
  createdAt: number;
  lastSeen: number;
  ip: string;
  userAgent: string;
  current: boolean;
}

export const day = (time: number | null) =>
  time ? new Date(time).toLocaleDateString([], { dateStyle: 'medium' }) : '—';
export const when = (time: number | null) =>
  time ? new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
function device(ua: string) {
  if (!ua) return 'Unknown';
  const os = /iPhone|iPad/.test(ua)
    ? ua.includes('iPad')
      ? 'iPad'
      : 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : /curl/.test(ua)
            ? 'curl'
            : '';
  return [browser, os].filter(Boolean).join(' on ') || ua.slice(0, 40);
}

export function SessionsTable({ sessions, signOut }: { sessions: Session[]; signOut: (id: string) => void }) {
  return (
    <div className="table-wrap flat">
      <table className="table">
        <thead>
          <tr>
            <th>{i18n.t('Device')}</th>
            <th>{i18n.t('Address')}</th>
            <th>{i18n.t('Signed in')}</th>
            <th>{i18n.t('Last active')}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id}>
              <td className="strong" title={s.userAgent}>
                {device(s.userAgent)}
                {s.current && <span className="pill tag">{i18n.t('This device')}</span>}
              </td>
              <td className="nowrap">{s.ip?.replace(/^::ffff:/, '') || '—'}</td>
              <td className="nowrap" title={when(s.createdAt)}>
                {day(s.createdAt)}
              </td>
              <td className="nowrap">{when(s.lastSeen)}</td>
              <td className="actions">
                {!s.current && (
                  <Button size="small" variant="ghost" onClick={() => signOut(s.id)}>
                    {i18n.t('Sign out')}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
