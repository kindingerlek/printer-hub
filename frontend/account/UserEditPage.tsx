import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Panel } from '../components/Panel';
import { covers } from '../../lib/permissions';
import { can } from '../permissions';
import { ChangeHistory, PermissionsEditor, roleLabels } from './PermissionsEditor';
import type { Change, Printer } from './PermissionsEditor';
import { SessionsTable, when } from './SessionsTable';
import type { Session } from './SessionsTable';
import { bytes } from '../library/types';
import { spaceText } from '../library/Space';
import type { Space } from '../library/Space';
import type { User } from '../types';

export interface AccountUser extends User {
  createdAt: number;
  lastLoginAt: number | null;
  quotaMb?: number | null;
}
const sections = [
  ['general', 'General'],
  ['permissions', 'Permissions'],
  ['security', 'Security'],
  ['history', 'History'],
] as const;
type SectionId = (typeof sections)[number][0];

// What the signed-in user may change on an account. The server refuses the rest.
export function userSections(me: User, user: User): SectionId[] {
  const grants = can(me, 'permissions:manage'),
    manages = can(me, 'users:manage') && (grants || covers(me, user));
  return sections.map(([id]) => id).filter((id) => (id === 'general' || id === 'security' ? manages : grants));
}
export const userHref = (id: string, section?: string) =>
  `#settings/users/${encodeURIComponent(id)}${section ? `/${section}` : ''}`;

export function UserNav({
  user,
  allowed,
  current,
  unsaved,
}: {
  user: User;
  allowed: SectionId[];
  current: SectionId;
  unsaved: Partial<Record<SectionId, boolean>>;
}) {
  return (
    <nav className="user-nav" aria-label={i18n.t('User sections')}>
      {sections
        .filter(([id]) => allowed.includes(id))
        .map(([id, label]) => (
          <a key={id} href={userHref(user.id, id)} aria-current={id === current ? 'page' : undefined}>
            {i18n.t(label)}
            {unsaved[id] && (
              <span
                className="user-nav-dot"
                role="img"
                aria-label={i18n.t('Unsaved changes')}
                title={i18n.t('Unsaved changes')}
              />
            )}
          </a>
        ))}
    </nav>
  );
}

