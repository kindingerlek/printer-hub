import { useState } from 'react';
const colors = ['#854067', '#32654a', '#4a578c', '#8b4335', '#286771', '#70518a'];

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
  const seed = Array.from(id || name).reduce((hash, c) => (31 * hash + c.charCodeAt(0)) >>> 0, 0);
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={{ background: colors[seed % colors.length], color: 'white', overflow: 'hidden' }}
    >
      {initials(name)}
      {url && failed !== url ? (
        <img loading="lazy" onError={() => setFailed(url)} src={url} alt="" className="avatar-photo" />
      ) : null}
    </span>
  );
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
