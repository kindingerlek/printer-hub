import { Person } from '../components/Avatar';
import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';
import { can } from '../permissions';
import { CLAIMS, allPrinters, effective } from '../../lib/permissions';
import { roleLabels as labels } from './PermissionsEditor';
import { UserEditPage, userHref, userSections } from './UserEditPage';
import type { AccountUser } from './UserEditPage';
import { day, when } from './SessionsTable';
import type { User } from '../types';

function suggestUsername(name: string, taken: string[]) {
  const parts = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .map((part) => part.replace(/[^a-z]/g, ''))
    .filter(Boolean);
  if (!parts.length) return '';
  const first = parts[0],
    last = parts.length > 1 ? parts[parts.length - 1] : '';
  const middle = parts.slice(1, -1).join('');
  const base = (prefix: string) => (first + (last ? '.' + prefix + last : '')).slice(0, 32);
  for (let i = 0; i <= middle.length; i++) {
    const candidate = base(middle.slice(0, i));
    if (!taken.includes(candidate)) return candidate;
  }
  for (let i = 0; i < 256; i++) {
    const candidate = base(middle).slice(0, 29) + '-' + i.toString(16).padStart(2, '0');
    if (!taken.includes(candidate)) return candidate;
  }
  return '';
}

// "#settings/users/<id>/<section>" edits one account.
const target = () => {
  const [, view, id = '', section = ''] = (typeof location === 'undefined' ? '' : location.hash.slice(1)).split('/');
  if (view !== 'users') return { id: '', section: '' };
  try {
    return { id: decodeURIComponent(id), section };
  } catch {
    return { id, section };
  }
};

export function UsersPage() {
  const [{ id, section }, setTarget] = useState(target);
  const [newRole, setNewRole] = useState('operator');
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [me, setMe] = useState<User | null>(null),
    [users, setUsers] = useState<AccountUser[]>([]),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const reload = () => setRevision((n) => n + 1);
  useEffect(() => {
    const route = () => {
      const next = target();
      setTarget(next);
      if (next.id) setNotice('');
    };
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, []);
  useEffect(() => {
    let active = true;
    api<{ user: User }>('/api/auth/me')
      .then(async ({ user }) => {
        if (!can(user, 'users:manage') && !can(user, 'permissions:manage'))
          throw new Error(i18n.t('Permission denied'));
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
  const manages = can(me, 'users:manage'),
    grants = can(me, 'permissions:manage');
  const summary = (user: AccountUser) => {
    const { claims, printers } = effective(user);
    return [
      i18n.t('{{count}} of {{total}} permissions', { count: Object.keys(claims).length, total: CLAIMS.length }),
      !allPrinters(user) && i18n.t('{{count}} printers', { count: printers.length }),
    ]
      .filter(Boolean)
      .join(' · ');
  };
  if (id) {
    const user = users.find((entry) => entry.id === id);
    return (
      <>
        {user ? (
          <UserEditPage
            key={user.id}
            me={me}
            user={user}
            others={users.filter((entry) => entry.id !== user.id)}
            section={section}
            reload={reload}
            deleted={() => {
              location.hash = '#settings/users';
              setNotice(i18n.t('Deleted {{name}}', { name: user.username }));
              reload();
            }}
          />
        ) : (
          <p className="err" role="alert">
            {i18n.t('Unknown user')}
          </p>
        )}
      </>
    );
  }
  return (
    <>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {manages && (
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
                setNewName('');
                setNewUsername('');
                setUsernameEdited(false);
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
                {i18n.t('Name')}{' '}
                <input
                  name="name"
                  required
                  value={newName}
                  onChange={(event) => {
                    const value = event.target.value;
                    setNewName(value);
                    if (!usernameEdited)
                      setNewUsername(
                        suggestUsername(
                          value,
                          users.map((u) => u.username)
                        )
                      );
                  }}
                />
              </label>
              <label>
                {i18n.t('Username')}{' '}
                <input
                  name="username"
                  value={newUsername}
                  onChange={(event) => {
                    setUsernameEdited(true);
                    setNewUsername(event.target.value.toLowerCase());
                  }}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
              </label>
              <label>
                {i18n.t('Password')}{' '}
                <input name="password" type="password" autoComplete="new-password" minLength={8} required />
              </label>
              {grants && (
                <label>
                  {i18n.t('Base profile')}{' '}
                  <select name="role" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                    {(['operator', 'member', 'viewer', 'admin'] as const).map((role) => (
                      <option key={role} value={role}>
                        {i18n.t(labels[role])}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <label className="check">
              <input type="checkbox" name="partner" disabled={newRole === 'viewer'} />
              {i18n.t('Partner')}
            </label>
            <p className="dlg-hint">
              {grants
                ? i18n.t('The profile sets the starting permissions. Adjust them per user in the list below.')
                : i18n.t('New accounts start without permissions until someone who manages them grants some.')}
            </p>
            <div>
              <Button variant="primary" type="submit" disabled={busy}>
                {i18n.t('Add user')}
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <div className="table-wrap">
        <table className="table card-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader">{i18n.t('User')}</th>
              <th role="columnheader">{i18n.t('Permissions')}</th>
              <th role="columnheader">{i18n.t('Partner')}</th>
              <th role="columnheader">{i18n.t('Created')}</th>
              <th role="columnheader">{i18n.t('Last sign-in')}</th>
              <th role="columnheader"></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {users.map((u) => (
              <tr role="row" key={u.id}>
                <td className="strong" role="cell">
                  <Person name={u.username} id={u.id} src={u.avatarUrl} />
                  {u.id === me.id && <span className="pill tag">{i18n.t('You')}</span>}
                </td>
                <td className="user-role" role="cell">
                  {i18n.t(labels[u.role])}
                  {u.customized && <span className="pill tag">{i18n.t('Custom')}</span>}
                  <span className="perm-hint">{summary(u)}</span>
                </td>
                <td role="cell" data-label={i18n.t('Partner')}>
                  {u.partner ? i18n.t('Yes') : '—'}
                </td>
                <td className="nowrap" role="cell" data-label={i18n.t('Created')} title={when(u.createdAt)}>
                  {day(u.createdAt)}
                </td>
                <td className="nowrap" role="cell" data-label={i18n.t('Last sign-in')} title={when(u.lastLoginAt)}>
                  {day(u.lastLoginAt)}
                </td>
                <td className="actions" role="cell">
                  {!!userSections(me, u).length && (
                    <a
                      className="btn small"
                      href={userHref(u.id)}
                      aria-label={i18n.t('Edit {{name}}', { name: u.username })}
                    >
                      {i18n.t('Edit')}
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
