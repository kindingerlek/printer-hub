import { useTranslation } from 'react-i18next';
import { followPushes } from './highlight';
import i18n from './i18n';
import { useEffect, useId, useRef, useState } from 'react';
import { RequestsPage } from './RequestsPage';
import { MyRequestsPage } from './requests/MyRequestsPage';
import { RequestDetailPage } from './requests/RequestDetailPage';
import { SpoolsPage } from './spools/SpoolsPage';
import { StatementPage } from './finance/StatementPage';
import { TimelapsesPage } from './timelapses/TimelapsesPage';
import { StoragePage } from './storage/StoragePage';
import { ProfilesPage } from './profiles/ProfilesPage';
import { UsersPage } from './account/UsersPage';
import { AccountPage } from './account/AccountPage';
import { PrintersPage } from './printers/PrintersPage';
import { PrinterFilesDialogHost } from './printing/PrinterFilesDialog';
import { PrintDialogHost } from './printing/PrintDialog';
import { JobLogPage } from './jobs/JobLogPage';
import { LibraryPage } from './library/LibraryPage';
import { ControlPage } from './control/ControlPage';
import { HomeAssistantPage } from './settings/HomeAssistantPage';
import { PrinterSettings } from './settings/PrinterSettings';
import { SharedDialogHost } from './dialogs/SharedDialogs';
import { SliceDialogHost } from './dialogs/SliceDialog';
import { PreviewDialogHost } from './dialogs/PreviewDialog';
import { can, canOpen, firstView } from './permissions';
import type { User } from './types';
import { Avatar } from './components/Avatar';
import { ConfirmDialogHost } from './components/ConfirmDialog';
import { MenuBar } from './components/MenuBar';
import { SettingsTabs, type SettingsView } from './components/SettingsTabs';
import { MaintenancePage } from './maintenance/MaintenancePage';
import { NotificationBell } from './notifications/NotificationBell';
import { api } from './api';

type Hub = { version: string; released?: string };
type ChromeState = {
  user: User | null;
  hub: Hub | null;
  slicer: { available: boolean; version?: string; step?: boolean } | null;
  live: boolean;
};
type Notification = { id: number; message: string; bad: boolean };
declare global {
  interface Window {
    HubChrome: { snapshot: () => ChromeState; update: (patch: Partial<ChromeState>) => void };
  }
}
const views = [
  'printers',
  'control',
  'library',
  'jobs',
  'timelapses',
  'account',
  'settings',
  'users',
  'storage',
  'profiles',
  'home-assistant',
  'spools',
  'maintenance',
  'statement',
  'requests',
  'my-requests',
  'request',
  'queue',
];
const settingsViews = ['settings', 'users', 'storage', 'profiles', 'home-assistant'];
const currentView = () => {
  const [root, section] = (location.hash.slice(1) || 'printers').split('/');
  if (root === 'settings' && section) {
    const view = section === 'printers' ? 'settings' : section;
    return views.includes(view) ? view : 'settings';
  }
  if (root === 'request-new') return 'my-requests'; // opens the form there
  return views.includes(root) ? root : 'printers';
};
function useHubDetails(state: ChromeState) {
  const { t } = useTranslation();
  const date = state.hub?.released
    ? new Date(`${state.hub.released}T12:00:00`).toLocaleDateString(i18n.language, { dateStyle: 'medium' })
    : '';
  const slicer = !state.slicer
    ? ''
    : !state.slicer.available
      ? t('Slicer: not reachable')
      : t('Slicer: OrcaSlicer {{version}}, STEP files {{support}}', {
          version: state.slicer.version || '?',
          support: t(state.slicer.step ? 'supported' : 'not supported (old slicer image)'),
        });
  const roleLabels: Record<string, string> = {
    admin: 'Admin',
    operator: 'Operator',
    member: 'Member',
    viewer: 'Viewer',
  };
  const role = state.user?.role === 'operator' ? '' : t(roleLabels[state.user?.role || ''] || '');
  return { date, slicer, role };
}
// On phones and tablets: what the header has no room for, in a line at the bottom of the screen.
export function StatusLine({ state, summary }: { state: ChromeState; summary: string }) {
  const { date, slicer, role } = useHubDetails(state);
  if (!state.user) return null;
  return (
    <footer className="status-line">
      {[summary, state.user.username, role, state.hub && `v${state.hub.version}`, date, slicer]
        .filter(Boolean)
        .join(' · ')}
    </footer>
  );
}
function AccountMenu({ user, role, view }: { user: User; role: string; view: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div className="account-menu" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="me"
        aria-label={t('Your account')}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
      >
        <Avatar id={user.id} name={user.username} src={user.avatarUrl} />
        <span className="me-name">{user.username}</span>
        <span className="me-role">{role}</span>
      </button>
      {open && (
        <div id={menuId} className="account-menu-panel">
          <a href="#account" aria-current={view === 'account' ? 'page' : undefined} onClick={() => setOpen(false)}>
            {t('Your account')}
          </a>
          <button
            type="button"
            onClick={async () => {
              setOpen(false);
              await api('/api/auth/logout', 'POST', {}).catch(() => {});
              location.replace('/login');
            }}
          >
            {t('Sign out')}
          </button>
        </div>
      )}
    </div>
  );
}

