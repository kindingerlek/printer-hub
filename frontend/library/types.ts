import type { UploadProgressState } from '../components/UploadProgress';
import type { Grants, LibraryInfo } from './folders';
export const extensions = '.gcode,.gx,.3mf,.bgcode,.stl,.obj,.step,.stp,.amf';
export type ShareLevel = 'use' | 'edit';
export interface LibraryVersion {
  version: number;
  current: boolean;
  name: string;
  size: number;
  sha256: string;
  thumb: boolean;
  message: string;
  byId?: string;
  by: string | null;
  at: number;
  restoredFrom: number | null;
  pinned: boolean;
  expiresAt: number | null;
  removedAt: number | null;
  prints: { id: string; name: string; ownerName: string | null; removedAt: number | null }[];
}
export interface LibraryItem {
  id: string;
  name: string;
  url?: string;
  imageUrl?: string;
  fallbackImageUrl?: string;
  kind?: string;
  folder?: string;
  tags?: string[];
  size?: number;
  thumb?: boolean;
  modelId?: string;
  addedAt: number;
  ownerId?: string;
  ownerName?: string | null;
  version?: number;
  versionAt?: number;
  modelVersion?: number;
  expiresAt?: number | null;
  // How the signed-in user got to see it; 'all' is through their permissions.
  access?: 'owner' | 'edit' | 'use' | 'all';
  can?: { edit: boolean; share: boolean; versions: boolean; addVersion: boolean };
  shares?: Grants;
  // Who gets to it through the folders it's in, for those who may share it.
  viaFolder?: Grants;
  // Where it is in a folder someone else shared: `path` is below that folder.
  sharedFolder?: { id: string; name: string; path: string };
  printerModel?: string;
  slicedFor?: string;
  sentTo?: string[];
  previousNames?: string[];
  copies?: number;
  // The models of a print file sliced from several, this one's own first.
  // Without a modelId, the signed-in user can't open that model.
  plate?: { modelId?: string; modelVersion?: number; name: string; copies: number }[];
  material?: string;
  grams?: number;
  estimate?: string;
  bedTemp?: number;
  bedType?: string;
  slicer?: string;
  sliceSettings?: { process?: string; options?: Record<string, unknown> };
  colors?: { index: number; material?: string; grams?: number; color: string }[];
  fits?: Record<string, { ok: boolean; unknown?: boolean; reason?: string }>;
}
export interface Printer {
  id: string;
  name: string;
  online: boolean;
  status: string;
  model?: string;
  type?: string;
  capabilities?: { files?: boolean };
}
export interface Slicer {
  available: boolean;
  printers: string[];
  version?: string;
  error?: string;
}
declare global {
  interface Window {
    LibraryBridge: {
      snapshot: () => { library: LibraryItem[]; folders: string[]; info?: LibraryInfo; slicer: Slicer };
      upload: (url: string, file: File, onProgress: (value: UploadProgressState) => void) => Promise<LibraryItem>;
      slice: (item: LibraryItem) => void;
      preview: (item: LibraryItem) => void;
      supportsPreview: (name: string) => boolean;
      refreshPreviews: () => void;
    };
  }
}
export type LibraryScope = 'mine' | 'shared' | 'others';
export const inScope = (item: LibraryItem, scope: LibraryScope) =>
  scope === 'mine'
    ? !item.access || item.access === 'owner'
    : scope === 'others'
      ? item.access === 'all'
      : item.access === 'use' || item.access === 'edit';
export const thumbUrl = (item: Pick<LibraryItem, 'id' | 'version'>) =>
  `/api/library/${encodeURIComponent(item.id)}/thumb?v=${item.version || 1}`;
export const noFolder = '\0';
// Folders shared by others go by the id of the shared folder instead of a name.
export const folderOf = (item: LibraryItem) =>
  item.folder || (item.sharedFolder ? [item.sharedFolder.id, item.sharedFolder.path].filter(Boolean).join('/') : '');
export const folderName = (item: LibraryItem) =>
  item.folder || (item.sharedFolder ? [item.sharedFolder.name, item.sharedFolder.path].filter(Boolean).join('/') : '');
export const within = (item: LibraryItem, folder: string) =>
  folderOf(item) === folder || folderOf(item).startsWith(`${folder}/`);
export const bytes = (value = 0) =>
  value >= 1073741824
    ? `${(value / 1073741824).toFixed(1)} GB`
    : value >= 1048576
      ? `${(value / 1048576).toFixed(value < 10485760 ? 1 : 0)} MB`
      : `${Math.max(1, Math.round(value / 1024))} KB`;
