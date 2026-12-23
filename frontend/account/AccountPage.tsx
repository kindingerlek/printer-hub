import { FileDrop } from '../components/FileDrop';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';
import { NotificationSettings } from '../notifications/NotificationSettings';
import { Avatar } from '../components/Avatar';
import { SessionsTable } from './SessionsTable';
import type { Session } from './SessionsTable';
import type { User, Role } from '../types';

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
export function AccountPage() {
  const { t, i18n } = useTranslation();
  const [user, setUser] = useState<User | null>(null),
    [sessions, setSessions] = useState<Session[]>([]),
    [theme, setTheme] = useState(() => window.Theme.get()),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  async function updatePhoto(file: File | null) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let photo: string | null = null;
      if (file) {
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
          throw new Error(t('Choose a JPEG, PNG or WebP up to 8 MB.'));
        const bitmap = await createImageBitmap(file);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 160;
          const side = Math.min(bitmap.width, bitmap.height);
          const context = canvas.getContext('2d');
          if (!context) throw new Error(t('Invalid profile photo'));
          context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 160, 160);
          photo = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
        } finally {
          bitmap.close();
        }
      }
      const result = await api<{ user: User }>('/api/auth/avatar', 'PATCH', { photo });
      setUser(result.user);
      window.HubChrome.update({ user: result.user });
      setNotice(t('Profile photo updated'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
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
      <h2 className="page-h">{t('Account')}</h2>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {user && (
        <Panel className="acct-group">
          <Panel.Header>
            <Panel.Title>{t('Profile')}</Panel.Title>
            <Button
              size="small"
              onClick={async () => {
                await api('/api/auth/logout', 'POST', {}).catch(() => {});
                location.replace('/login');
              }}
            >
              {t('Sign out')}
            </Button>
          </Panel.Header>
          <div className="acct-who">
            <Avatar id={user.id} name={user.username} src={user.avatarUrl} />
            <strong>{user.username}</strong>
            <span className="pill">{t(labels[user.role])}</span>
            {user.customized && <span className="pill tag">{t('Custom')}</span>}
          </div>
          <p className="dlg-hint">
            {t(user.customized ? 'Your permissions were adjusted for you.' : hints[user.role])}
          </p>
          <form
            className="form"
            key={user.id}
            onSubmit={async (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setBusy(true);
              try {
                const result = await api<{ user: User }>('/api/auth/profile', 'PATCH', {
                  name: data.get('name'),
                  username: data.get('username'),
                });
                setUser(result.user);
                window.HubChrome.update({ user: result.user });
                setError('');
                setNotice(t('Profile updated'));
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              {t('Name')} <input name="name" defaultValue={user.name || user.username} maxLength={100} required />
            </label>
            <label>
              {t('Username')}{' '}
              <input
                name="username"
                defaultValue={user.username}
                autoCapitalize="none"
                autoComplete="off"
                minLength={3}
                maxLength={32}
                required
              />
            </label>
            <div>
              <Button type="submit" disabled={busy}>
                {t('Save')}
              </Button>
            </div>
          </form>
          <h4>{t('Profile photo')}</h4>
          <FileDrop
            hint={t('Choose a JPEG, PNG or WebP up to 8 MB.')}
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            previewModel={false}
            onChange={(file) => {
              if (file) void updatePhoto(file);
            }}
          />
          {user.avatarUrl && (
            <Button disabled={busy} onClick={() => updatePhoto(null)}>
              {t('Remove photo')}
            </Button>
          )}
        </Panel>
      )}
      <Panel className="acct-group">
        <Panel.Header>
          <Panel.Title>{t('Preferences')}</Panel.Title>
        </Panel.Header>
        <h4>{t('Language')}</h4>
        <select
          aria-label={t('Language')}
          value={user?.locale || 'en'}
          disabled={!user || busy}
          onChange={async (event) => {
            const locale = event.target.value;
            setBusy(true);
            try {
              const result = await api<{ user: User }>('/api/auth/locale', 'PATCH', { locale });
              setUser(result.user);
              await i18n.changeLanguage(result.user.locale);
              setError('');
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <option value="en">{t('English')}</option>
          <option value="pt-BR">{t('Portuguese (Brazil)')}</option>
        </select>
        <h4>{t('Theme')}</h4>
        <div className="theme-grid" role="radiogroup" aria-label={t('Theme')}>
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
          {t('Saved in this browser only.')}
        </p>
      </Panel>
      <NotificationSettings />
      <Panel className="acct-group">
        <Panel.Header>
          <Panel.Title>{t('Security')}</Panel.Title>
        </Panel.Header>
        <h4>{t('Change password')}</h4>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget,
              data = new FormData(form);
            if (data.get('password') !== data.get('password2')) return setError(t("The new passwords don't match"));
            setBusy(true);
            try {
              await api('/api/auth/password', 'POST', { current: data.get('current'), password: data.get('password') });
              form.reset();
              setError('');
              setNotice(t('Password changed. Other devices were signed out.'));
              reload();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {t('Current password')} <input name="current" type="password" autoComplete="current-password" required />
          </label>
          <div className="form-row">
            <label>
              {t('New password')}{' '}
              <input name="password" type="password" autoComplete="new-password" minLength={8} required />
            </label>
            <label>
              {t('Repeat new password')}{' '}
              <input name="password2" type="password" autoComplete="new-password" minLength={8} required />
            </label>
          </div>
          <p className="dlg-hint">{t('At least 8 characters. Your other devices are signed out.')}</p>
          <div>
            <Button variant="primary" type="submit" disabled={busy}>
              {t('Change password')}
            </Button>
          </div>
        </form>
        <div className="panel-head acct-devices">
          <h4>{t('Signed-in devices')}</h4>
          <Button
            size="small"
            variant="ghost"
            disabled={sessions.length < 2}
            onClick={async () => {
              try {
                await api('/api/auth/sessions', 'DELETE');
                setNotice(t('Other devices signed out'));
                reload();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            {t('Sign out other devices')}
          </Button>
        </div>
        <SessionsTable
          sessions={sessions}
          signOut={async (id) => {
            try {
              await api(`/api/auth/sessions/${encodeURIComponent(id)}`, 'DELETE');
              reload();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
      </Panel>
    </>
  );
}
