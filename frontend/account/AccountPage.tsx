import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';
import type { User, Role } from '../types';

interface Session {
  id: string;
  createdAt: number;
  lastSeen: number;
  ip: string;
  userAgent: string;
  current: boolean;
}
declare global {
  interface Window {
    Theme: { list: { id: string; name: string; colors: string[] }[]; get: () => string; set: (id: string) => void };
  }
}
const labels: Record<Role, string> = { admin: 'Admin', operator: 'Operator', member: 'Member', viewer: 'Viewer' };
const hints: Record<Role, string> = {
  admin: 'You can do everything, including managing users.',
  operator: 'You can print, control printers, and manage files, rolls and the job log.',
  member: 'You can monitor printers and submit or cancel your own requests.',
  viewer: 'You can watch status, cameras and logs. Ask an admin if you need to control printers.',
};
const when = (time: number) =>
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

export function AccountPage() {
  const [user, setUser] = useState<User | null>(null),
    [sessions, setSessions] = useState<Session[]>([]),
    [theme, setTheme] = useState(() => window.Theme.get()),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  const reload = () => setRevision((n) => n + 1);
  useEffect(() => {
    let active = true;
    Promise.all([api<{ user: User }>('/api/auth/me'), api<Session[]>('/api/auth/sessions')])
      .then(([account, list]) => {
        if (active) {
          setUser(account.user);
          setSessions(list);
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  return (
    <>
      <h2 className="page-h">Account</h2>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <Panel>
        <Panel.Header>
          <Panel.Title>Theme</Panel.Title>
        </Panel.Header>
        <div className="theme-grid" role="radiogroup" aria-label="Theme">
          {window.Theme.list.map((item) => (
            <button
              type="button"
              className="theme-card"
              role="radio"
              aria-checked={theme === item.id}
              key={item.id}
              onClick={() => {
                window.Theme.set(item.id);
                setTheme(item.id);
              }}
            >
              <span className="theme-swatch">
                {item.colors.map((color) => (
                  <span key={color} style={{ background: color }} />
                ))}
              </span>
              {item.name}
            </button>
          ))}
        </div>
        <p className="dlg-hint" style={{ margin: '10px 0 0' }}>
          Saved in this browser only.
        </p>
      </Panel>
      {user && (
        <Panel>
          <Panel.Header>
            <Panel.Title>Signed in as</Panel.Title>
          </Panel.Header>
          <p className="acct-who">
            <strong>{user.username}</strong> <span className="pill">{labels[user.role]}</span>
          </p>
          <p className="dlg-hint">{hints[user.role]}</p>
          <Button
            onClick={async () => {
              await api('/api/auth/logout', 'POST', {}).catch(() => {});
              location.replace('/login');
            }}
          >
            Sign out
          </Button>
        </Panel>
      )}
      <Panel>
        <Panel.Header>
          <Panel.Title>Change password</Panel.Title>
        </Panel.Header>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget,
              data = new FormData(form);
            if (data.get('password') !== data.get('password2')) return setError("The new passwords don't match");
            setBusy(true);
            try {
              await api('/api/auth/password', 'POST', { current: data.get('current'), password: data.get('password') });
              form.reset();
              setError('');
              setNotice('Password changed. Other devices were signed out.');
              reload();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Current password <input name="current" type="password" autoComplete="current-password" required />
          </label>
          <div className="form-row">
            <label>
              New password <input name="password" type="password" autoComplete="new-password" minLength={8} required />
            </label>
            <label>
              Repeat new password{' '}
              <input name="password2" type="password" autoComplete="new-password" minLength={8} required />
            </label>
          </div>
          <p className="dlg-hint">At least 8 characters. Your other devices are signed out.</p>
          <div>
            <Button variant="primary" type="submit" disabled={busy}>
              Change password
            </Button>
          </div>
        </form>
      </Panel>
      <Panel>
        <Panel.Header>
          <Panel.Title>Signed-in devices</Panel.Title>
          <Button
            size="small"
            variant="ghost"
            disabled={sessions.length < 2}
            onClick={async () => {
              try {
                await api('/api/auth/sessions', 'DELETE');
                setNotice('Other devices signed out');
                reload();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Sign out other devices
          </Button>
        </Panel.Header>
        <div className="table-wrap flat">
          <table className="table">
            <thead>
              <tr>
                <th>Device</th>
                <th>Address</th>
                <th>Signed in</th>
                <th>Last active</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="strong" title={s.userAgent}>
                    {device(s.userAgent)}
                    {s.current && <span className="pill tag">This device</span>}
                  </td>
                  <td className="nowrap">{s.ip?.replace(/^::ffff:/, '') || '—'}</td>
                  <td className="nowrap">{when(s.createdAt)}</td>
                  <td className="nowrap">{when(s.lastSeen)}</td>
                  <td className="actions">
                    {!s.current && (
                      <Button
                        size="small"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await api(`/api/auth/sessions/${encodeURIComponent(s.id)}`, 'DELETE');
                            reload();
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        Sign out
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
