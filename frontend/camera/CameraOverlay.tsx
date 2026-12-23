import i18n from '../i18n';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { api } from '../api';
import { busyStatuses, degree, duration } from '../control/types';
import type { Slot, Spool } from '../control/types';
import { frameOf, timeline } from './timeline';
import type { LayerInfo, Timeline, TimelineJob } from './timeline';

export interface OverlayPrinter {
  id: string;
  status: string;
  online: boolean;
  job?: TimelineJob | null;
  temps?: Record<string, { cur?: number; target?: number }>;
  fans?: Record<string, number | null>;
  speed?: { kind: string; value: number; options?: { label: string; value: number }[] } | null;
  slots?: Slot[] | null;
}

const BOTTOM = 130; // px from the edge that bring up the bar
const SIDE = 90; // and the panel
const PANEL = 350; // the panel's own width, while it's open
const CARD = 264;
const WIDE_CARD = 380; // picture beside the text, where height is short
const HIDE_MS = 4000;
const CARD_MS = 3000; // the card stays this long after the finger is lifted

const statusLabels: Record<string, string> = {
  preparing: 'Preparing',
  heating: 'Heating',
  printing: 'Printing',
  pausing: 'Pausing',
  paused: 'Paused',
  cancelling: 'Cancelling',
  busy: 'Busy',
};
const grams = (value: number | null) =>
  value == null ? '—' : value.toLocaleString(i18n.language, { maximumFractionDigits: value < 100 ? 1 : 0 });
const material = (used: number | null, total: number | null, rough: boolean) =>
  total == null ? '—' : `${rough ? '≈ ' : ''}${grams(used)} / ${grams(total)} g`;
