import i18n from '../i18n';
import { useRef, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { FullscreenButton } from '../components/FullscreenButton';
import { CameraEmpty } from '../camera/CameraEmpty';
import { CameraOverlay } from '../camera/CameraOverlay';
import type { ControlPrinter } from './types';

type Crop = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };
const full: Crop = { x: 0, y: 0, w: 1, h: 1 };
export function frameBounds(width: number, height: number, containerWidth: number, containerHeight: number) {
  if (!width || !height) return null;
  const scale = Math.min(containerWidth / width, containerHeight / height);
  return {
    x: (containerWidth - width * scale) / 2,
    y: (containerHeight - height * scale) / 2,
    w: width * scale,
    h: height * scale,
  };
}
export function cameraFrame(element: HTMLElement) {
  const media = element.querySelector<HTMLImageElement | HTMLVideoElement | HTMLCanvasElement>(
    ':scope > img, :scope > video, :scope > canvas'
  );
  if (media instanceof HTMLCanvasElement)
    return frameBounds(media.width, media.height, element.clientWidth, element.clientHeight);
  const width = media instanceof HTMLImageElement ? media.naturalWidth : media?.videoWidth;
  const height = media instanceof HTMLImageElement ? media.naturalHeight : media?.videoHeight;
  return frameBounds(width || 0, height || 0, element.clientWidth, element.clientHeight);
}
export function CameraPanel({ printer }: { printer: ControlPrinter }) {
  const cam = useRef<HTMLDivElement>(null),
    start = useRef<Point | null>(null),
    [crop, setCrop] = useState<Crop | null>(null),
    [frame, setFrame] = useState<ReturnType<typeof cameraFrame>>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const end = (value: Crop | null | undefined = printer.cameraCrop) => {
    setCrop(null);
    setError('');
    window.ControlBridge.editingCrop(false);
    window.ControlBridge.applyCrop(value || null);
  };
  const save = async (value: Crop | null) => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/printer-setup/${encodeURIComponent(printer.id)}`, 'PATCH', { cameraCrop: value });
      window.ControlBridge.savedCrop(value);
      end(value);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const point = (event: React.PointerEvent, box: NonNullable<ReturnType<typeof cameraFrame>>) => {
    const bounds = cam.current!.getBoundingClientRect(),
      clamp = (value: number) => Math.min(1, Math.max(0, value));
    return {
      x: clamp((event.clientX - bounds.left - box.x) / box.w),
      y: clamp((event.clientY - bounds.top - box.y) / box.h),
    };
  };
  return (
    <div className="ctl-cam-wrap">
      {/* app.js keeps its own classes on this element, so className must never change. */}
      <div ref={cam} className="cam ctl-cam" data-editing-crop={crop ? '' : undefined}>
        <CameraEmpty onReload={() => window.ControlBridge.reloadCamera()} />
        <FullscreenButton onClick={() => window.ControlBridge.fullscreen()} />
        {may('printers:manage') && (
          <button
            className="cam-crop"
            type="button"
            title={i18n.t('Show only part of the camera image, e.g. the build plate')}
            onClick={() => {
              const box = cam.current && cameraFrame(cam.current);
              if (!box) {
                setError(i18n.t('Wait for the camera picture first'));
                return;
              }
              setError('');
              setFrame(box);
              setCrop(printer.cameraCrop ? { ...printer.cameraCrop } : full);
              window.ControlBridge.editingCrop(true);
              window.ControlBridge.applyCrop(null);
            }}
          >
            {i18n.t('Crop')}
          </button>
        )}
        {!crop && <CameraOverlay printer={printer} inline />}
        {crop && frame && (
          <div
            className="crop-editor"
            onPointerDown={(event) => {
              if ((event.target as HTMLElement).closest('.crop-bar') || !cam.current) return;
              const box = cameraFrame(cam.current);
              if (!box) return;
              setFrame(box);
              start.current = point(event, box);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!start.current || !cam.current) return;
              const box = cameraFrame(cam.current);
              if (!box) return;
              const p = point(event, box),
                origin = start.current;
              setCrop({
                x: Math.min(origin.x, p.x),
                y: Math.min(origin.y, p.y),
                w: Math.abs(p.x - origin.x),
                h: Math.abs(p.y - origin.y),
              });
            }}
            onPointerUp={() => {
              start.current = null;
              setCrop((current) => (current && (current.w < 0.05 || current.h < 0.05) ? full : current));
            }}
          >
            <div
              className="crop-box"
              style={{
                left: frame.x + crop.x * frame.w,
                top: frame.y + crop.y * frame.h,
                width: crop.w * frame.w,
                height: crop.h * frame.h,
              }}
            />
            <div className="crop-bar">
              <span className="crop-hint">{i18n.t('Drag over the image to choose what to show')}</span>
              <button className="btn small ghost" type="button" disabled={busy} onClick={() => void save(null)}>
                {i18n.t('Full frame')}
              </button>
              <button className="btn small ghost" type="button" disabled={busy} onClick={() => end()}>
                {i18n.t('Cancel')}
              </button>
              <button className="btn small primary" type="button" disabled={busy} onClick={() => void save(crop)}>
                {i18n.t('Save')}
              </button>
            </div>
          </div>
        )}
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
