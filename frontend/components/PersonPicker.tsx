import type { ReactNode } from 'react';
import { Avatar } from './Avatar';
import { SearchPicker, search } from './SearchPicker';
import i18n from '../i18n';

export type PersonOption = { id: string; username: string };

export const findPeople = <T extends PersonOption>(people: T[], query: string): T[] =>
  search(people, query, (person) => person.username);

export function PersonPicker({
  people,
  pick,
  ...rest
}: {
  label: string;
  people: PersonOption[];
  value?: string;
  pick: (person: PersonOption) => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <SearchPicker
      {...rest}
      placeholder={i18n.t('Search partners')}
      none={i18n.t('No partners found')}
      options={people.map((person) => ({
        id: person.id,
        text: person.username,
        content: (
          <>
            <Avatar id={person.id} name={person.username} />
            <span>{person.username}</span>
          </>
        ),
      }))}
      pick={(id) => pick(people.find((person) => person.id === id)!)}
    />
  );
}
