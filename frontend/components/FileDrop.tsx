import i18n from '../i18n';
import { useEffect, useRef, useState } from 'react';

export const supportsFilePreview = (file: Pick<File, 'name' | 'size'>) =>
  file.size > 0 && file.size <= 20 * 1024 * 1024 && /\.(stl|obj|3mf)$/i.test(file.name);

export async function createFilePreview(file: File): Promise<Blob> {
  if (!window.Preview) throw new Error(i18n.t('3D preview is not available'));
  const url = URL.createObjectURL(file);
  try {
    return await window.Preview.thumbnail({ id: 'local-preview', name: file.name, url });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function FileDrop({
  onChange,
  hint,
  resetKey,
}: {
  onChange: (file: File | null) => void;
  hint: string;
  resetKey?: number;
}) {
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [previewStatus, setPreviewStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true,
      imageUrl = '';
    setPreview('');
    setPreviewStatus('');
    if (file && !supportsFilePreview(file)) {
      setPreviewStatus(i18n.t('3D preview is available for STL, OBJ and 3MF files up to 20 MiB.'));
    } else if (file) {
      setPreviewStatus(i18n.t('Generating preview…'));
      const draw = async () => {
        if (!window.Preview && document.readyState !== 'complete')
          await new Promise<void>((resolve) => window.addEventListener('load', () => resolve(), { once: true }));
        if (!active) return;
        const blob = await createFilePreview(file);
        if (active) {
          imageUrl = URL.createObjectURL(blob);
          setPreview(imageUrl);
          setPreviewStatus('');
        }
      };
      void draw().catch(() => {
        if (active) setPreviewStatus(i18n.t('Preview unavailable for this file'));
      });
    }
    return () => {
      active = false;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [file]);
  const select = (files: FileList | null) => {
    const selected = files?.length === 1 ? files[0] : null;
    setFile(selected);
    onChange(selected);
  };
  return (
    <label
      className={`dropzone small request-drop${over ? ' over' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        select(event.dataTransfer.files);
      }}
    >
      <input
        key={resetKey}
        ref={input}
        type="file"
        onChange={(event) => {
          select(event.target.files);
          event.target.value = '';
        }}
      />
      {preview && (
        <img
          className="request-drop-preview"
          src={preview}
          alt={i18n.t('Preview of {{name}}', { name: file?.name || i18n.t('selected file') })}
        />
      )}
      <strong>{i18n.t('Drop a file or click to choose')}</strong>
      <span className="dlg-hint">{hint}</span>
      <span className="request-drop-name" aria-live="polite">
        {file?.name}
      </span>
      {previewStatus && (
        <span className="request-preview-status" role="status">
          {previewStatus}
        </span>
      )}
    </label>
  );
}
