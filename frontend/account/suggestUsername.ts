// The username a name gives: first.last, or a variation when that is taken. Empty if the name has no usable letters.
export function suggestUsername(name: string, taken: string[] = []) {
  const parts = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .map((part) => part.replace(/[^a-z]/g, ''))
    .filter(Boolean);
  if (!parts.length) return '';
  const first = parts[0],
    last = parts.length > 1 ? parts[parts.length - 1] : '';
  const middle = parts.slice(1, -1).join('');
  const base = (prefix: string) => (first + (last ? '.' + prefix + last : '')).slice(0, 32);
  for (let i = 0; i <= middle.length; i++) {
    const candidate = base(middle.slice(0, i));
    if (!taken.includes(candidate)) return candidate;
  }
  for (let i = 0; i < 256; i++) {
    const candidate = base(middle).slice(0, 29) + '-' + i.toString(16).padStart(2, '0');
    if (!taken.includes(candidate)) return candidate;
  }
  return '';
}