// "14:32", or "Tue 14:32" on another day.
export function clockTime(at: number | null, now: number) {
  if (at == null) return '—';
  const date = new Date(at);
  const sameDay = date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(i18n.language, {
    ...(sameDay ? {} : { weekday: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

function useFullscreen(root: RefObject<HTMLElement | null>) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const check = () => {
      const cam = root.current?.parentElement;
      const current =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement;
      setFull(!!cam && (current === cam || cam.classList.contains('window-full')));
    };
    const events: [EventTarget, string][] = [
      [document, 'fullscreenchange'],
      [document, 'webkitfullscreenchange'],
      [window, 'hub:camera-fullscreen'],
    ];
    for (const [target, name] of events) target.addEventListener(name, check);
    return () => {
      for (const [target, name] of events) target.removeEventListener(name, check);
    };
  }, []);
  return full;
}

type Layout = 'wide' | 'short' | 'tall' | 'inline'; // inline: on the page, not fullscreen
type Stage = HTMLElement & { stage?: number | null; crop?: { w: number; h: number } | null };
declare global {
  interface Window {
    layoutCrop?: (camera: HTMLElement) => void;
  }
}

// A phone on its side has room for one thing at a time; upright, there is
// space below the picture for everything.
export const layoutFor = (width: number, height: number): Layout =>
  height > width && width <= 700 ? 'tall' : height <= 500 ? 'short' : 'wide';

function useLayout(root: RefObject<HTMLElement | null>, on: boolean) {
  const [size, setSize] = useState<{ layout: Layout; stage: number }>({ layout: 'wide', stage: 0 });
  useEffect(() => {
    const cam = root.current?.parentElement as Stage | null | undefined;
    if (!on || !cam) return;
    const check = () => {
      const { clientWidth: width, clientHeight: height } = cam;
      const media = cam.querySelector<HTMLImageElement | HTMLVideoElement | HTMLCanvasElement>(
        ':scope > img, :scope > video, :scope > canvas'
      );
      const [w, h] =
        media instanceof HTMLVideoElement
          ? [media.videoWidth, media.videoHeight]
          : media instanceof HTMLCanvasElement
            ? [media.width, media.height]
            : [media?.naturalWidth || 0, media?.naturalHeight || 0];
      const ratio = w && h ? (h * (cam.crop?.h || 1)) / (w * (cam.crop?.w || 1)) : 9 / 16;
      const next = {
        layout: layoutFor(width, height),
        stage: Math.round(Math.min(width * ratio, height * 0.45)),
      };
      setSize((old) => (old.layout === next.layout && old.stage === next.stage ? old : next));
    };
    const observer = new ResizeObserver(check);
    observer.observe(cam);
    // These don't bubble, but can be caught on the way down.
    cam.addEventListener('load', check, true);
    cam.addEventListener('loadedmetadata', check, true);
    check();
    return () => {
      observer.disconnect();
      cam.removeEventListener('load', check, true);
      cam.removeEventListener('loadedmetadata', check, true);
    };
  }, [on]);
  return size;
}

// Keeps the picture to the top of the screen while there is something below it.
function useStage(root: RefObject<HTMLElement | null>, height: number | null) {
  useEffect(() => {
    const cam = root.current?.parentElement as Stage | null | undefined;
    if (!cam || !height) return;
    cam.stage = height;
    cam.dataset.stage = '';
    cam.style.setProperty('--stage', `${height}px`);
    window.layoutCrop?.(cam);
    return () => {
      cam.stage = null;
      delete cam.dataset.stage;
      cam.style.removeProperty('--stage');
      window.layoutCrop?.(cam);
    };
  }, [height]);
}

// What is showing. The mouse brings up the edge it is at. A tap shows or hides
// the timeline, which goes away by itself unless it's in use.
function useControls(root: RefObject<HTMLElement | null>, on: boolean, layout: Layout) {
  const [mouse, setMouse] = useState({ bottom: false, side: false });
  const [touch, setTouch] = useState({ on: false, open: false, details: false, held: false, at: 0 });
  const [away, setAway] = useState(false); // upright: everything is showing until a tap
  const tall = layout === 'tall',
    short = layout === 'short',
    inline = layout === 'inline';
  useEffect(() => {
    const cam = root.current?.parentElement;
    if (!on || !cam) return;
    const set = (bottom: boolean, side: boolean) =>
      setMouse((old) => (old.bottom === bottom && old.side === side ? old : { bottom, side }));
    let open = false;
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      setTouch((old) => (old.on ? { on: false, open: false, details: false, held: false, at: 0 } : old));
      const box = cam.getBoundingClientRect();
      // The corner belongs to the edge the mouse came from, so all of the panel can be reached.
      const bottom = event.clientY > box.bottom - (inline ? Math.min(BOTTOM, box.height * 0.45) : BOTTOM);
      open = !inline && event.clientX > box.right - (open ? PANEL : SIDE) && (open || !bottom);
      set(bottom && !open, open);
    };
    const leave = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      open = false;
      set(false, false);
    };
    const hold = (held: boolean) => (event: PointerEvent) => {
      if (event.pointerType === 'mouse') return;
      open = false;
      set(false, false);
      setTouch((old) => ({ ...old, on: true, held, at: Date.now() }));
    };
    const down = hold(true),
      up = hold(false);
    const tap = (event: MouseEvent) => {
      const type = (event as PointerEvent).pointerType;
      if (type ? type === 'mouse' : !matchMedia('(hover: none)').matches) return;
      if ((event.target as HTMLElement).closest('button, .cam-timeline, .cam-panel, .cam-slot')) return;
      if (tall) setAway((old) => !old);
      // Beside the docked panel, a tap only closes the panel.
      else
        setTouch((old) => ({
          ...old,
          on: true,
          open: (short && old.details) || !old.open,
          details: false,
          at: Date.now(),
        }));
    };
    cam.addEventListener('pointermove', move);
    cam.addEventListener('pointerleave', leave);
    cam.addEventListener('pointerdown', down);
    cam.addEventListener('pointerup', up);
    cam.addEventListener('pointercancel', up);
    cam.addEventListener('click', tap);
    return () => {
      cam.removeEventListener('pointermove', move);
      cam.removeEventListener('pointerleave', leave);
      cam.removeEventListener('pointerdown', down);
      cam.removeEventListener('pointerup', up);
      cam.removeEventListener('pointercancel', up);
      cam.removeEventListener('click', tap);
      set(false, false);
      setAway(false);
    };
  }, [on, tall, short, inline]);
  useEffect(() => {
    if (!on) setTouch({ on: false, open: false, details: false, held: false, at: 0 });
  }, [on]);
  const waiting = touch.open && !touch.details && !touch.held;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setTouch((old) => ({ ...old, open: false })), HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, touch.at]);
  return {
    bar: tall ? !away : mouse.bottom || touch.open,
    panel: tall ? !away : mouse.side || (touch.open && touch.details),
    touch: touch.on,
    held: touch.held,
    details: touch.details,
    toggleDetails: () => setTouch((old) => ({ ...old, details: !old.details, at: Date.now() })),
  };
}

