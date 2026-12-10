import { useEffect, useState } from 'react';
import { RequestsPage } from './RequestsPage';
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
  'statement',
  'requests',
];
const currentView = () => {
  const view = (location.hash.slice(1) || 'printers').split('/')[0];
  return views.includes(view) ? view : 'printers';
};
export function Header({ view, state, summary }: { view: string; state: ChromeState; summary: string }) {
  const nav =
    ({ control: 'printers', users: 'settings', storage: 'settings', profiles: 'settings' } as Record<string, string>)[
      view
    ] || view;
  const date = state.hub?.released
    ? new Date(`${state.hub.released}T12:00:00`).toLocaleDateString([], { dateStyle: 'medium' })
    : '';
  const short = state.hub?.version.replace(/\.0$/, ''),
    slicer = state.slicer;
  const versionTitle = state.hub
    ? `Printer Hub ${state.hub.version}${date ? `, released ${date}` : ''}${!slicer ? '' : !slicer.available ? '\nSlicer: not reachable' : `\nSlicer: OrcaSlicer ${slicer.version || '?'}, STEP files ${slicer.step ? 'supported' : 'not supported (old slicer image)'}`}`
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
      <nav className="tabs" aria-label="Views">
        {[
          ['printers', 'Printers'],
          ['library', 'Library'],
          ['jobs', 'Job log'],
          ['requests', 'Requests'],
          ['statement', 'Statement'],
          ['timelapses', 'Timelapses'],
          ['settings', 'Settings'],
        ].map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            data-view={id}
            hidden={id === 'settings' && state.user?.role !== 'admin'}
            aria-current={nav === id ? 'page' : 'false'}
          >
            {label}
          </a>
        ))}
      </nav>
      <p className="summary">{summary}</p>
      <span className={`conn${state.live ? ' live' : ''}`} title="Live connection to server" />
      <a href="#account" className="me" title="Your account" aria-current={view === 'account' ? 'page' : 'false'}>
        <span className="me-name">{state.user?.username}</span>
        <span className="me-role">{state.user?.role === 'operator' ? '' : roleLabels[state.user?.role || '']}</span>
      </a>
    </header>
  );
}
export function App() {
  const [view, setView] = useState(currentView),
    [chrome, setChrome] = useState<ChromeState>(() => window.HubChrome.snapshot()),
    [printers, setPrinters] = useState(() => window.PrinterDashboard.list()),
    [notifications, setNotifications] = useState<Notification[]>([]);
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
  const summary = chrome.live
    ? `${printers.length} printers · ${[`${printing} printing`, paused && `${paused} paused`, offline && `${offline} offline`].filter(Boolean).join(' · ')}`
    : printers.length
      ? `${printers.length} printers · ${printing} printing${paused ? ` · ${paused} paused` : ''}${offline ? ` · ${offline} offline` : ''}`
      : 'Connecting…';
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
