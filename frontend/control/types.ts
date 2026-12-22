import type { PowerPrinter } from '../printers/PowerControls';

export interface ControlPrinter {
  id: string;
  name: string;
  status: string;
  online: boolean;
  ownJob?: string; // the running print, when only their own can be stopped
  light?: boolean;
  error?: string;
  cameraCrop?: { x: number; y: number; w: number; h: number } | null;
  job?: {
    file?: string;
    thumb?: boolean;
    stage?: string;
    estimate?: number;
    progress?: number;
    totalLayers?: number;
    layer?: number;
    remaining?: number;
  };
  capabilities?: {
    light?: boolean;
    control?: {
      jog?: boolean;
      motorsOff?: boolean;
      temps?: string[];
      limits?: Record<string, number>;
      fans?: string[];
    };
  };
  temps?: Record<string, { cur?: number; target?: number }>;
  fans?: Record<string, number | null>;
  speed?: { kind: string; value: number; min?: number; max?: number; options?: { label: string; value: number }[] };
  slots?: Slot[];
  power?: PowerPrinter['power'];
  automations?: PowerPrinter['automations'];
}
export interface Slot {
  index: number;
  color?: number[] | null;
  type?: string;
  ready: boolean;
  single?: boolean;
}
export interface Spool {
  id: string;
  printerId: string;
  slot: number;
  color?: number[];
  material?: string;
  brand?: string;
  percent?: number | null;
  spoolmanId?: number;
  spoolmanMissing?: boolean;
  spoolmanArchived?: boolean;
  spoolmanUpdatedAt?: number;
  stale?: boolean;
  remainingGrams: number | null;
  capacityGrams: number | null;
  usedGrams: number;
  liveGrams: number;
  baseAt: number;
}
export type Send = (body: object, message?: string) => Promise<void>;
declare global {
  interface Window {
    ControlBridge: {
      attach: (element: HTMLElement, id: string) => void;
      detach: (element: HTMLElement) => void;
      fullscreen: () => void;
      editingCrop: (editing: boolean) => void;
      reloadCamera: () => Promise<boolean>;
      applyCrop: (crop: ControlPrinter['cameraCrop']) => void;
      savedCrop: (crop: ControlPrinter['cameraCrop']) => void;
      spools: () => Spool[];
      openRoll: (mode: string, state: ControlPrinter, slot: Slot, spool?: Spool) => void;
    };
  }
}
export const busyStatuses = ['preparing', 'printing', 'pausing', 'paused', 'heating', 'cancelling', 'busy'];
export const degree = (value?: number) => (value == null ? '—' : `${Math.round(value)}°`);
export const duration = (value?: number | null) => {
  if (value == null || !Number.isFinite(value)) return '—';
  const seconds = Math.max(0, Math.round(value)),
    hours = Math.floor(seconds / 3600),
    minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};
