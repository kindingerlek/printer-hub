import { useEffect, useState } from 'react';

// The username's hash (FNV-1a, folded to 24 bits) is the user's color: six hexadecimal digits.
export function userColor(username: string) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(username.trim().toLowerCase()))
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return '#' + ((hash >>> 24) ^ (hash & 0xffffff)).toString(16).padStart(6, '0');
}

// Black or white, whichever has more contrast on the color (WCAG relative luminance).
export function textOn(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? 'black' : 'white';
}

export function initials(name: string) {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  if (words.length < 2)
    return Array.from(words[0] || name)
      .slice(0, 2)
      .join('')
      .toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export function Avatar({ name, id, src }: { name: string; id?: string; src?: string | null }) {
  const [failed, setFailed] = useState<string>();
  const url = src === undefined && id ? '/api/auth/avatar/' + encodeURIComponent(id) + '?optional' : src;
  const color = userColor(name);
  return (
    <span className="avatar" aria-hidden="true" style={{ background: color, color: textOn(color), overflow: 'hidden' }}>
      {initials(name)}
      {url && failed !== url ? (
        <img loading="lazy" onError={() => setFailed(url)} src={url} alt="" className="avatar-photo" />
      ) : null}
    </span>
  );
}

// How a username that isn't saved yet will look. Waits for a pause in typing, as every letter gives another color.
export function ColorPreview({ username }: { username: string }) {
  const [settled, setSettled] = useState(username);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(username), 400);
    return () => clearTimeout(timer);
  }, [username]);
  const name = settled.trim().toLowerCase();
  return name ? <Avatar name={name} /> : <span className="avatar" aria-hidden="true" />;
}

export function Person({ name, id, src }: { name?: string | null; id?: string | null; src?: string | null }) {
  if (!name) return null;
  return (
    <span className="person-label">
      <Avatar name={name} id={id || undefined} src={src} />
      {name}
    </span>
  );
}
