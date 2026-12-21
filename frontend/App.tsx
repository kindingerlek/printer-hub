import { useTranslation } from 'react-i18next';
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
import { PrinterSettings } from './settings/PrinterSettings';
import { SharedDialogHost } from './dialogs/SharedDialogs';
import { SliceDialogHost } from './dialogs/SliceDialog';
import { PreviewDialogHost } from './dialogs/PreviewDialog';
import type { User } from './types';
import { MenuBar } from './components/MenuBar';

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
    HubChrome: { snapshot: () => ChromeState };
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
  'spools',
  'statement',
  'requests',
  'request-new',
  'request',
  'queue',
];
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
          {
            id: 'production',
            label: t('Production'),
            href: '#printers',
            current: ['printers', 'control'].includes(view),
          },
          ...(state.user?.role === 'member'
            ? []
            : [{ id: 'library', label: t('Library'), href: '#library', current: view === 'library' }]),
          {
            id: 'management',
            label: t('Management'),
            items: [
              ...(state.user?.role === 'viewer'
                ? []
                : [{ id: 'request-new', label: t('New request'), current: view === 'request-new' }]),
              { id: 'queue', label: t('Print queue'), current: view === 'queue' },
              { id: 'requests', label: t('Request review'), current: view === 'requests' || view === 'request' },
              ...(state.user?.role === 'member'
                ? []
                : [
                    { id: 'jobs', label: t('Job log'), current: view === 'jobs' },
                    { id: 'timelapses', label: t('Timelapses'), current: view === 'timelapses' },
                  ]),
              { id: 'spools', label: t('Spools'), current: view === 'spools' },
              { id: 'statement', label: t('Statement'), current: view === 'statement' },
            ],
          },
          ...(state.user?.role === 'admin'
            ? [
                {
                  id: 'settings',
                  label: t('Settings'),
                  href: '#settings',
                  current: ['settings', 'users', 'storage', 'profiles'].includes(view),
                },
              ]
            : []),
        ]}
      />
      <p className="summary">{summary}</p>
      <span className={`conn${state.live ? ' live' : ''}`} title={i18n.t('Live connection to server')} />
      <a href="#account" className="me" title={t('Your account')} aria-current={view === 'account' ? 'page' : 'false'}>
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
    [chrome, setChrome] = useState<ChromeState>(() => window.HubChrome.snapshot()),
    [printers, setPrinters] = useState(() => window.PrinterDashboard.list()),
    [notifications, setNotifications] = useState<Notification[]>([]);
  useEffect(() => {
    if (chrome.user?.locale) void i18n.changeLanguage(chrome.user.locale);
  }, [chrome.user?.locale]);
  useEffect(() => {
    const route = () => setView(currentView());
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
  const printing = printers.filter((p) => ['preparing', 'printing', 'heating', 'pausing'].includes(p.status)).length,
    paused = printers.filter((p) => p.status === 'paused').length,
    offline = printers.filter((p) => !p.online).length;
  const summary =
    printers.length || chrome.live
      ? [
          i18n.t('{{count}} printers', { count: printers.length }),
          i18n.t('{{count}} printing', { count: printing }),
          paused && i18n.t('{{count}} paused', { count: paused }),
          offline && i18n.t('{{count}} offline', { count: offline }),
        ]
          .filter(Boolean)
          .join(' · ')
      : i18n.t('Connecting…');
  return (
    <>
      <Header view={view} state={chrome} summary={summary} />
      <main id="grid" className="grid view" data-view="printers" hidden={view !== 'printers'} aria-live="polite">
        <div id="fork-printers">
          <PrintersPage />
        </div>
      </main>
      <section className="view page narrow" data-view="requests" hidden={view !== 'requests'}>
        <div id="fork-requests">{view === 'requests' && <RequestsPage />}</div>
      </section>
      <section className="view page narrow" data-view="request" hidden={view !== 'request'}>
        {view === 'request' && <RequestDetailPage />}
      </section>
      <section className="view page narrow" data-view="request-new" hidden={view !== 'request-new'}>
        {view === 'request-new' && <RequestsPage mode="new" />}
      </section>
      <section className="view page narrow" data-view="queue" hidden={view !== 'queue'}>
        {view === 'queue' && <RequestsPage mode="queue" />}
      </section>
      <section className="view page finance-page" data-view="spools" hidden={view !== 'spools'}>
        {view === 'spools' && chrome.user && (
          <SpoolsPage
            canExpense={['admin', 'operator'].includes(chrome.user.role)}
            key={chrome.user.id + chrome.user.role}
            admin={chrome.user.role === 'admin'}
          />
        )}
      </section>
      <section className="view page finance-page" data-view="statement" hidden={view !== 'statement'}>
        <div id="fork-statement">{view === 'statement' && <StatementPage />}</div>
      </section>
      <section className="view ctl" data-view="control" hidden={view !== 'control'}>
        <div id="fork-control">
          <ControlPage />
        </div>
      </section>
      <section className="view page" data-view="library" hidden={view !== 'library'}>
        <div id="fork-library">
          <LibraryPage />
        </div>
      </section>
      <section className="view page" data-view="jobs" hidden={view !== 'jobs'}>
        <div id="fork-jobs">
          <JobLogPage />
        </div>
      </section>
      <section className="view page narrow" data-view="account" hidden={view !== 'account'}>
        <div id="fork-account">{view === 'account' && <AccountPage />}</div>
      </section>
      <section className="view page" data-view="timelapses" hidden={view !== 'timelapses'}>
        <div id="fork-timelapses">{view === 'timelapses' && <TimelapsesPage />}</div>
      </section>
      <section className="view page narrow" data-view="settings" hidden={view !== 'settings'}>
        <div id="fork-settings">{view === 'settings' && <PrinterSettings />}</div>
      </section>
      <section className="view page narrow" data-view="storage" hidden={view !== 'storage'}>
        <div id="fork-storage">{view === 'storage' && <StoragePage />}</div>
      </section>
      <section className="view page narrow" data-view="profiles" hidden={view !== 'profiles'}>
        <div id="fork-profiles">{view === 'profiles' && <ProfilesPage />}</div>
      </section>
      <section className="view page narrow" data-view="users" hidden={view !== 'users'}>
        <div id="fork-users">{view === 'users' && <UsersPage />}</div>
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
