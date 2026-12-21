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
  'request-new': ['print:submit'],
  queue: ['queue:view'],
  requests: ['requests:view'],
  request: ['requests:view'],
  spools: ['costs:view'],
  statement: ['costs:view'],
  settings: ['printers:manage', 'settings:manage'],
  users: ['users:manage', 'permissions:manage'],
  storage: ['storage:view'],
  profiles: ['slicer:manage'],
};
export const canOpen = (user: User | null, view: string) => !views[view] || canAny(user, views[view]);
export const firstView = (user: User | null) => Object.keys(views).find((view) => canOpen(user, view)) || 'account';

export const currentUser = (): User | null =>
  (typeof window !== 'undefined' && window.HubChrome?.snapshot().user) || null;
export const may = (claim: string, scope: Scope = 'own') => can(currentUser(), claim, scope);
export const mayManageFile = (item: { ownerId?: string }) => {
  const user = currentUser();
  return can(user, 'library:manage', 'all') || (can(user, 'library:manage') && !!user && item.ownerId === user.id);
};
export { can, canPrinter };

declare global {
  interface Window {
    HubCan?: typeof may;
  }
}
// For the scripts in public/ that aren't part of this bundle.
if (typeof window !== 'undefined') window.HubCan = may;