export function Header({ view, state, summary }: { view: string; state: ChromeState; summary: string }) {
  const { t } = useTranslation();
  const { date, slicer, role } = useHubDetails(state);
  const short = state.hub?.version.replace(/\.0$/, '');
  const settings = settingsViews.find((id) => canOpen(state.user, id));
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo" aria-hidden="true" />
        <div className="brand-text">
          <h1>Printer Hub</h1>
          <span
            className="version"
            title={
              state.hub
                ? [`Printer Hub ${state.hub.version}`, date && t('released {{date}}', { date }), slicer]
                    .filter(Boolean)
                    .join('\n')
                : undefined
            }
          >
            {short && `v${short}${date ? ` · ${date}` : ''}`}
          </span>
        </div>
      </div>
      <MenuBar
        label={t('Views')}
        groups={[
          canOpen(state.user, 'printers') && {
            id: 'production',
            label: t('Production'),
            icon: <path d="M4 20h16M6 20V4h12v16M6 8h12M12 8v3m-1.5 0h3M9 20v-4h6v4" />,
            href: '#printers',
            current: ['printers', 'control'].includes(view),
          },
          canOpen(state.user, 'library') && {
            id: 'library',
            label: t('Library'),
            icon: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
            href: '#library',
            current: view === 'library',
          },
          {
            id: 'management',
            label: t('Management'),
            icon: <path d="M9 4h6v3H9zM9 5.5H6V20h12V5.5h-3M9 11h6M9 15h6" />,
            items: [
              {
                id: 'my-requests',
                label: t('My requests'),
                icon: <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4" />,
                current: view === 'my-requests' || (view === 'request' && !canOpen(state.user, 'requests')),
              },
              {
                id: 'queue',
                label: t('Print queue'),
                icon: <path d="M4 6h11M4 12h11M4 18h7M19 5v13m-3-3l3 3 3-3" />,
                current: view === 'queue',
              },
              {
                id: 'requests',
                label: t('Request review'),
                icon: <path d="M9 4h6v3H9zM9 5.5H6V20h12V5.5h-3M9 13.5l2 2 4-4" />,
                current: view === 'requests' || view === 'request',
              },
              {
                id: 'jobs',
                label: t('Job log'),
                icon: <path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4M12 8v4l3 2" />,
                current: view === 'jobs',
              },
              {
                id: 'timelapses',
                label: t('Timelapses'),
                icon: <path d="M4 6h11v12H4zM15 10.5l5-3v9l-5-3" />,
                current: view === 'timelapses',
              },
              {
                id: 'spools',
                label: t('Spools'),
                icon: (
                  <>
                    <circle cx="12" cy="12" r="8" />
                    <circle cx="12" cy="12" r="2.5" />
                  </>
                ),
                current: view === 'spools',
              },
              {
                id: 'maintenance',
                label: t('Maintenance'),
                icon: (
                  <path d="M14.5 6.5a4 4 0 0 1 5-1l-2.7 2.7 1.5 1.5L21 7a4 4 0 0 1-5.5 5L8 19.5 4.5 16 12 8.5a4 4 0 0 1 2.5-2z" />
                ),
                current: view === 'maintenance',
              },
              {
                id: 'statement',
                label: t('Statement'),
                icon: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" />,
                current: view === 'statement',
              },
            ].filter(({ id }) => canOpen(state.user, id)),
          },
          ...(settings
            ? [
                {
                  id: 'settings',
                  label: t('Settings'),
                  icon: (
                    <>
                      <path d="M4 7h9m4 0h3M4 17h3m4 0h9" />
                      <circle cx="15" cy="7" r="2" />
                      <circle cx="9" cy="17" r="2" />
                    </>
                  ),
                  href: `#${settings}`,
                  current: settingsViews.includes(view),
                },
              ]
            : []),
        ]
          .filter((group) => !!group)
          .filter((group) => !('items' in group) || !!group.items?.length)}
      />
      <p className="summary">{summary}</p>
      <span className={`conn${state.live ? ' live' : ''}`} title={i18n.t('Live connection to server')} />
      {state.user && <NotificationBell />}
      {state.user && <AccountMenu user={state.user} role={role} view={view} />}
    </header>
  );
}
export function App() {
  useTranslation();
  const [view, setView] = useState(currentView),
    [hash, setHash] = useState(() => location.hash),
    [chrome, setChrome] = useState<ChromeState>(() => window.HubChrome.snapshot()),
    [printers, setPrinters] = useState(() => window.PrinterDashboard.list()),
    [notifications, setNotifications] = useState<Notification[]>([]);
  useEffect(() => {
    if (chrome.user?.locale) void i18n.changeLanguage(chrome.user.locale);
  }, [chrome.user?.locale]);
  useEffect(() => {
    const route = () => {
      setView(currentView());
      setHash(location.hash);
    };
    const updateChrome = () => setChrome(window.HubChrome.snapshot());
    const updatePrinters = (event: Event) => setPrinters((event as CustomEvent<typeof printers>).detail);
    const notify = (event: Event) => {
      const data = (event as CustomEvent<{ message: string; bad: boolean }>).detail,
        id = Date.now() + Math.random();
      setNotifications((old) => [...old, { ...data, id }]);
      setTimeout(() => setNotifications((old) => old.filter((item) => item.id !== id)), 4000);
    };
    window.addEventListener('hashchange', route);
    window.addEventListener('hub:chrome', updateChrome);
    window.addEventListener('hub:printers', updatePrinters);
    window.addEventListener('hub:toast', notify);
    route();
    updateChrome();
    setPrinters(window.PrinterDashboard.list());
    return () => {
      window.removeEventListener('hashchange', route);
      window.removeEventListener('hub:chrome', updateChrome);
      window.removeEventListener('hub:printers', updatePrinters);
      window.removeEventListener('hub:toast', notify);
    };
  }, []);
  useEffect(followPushes, []);
  // Pinned titles go below the header, whose height depends on the screen.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('.topbar');
    if (!header) return;
    const measure = () => {
      const height = getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
      document.documentElement.style.setProperty('--topbar-h', `${height}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  // Without a page in the address, start on one the user can open.
  useEffect(() => {
    if (chrome.user && !location.hash && !canOpen(chrome.user, 'printers'))
      location.hash = `#${firstView(chrome.user)}`;
  }, [chrome.user]);
  // Requests used to be one page for everyone.
  useEffect(() => {
    if (chrome.user && view === 'requests' && !canOpen(chrome.user, 'requests')) location.replace('#my-requests');
  }, [chrome.user, view]);
  const printing = printers.filter((p) => ['preparing', 'printing', 'heating', 'pausing'].includes(p.status)).length,
    paused = printers.filter((p) => p.status === 'paused').length,
    offline = printers.filter((p) => !p.online).length;
  const summary =
    chrome.user && !can(chrome.user, 'printers:view')
      ? ''
      : printers.length || chrome.live
        ? [
            i18n.t('{{count}} printers', { count: printers.length }),
            i18n.t('{{count}} printing', { count: printing }),
            paused && i18n.t('{{count}} paused', { count: paused }),
            offline && i18n.t('{{count}} offline', { count: offline }),
          ]
            .filter(Boolean)
            .join(' · ')
        : i18n.t('Connecting…');
  // Until the user is known, only the page's place is shown.
  const show = (name: string, place = false) =>
    view === name && (chrome.user ? canOpen(chrome.user, name) : place || name === 'account');
  return (
    <>
      <Header view={view} state={chrome} summary={summary} />
      <StatusLine state={chrome} summary={summary} />
      {!!chrome.user && !canOpen(chrome.user, view) && (
        <section className="view page narrow">
          <h2 className="page-h">{i18n.t('No access to this page')}</h2>
          <p className="dlg-hint">{i18n.t('Ask someone who manages permissions if you need it.')}</p>
        </section>
      )}
      <main id="grid" className="grid view" data-view="printers" hidden={!show('printers', true)} aria-live="polite">
        <div id="fork-printers">{canOpen(chrome.user, 'printers') && <PrintersPage />}</div>
      </main>
      <section className="view page narrow" data-view="requests" hidden={!show('requests', true)}>
        <div id="fork-requests">{show('requests') && <RequestsPage />}</div>
      </section>
      <section className="view page narrow" data-view="request" hidden={!show('request', true)}>
        {show('request') && <RequestDetailPage key={hash} />}
      </section>
      <section className="view page narrow" data-view="my-requests" hidden={!show('my-requests', true)}>
        {show('my-requests') && <MyRequestsPage />}
      </section>
      <section className="view page narrow" data-view="queue" hidden={!show('queue', true)}>
        {show('queue') && <RequestsPage mode="queue" />}
      </section>
      <section className="view page finance-page" data-view="spools" hidden={!show('spools', true)}>
        {show('spools') && <SpoolsPage />}
      </section>
      <section className="view page finance-page" data-view="maintenance" hidden={!show('maintenance', true)}>
        {show('maintenance') && <MaintenancePage />}
      </section>
      <section className="view page finance-page" data-view="statement" hidden={!show('statement', true)}>
        <div id="fork-statement">{show('statement') && <StatementPage />}</div>
      </section>
      <section className="view ctl" data-view="control" hidden={!show('control', true)}>
        <div id="fork-control">{canOpen(chrome.user, 'control') && <ControlPage />}</div>
      </section>
      <section className="view page" data-view="library" hidden={!show('library', true)}>
        <div id="fork-library">{canOpen(chrome.user, 'library') && <LibraryPage />}</div>
      </section>
      <section className="view page" data-view="jobs" hidden={!show('jobs', true)}>
        <div id="fork-jobs">{canOpen(chrome.user, 'jobs') && <JobLogPage />}</div>
      </section>
      <section className="view page narrow" data-view="account" hidden={!show('account', true)}>
        <div id="fork-account">{show('account') && <AccountPage />}</div>
      </section>
      <section className="view page" data-view="timelapses" hidden={!show('timelapses', true)}>
        <div id="fork-timelapses">{show('timelapses') && <TimelapsesPage />}</div>
      </section>
      {/* One heading for all of them, so changing tabs doesn't draw it again. */}
      <section
        className="view page narrow"
        data-view="settings"
        hidden={!settingsViews.some((name) => show(name, true))}
      >
        <h2 className="page-h">{i18n.t('Settings')}</h2>
        <SettingsTabs current={view as SettingsView} />
        <div className="settings-body" key={view}>
          {show('settings') && <PrinterSettings />}
          {show('storage') && <StoragePage />}
          {show('profiles') && <ProfilesPage />}
          {show('home-assistant') && <HomeAssistantPage />}
          {show('users') && <UsersPage />}
        </div>
      </section>
      <PrinterFilesDialogHost />
      <SharedDialogHost />
      <PrintDialogHost />
      <SliceDialogHost />
      <PreviewDialogHost />
      <ConfirmDialogHost />
      <div className="toasts" role="status">
        {notifications.map((item) => (
          <div key={item.id} className={`toast${item.bad ? ' bad' : ''}`}>
            {item.message}
          </div>
        ))}
      </div>
    </>
  );
}