function useLayers(id: string, on: boolean, job: TimelineJob | null | undefined) {
  const [info, setInfo] = useState<LayerInfo | null>(null);
  const file = job?.file,
    layer = job?.layer;
  const making = info?.status === 'making';
  useEffect(() => setInfo(null), [id, file]);
  useEffect(() => {
    if (!on) return;
    let active = true;
    const load = () =>
      api<LayerInfo>(`/api/printers/${encodeURIComponent(id)}/layers`).then(
        (value) => active && setInfo(value),
        () => {} // asked again soon
      );
    void load();
    const timer = window.setInterval(load, making ? 2000 : 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id, file, on, making]);
  // A layer that starts while this is open counts right away.
  const last = useRef<number | undefined>(undefined);
  useEffect(() => {
    const before = last.current;
    last.current = layer;
    if (!layer || !before || layer <= before) return;
    setInfo((old) =>
      old?.times && !old.times.some(([known]) => known === layer)
        ? { ...old, times: [...old.times, [layer, Date.now()]] }
        : old
    );
  }, [layer]);
  return info;
}

function useSpools() {
  const [spools, setSpools] = useState<Spool[]>(() => window.ControlBridge?.spools() || []);
  useEffect(() => {
    const update = () => setSpools(window.ControlBridge.spools());
    window.addEventListener('hub:spools', update);
    return () => window.removeEventListener('hub:spools', update);
  }, []);
  return spools;
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

// While a finger moves quickly, only the picture it is at now is worth fetching:
// one download at a time, and the last one shown until the next is there.
function usePicture(src: string) {
  const [shown, setShown] = useState(src);
  const wanted = useRef(src),
    loading = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    wanted.current = src;
    const next = () => {
      const url = wanted.current,
        image = new Image();
      loading.current = true;
      const done = (ok: boolean) => {
        loading.current = false;
        if (!alive.current) return;
        if (ok) setShown(url);
        if (wanted.current !== url) next();
      };
      image.onload = () => done(true);
      image.onerror = () => done(false);
      image.src = url;
    };
    if (!loading.current && src !== shown) next();
  }, [src]);
  return shown;
}

function Picture({ src, alt }: { src: string; alt: string }) {
  return <img alt={alt} src={usePicture(src)} />;
}

// Nothing at all when there is no G-code to draw it from.
function LayerPicture({
  id,
  info,
  layer,
  layers,
}: {
  id: string;
  info: LayerInfo | null;
  layer: number;
  layers: number;
}) {
  if (!info || info.status === 'none') return null;
  const frame = info.frames ? frameOf(layer, layers, info.frames) : 0;
  if (!info.frames || frame >= (info.done || 0))
    return info.status === 'making' ? (
      <div className="cam-layer-picture">
        <span>{i18n.t('Making the preview…')}</span>
      </div>
    ) : null;
  return (
    <div className="cam-layer-picture">
      <Picture
        key={info.job}
        alt={i18n.t('The part up to layer {{layer}}', { layer })}
        src={`/api/printers/${encodeURIComponent(id)}/layers/${frame}?job=${encodeURIComponent(info.job || '')}`}
      />
    </div>
  );
}

const layerText = (layer: number | null, layers: number) =>
  layer && layers ? i18n.t('Layer {{layer}} of {{layers}}', { layer, layers }) : null;

export function HoverCard({
  id,
  info,
  line,
  point,
  now,
}: {
  id: string;
  info: LayerInfo | null;
  line: Timeline;
  point: number;
  now: number;
}) {
  const moment = line.at(point);
  const about = moment.recorded ? '' : '≈ ';
  const away = moment.at == null ? null : Math.abs(moment.at - now) / 1000;
  return (
    <>
      {moment.layer && <LayerPicture id={id} info={info} layer={moment.layer} layers={line.layers} />}
      <div className="cam-card-text">
        <p className="cam-card-title">
          <strong>{Math.round(moment.percent)}%</strong>
          <span>{layerText(moment.layer, line.layers)}</span>
        </p>
        <dl>
          <Row label={i18n.t('Material')}>{material(moment.grams, line.totalGrams, moment.roughGrams)}</Row>
          {moment.printed ? (
            <Row label={i18n.t('Printed at')}>
              {about}
              {clockTime(moment.at, now)}
              {away != null && <small> {i18n.t('{{time}} ago', { time: duration(away) })}</small>}
            </Row>
          ) : (
            <>
              <Row label={i18n.t('Time until then')}>{duration(away)}</Row>
              <Row label={i18n.t('Expected at')}>{clockTime(moment.at, now)}</Row>
            </>
          )}
        </dl>
      </div>
    </>
  );
}

