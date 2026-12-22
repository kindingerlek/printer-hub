import { Person } from '../components/Avatar';
import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { LibraryItem, ShareLevel } from './types';

export type Person = { id: string; username: string; library: boolean };

export function ShareFields({
  people,
  everyone,
  users,
  change,
  none = i18n.t('Not shared'),
}: {
  people: Person[];
  everyone: ShareLevel | '';
  users: Record<string, ShareLevel>;
  change: (everyone: ShareLevel | '', users: Record<string, ShareLevel>) => void;
  none?: string;
}) {
  const level = (name: string, value: ShareLevel | '', set: (value: ShareLevel | '') => void) => (
    <select
      className="small"
      aria-label={i18n.t('Access of {{name}}', { name })}
      value={value}
      onChange={(event) => set(event.target.value as ShareLevel | '')}
    >
      <option value="">{none}</option>
      <option value="use">{i18n.t('View and use')}</option>
      <option value="edit">{i18n.t('Collaborate')}</option>
    </select>
  );
  return (
    <ul className="lib-share">
      <li>
        <span>
          <strong>{i18n.t('Everyone')}</strong>
          <span className="lib-sub">{i18n.t('All users with library access, including future ones')}</span>
        </span>
        {level(i18n.t('Everyone'), everyone, (value) => change(value, users))}
      </li>
      {people.map((person) => (
        <li key={person.id}>
          <span>
            <Person name={person.username} id={person.id} />
            {!person.library && <span className="lib-sub">{i18n.t('Has no library access yet')}</span>}
          </span>
          {level(person.username, users[person.id] || '', (value) => {
            const { [person.id]: _, ...rest } = users;
            change(everyone, value ? { ...rest, [person.id]: value } : rest);
          })}
        </li>
      ))}
    </ul>
  );
}

export function ShareDialog({ item, close }: { item: LibraryItem; close: () => void }) {
  const [people, setPeople] = useState<Person[] | null>(null),
    [everyone, setEveryone] = useState<ShareLevel | ''>(item.shares?.everyone || ''),
    [users, setUsers] = useState<Record<string, ShareLevel>>(item.shares?.users || {}),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<Person[]>('/api/library/people')
      .then((list) => {
        if (active) setPeople(list.filter((person) => person.id !== item.ownerId));
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [item.ownerId]);
  return (
    <Modal titleId="lib-share-title" onClose={close} busy={busy}>
      <Modal.Body>
        <h3 id="lib-share-title">{i18n.t('Share {{name}}', { name: item.name })}</h3>
        <p className="dlg-hint">
          {i18n.t(
            'View and use opens the current version, to download, slice or print as their permissions allow. Collaborate also adds versions and shows the full history.'
          )}
        </p>
        {people && (
          <ShareFields
            people={people}
            everyone={everyone}
            users={users}
            change={(nextEveryone, nextUsers) => {
              setEveryone(nextEveryone);
              setUsers(nextUsers);
            }}
          />
        )}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <Modal.Actions>
          <Button variant="ghost" onClick={close} disabled={busy}>
            {i18n.t('Cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !people}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await api(`/api/library/${encodeURIComponent(item.id)}/shares`, 'PUT', {
                  everyone: everyone || null,
                  users,
                });
                close();
              } catch (err) {
                setError((err as Error).message);
                setBusy(false);
              }
            }}
          >
            {i18n.t('Save')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}
