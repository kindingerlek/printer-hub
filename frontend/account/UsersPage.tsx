import i18n from '../i18n';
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
  const [newRole, setNewRole] = useState('operator');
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
        if (user.role !== 'admin') throw new Error(i18n.t('Only admins can manage users'));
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
      <h2 className="page-h">{i18n.t('Settings')}</h2>
      <SettingsTabs current="users" />
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <Panel>
        <Panel.Header>
          <Panel.Title>{i18n.t('Add a user')}</Panel.Title>
        </Panel.Header>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget,
              data = new FormData(form);
            setBusy(true);
            try {
              await api('/api/users', 'POST', { ...Object.fromEntries(data), partner: data.has('partner') });
              form.reset();
              setNewRole('operator');
              setNotice(i18n.t('Added {{name}}', { name: String(data.get('username')) }));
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
              {i18n.t('Username')}{' '}
              <input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} required />
            </label>
            <label>
              {i18n.t('Password')}{' '}
              <input name="password" type="password" autoComplete="new-password" minLength={8} required />
            </label>
            <label>
              {i18n.t('Role')}{' '}
              <select name="role" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                {(['operator', 'member', 'viewer', 'admin'] as const).map((role) => (
                  <option key={role} value={role}>
                    {i18n.t(labels[role])}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="check">
            <input type="checkbox" name="partner" disabled={newRole === 'viewer'} />
            {i18n.t('Partner')}
          </label>
          <p className="dlg-hint">
            <strong>{i18n.t('Admin')}</strong>
            {i18n.t(': everything, including users.')} <strong>{i18n.t('Operator')}</strong>
            {i18n.t(': print, control printers, manage files, rolls and the job log.')}{' '}
            <strong>{i18n.t('Member')}</strong>
            {i18n.t(': monitor printers and submit or cancel their own requests.')} <strong>{i18n.t('Viewer')}</strong>
            {i18n.t(': watch status, cameras and logs only.')}
          </p>
          <div>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Add user')}
            </Button>
          </div>
        </form>
      </Panel>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{i18n.t('User')}</th>
              <th>{i18n.t('Role')}</th>
              <th>{i18n.t('Partner')}</th>
              <th>{i18n.t('Created')}</th>
              <th>{i18n.t('Last sign-in')}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td className="strong">
                  {u.username}
                  {u.id === me.id && <span className="pill tag">{i18n.t('You')}</span>}
                </td>
                <td>
                  <select
                    className="small"
                    aria-label={i18n.t('Role for {{name}}', { name: u.username })}
                    value={u.role}
                    disabled={u.role === 'admin' && admins === 1}
                    title={
                      u.role === 'admin' && admins === 1 ? i18n.t('There has to be at least one admin') : undefined
                    }
                    onChange={async (event) => {
                      try {
                        await api(`/api/users/${encodeURIComponent(u.id)}`, 'PATCH', { role: event.target.value });
                        setNotice(i18n.t('Role updated'));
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
                        {i18n.t(labels[role])}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={i18n.t('Partner') + ' · ' + u.username}
                    checked={!!u.partner}
                    disabled={busy || u.role === 'viewer'}
                    onChange={async (event) => {
                      setBusy(true);
                      setError('');
                      setNotice('');
                      try {
                        await api('/api/users/' + encodeURIComponent(u.id), 'PATCH', { partner: event.target.checked });
                        reload();
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                </td>
                <td className="nowrap">{when(u.createdAt)}</td>
                <td className="nowrap">{when(u.lastLoginAt)}</td>
                <td className="actions">
                  <div className="row-actions">
                    <Button size="small" variant="ghost" onClick={() => setReset(u)}>
                      {i18n.t('Set password…')}
                    </Button>
                    {u.id !== me.id && (
                      <Button
                        size="small"
                        variant="ghost"
                        className="danger"
                        onClick={async () => {
                          if (!confirm(i18n.t("Delete {{name}}? They're signed out everywhere.", { name: u.username })))
                            return;
                          try {
                            await api(`/api/users/${encodeURIComponent(u.id)}`, 'DELETE');
                            reload();
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        {i18n.t('Delete')}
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
            <h3 id="user-reset-title">{i18n.t('Set a new password')}</h3>
            <p className="dlg-hint">
              {reset.id === me.id
                ? i18n.t('Your other devices are signed out.')
                : i18n.t('{{name}} is signed out everywhere and has to use the new password.', {
                    name: reset.username,
                  })}
            </p>
            <form
              className="form"
              onSubmit={async (event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                setBusy(true);
                try {
                  await api(`/api/users/${encodeURIComponent(reset.id)}`, 'PATCH', { password: data.get('password') });
                  setNotice(i18n.t('Password set for {{name}}', { name: reset.username }));
                  setReset(null);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                {i18n.t('New password')}{' '}
                <input name="password" type="password" autoComplete="new-password" minLength={8} required />
              </label>
              <Modal.Actions>
                <Button variant="ghost" onClick={() => setReset(null)} disabled={busy}>
                  {i18n.t('Cancel')}
                </Button>
                <Button variant="primary" type="submit" disabled={busy}>
                  {i18n.t('Set password')}
                </Button>
              </Modal.Actions>
            </form>
          </Modal.Body>
        </Modal>
      )}
    </>
  );
}
