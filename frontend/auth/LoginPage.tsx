import i18n from '../i18n';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';

function redirect() {
  const next = new URLSearchParams(location.search).get('next') || '';
  location.replace(/^#[\w/%-]*$/.test(next) ? `/${next}` : '/');
}

export function LoginPage() {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<boolean | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    let active = true;
    fetch('/api/auth/me')
      .then((response) => response.json())
      .then((data) => {
        if (!active) return;
        if (data.user) redirect();
        else setSetup(!!data.setup);
      })
      .catch(() => {
        if (active) setError(t('Could not connect to the hub. Refresh to try again.'));
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (setup !== null) form.current?.querySelector<HTMLInputElement>('input:not([value])')?.focus();
  }, [setup]);
  return (
    <main className="auth-card">
      <div className="brand">
        <span className="logo" aria-hidden="true" />
        <h1>Printer Hub</h1>
      </div>
      {setup === null ? (
        error && (
          <p className="err" role="alert">
            {error}
          </p>
        )
      ) : (
        <form
          className="form"
          ref={form}
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget),
              password = String(data.get('password') || '');
            setError('');
            if (setup && password !== data.get('password2')) {
              setError(t("The passwords don't match"));
              return;
            }
            const body = setup
              ? { code: data.get('code'), name: data.get('name'), username: data.get('username'), password }
              : { username: data.get('username'), password, remember: data.get('remember') === 'on' };
            setBusy(true);
            try {
              const response = await fetch(setup ? '/api/auth/setup' : '/api/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              });
              const result = await response.json().catch(() => ({}));
              if (!response.ok)
                throw new Error(
                  result.error ? t(result.error) : t('Sign-in failed ({{status}})', { status: response.status })
                );
              redirect();
            } catch (err) {
              setError((err as Error).message);
              form.current?.querySelector<HTMLInputElement>('[name=password]')?.select();
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>{setup ? t('Create the admin account') : t('Sign in')}</h2>
          {setup && (
            <>
              <p className="dlg-hint">
                {i18n.t(
                  "Welcome! Enter the one-time setup code to create your admin account. The installer showed it; otherwise it's in the hub's log:"
                )}
              </p>
              <code className="setup-cmd">docker logs printer-hub 2&gt;&amp;1 | grep "setup code" | tail -n 1</code>
              <p className="dlg-hint">
                {i18n.t('On Windows, run')} <code>docker logs printer-hub</code>{' '}
                {i18n.t('and use the last code it shows. Restarting the hub makes a new code.')}
              </p>
              <label>
                {t('Setup code')}{' '}
                <input
                  name="code"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  placeholder="ABCDE-12345"
                  required
                />
              </label>
            </>
          )}
          {setup && (
            <label>
              {t('Name')}{' '}
              <input
                name="name"
                required
                onChange={(event) => {
                  const username = form.current?.querySelector<HTMLInputElement>('[name=username]');
                  if (username && !username.dataset.edited) {
                    const parts = event.target.value
                      .normalize('NFD')
                      .replace(/[\u0300-\u036f]/g, '')
                      .toLowerCase()
                      .split(/\s+/)
                      .map((part) => part.replace(/[^a-z]/g, ''))
                      .filter(Boolean);
                    username.value = parts.length > 1 ? parts[0] + '.' + parts[parts.length - 1] : parts[0] || '';
                  }
                }}
              />
            </label>
          )}
          <label>
            {t('Username')}{' '}
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                if (setup) event.currentTarget.dataset.edited = 'true';
              }}
              required
            />
          </label>
          <label>
            {t('Password')}{' '}
            <input
              name="password"
              type="password"
              autoComplete={setup ? 'new-password' : 'current-password'}
              minLength={setup ? 8 : undefined}
              required
            />
          </label>
          {setup ? (
            <label>
              {t('Repeat password')}{' '}
              <input name="password2" type="password" autoComplete="new-password" minLength={8} required />
            </label>
          ) : (
            <label className="check">
              <input name="remember" type="checkbox" defaultChecked /> {t('Keep me signed in for 30 days')}
            </label>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Button variant="primary" type="submit" disabled={busy}>
            {setup ? t('Create account and sign in') : t('Sign in')}
          </Button>
        </form>
      )}
    </main>
  );
}
