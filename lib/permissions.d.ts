export type Scope = 'own' | 'all';
export type Claims = Record<string, Scope>;
export interface Permissions {
  claims: Claims;
  printers: 'all' | string[];
}
export interface Claim {
  id: string;
  label: string;
  description: string;
  scoped?: boolean;
  requires?: string[];
  physical?: boolean;
  sensitive?: boolean;
}
export interface ClaimGroup {
  id: string;
  label: string;
  description?: string;
  claims: Claim[];
}
type Holder = { role?: string; permissions?: Permissions } | null | undefined;
export const GROUPS: ClaimGroup[];
export const CLAIMS: Claim[];
export const PRESETS: Record<string, Permissions>;
export const CONTROL_ACTIONS: Record<string, string>;
export function effective(user: Holder): Permissions;
export function can(user: Holder, claim: string, scope?: Scope): boolean;
export function canAny(user: Holder, claims: string[]): boolean;
export function allPrinters(user: Holder): boolean;
export function canPrinter(user: Holder, id: string): boolean;
export function grant(claims: Claims, id: string, scope?: Scope): Claims;
export function revoke(claims: Claims, id: string): Claims;
export function same(a: Permissions, b: Permissions): boolean;
export function covers(user: Holder, other: Holder): boolean;
