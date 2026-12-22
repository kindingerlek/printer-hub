import i18n from '../i18n';

// What to call a roll of a print: its Spoolman number when it has one.
export const rollName = (roll: string) =>
  roll.startsWith('spool:')
    ? '#' + roll.slice(6)
    : i18n.t(roll === 'unknown' ? 'Unrecorded roll' : 'Roll without Spoolman');
