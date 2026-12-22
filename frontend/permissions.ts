import { can, canAny, canPrinter } from '../lib/permissions';
import type { Scope } from '../lib/permissions';
import type { User } from './types';

// Which claims open each page (any one of them). The server decides what is
// actually allowed; this only keeps controls that would be refused out of sight.
const views: Record<string, string[]> = {
  printers: ['printers:view'],
  control: ['printers:view'],
  library: ['library:view'],
  jobs: ['history:view'],
  timelapses: ['timelapses:view'],
  'my-requests': ['requests:view'],
  queue: ['queue:view'],
  request: ['requests:view'],
  spools: ['costs:view'],
  maintenance: ['maintenance:view'],
  statement: ['costs:view'],
  settings: ['printers:manage', 'settings:manage'],
  users: ['users:manage', 'permissions:manage'],
  storage: ['storage:view'],
  profiles: ['slicer:manage'],
  'home-assistant': ['homeassistant:manage'],
};
export const canOpen = (user: User | null, view: string) =>
  // Everyone's requests; people's own are in My requests.
  view === 'requests' ? can(user, 'requests:view', 'all') : !views[view] || canAny(user, views[view]);
export const firstView = (user: User | null) => Object.keys(views).find((view) => canOpen(user, view)) || 'account';

export const currentUser = (): User | null =>
  (typeof window !== 'undefined' && window.HubChrome?.snapshot().user) || null;
export const may = (claim: string, scope: Scope = 'own') => can(currentUser(), claim, scope);
// Whether to offer Cancel: always, or only on the user's own print.
export const mayStop = (user: User | null, printer: { ownJob?: string }) =>
  can(user, 'print:cancel', 'all') || (can(user, 'print:cancel') && !!printer.ownJob);
export { can, canPrinter };

declare global {
  interface Window {
    HubCan?: typeof may;
  }
}
// For the scripts in public/ that aren't part of this bundle.
if (typeof window !== 'undefined') window.HubCan = may;
