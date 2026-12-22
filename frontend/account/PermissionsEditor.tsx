import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Panel } from '../components/Panel';
import { CLAIMS, GROUPS, PRESETS, effective, grant, revoke, same } from '../../lib/permissions';
import type { Claim, ClaimGroup, Claims, Permissions, Scope } from '../../lib/permissions';
import type { Role, User } from '../types';

export type Printer = { id: string; name: string };
type Snapshot = Permissions & { role: string; username?: string };
export type Change = {
  seq: number;
  at: number;
  action: 'create' | 'role' | 'permissions' | 'rename' | 'delete';
  actor?: string;
  actorName: string;
  before: Snapshot | null;
  after: Snapshot | null;
};
export const roleLabels: Record<Role, string> = {
  admin: 'Admin',
  operator: 'Operator',
  member: 'Member',
  viewer: 'Viewer',
};
const roles = ['admin', 'operator', 'member', 'viewer'] as const;
const actions: Record<Change['action'], string> = {
  create: 'Account created',
  role: 'Profile changed',
  permissions: 'Permissions changed',
  rename: 'Username changed',
  delete: 'Account deleted',
};
const scopeLabel = (claim: Claim, scope: Scope) =>
  i18n.t(claim.label) + (claim.scoped ? ` (${i18n.t(scope === 'all' ? 'All' : 'Own only')})` : '');

// What one change added and took away, in words.
export function describeChange({ before, after }: Pick<Change, 'before' | 'after'>, printers: Printer[]) {
  const lines: string[] = [];
  const was = before?.claims || {},
    now = after?.claims || {};
  if (before?.username && after?.username && before.username !== after.username)
    lines.push(`${i18n.t('Username')}: ${before.username} → ${after.username}`);
  if (before && after && before.role !== after.role)
    lines.push(
      `${i18n.t('Profile')}: ${i18n.t(roleLabels[before.role as Role])} → ${i18n.t(roleLabels[after.role as Role])}`
    );
  for (const claim of CLAIMS) {
    if (was[claim.id] === now[claim.id]) continue;
    if (now[claim.id]) lines.push(`+ ${scopeLabel(claim, now[claim.id])}`);
    else lines.push(`− ${scopeLabel(claim, was[claim.id])}`);
  }
  const list = (value?: 'all' | string[]) =>
    value === 'all'
      ? i18n.t('All printers')
      : value?.map((id) => printers.find((p) => p.id === id)?.name || id).join(', ') || i18n.t('None');
  if (after && JSON.stringify(before?.printers) !== JSON.stringify(after.printers))
    lines.push(`${i18n.t('Printers')}: ${list(after.printers)}`);
  return lines;
}

function ClaimRow({
  claim,
  value,
  change,
}: {
  claim: Claim;
  value?: Scope;
  change: (claim: string, scope: Scope | null) => void;
}) {
  const hint = `perm-hint-${claim.id}`;
  return (
    <li className="perm-row">
      <label className="perm-claim">
        <input
          type="checkbox"
          checked={!!value}
          aria-describedby={hint}
          onChange={(event) => change(claim.id, event.target.checked ? (claim.scoped ? 'own' : 'all') : null)}
        />
        <span>
          <span className="perm-name">
            {i18n.t(claim.label)}
            {claim.physical && <span className="perm-flag physical">{i18n.t('Acts on the printer')}</span>}
            {claim.sensitive && <span className="perm-flag">{i18n.t('Sensitive')}</span>}
          </span>
          <span className="perm-hint" id={hint}>
            {i18n.t(claim.description)}
          </span>
        </span>
      </label>
      {claim.scoped && (
        <select
          className="small"
          aria-label={i18n.t('Reach of {{name}}', { name: i18n.t(claim.label) })}
          value={value || 'own'}
          disabled={!value}
          onChange={(event) => change(claim.id, event.target.value as Scope)}
        >
          <option value="own">{i18n.t('Own only')}</option>
          <option value="all">{i18n.t('All')}</option>
        </select>
      )}
    </li>
  );
}

