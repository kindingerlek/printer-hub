import type { UploadProgressState } from '../components/UploadProgress';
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
  printerModel?: string;
  slicedFor?: string;
  sentTo?: string[];
  previousNames?: string[];
  copies?: number;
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
      snapshot: () => { library: LibraryItem[]; folders: string[]; slicer: Slicer };
      upload: (url: string, file: File, onProgress: (value: UploadProgressState) => void) => Promise<LibraryItem>;
      slice: (item: LibraryItem) => void;
      preview: (item: LibraryItem) => void;
      supportsPreview: (name: string) => boolean;
      refreshPreviews: () => void;
    };
  }
}
export const noFolder = '\0';
export const within = (item: LibraryItem, folder: string) =>
  item.folder === folder || !!item.folder?.startsWith(`${folder}/`);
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
        [item.name, item.printerModel, item.folder, ...(item.tags || [])].some((value) =>
          (value || '').toLowerCase().includes(q)
        ))
  );
}
