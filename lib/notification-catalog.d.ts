export interface NotificationType {
  type: string;
  label: string;
  example: Record<string, any>;
  access: string | null;
  bell: string[];
  push: string[];
}
export const NOTIFICATION_GROUPS: { id: string; label: string; types: NotificationType[] }[];
export const TYPES: string[];
export const byType: Map<string, NotificationType>;
export function defaultsFor(role: string, type: string): { bell: boolean; push: boolean };