// Closed until opened. Its title stays in view while its content scrolls.
function Section({ title, count, children }: { title: string; count: string; children: ReactNode }) {
  return (
    <details
      className="perm-group"
      onToggle={(event) => {
        // Closed from the pinned title: keep that title in view.
        if (!event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' });
      }}
    >
      <summary>
        <span className="perm-title">{title}</span>
        <span className="perm-count">{count}</span>
      </summary>
      <div className="perm-group-body">{children}</div>
    </details>
  );
}

export function PermissionGroup({
  group,
  claims,
  change,
  toggleAll,
}: {
  group: ClaimGroup;
  claims: Claims;
  change: (claim: string, scope: Scope | null) => void;
  toggleAll: (group: ClaimGroup, on: boolean) => void;
}) {
  const count = group.claims.filter((claim) => claims[claim.id]).length,
    full = group.claims.every((claim) => claims[claim.id] === 'all');
  return (
    <Section title={i18n.t(group.label)} count={`${count}/${group.claims.length}`}>
      <div className="perm-group-head">
        <span className="perm-hint">{group.description && i18n.t(group.description)}</span>
        <Button
          size="small"
          variant="ghost"
          aria-label={`${i18n.t(full ? 'Remove all' : 'Grant all')} · ${i18n.t(group.label)}`}
          onClick={() => toggleAll(group, !full)}
        >
          {i18n.t(full ? 'Remove all' : 'Grant all')}
        </Button>
      </div>
      <ul aria-label={i18n.t(group.label)}>
        {group.claims.map((claim) => (
          <ClaimRow key={claim.id} claim={claim} value={claims[claim.id]} change={change} />
        ))}
      </ul>
    </Section>
  );
}

export function ChangeHistory({ changes, printers }: { changes: Change[]; printers: Printer[] }) {
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{i18n.t('Change history')}</Panel.Title>
      </Panel.Header>
      {!changes.length && <p className="perm-hint">{i18n.t('No changes recorded yet.')}</p>}
      <ol className="perm-history">
        {changes.map((entry) => (
          <li key={entry.seq}>
            <strong>{i18n.t(actions[entry.action])}</strong> · {entry.actorName} ·{' '}
            <time>{new Date(entry.at).toLocaleString(i18n.language)}</time>
            <span className="perm-hint">
              {entry.action === 'create' && entry.after
                ? i18n.t(roleLabels[entry.after.role as Role])
                : describeChange(entry, printers).join(' · ')}
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

export function PermissionsEditor({
  user,
  self,
  printers,
  dirty,
  saved,
}: {
  user: User;
  self: boolean;
  printers: Printer[];
  dirty: (value: boolean) => void;
  saved: () => void;
}) {
  const [role, setRole] = useState<Role>(user.role),
    [claims, setClaims] = useState<Claims>(() => effective(user).claims),
    [allPrinters, setAllPrinters] = useState(() => effective(user).printers === 'all'),
    [selected, setSelected] = useState<string[]>(() => {
      const { printers } = effective(user);
      return printers === 'all' ? [] : printers;
    }),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const permissions: Permissions = { claims, printers: allPrinters ? 'all' : [...selected].sort() };
  const custom = !same(permissions, PRESETS[role]);
  const unchanged = role === user.role && same(permissions, effective(user));
  useEffect(() => dirty(!unchanged), [unchanged]);

  // Tells the person when a dependency was switched along with their click.
  function update(next: Claims, clicked: string[]) {
    const others = CLAIMS.filter(({ id }) => next[id] !== claims[id] && !clicked.includes(id));
    setNotice(
      others.length
        ? i18n.t('Also changed because they depend on each other: {{names}}', {
            names: others.map(({ label }) => i18n.t(label)).join(', '),
          })
        : ''
    );
    setClaims(next);
  }
  const change = (id: string, scope: Scope | null) =>
    update(scope ? grant(claims, id, scope) : revoke(claims, id), [id]);
  const toggleAll = (group: ClaimGroup, on: boolean) =>
    update(
      group.claims.reduce((next, { id }) => (on ? grant(next, id, 'all') : revoke(next, id)), claims),
      group.claims.map(({ id }) => id)
    );
  function discard() {
    const { claims, printers } = effective(user);
    setRole(user.role);
    setClaims(claims);
    setAllPrinters(printers === 'all');
    setSelected(printers === 'all' ? [] : printers);
    setNotice('');
    setError('');
  }
  async function save() {
    if (
      self &&
      !claims['permissions:manage'] &&
      !(await askConfirm({
        message: i18n.t('You will no longer be able to manage permissions. Continue?'),
        action: i18n.t('Continue'),
        title: i18n.t('Permissions'),
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/users/${encodeURIComponent(user.id)}`, 'PATCH', {
        role,
        permissions: custom ? permissions : null,
      });
      setNotice('');
      saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="perm-editor">
      <Panel>
        <Panel.Header>
          <Panel.Title>{i18n.t('Permissions')}</Panel.Title>
        </Panel.Header>
        <div className="perm-head">
          <label>
            {i18n.t('Base profile')}{' '}
            <select
              value={role}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value as Role;
                setRole(next);
                setClaims(PRESETS[next].claims);
                setAllPrinters(true);
                setNotice(i18n.t('Permissions were reset to this profile. Adjust them below.'));
              }}
            >
              {roles.map((value) => (
                <option key={value} value={value} disabled={value === 'viewer' && user.partner}>
                  {i18n.t(roleLabels[value])}
                </option>
              ))}
            </select>
          </label>
          <span className={`pill${custom ? '' : ' tag'}`}>{i18n.t(custom ? 'Custom' : 'Same as profile')}</span>
        </div>
      </Panel>
      <Section
        title={i18n.t('Printer access')}
        count={
          allPrinters
            ? i18n.t('All printers')
            : selected.length
              ? i18n.t('{{count}} printers', { count: selected.length })
              : i18n.t('None')
        }
      >
        <p className="perm-hint">
          {i18n.t('Applies to everything tied to a printer: status, cameras, controls, history and rolls.')}
        </p>
        <div className="perm-printers" role="group" aria-label={i18n.t('Printer access')}>
          <label className="check">
            <input type="radio" name="reach" checked={allPrinters} onChange={() => setAllPrinters(true)} />{' '}
            {i18n.t('All printers, including new ones')}
          </label>
          <label className="check">
            <input type="radio" name="reach" checked={!allPrinters} onChange={() => setAllPrinters(false)} />{' '}
            {i18n.t('Only selected printers')}
          </label>
          {!allPrinters && (
            <div className="perm-printer-list">
              {printers.map((printer) => (
                <label className="check" key={printer.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(printer.id)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked ? [...selected, printer.id] : selected.filter((id) => id !== printer.id)
                      )
                    }
                  />{' '}
                  {printer.name}
                </label>
              ))}
              {!selected.length && <p className="perm-hint">{i18n.t('No printer selected: none will be visible.')}</p>}
            </div>
          )}
        </div>
      </Section>
      {GROUPS.map((group) => (
        <PermissionGroup key={group.id} group={group} claims={claims} change={change} toggleAll={toggleAll} />
      ))}
      <div className="perm-save">
        <div className="perm-notice" role="status">
          {notice || (!unchanged && i18n.t('Unsaved changes'))}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
        </div>
        <Button variant="ghost" onClick={discard} disabled={busy || unchanged}>
          {i18n.t('Discard')}
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={busy || unchanged}>
          {i18n.t('Save permissions')}
        </Button>
      </div>
    </div>
  );
}