function GeneralSection({
  user,
  dirty,
  saved,
}: {
  user: AccountUser;
  dirty: (value: boolean) => void;
  saved: () => void;
}) {
  const [name, setName] = useState(user.name || user.username),
    [username, setUsername] = useState(user.username),
    [locale, setLocale] = useState(user.locale),
    [partner, setPartner] = useState(!!user.partner),
    [quota, setQuota] = useState(String(user.quotaMb ?? '')),
    [space, setSpace] = useState<Space | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const limit = quota.trim() ? Number(quota) : null;
  // Only what changed is sent, so saving doesn't undo someone else's edit.
  const changes = {
    ...(name.trim() !== (user.name || user.username) && { name }),
    ...(username.trim().toLowerCase() !== user.username && { username }),
    ...(locale !== user.locale && { locale }),
    ...(partner !== !!user.partner && { partner }),
    ...(limit !== (user.quotaMb ?? null) && { quotaMb: limit }),
  };
  const unchanged = !Object.keys(changes).length;
  useEffect(() => dirty(!unchanged), [unchanged]);
  useEffect(() => {
    let active = true;
    api<Space>(`/api/users/${encodeURIComponent(user.id)}/library`)
      .then((result) => active && setSpace(result))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{i18n.t('General')}</Panel.Title>
      </Panel.Header>
      <form
        className="form"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          try {
            const next = await api<User>(`/api/users/${encodeURIComponent(user.id)}`, 'PATCH', changes);
            setUsername(next.username);
            saved();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="form-row">
          <label>
            {i18n.t('Name')} <input value={name} onChange={(event) => setName(event.target.value)} required />
          </label>
          <label>
            {i18n.t('Username')}{' '}
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              minLength={3}
              maxLength={32}
              required
            />
          </label>
          <label>
            {i18n.t('Language')}{' '}
            <select value={locale} onChange={(event) => setLocale(event.target.value as User['locale'])}>
              <option value="en">{i18n.t('English')}</option>
              <option value="pt-BR">{i18n.t('Portuguese (Brazil)')}</option>
            </select>
          </label>
        </div>
        <p className="dlg-hint">{i18n.t('The username is also used to sign in. Past records show the new name.')}</p>
        <div>
          <label className="check">
            <input
              type="checkbox"
              checked={partner}
              disabled={user.role === 'viewer'}
              onChange={(event) => setPartner(event.target.checked)}
            />
            {i18n.t('Partner')}
          </label>
          <p className="perm-hint user-partner-hint">
            {i18n.t(
              user.role === 'viewer'
                ? 'Accounts with the Viewer profile can’t be partners.'
                : 'Can own assets and take part in shared expenses.'
            )}
          </p>
        </div>
        <label>
          {i18n.t('Library limit (MB)')}{' '}
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={10485760}
            step={1}
            value={quota}
            placeholder={i18n.t('No limit')}
            onChange={(event) => setQuota(event.target.value)}
          />
        </label>
        <p className="dlg-hint">
          {i18n.t(
            'Counts all their library files, with older versions and sliced G-code. Leave blank for no limit. A limit below what they use deletes nothing and only stops new files.'
          )}
        </p>
        {space && <p className="dlg-hint">{spaceText({ used: space.used, quota: limit && limit * 1048576 })}</p>}
        <dl className="user-facts">
          <div>
            <dt>{i18n.t('Created')}</dt>
            <dd>{when(user.createdAt)}</dd>
          </div>
          <div>
            <dt>{i18n.t('Last sign-in')}</dt>
            <dd>{when(user.lastLoginAt)}</dd>
          </div>
        </dl>
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <div>
          <Button variant="primary" type="submit" disabled={busy || unchanged}>
            {i18n.t('Save')}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

// Deleting an account asks what happens to its library, if it has one.
function DeleteAccount({
  user,
  others,
  busy,
  remove,
}: {
  user: AccountUser;
  others: User[];
  busy: boolean;
  remove: (body: { library?: string; to?: string }) => void;
}) {
  const [files, setFiles] = useState<{ count: number; bytes: number } | null>(null),
    [choice, setChoice] = useState<'transfer' | 'delete'>('transfer'),
    [to, setTo] = useState(others[0]?.id || '');
  useEffect(() => {
    let active = true;
    api<{ count: number; bytes: number }>(`/api/users/${encodeURIComponent(user.id)}/library`)
      .then((result) => {
        if (active) setFiles(result);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user.id]);
  const has = !!files?.count;
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{i18n.t('Delete account')}</Panel.Title>
      </Panel.Header>
      <p className="dlg-hint">{i18n.t('Ends every session at once. This can’t be undone.')}</p>
      {has && (
        <fieldset className="user-library">
          <legend>
            {i18n.t('Library: {{count}} file(s), {{size}}', { count: files.count, size: bytes(files.bytes) })}
          </legend>
          <label className="check">
            <input type="radio" name="heir" checked={choice === 'transfer'} onChange={() => setChoice('transfer')} />
            {i18n.t('Transfer to')}{' '}
            <PersonSelect
              className="small"
              aria-label={i18n.t('New owner')}
              value={to}
              disabled={choice !== 'transfer'}
              onChange={(event) => setTo(event.target.value)}
            >
              {others.map((other) => (
                <option data-person-name={other.username} data-person-id={other.id} key={other.id} value={other.id}>
                  {other.username}
                </option>
              ))}
            </PersonSelect>
          </label>
          <label className="check">
            <input type="radio" name="heir" checked={choice === 'delete'} onChange={() => setChoice('delete')} />
            {i18n.t('Delete the files and all their versions')}
          </label>
        </fieldset>
      )}
      <Button
        className="danger"
        disabled={busy || !files}
        onClick={async () => {
          if (
            await askConfirm({
              message: i18n.t("Delete {{name}}? They're signed out everywhere.", { name: user.username }),
              action: i18n.t('Delete account'),
              danger: true,
            })
          )
            remove(has ? { library: choice, ...(choice === 'transfer' ? { to } : {}) } : {});
        }}
      >
        {i18n.t('Delete account')}
      </Button>
    </Panel>
  );
}

function SecuritySection({
  user,
  others: people,
  self,
  notify,
  deleted,
}: {
  user: AccountUser;
  others: User[];
  self: boolean;
  notify: (text: string) => void;
  deleted: () => void;
}) {
  const [sessions, setSessions] = useState<Session[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const base = `/api/users/${encodeURIComponent(user.id)}`;
  useEffect(() => {
    let active = true;
    api<Session[]>(`${base}/sessions`)
      .then((list) => {
        if (active) setSessions(list);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [base, revision]);
  async function run(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    setError('');
    try {
      await action();
      done?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const reload = () => setRevision((n) => n + 1);
  const others = sessions.some((session) => !session.current);
  return (
    <>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <Panel>
        <Panel.Header>
          <Panel.Title>{i18n.t('Set a new password')}</Panel.Title>
        </Panel.Header>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget,
              data = new FormData(form);
            if (data.get('password') !== data.get('password2'))
              return setError(i18n.t("The new passwords don't match"));
            void run(
              () => api(base, 'PATCH', { password: data.get('password') }),
              () => {
                form.reset();
                notify(i18n.t('Password set for {{name}}', { name: user.username }));
                reload();
              }
            );
          }}
        >
          <div className="form-row">
            <label>
              {i18n.t('New password')}{' '}
              <input name="password" type="password" autoComplete="new-password" minLength={8} required />
            </label>
            <label>
              {i18n.t('Repeat new password')}{' '}
              <input name="password2" type="password" autoComplete="new-password" minLength={8} required />
            </label>
          </div>
          <p className="dlg-hint">
            {self
              ? i18n.t('At least 8 characters. Your other devices are signed out.')
              : i18n.t('{{name}} is signed out everywhere and has to use the new password.', { name: user.username })}
          </p>
          <div>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Set password')}
            </Button>
          </div>
        </form>
      </Panel>
      <Panel>
        <Panel.Header>
          <Panel.Title>{i18n.t('Signed-in devices')}</Panel.Title>
          <Button
            size="small"
            variant="ghost"
            disabled={busy || !others}
            onClick={() => void run(() => api(`${base}/sessions`, 'DELETE'), reload)}
          >
            {i18n.t(self ? 'Sign out other devices' : 'Sign out all devices')}
          </Button>
        </Panel.Header>
        {sessions.length ? (
          <SessionsTable
            sessions={sessions}
            signOut={(id) => void run(() => api(`${base}/sessions/${encodeURIComponent(id)}`, 'DELETE'), reload)}
          />
        ) : (
          <p className="perm-hint">{i18n.t('Not signed in on any device.')}</p>
        )}
      </Panel>
      {!self && (
        <DeleteAccount
          user={user}
          others={people}
          busy={busy}
          remove={(body) => void run(() => api(base, 'DELETE', body), deleted)}
        />
      )}
    </>
  );
}

export function UserEditPage({
  me,
  user,
  others,
  section,
  reload,
  deleted,
}: {
  me: User;
  user: AccountUser;
  others: User[];
  section: string;
  reload: () => void;
  deleted: () => void;
}) {
  const [printers, setPrinters] = useState<Printer[]>([]),
    [changes, setChanges] = useState<Change[]>([]),
    [unsaved, setUnsaved] = useState<Partial<Record<SectionId, boolean>>>({}),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const allowed = userSections(me, user),
    current = allowed.find((id) => id === section) || allowed[0],
    self = user.id === me.id,
    grants = can(me, 'permissions:manage');
  useEffect(() => {
    if (!grants) return;
    let active = true;
    api<{ printers: Printer[]; audit: Change[] }>(`/api/permissions?user=${encodeURIComponent(user.id)}`)
      .then((result) => {
        if (!active) return;
        setPrinters(result.printers);
        setChanges(result.audit);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [user, grants]);
  useEffect(() => setNotice(''), [current]);
  if (!current)
    return (
      <p className="err" role="alert">
        {i18n.t('This account has more access than yours')}
      </p>
    );
  const mark = (id: SectionId) => (value: boolean) => setUnsaved((old) => ({ ...old, [id]: value }));
  function saved(text: string) {
    // Your own name, language and access are used all over the page.
    if (self) location.reload();
    else {
      setNotice(text);
      reload();
    }
  }
  return (
    <>
      <div className="user-edit-head">
        <h3>
          <Person name={user.username} id={user.id} src={user.avatarUrl} />
        </h3>
        <span className="pill tag">{i18n.t(roleLabels[user.role])}</span>
        {user.customized && <span className="pill tag">{i18n.t('Custom')}</span>}
        {self && <span className="pill tag">{i18n.t('You')}</span>}
      </div>
      <div className="user-edit">
        <UserNav user={user} allowed={allowed} current={current} unsaved={unsaved} />
        {/* Every section stays mounted, so moving between them keeps what was typed. */}
        <div className="user-edit-body">
          {notice && <p role="status">{notice}</p>}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          {allowed.includes('general') && (
            <div className="user-section" hidden={current !== 'general'}>
              <GeneralSection user={user} dirty={mark('general')} saved={() => saved(i18n.t('Saved'))} />
            </div>
          )}
          {allowed.includes('permissions') && (
            <div className="user-section" hidden={current !== 'permissions'}>
              <PermissionsEditor
                key={JSON.stringify([user.role, user.permissions])}
                user={user}
                self={self}
                printers={printers}
                dirty={mark('permissions')}
                saved={() => saved(i18n.t('Permissions saved for {{name}}', { name: user.username }))}
              />
            </div>
          )}
          {allowed.includes('security') && (
            <div className="user-section" hidden={current !== 'security'}>
              <SecuritySection user={user} others={others} self={self} notify={setNotice} deleted={deleted} />
            </div>
          )}
          {allowed.includes('history') && (
            <div className="user-section" hidden={current !== 'history'}>
              <ChangeHistory changes={changes} printers={printers} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
