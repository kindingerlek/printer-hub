import type { Permissions } from '../lib/permissions';

export type Role = 'admin' | 'operator' | 'member' | 'viewer';
export interface User {
  permissions?: Permissions;
  customized?: boolean;
  partner?: boolean;
  id: string;
  role: Role;
  username: string;
  name?: string;
  avatarUrl?: string | null;
  locale: 'en' | 'pt-BR';
}
export interface RequestItem {
  id: string;
  ownerName?: string;
  ownerId: string;
  queued: boolean;
  title: string;
  notes: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  fileName: string;
  version: number;
  libraryVersion?: number | null;
  createdAt: number;
  decisionReason: string | null;
  decidedAt?: number | null;
  // How the print of this version went: completed, printing, or else the last try.
  printOutcome?: string | null;
  estimate?: string | null;
  material?: string | null;
  grams?: number | null;
  printerModel?: string | null;
  slicer?: string | null;
  bedTemp?: number | null;
  bedType?: string | null;
}
export interface RequestVersion {
  message: string;
  version: number;
  fileName: string;
  fileSha256: string;
  decision: RequestItem['status'] | null;
  decisionReason: string | null;
}
export interface QueueItem {
  version?: number;
  estimate?: string | null;
  material?: string | null;
  grams?: number | null;
  filament?: string | null;
  ownerId?: string;
  ownerName?: string;
  request?: RequestItem;
  id?: string;
  title?: string;
  position: number;
  mine?: boolean;
}
export interface Queue {
  revision: number;
  items: QueueItem[];
}
