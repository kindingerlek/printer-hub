import i18n from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { LibraryItem } from '../library/types';
import { GcodePreview } from '@chestnutlabs/gcode-preview-react';
import type { GcodePreviewProps } from '@chestnutlabs/gcode-preview-react';
import { ModelViewer } from '@chestnutlabs/gcode-preview-react/model';
import { resolveModelScene } from '@chestnutlabs/gcode-model-renderer';
import type { ModelScene } from '@chestnutlabs/gcode-model-renderer';
const toolpathColor = { mode: 'single' as const, color: [0.016807, 0.318547, 0.270498] as [number, number, number] };
const createGcodeWorker = () =>
  new Worker('/build/gcode-worker.js', { type: 'module' }) as unknown as ReturnType<
    NonNullable<GcodePreviewProps['createWorker']>
  >;

function ChestnutPreview({ item }: { item: LibraryItem }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [modelScene, setModelScene] = useState<ModelScene | null>(null);
  const [error, setError] = useState('');
  const [layers, setLayers] = useState(0);
  const [layer, setLayer] = useState(1);
  const [ready, setReady] = useState(false);
  const [flatFallback, setFlatFallback] = useState(false);
  const toolpath =
    /\.(gcode|gx|bgcode)$/i.test(item.name) ||
    /\.gcode\.3mf$/i.test(item.name) ||
    (item.kind === 'print' && /\.3mf$/i.test(item.name));
  useEffect(() => {
    const controller = new AbortController();
    setBytes(null);
    setModelScene(null);
    setError('');
    setLayers(0);
    setLayer(1);
    setReady(false);
    setFlatFallback(false);
    fetch(item.url || `/api/library/${encodeURIComponent(item.id)}/download`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(i18n.t('Could not load the file'));
        return response.arrayBuffer();
      })
      .then((buffer) => setBytes(new Uint8Array(buffer)))
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError(err.message);
      });
    return () => controller.abort();
  }, [item]);
  const file = useMemo(() => (bytes ? new File([bytes as BlobPart], item.name) : null), [bytes, item.name]);
  useEffect(() => {
    if (!bytes || toolpath) return;
    let active = true;
    setModelScene(null);
    void resolveModelScene({ kind: /\.stl$/i.test(item.name) ? 'stl' : '3mf', bytes })
      .then((scene) => {
        if (!active) return;
        setModelScene({
          ...scene,
          objects: scene.objects.map((object) => ({
            ...object,
            material: { color: toolpathColor.color },
            geometry: { ...object.geometry, colors: undefined },
          })),
        });
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [bytes, item.name, toolpath]);
  const showError = (value: { message: string }) => setError(value.message);
  return (
    <>
      <div className="chestnut-stage">
        {bytes &&
          !error &&
          (toolpath ? (
            <GcodePreview
              source={file}
              createWorker={createGcodeWorker}
              colorMode={toolpathColor}
              showTravel={false}
              quality="tubes"
              qualityMode="adaptive"
              progressivePreview="hold"
              onQualityFallback={({ to }) => setFlatFallback(to === 'lines')}
              layerRange={layers > 0 ? [0, layer - 1] : null}
              onReady={(summary) => {
                setLayers(summary.layers);
                setLayer(Math.max(1, summary.layers));
                setReady(true);
              }}
              onError={showError}
              onParseError={showError}
            />
          ) : modelScene ? (
            <ModelViewer source={modelScene} onReady={() => setReady(true)} onError={showError} />
          ) : null)}
        {!ready && !error && <p className="pv-msg dlg-hint">{i18n.t('Loading…')}</p>}
        {error && (
          <p className="pv-msg err" role="alert">
            {error}
          </p>
        )}
      </div>
      {flatFallback && (
        <p className="dlg-hint" role="status">
          {i18n.t('This file is too complex for the shaded view on this device; showing lines instead.')}
        </p>
      )}
      {toolpath && layers > 0 && (
        <div className="chestnut-layers">
          <label htmlFor="gcode-layer-slider">{i18n.t('Layer')}</label>
          <input
            id="gcode-layer-slider"
            type="range"
            min={1}
            max={layers}
            step={1}
            value={Math.min(layer, layers)}
            aria-valuetext={`${layer} / ${layers}`}
            onChange={(event) => setLayer(Number(event.target.value))}
          />
          <output htmlFor="gcode-layer-slider">
            {layer} / {layers}
          </output>
        </div>
      )}
    </>
  );
}

function PreviewDialog({ item, close }: { item: LibraryItem; close: () => void }) {
  const chestnut = /\.(stl|3mf|gcode|gx|bgcode)$/i.test(item.name);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [fallbackImage, setFallbackImage] = useState(false);
  const [message, setMessage] = useState('Loading…'),
    [dimensions, setDimensions] = useState('');
  useEffect(() => {
    if (chestnut || item.imageUrl || !canvas.current) return;
    setMessage('Loading…');
    setDimensions('');
    return window.Preview?.mount(item, canvas.current, {
      ready: (value) => {
        setMessage('');
        setDimensions(value);
      },
      error: (message) => {
        if (item.fallbackImageUrl) setFallbackImage(true);
        else setMessage(message);
      },
      fallback: () => {
        close();
        window.dispatchEvent(new CustomEvent('hub:picture', { detail: { id: item.id, name: item.name } }));
      },
    });
  }, [item]);
  return (
    <Modal titleId="preview-title" onClose={close} className="preview-dialog">
      <Modal.Body>
        <div>
          <h3 id="preview-title">{item.name}</h3>
          {chestnut ? (
            <ChestnutPreview item={item} />
          ) : (
            <>
              <div className="pv-stage">
                {item.imageUrl || fallbackImage ? (
                  <img src={item.imageUrl || item.fallbackImageUrl} alt={item.name} className="request-preview-image" />
                ) : (
                  <canvas ref={canvas} className="pv-canvas" />
                )}
                {!item.imageUrl && !fallbackImage && message && <p className="pv-msg dlg-hint">{message}</p>}
              </div>
              <p className="dlg-hint pv-dims">{dimensions}</p>
            </>
          )}
        </div>
        <Modal.Actions>
          <Button variant="ghost" onClick={close}>
            {i18n.t('Close')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}
export function PreviewDialogHost() {
  const [item, setItem] = useState<LibraryItem | null>(null);
  useEffect(() => {
    const open = (event: Event) => setItem((event as CustomEvent<LibraryItem>).detail);
    window.addEventListener('hub:preview', open);
    return () => window.removeEventListener('hub:preview', open);
  }, []);
  return item && <PreviewDialog item={item} close={() => setItem(null)} />;
}
