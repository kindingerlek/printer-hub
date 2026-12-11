export type Role = 'admin' | 'operator' | 'member' | 'viewer';
export interface User {
  id: string;
  role: Role;
  username: string;
  locale: 'en' | 'pt-BR';
}
export interface RequestItem {
  id: string;
  ownerId: string;
  title: string;
  notes: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  fileName: string;
  version: number;
  createdAt: number;
  decisionReason: string | null;
}
export interface RequestVersion {
  version: number;
  fileName: string;
  fileSha256: string;
  decision: RequestItem['status'] | null;
  decisionReason: string | null;
}
export interface QueueItem {
  id?: string;
  title?: string;
  position: number;
  mine?: boolean;
}
export interface Queue {
  revision: number;
  items: QueueItem[];
}
