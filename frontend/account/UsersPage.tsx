import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { Panel } from '../components/Panel';
import { SettingsTabs } from '../components/SettingsTabs';
import type { User, Role } from '../types';

interface AccountUser extends User {
  createdAt: number;
  lastLoginAt: number | null;
}
const labels: Record<Role, string> = { admin: 'Admin', operator: 'Operator', member: 'Member', viewer: 'Viewer' };
const when = (time: number | null) =>
  time ? new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export function UsersPage() {
  const [me, setMe] = useState<User | null>(null),
    [users, setUsers] = useState<AccountUser[]>([]),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [reset, setReset] = useState<AccountUser | null>(null),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const reload = () => setRevision((n) => n + 1);
  useEffect(() => {
    let active = true;
    api<{ user: User }>('/api/auth/me')
      .then(async ({ user }) => {
        if (user.role !== 'admin') throw new Error('Only admins can manage users');
        const list = await api<AccountUser[]>('/api/users');
        if (active) {
          setMe(user);
          setUsers(list);
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  if (!me)
    return error ? (
      <p className="err" role="alert">
        {error}
      </p>
    ) : null;
  const admins = users.filter((user) => user.role === 'admin').length;
  return (
    <>
      <h2 className="page-h">Settings</h2>
      <SettingsTabs current="users" />
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <Panel>
        <Panel.Header>
          <Panel.Title>Add a user</Panel.Title>
        </Panel.Header>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget,
              data = new FormData(form);
            setBusy(true);
            try {
              await api('/api/users', 'POST', Object.fromEntries(data));
              form.reset();
              setNotice(`Added ${String(data.get('username'))}`);
              setError('');
              reload();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="form-row three">
            <label>
              Username <input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} required />
            </label>
            <label>
              Password <input name="password" type="password" autoComplete="new-password" minLength={8} required />
            </label>
            <label>
              Role{' '}
              <select name="role" defaultValue="operator">
                {(['operator', 'member', 'viewer', 'admin'] as const).map((role) => (
                  <option key={role} value={role}>
                    {labels[role]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="dlg-hint">
            <strong>Admin</strong>: everything, including users. <strong>Operator</strong>: print, control printers,
            manage files, rolls and the job log. <strong>Member</strong>: monitor printers and submit or cancel their
            own requests. <strong>Viewer</strong>: watch status, cameras and logs only.
          </p>
          <div>
            <Button variant="primary" type="submit" disabled={busy}>
              Add user
            </Button>
          </div>
        </form>
      </Panel>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Created</th>
              <th>Last sign-in</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td className="strong">
                  {u.username}
                  {u.id === me.id && <span className="pill tag">You</span>}
                </td>
                <td>
                  <select
                    className="small"
                    aria-label={`Role for ${u.username}`}
                    value={u.role}
                    disabled={u.role === 'admin' && admins === 1}
                    title={u.role === 'admin' && admins === 1 ? 'There has to be at least one admin' : undefined}
                    onChange={async (event) => {
                      try {
                        await api(`/api/users/${encodeURIComponent(u.id)}`, 'PATCH', { role: event.target.value });
                        setNotice('Role updated');
                        if (u.id === me.id) location.reload();
                        else reload();
                      } catch (e) {
                        setError((e as Error).message);
                        reload();
                      }
                    }}
                  >
                    {(['admin', 'operator', 'member', 'viewer'] as const).map((role) => (
                      <option key={role} value={role}>
                        {labels[role]}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="nowrap">{when(u.createdAt)}</td>
                <td className="nowrap">{when(u.lastLoginAt)}</td>
                <td className="actions">
                  <div className="row-actions">
                    <Button size="small" variant="ghost" onClick={() => setReset(u)}>
                      Set password…
                    </Button>
                    {u.id !== me.id && (
                      <Button
                        size="small"
                        variant="ghost"
                        className="danger"
                        onClick={async () => {
                          if (!confirm(`Delete ${u.username}? They're signed out everywhere.`)) return;
                          try {
                            await api(`/api/users/${encodeURIComponent(u.id)}`, 'DELETE');
                            reload();
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {reset && (
        <Modal titleId="user-reset-title" onClose={() => setReset(null)} busy={busy}>
          <Modal.Body>
            <h3 id="user-reset-title">Set a new password</h3>
            <p className="dlg-hint">
              {reset.id === me.id
                ? 'Your other devices are signed out.'
                : `${reset.username} is signed out everywhere and has to use the new password.`}
            </p>
            <form
              className="form"
              onSubmit={async (event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                setBusy(true);
                try {
                  await api(`/api/users/${encodeURIComponent(reset.id)}`, 'PATCH', { password: data.get('password') });
                  setNotice(`Password set for ${reset.username}`);
                  setReset(null);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                New password{' '}
                <input name="password" type="password" autoComplete="new-password" minLength={8} required />
              </label>
              <Modal.Actions>
                <Button variant="ghost" onClick={() => setReset(null)} disabled={busy}>
                  Cancel
                </Button>
                <Button variant="primary" type="submit" disabled={busy}>
                  Set password
                </Button>
              </Modal.Actions>
            </form>
          </Modal.Body>
        </Modal>
      )}
    </>
  );
}
