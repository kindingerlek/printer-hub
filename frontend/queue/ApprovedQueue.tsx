import { Person } from '../components/Avatar';
import i18n from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { QueueItem } from '../types';
import { Thumbnail } from '../components/RequestCard';

type Drag = {
  id: string;
  source: number;
  target: number;
  pointerId: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  started: boolean;
};
type Props = {
  items: QueueItem[];
  canReorder: boolean;
  pendingId: string | null;
  disabled: boolean;
  onDrop: (id: string, target: number) => void;
  notify?: (message: string, error?: boolean) => void;
  onDragStateChange?: (dragging: boolean, dropped: boolean) => void;
};

export function moveQueueItem(items: QueueItem[], id: string, target: number): QueueItem[] {
  const source = items.findIndex((item) => item.id === id);
  if (source < 0 || !Number.isInteger(target) || target < 0 || target >= items.length || source === target)
    return items;
  const next = [...items],
    [item] = next.splice(source, 1);
  next.splice(target, 0, item);
  return next.map((entry, index) => ({ ...entry, position: index + 1 }));
}

export function dropIndex(midpoints: number[], y: number): number {
  const index = midpoints.findIndex((midpoint) => y < midpoint);
  return index === -1 ? midpoints.length : index;
}

export function ApprovedQueue({ items, canReorder, pendingId, disabled, onDrop, onDragStateChange, notify }: Props) {
  const list = useRef<HTMLOListElement>(null),
    rows = useRef(new Map<string, HTMLLIElement>()),
    active = useRef<Drag | null>(null),
    pointerStart = useRef({ x: 0, y: 0 }),
    previousRects = useRef(new Map<string, DOMRect>()),
    refocus = useRef<{ id: string; step: -1 | 1 } | null>(null),
    scrollFrame = useRef<number | null>(null),
    [drag, setDrag] = useState<Drag | null>(null),
    [announcement, setAnnouncement] = useState('');
  useEffect(
    () => () => {
      if (scrollFrame.current != null) cancelAnimationFrame(scrollFrame.current);
    },
    []
  );
  const updateDrag = (value: Drag | null) => {
    active.current = value;
    setDrag(value);
  };
  useEffect(() => {
    const cancelPointerDrag = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || active.current?.pointerId == null) return;
      event.preventDefault();
      updateDrag(null);
      onDragStateChange?.(false, false);
      setAnnouncement(i18n.t('Reordering cancelled.'));
    };
    window.addEventListener('keydown', cancelPointerDrag);
    return () => window.removeEventListener('keydown', cancelPointerDrag);
  }, [onDragStateChange]);
  const capturePositions = () => {
    previousRects.current = new Map([...rows.current].map(([id, element]) => [id, element.getBoundingClientRect()]));
  };
  useLayoutEffect(() => {
    if (!previousRects.current.size) return;
    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced)
      for (const [id, element] of rows.current) {
        const before = previousRects.current.get(id),
          after = element.getBoundingClientRect();
        if (before && before.top !== after.top && typeof element.animate === 'function')
          element.animate([{ transform: `translateY(${before.top - after.top}px)` }, { transform: 'translateY(0)' }], {
            duration: 200,
            easing: 'ease-out',
          });
      }
    previousRects.current.clear();
  }, [items]);
  // Reordering the DOM, or a button becoming disabled at an end, drops focus; keep it on the moved item until saved.
  useLayoutEffect(() => {
    const value = refocus.current;
    if (!value) return;
    if (!pendingId) refocus.current = null;
    const row = rows.current.get(value.id),
      focused = document.activeElement;
    if (!row || (focused && focused !== document.body && !row.contains(focused))) return;
    const button = (step: number) => row.querySelector<HTMLButtonElement>(`[data-step="${step}"]:not(:disabled)`);
    (button(value.step) || button(-value.step))?.focus();
  }, [items, pendingId]);
  function start(item: QueueItem, index: number, pointerId: number | null, x = 0, y = 0) {
    if (!item.id || disabled || active.current) return false;
    const element = rows.current.get(item.id),
      bounds = element?.getBoundingClientRect();
    if (!bounds) return false;
    pointerStart.current = { x, y };
    onDragStateChange?.(true, false);
    updateDrag({
      id: item.id,
      source: index,
      target: index,
      pointerId,
      x,
      y,
      width: bounds.width,
      height: bounds.height,
      label: item.title || 'Request',
      started: pointerId === null,
    });
    setAnnouncement(
      i18n.t('Picked up {{name}}. Position {{position}} of {{total}}.', {
        name: item.title || i18n.t('request'),
        position: index + 1,
        total: items.length,
      })
    );
    return true;
  }
  function locate(value: Drag, x: number, y: number): Drag {
    const remaining = items.filter((item) => item.id !== value.id),
      rects = remaining.map((item) => (item.id ? rows.current.get(item.id)?.getBoundingClientRect() : undefined));
    if (rects.some((rect) => !rect)) return { ...value, x, y };
    return {
      ...value,
      x,
      y,
      started: true,
      target: dropIndex(
        rects.map((rect) => rect!.top + rect!.height / 2),
        y
      ),
    };
  }
  function scrollNearEdge() {
    if (scrollFrame.current != null) return;
    const tick = () => {
      scrollFrame.current = null;
      const value = active.current;
      if (!value?.started || value.pointerId === null) return;
      const edge = 64,
        speed =
          value.y < edge
            ? -Math.ceil((edge - value.y) / 4)
            : value.y > window.innerHeight - edge
              ? Math.ceil((value.y - (window.innerHeight - edge)) / 4)
              : 0;
      if (!speed) return;
      window.scrollBy(0, speed);
      updateDrag(locate(value, value.x, value.y));
      scrollFrame.current = requestAnimationFrame(tick);
    };
    scrollFrame.current = requestAnimationFrame(tick);
  }
  function finish(value: Drag) {
    updateDrag(null);
    if (!value.started || value.source === value.target) {
      onDragStateChange?.(false, false);
      setAnnouncement(i18n.t('Reordering cancelled.'));
      return;
    }
    drop(value.id, value.label, value.target);
    onDragStateChange?.(false, true);
  }
  function drop(id: string, name: string, target: number) {
    capturePositions();
    setAnnouncement(i18n.t('Moved {{name}} to position {{position}}. Saving.', { name, position: target + 1 }));
    onDrop(id, target);
  }
  function step(item: QueueItem, index: number, by: -1 | 1) {
    if (!item.id || disabled || active.current) return;
    refocus.current = { id: item.id, step: by };
    drop(item.id, item.title || i18n.t('request'), index + by);
  }
  function handleKey(event: KeyboardEvent<HTMLButtonElement>, item: QueueItem, index: number) {
    const value = active.current;
    if (!value) {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        start(item, index, null);
      }
      return;
    }
    if (value.id !== item.id || value.pointerId !== null) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      updateDrag(null);
      onDragStateChange?.(false, false);
      setAnnouncement(i18n.t('Reordering cancelled.'));
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const target = Math.min(items.length - 1, Math.max(0, value.target + (event.key === 'ArrowUp' ? -1 : 1)));
      updateDrag({ ...value, target });
      setAnnouncement(
        i18n.t('{{name}}, position {{position}} of {{total}}.', {
          name: value.label,
          position: target + 1,
          total: items.length,
        })
      );
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      finish(value);
    }
  }
  const indicator = (() => {
    if (!drag?.started || !list.current) return null;
    const remaining = items.filter((item) => item.id !== drag.id),
      neighbor = remaining[drag.target] || remaining[remaining.length - 1],
      rect = neighbor?.id && rows.current.get(neighbor.id)?.getBoundingClientRect(),
      parent = list.current.getBoundingClientRect();
    if (!rect) return null;
    return (drag.target < remaining.length ? rect.top : rect.bottom) - parent.top;
  })();
  return (
    <>
      {items.length ? (
        <ol className="approved-queue" ref={list} aria-label={i18n.t('Approved requests queue')}>
          {items.map((item, index) => {
            const key = item.id || `private-${item.position}`,
              isPending = !!item.id && pendingId === item.id;
            return (
              <li
                key={key}
                ref={(element) => {
                  if (element && item.id) rows.current.set(item.id, element);
                  else if (item.id) rows.current.delete(item.id);
                }}
                className={`approved-queue-item${drag?.started && drag.id === item.id ? ' is-dragging' : ''}${isPending ? ' is-pending' : ''}`}
                aria-busy={isPending || undefined}
              >
                {canReorder && (
                  <button
                    type="button"
                    className="queue-handle"
                    disabled={disabled || !item.id || items.length < 2}
                    aria-label={i18n.t('Reorder {{name}}, position {{position}} of {{total}}', {
                      name: item.title || i18n.t('request'),
                      position: index + 1,
                      total: items.length,
                    })}
                    aria-describedby={items.length > 1 ? 'queue-reorder-instructions' : undefined}
                    aria-pressed={drag?.id === item.id || false}
                    onKeyDown={(event) => handleKey(event, item, index)}
                    onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
                      if (event.button !== 0) return;
                      if (start(item, index, event.pointerId, event.clientX, event.clientY))
                        event.currentTarget.setPointerCapture(event.pointerId);
                      else event.preventDefault();
                    }}
                    onPointerMove={(event) => {
                      const value = active.current;
                      if (!value || value.pointerId !== event.pointerId) return;
                      if (
                        !value.started &&
                        Math.hypot(event.clientX - pointerStart.current.x, event.clientY - pointerStart.current.y) < 5
                      )
                        return;
                      event.preventDefault();
                      updateDrag(locate(value, event.clientX, event.clientY));
                      scrollNearEdge();
                    }}
                    onPointerUp={(event) => {
                      const value = active.current;
                      if (value?.pointerId === event.pointerId)
                        finish(value.started ? locate(value, event.clientX, event.clientY) : value);
                    }}
                    onPointerCancel={() => {
                      updateDrag(null);
                      onDragStateChange?.(false, false);
                      setAnnouncement(i18n.t('Reordering cancelled.'));
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="9" cy="5" r="1.5" />
                      <circle cx="15" cy="5" r="1.5" />
                      <circle cx="9" cy="12" r="1.5" />
                      <circle cx="15" cy="12" r="1.5" />
                      <circle cx="9" cy="19" r="1.5" />
                      <circle cx="15" cy="19" r="1.5" />
                    </svg>
                  </button>
                )}
                <span className="queue-position">{index + 1}</span>
                {item.request && <Thumbnail item={item.request} notify={notify || (() => {})} />}
                <span className="queue-title">
                  <span className="queue-heading">
                    <span>
                      {item.title || i18n.t('Another member’s request')}
                      {item.mine && ` ${i18n.t('(yours)')}`}
                    </span>
                    <Person
                      name={item.ownerName || item.request?.ownerName}
                      id={item.ownerId || item.request?.ownerId}
                    />
                  </span>
                  {item.request && (
                    <span className="queue-details">
                      <span>{item.request.fileName}</span>
                      {item.request.notes && <span>{item.request.notes}</span>}
                      {item.request.decidedAt && (
                        <span>
                          {i18n.t('Approved on')}: {new Date(item.request.decidedAt).toLocaleString()}
                        </span>
                      )}
                      <span>
                        <span className={item.request.estimate ? 'request-meta-label' : undefined}>
                          {i18n.t('Estimated time')}:{' '}
                        </span>
                        {item.request.estimate || i18n.t('Not available')} ·{' '}
                        <span className={item.request.material ? 'request-meta-label' : undefined}>
                          {i18n.t('Material')}:{' '}
                        </span>
                        {item.request.material || i18n.t('Not available')}
                        {item.request.grams != null && ` · ${Number(item.request.grams.toFixed(2))} g`}
                      </span>
                    </span>
                  )}
                </span>
                {canReorder && items.length > 1 && (
                  <span className="queue-moves">
                    {([-1, 1] as const).map((by) => (
                      <button
                        key={by}
                        type="button"
                        className="queue-move"
                        data-step={by}
                        disabled={!item.id || !items[index + by]}
                        aria-disabled={disabled || undefined}
                        aria-label={i18n.t(by < 0 ? 'Move {{name}} up' : 'Move {{name}} down', {
                          name: item.title || i18n.t('request'),
                        })}
                        title={i18n.t(by < 0 ? 'Move up' : 'Move down')}
                        onClick={() => step(item, index, by)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d={by < 0 ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
                        </svg>
                      </button>
                    ))}
                  </span>
                )}
                {isPending && <span className="queue-saving">{i18n.t('Saving…')}</span>}
              </li>
            );
          })}
          {indicator != null && <li className="queue-placeholder" style={{ top: indicator }} aria-hidden="true" />}
        </ol>
      ) : (
        <p>{i18n.t('No approved requests in the queue.')}</p>
      )}
      {canReorder && items.length > 1 && (
        <p id="queue-reorder-instructions" className="queue-instructions">
          <span className="queue-hint-mouse">
            {i18n.t(
              'Drag the handle to reorder. With a keyboard, press Space, use the arrow keys, then press Enter to drop or Escape to cancel.'
            )}
          </span>
          <span className="queue-hint-touch">{i18n.t('Drag the handle or use the arrows to reorder.')}</span>
        </p>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </span>
      {drag?.started &&
        drag.pointerId !== null &&
        createPortal(
          <div
            className="queue-ghost"
            aria-hidden="true"
            style={{ left: drag.x + 12, top: drag.y + 12, width: drag.width, minHeight: drag.height }}
          >
            <span className="queue-ghost-icon">⠿</span>
            <span>{drag.label}</span>
          </div>,
          document.body
        )}
    </>
  );
}
