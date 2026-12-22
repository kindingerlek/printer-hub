import { useTranslation } from 'react-i18next';
import { followPushes } from './highlight';
import i18n from './i18n';
import { useEffect, useState } from 'react';
import { RequestsPage } from './RequestsPage';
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
import { MenuBar } from './components/MenuBar';
import { MaintenancePage } from './maintenance/MaintenancePage';
import { NotificationBell } from './notifications/NotificationBell';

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
  'request-new',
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
  return views.includes(root) ? root : 'printers';
};
export function Header({ view, state, summary }: { view: string; state: ChromeState; summary: string }) {
  const { t } = useTranslation();
  const date = state.hub?.released
    ? new Date(`${state.hub.released}T12:00:00`).toLocaleDateString([], { dateStyle: 'medium' })
    : '';
  const short = state.hub?.version.replace(/\.0$/, ''),
    slicer = state.slicer;
  const versionTitle = state.hub
    ? [
        `Printer Hub ${state.hub.version}`,
        date && t('released {{date}}', { date }),
        slicer &&
          (!slicer.available
            ? t('Slicer: not reachable')
            : t('Slicer: OrcaSlicer {{version}}, STEP files {{support}}', {
                version: slicer.version || '?',
                support: t(slicer.step ? 'supported' : 'not supported (old slicer image)'),
              })),
      ]
        .filter(Boolean)
        .join('\n')
    : '';
  const roleLabels: Record<string, string> = {
    admin: 'Admin',
    operator: 'Operator',
    member: 'Member',
    viewer: 'Viewer',
  };
  const settings = settingsViews.find((id) => canOpen(state.user, id));
  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo" aria-hidden="true" />
        <div className="brand-text">
          <h1>Printer Hub</h1>
          <span className="version" title={versionTitle}>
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
            href: '#printers',
            current: ['printers', 'control'].includes(view),
          },
          canOpen(state.user, 'library') && {
            id: 'library',
            label: t('Library'),
            href: '#library',
            current: view === 'library',
          },
          {
            id: 'management',
            label: t('Management'),
            items: [
              { id: 'request-new', label: t('New request'), current: view === 'request-new' },
              { id: 'queue', label: t('Print queue'), current: view === 'queue' },
              { id: 'requests', label: t('Request review'), current: view === 'requests' || view === 'request' },
              { id: 'jobs', label: t('Job log'), current: view === 'jobs' },
              { id: 'timelapses', label: t('Timelapses'), current: view === 'timelapses' },
              { id: 'spools', label: t('Spools'), current: view === 'spools' },
              { id: 'maintenance', label: t('Maintenance'), current: view === 'maintenance' },
              { id: 'statement', label: t('Statement'), current: view === 'statement' },
            ].filter(({ id }) => canOpen(state.user, id)),
          },
          ...(settings
            ? [
                {
                  id: 'settings',
                  label: t('Settings'),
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
      <a href="#account" className="me" title={t('Your account')} aria-current={view === 'account' ? 'page' : 'false'}>
        {state.user && <Avatar id={state.user.id} name={state.user.username} src={state.user.avatarUrl} />}
        <span className="me-name">{state.user?.username}</span>
        <span className="me-role">
          {state.user?.role === 'operator' ? '' : t(roleLabels[state.user?.role || ''] || '')}
        </span>
      </a>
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
  // The header stays on top and wraps on small screens; pinned titles go below it.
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
      <section className="view page narrow" data-view="request-new" hidden={!show('request-new', true)}>
        {show('request-new') && <RequestsPage mode="new" />}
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
      <section className="view page narrow" data-view="settings" hidden={!show('settings', true)}>
        <div id="fork-settings">{show('settings') && <PrinterSettings />}</div>
      </section>
      <section className="view page narrow" data-view="storage" hidden={!show('storage', true)}>
        <div id="fork-storage">{show('storage') && <StoragePage />}</div>
      </section>
      <section className="view page narrow" data-view="profiles" hidden={!show('profiles', true)}>
        <div id="fork-profiles">{show('profiles') && <ProfilesPage />}</div>
      </section>
      <section className="view page narrow" data-view="home-assistant" hidden={!show('home-assistant', true)}>
        {show('home-assistant') && <HomeAssistantPage />}
      </section>
      <section className="view page narrow" data-view="users" hidden={!show('users', true)}>
        <div id="fork-users">{show('users') && <UsersPage />}</div>
      </section>
      <PrinterFilesDialogHost />
      <SharedDialogHost />
      <PrintDialogHost />
      <SliceDialogHost />
      <PreviewDialogHost />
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
