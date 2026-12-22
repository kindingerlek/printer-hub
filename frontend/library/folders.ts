import i18n from '../i18n';
import type { Space } from './Space';
import type { LibraryItem, ShareLevel } from './types';

export type Grants = { everyone?: ShareLevel; users: Record<string, ShareLevel> };
export interface LibraryInfo {
  // The signed-in user's shared folders, and the names of who they're shared with.
  mine: (Grants & { folder: string })[];
  names: Record<string, string>;
  // What others share with them. `folders` are the subfolders, from there down.
  shared: { id: string; name: string; ownerId: string; ownerName: string | null; folders: string[] }[];
  space?: Space;
}
export const noInfo: LibraryInfo = { mine: [], names: {}, shared: [] };

export const sharesOver = (info: LibraryInfo, folder = '') =>
  info.mine.filter((share) => folder === share.folder || folder.startsWith(`${share.folder}/`));
export const sharedNames = (info: LibraryInfo, shares: Grants[]) =>
  shares.some((share) => share.everyone)
    ? i18n.t('everyone')
    : [...new Set(shares.flatMap((share) => Object.keys(share.users)))].map((id) => info.names[id] || '—').join(', ');

const everyone = '';
function levels(shares: Grants[]) {
  const map = new Map<string, ShareLevel>();
  const add = (id: string, level: ShareLevel) => map.get(id) !== 'edit' && map.set(id, level);
  for (const share of shares) {
    if (share.everyone) add(everyone, share.everyone);
    for (const [id, level] of Object.entries(share.users)) add(id, level);
  }
  return map;
}
const rank = { none: 0, use: 1, edit: 2 };

// What changes for other people when files go from one set of shares to
// another, in words, or '' if nothing does.
export function accessChange(info: LibraryInfo, changes: { before: Grants[]; after: Grants[] }[]) {
  const gained = new Set<string>(),
    lost = new Set<string>(),
    other = new Set<string>();
  for (const change of changes) {
    const before = levels(change.before),
      after = levels(change.after);
    for (const id of new Set([everyone, ...before.keys(), ...after.keys()])) {
      const level = (map: Map<string, ShareLevel>) =>
        Math.max(rank[map.get(everyone) || 'none'], rank[map.get(id) || 'none']);
      const from = level(before),
        to = level(after);
      if (from !== to) (!from ? gained : !to ? lost : other).add(id);
    }
  }
  const names = (ids: Set<string>) =>
    ids.has(everyone) ? i18n.t('everyone') : [...ids].map((id) => info.names[id] || '—').join(', ');
  return [
    gained.size && i18n.t('This opens the files to: {{names}}.', { names: names(gained) }),
    lost.size && i18n.t('No longer able to open the files: {{names}}.', { names: names(lost) }),
    other.size && i18n.t('Access level changes for: {{names}}.', { names: names(other) }),
  ]
    .filter(Boolean)
    .join(' ');
}

export function moveWarning(info: LibraryInfo, moving: LibraryItem[], all: LibraryItem[], destination: string) {
  // What was sliced from a model and kept beside it moves along.
  const files = moving.flatMap((item) => [
    item,
    ...all.filter(
      (entry) =>
        item.kind === 'model' &&
        entry.modelId === item.id &&
        entry.ownerId === item.ownerId &&
        (entry.folder || '') === (item.folder || '')
    ),
  ]);
  return accessChange(
    info,
    files.map((item) => {
      const own = item.shares ? [item.shares] : [];
      return {
        before: [...own, ...sharesOver(info, item.folder)],
        after: [...own, ...sharesOver(info, destination)],
      };
    })
  );
}

// Moves a folder as the server does: it keeps its sharing, unless it joins one
// that exists already. To its parent ('' for none) when it's being removed.
export function folderWarning(info: LibraryInfo, folders: string[], items: LibraryItem[], from: string, to: string) {
  if (to === from || to.startsWith(`${from}/`)) return '';
  const inside = (folder: string) => folder === from || folder.startsWith(`${from}/`);
  const moved = (folder: string) => [to, folder.slice(from.length + 1)].filter(Boolean).join('/');
  const others = folders.filter((folder) => !inside(folder));
  const next = {
    ...info,
    mine: info.mine.flatMap((share) => {
      if (!inside(share.folder)) return [share];
      const folder = moved(share.folder);
      return folder && !others.includes(folder) ? [{ ...share, folder }] : [];
    }),
  };
  return accessChange(
    info,
    items
      .filter((item) => (!item.access || item.access === 'owner') && inside(item.folder || ''))
      .map((item) => {
        const own = item.shares ? [item.shares] : [];
        return {
          before: [...own, ...sharesOver(info, item.folder)],
          after: [...own, ...sharesOver(next, moved(item.folder!))],
        };
      })
  );
}