// Upright phones: the print now, in the place where the card shows while dragging.
function NowCard({
  printer,
  info,
  line,
  now,
}: {
  printer: OverlayPrinter;
  info: LayerInfo | null;
  line: Timeline;
  now: number;
}) {
  return (
    <>
      {line.current && <LayerPicture id={printer.id} info={info} layer={line.current} layers={line.layers} />}
      <div className="cam-card-text">
        <p className="cam-card-title">
          <strong>{Math.round(printer.job?.progress || 0)}%</strong>
          <span>{layerText(line.current, line.layers)}</span>
        </p>
        <dl>
          <Row label={i18n.t('Material')}>{material(line.grams, line.totalGrams, line.roughGrams)}</Row>
          <Row label={i18n.t('Remaining')}>{duration(line.remaining)}</Row>
          <Row label={i18n.t('Finishes')}>{clockTime(line.finish, now)}</Row>
        </dl>
      </div>
    </>
  );
}

type Hover = { point: number; left: number } | null;

function TimelineBar({
  printer,
  info,
  line,
  now,
  layout,
  controls,
  hover,
  setHover,
}: {
  printer: OverlayPrinter;
  info: LayerInfo | null;
  line: Timeline;
  now: number;
  layout: Layout;
  controls: ReturnType<typeof useControls>;
  hover: Hover;
  setHover: (hover: Hover) => void;
}) {
  const progress = printer.job?.progress || 0,
    width = layout === 'short' || layout === 'inline' ? WIDE_CARD : CARD;
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    const track = event.currentTarget;
    if (event.type === 'pointerdown' && event.pointerType !== 'mouse') track.setPointerCapture(event.pointerId);
    const box = track.getBoundingClientRect(),
      x = Math.min(box.width, Math.max(0, event.clientX - box.left)),
      half = Math.min(width, box.width) / 2;
    setHover({ point: box.width ? x / box.width : 0, left: Math.min(box.width - half, Math.max(half, x)) });
  };
  return (
    <div className={`cam-timeline${controls.bar ? ' shown' : ''}`}>
      <div
        className="cam-track"
        role="progressbar"
        aria-label={i18n.t('Print progress')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress)}
        onPointerDown={follow}
        onPointerMove={follow}
        onPointerLeave={(event) => event.pointerType === 'mouse' && setHover(null)}
      >
        <div className="cam-rail">
          {hover && <div className="cam-hovered" style={{ width: `${hover.point * 100}%` }} />}
          <div className="cam-done" style={{ width: `${line.position * 100}%` }} />
        </div>
        {hover && <div className="cam-knob" style={{ left: `${hover.point * 100}%` }} />}
        {hover && layout !== 'tall' && (
          <div className="cam-card cam-glass" style={{ left: hover.left, width }}>
            <HoverCard id={printer.id} info={info} line={line} point={hover.point} now={now} />
          </div>
        )}
      </div>
      {/* On the page, the printer's own panel already says this. */}
      {layout !== 'tall' && layout !== 'inline' && !(layout === 'short' && controls.panel) && (
        <div className="cam-foot">
          <p className="cam-summary">
            <span>
              {[`${Math.round(progress)}%`, layerText(line.current, line.layers), printer.job?.file]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {line.remaining != null && (
              <span>
                {i18n.t('{{time}} left', { time: duration(line.remaining) })} · {i18n.t('Finishes')}{' '}
                {clockTime(line.finish, now)}
              </span>
            )}
          </p>
          {controls.touch && (
            <button
              type="button"
              className="cam-details"
              aria-expanded={controls.details}
              onClick={controls.toggleDetails}
            >
              {i18n.t('Details')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// The filament being printed, and whether its roll lasts.
function filamentInUse(printer: OverlayPrinter, line: Timeline, spools: Spool[]) {
  const planned = [...new Set(line.slots)];
  const slot = printer.job?.filamentTelemetry?.slot ?? (printer.slots ? (planned.length === 1 ? planned[0] : null) : 0);
  if (slot == null) return null;
  const loaded = printer.slots?.find((item) => item.index === slot),
    roll = spools.find((item) => item.printerId === printer.id && item.slot === slot),
    use = line.slot(slot),
    name = [roll?.brand, roll?.material || loaded?.type].filter(Boolean).join(' '),
    color = loaded?.color || roll?.color;
  if (!name && !color && !roll) return null;
  // Spoolman's weight only goes down once the print is recorded.
  const left =
    roll?.remainingGrams == null ? null : Math.max(0, roll.remainingGrams - (roll.spoolmanId ? use?.used || 0 : 0));
  return { slot, use, name, color, left, enough: left != null && use ? left >= use.needed : null };
}

const Enough = ({ enough }: { enough: boolean }) => (
  <p className={enough ? 'cam-enough' : 'cam-short'}>
    {enough ? i18n.t('Enough to finish') : i18n.t('Not enough to finish')}
  </p>
);

function FilamentRows({ printer, line, spools }: { printer: OverlayPrinter; line: Timeline; spools: Spool[] }) {
  const filament = filamentInUse(printer, line, spools);
  if (!filament) return null;
  const { slot, use, name, color, left, enough } = filament;
  return (
    <section>
      <h4>{i18n.t('Filament in use')}</h4>
      <p className="cam-filament">
        {color && <span className="cam-swatch" style={{ background: `rgb(${color.join(' ')})` }} />}
        <span>
          {name || '—'}
          {printer.slots && <small> {i18n.t('Slot {{slot}}', { slot: slot + 1 })}</small>}
        </span>
      </p>
      <dl>
        {left != null && <Row label={i18n.t('Left on the roll')}>≈ {grams(left)} g</Row>}
        {use && <Row label={i18n.t('Still needed')}>≈ {grams(use.needed)} g</Row>}
      </dl>
      {enough != null && <Enough enough={enough} />}
    </section>
  );
}

const tempLabels: Record<string, string> = { nozzle: 'Nozzle', bed: 'Bed', chamber: 'Chamber' };
const fanLabels: Record<string, string> = { part: 'Part fan', aux: 'Aux fan', chamber: 'Chamber fan' };

export function LayerPanel({
  printer,
  info,
  line,
  spools,
  now,
  shown,
  layout = 'wide',
  close,
}: {
  printer: OverlayPrinter;
  info: LayerInfo | null;
  line: Timeline;
  spools: Spool[];
  now: number;
  shown: boolean;
  layout?: Layout;
  close?: () => void;
}) {
  const { plan, current } = line,
    job = printer.job || {},
    { speed } = printer;
  const z = plan && current ? plan.z[current - 1] : null,
    below = plan && current && current > 1 ? plan.z[current - 2] : 0;
  const speedText =
    speed &&
    (speed.kind === 'percent'
      ? `${speed.value}%`
      : i18n.t(speed.options?.find((option) => option.value === speed.value)?.label || String(speed.value)));
  const fans = Object.entries(printer.fans || {}).filter(([, value]) => value != null);
  // On a phone, what matters most comes first and the picture is elsewhere.
  const brief = layout === 'short',
    enough = brief ? filamentInUse(printer, line, spools)?.enough : null;
  const height = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 2 });
  return (
    <aside className={`cam-panel cam-glass${shown ? ' shown' : ''}`} aria-hidden={!shown}>
      {layout !== 'tall' && (
        <header>
          <span>{job.stage ? i18n.t(job.stage) : i18n.t(statusLabels[printer.status] || printer.status)}</span>
          <strong>{Math.round(job.progress || 0)}%</strong>
          {close && (
            <button type="button" className="cam-panel-close" aria-label={i18n.t('Close details')} onClick={close}>
              ✕
            </button>
          )}
        </header>
      )}
      {layout === 'wide' && shown && current && (
        <LayerPicture id={printer.id} info={info} layer={current} layers={line.layers} />
      )}
      <section>
        <h4>{layerText(current, line.layers) || i18n.t('Layer')}</h4>
        <dl>
          <Row label={i18n.t('Material')}>{material(line.grams, line.totalGrams, line.roughGrams)}</Row>
          {brief && <Row label={i18n.t('Remaining')}>{duration(line.remaining)}</Row>}
        </dl>
        {enough != null && <Enough enough={enough} />}
        <dl>
          {z != null && (
            <>
              <Row label={i18n.t('Height')}>
                {height(z)} / {height(plan!.z[plan!.layers - 1])} mm
              </Row>
              <Row label={i18n.t('Layer thickness')}>{height(z - below)} mm</Row>
            </>
          )}
          {line.layerStarted != null && (
            <Row label={i18n.t('Layer started at')}>{clockTime(line.layerStarted, now)}</Row>
          )}
          {line.layerSeconds != null && (
            <Row label={i18n.t('Expected layer time')}>
              {line.layerSeconds < 60 ? `${Math.max(1, Math.round(line.layerSeconds))}s` : duration(line.layerSeconds)}
            </Row>
          )}
        </dl>
      </section>
      <section>
        <h4>{i18n.t('Time')}</h4>
        <dl>
          <Row label={i18n.t('Elapsed')}>{duration(job.elapsed)}</Row>
          <Row label={i18n.t('Remaining')}>{duration(line.remaining)}</Row>
          <Row label={i18n.t('Finishes')}>{clockTime(line.finish, now)}</Row>
        </dl>
      </section>
      <section>
        <h4>{i18n.t('Machine')}</h4>
        <dl>
          {Object.entries(printer.temps || {}).map(([key, temp]) => (
            <Row key={key} label={i18n.t(tempLabels[key] || key)}>
              {degree(temp.cur)}
              {temp.target ? <small> / {degree(temp.target)}</small> : null}
            </Row>
          ))}
          {fans.map(([key, value]) => (
            <Row key={key} label={i18n.t(fanLabels[key] || key)}>
              {Math.round(value!)}%
            </Row>
          ))}
          {speedText && <Row label={i18n.t('Speed')}>{speedText}</Row>}
        </dl>
      </section>
      <FilamentRows printer={printer} line={line} spools={spools} />
    </aside>
  );
}

// Over a camera in fullscreen: the print's timeline at the bottom edge and the
// current layer at the right one. On an upright phone, below the picture.
// With `inline`, the timeline also works outside fullscreen, with or without a picture.
export function CameraOverlay({ printer, inline = false }: { printer: OverlayPrinter; inline?: boolean }) {
  const root = useRef<HTMLDivElement>(null),
    full = useFullscreen(root),
    on = (full || inline) && printer.online && !!printer.job && busyStatuses.includes(printer.status),
    { layout: fullLayout, stage } = useLayout(root, on && full),
    layout: Layout = full ? fullLayout : 'inline',
    controls = useControls(root, on, layout),
    // On the page, the layers are only worth asking for (and drawing) once the bar is up.
    info = useLayers(printer.id, on && (full || controls.bar), printer.job),
    spools = useSpools(),
    [hover, setHover] = useState<Hover>(null);
  const tall = layout === 'tall';
  useStage(root, on && tall && controls.bar ? stage : null);
  useEffect(() => {
    if (!on || !controls.bar) setHover(null);
  }, [on, controls.bar]);
  useEffect(() => {
    if (!hover || !controls.touch || controls.held) return;
    const timer = window.setTimeout(() => setHover(null), CARD_MS);
    return () => window.clearTimeout(timer);
  }, [hover, controls.touch, controls.held]);
  const docked = on && layout === 'short' && controls.panel;
  // The bar has another width now, so the card would be out of place.
  useEffect(() => setHover(null), [layout, stage, docked]);
  const now = Date.now();
  const line = on ? timeline(info, printer.job!, now) : null;
  return (
    <div
      ref={root}
      className="cam-info"
      data-layout={layout}
      data-touch={controls.touch || undefined}
      data-docked={docked || undefined}
    >
      {line && (
        <>
          {tall && controls.bar && (
            <div className="cam-slot">
              {hover ? (
                <HoverCard id={printer.id} info={info} line={line} point={hover.point} now={now} />
              ) : (
                <NowCard printer={printer} info={info} line={line} now={now} />
              )}
            </div>
          )}
          <TimelineBar
            printer={printer}
            info={info}
            line={line}
            now={now}
            layout={layout}
            controls={controls}
            hover={hover}
            setHover={setHover}
          />
          {full && (
            <LayerPanel
              printer={printer}
              info={info}
              line={line}
              spools={spools}
              now={now}
              layout={layout}
              shown={controls.panel}
              close={docked && controls.touch ? controls.toggleDetails : undefined}
            />
          )}
        </>
      )}
    </div>
  );
}