export function sliceSummary(item: LibraryItem) {
  const settings = item.sliceSettings;
  if (!settings) return '';
  const options = settings.options || {};
  const names: Record<string, string> = {
    adaptivecubic: 'Adaptive cubic',
    topmost: 'Topmost surface',
    top: 'All top surfaces',
    solid: 'All solid layers',
  };
  const label = (value: unknown) =>
    names[String(value)] || String(value).replace(/^./, (letter) => letter.toUpperCase());
  return [
    settings.process?.replace(/ @.*$/, ''),
    options.vase ? 'vase mode' : `${options.infill ?? '?'}% infill`,
    options.infillPattern && label(options.infillPattern),
    !options.vase && options.walls && `${options.walls} walls`,
    options.topLayers !== '' && options.topLayers != null && `${options.topLayers} top layers`,
    options.bottomLayers !== '' && options.bottomLayers != null && `${options.bottomLayers} bottom layers`,
    options.supports && options.supports !== 'off' && !options.vase && `${options.supports} supports`,
    options.brim && 'brim',
    options.seam && `${label(options.seam)} seam`,
    options.ironing && options.ironing !== 'no ironing' && `ironing: ${label(options.ironing)}`,
    options.fuzzySkin && options.fuzzySkin !== 'none' && 'fuzzy skin',
  ]
    .filter(Boolean)
    .join(', ');
}
export function selectItems(items: LibraryItem[], folder: string, tags: Set<string>, query: string) {
  const q = query.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!folder || (folder === noFolder ? !item.folder : within(item, folder))) &&
      [...tags].every((tag) => (item.tags || []).some((value) => value.toLowerCase() === tag)) &&
      (!q ||
        [item.name, item.printerModel, folderName(item), item.ownerName, ...(item.tags || [])].some((value) =>
          (value || '').toLowerCase().includes(q)
        ))
  );
}

export type LibraryKind = 'all' | 'model' | 'print';
// A model with the print files sliced from it, or a print file on its own.
// `forced`: listed only because of the print files that match, so they show.
export type LibraryGroup = { item: LibraryItem; prints: LibraryItem[]; forced: boolean };
const isModel = (item: LibraryItem) => item.kind === 'model';
export function groupItems(
  items: LibraryItem[],
  folder: string,
  tags: Set<string>,
  query: string,
  kind: LibraryKind
): LibraryGroup[] {
  const inFolder = selectItems(items, folder, new Set(), ''),
    matched = new Set(selectItems(items, folder, tags, query)),
    models = new Set(inFolder.filter(isModel).map((item) => item.id)),
    sliced = new Map<string, LibraryItem[]>();
  for (const item of items) if (item.modelId) sliced.set(item.modelId, [...(sliced.get(item.modelId) || []), item]);
  const groups: LibraryGroup[] = [];
  for (const item of inFolder) {
    if (isModel(item)) {
      if (kind === 'print') continue;
      const prints = sliced.get(item.id) || [];
      if (matched.has(item)) groups.push({ item, prints, forced: false });
      else if (kind === 'all') {
        const hits = selectItems(prints, '', tags, query);
        if (hits.length) groups.push({ item, prints: hits, forced: true });
      }
    } else if (matched.has(item) && kind !== 'model' && (kind === 'print' || !models.has(item.modelId || '')))
      groups.push({ item, prints: [], forced: false });
  }
  return groups;
}

export type LibrarySort = { by: 'date' | 'name' | 'size' | 'time'; desc: boolean };
// "1d 2h 5m" in seconds, or null.
export function duration(value?: string) {
  const units: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };
  const parts = [...(value || '').matchAll(/(\d+)\s*([dhms])/gi)];
  return parts.length ? parts.reduce((sum, part) => sum + Number(part[1]) * units[part[2].toLowerCase()], 0) : null;
}
export function sortGroups(groups: LibraryGroup[], sort: LibrarySort): LibraryGroup[] {
  const value = ({ item, prints }: LibraryGroup) => {
    if (sort.by === 'size') return item.size || 0;
    if (sort.by === 'date') return Math.max(...[item, ...prints].map((entry) => entry.versionAt || entry.addedAt));
    const times = [item, ...prints].map((entry) => duration(entry.estimate)).filter((time) => time !== null);
    return times.length ? Math.max(...times) : null;
  };
  const direction = sort.desc ? -1 : 1;
  const compare = (a: LibraryGroup, b: LibraryGroup) => {
    if (sort.by !== 'name') {
      const x = value(a),
        y = value(b);
      // What has no print time goes last either way.
      if (x === null || y === null) {
        if (x !== y) return x === null ? 1 : -1;
      } else if (x !== y) return (x - y) * direction;
    }
    const names = a.item.name.localeCompare(b.item.name, undefined, { sensitivity: 'base', numeric: true });
    return sort.by === 'name' ? names * direction : names;
  };
  const single = (item: LibraryItem) => ({ item, prints: [], forced: false });
  return groups
    .map((group) => ({
      ...group,
      prints: group.prints
        .map(single)
        .sort(compare)
        .map((entry) => entry.item),
    }))
    .sort(compare);
}
