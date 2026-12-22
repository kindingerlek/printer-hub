import i18n from '../i18n';
import { useEffect, useState } from 'react';

export const supportsFilePreview = (file: Pick<File, 'name' | 'size'>) =>
  file.size > 0 && /\.(stl|obj|3mf)$/i.test(file.name);

export async function createFilePreview(file: File): Promise<Blob> {
  if (!window.Preview) throw new Error(i18n.t('3D preview is not available'));
  const url = URL.createObjectURL(file);
  try {
    return await window.Preview.thumbnail({ id: 'local-preview', name: file.name, url });
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Selection =
  | { multiple: true; onChange: (files: File[]) => void; limit?: number }
  | { multiple?: false; onChange: (file: File | null) => void; limit?: never };

type Props = Selection & {
  hint: string;
  // A hint short enough for the compact button on touch screens.
  touchHint?: string;
  accept?: string;
  disabled?: boolean;
  resetKey?: number;
  id?: string;
  previewModel?: boolean;
};

export function FileDrop(props: Props) {
  return <FileDropInput key={props.resetKey} {...props} />;
}

function FileDropInput(props: Props) {
  const { hint, touchHint, accept, disabled, id, previewModel = true } = props;
  const [names, setNames] = useState('');
  const [over, setOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [previewStatus, setPreviewStatus] = useState('');

  useEffect(() => {
    let active = true,
      imageUrl = '';
    setPreview('');
    setPreviewStatus('');
    if (!previewModel) return;
    if (file && !supportsFilePreview(file)) {
      setPreviewStatus(i18n.t('Preview unavailable for this file'));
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
  }, [file, previewModel]);
  const select = (files: FileList | null) => {
    if (disabled) return;
    if (props.multiple) {
      const selected = Array.from(files || []).slice(0, props.limit);
      setNames(selected.map((entry) => entry.name).join(', '));
      props.onChange(selected);
    } else {
      const selected = files?.length === 1 ? files[0] : null;
      setFile(selected);
      props.onChange(selected);
    }
  };
  return (
    <label
      id={id}
      className={`dropzone small request-drop${over ? ' over' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(!disabled);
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
        accept={accept}
        disabled={disabled}
        multiple={props.multiple}
        type="file"
        onChange={(event) => {
          select(event.target.files);
          event.target.value = '';
        }}
      />
      {preview ? (
        <img
          className="request-drop-preview"
          src={preview}
          alt={i18n.t('Preview of {{name}}', { name: file?.name || i18n.t('selected file') })}
        />
      ) : (
        <svg className="drop-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 15.5V4m-4.500 4.500L12 4l4.500 4.500M4 15v5h16v-5" />
        </svg>
      )}
      {/* CSS shows one of the two labels, depending on the pointer. */}
      <strong>
        <span className="drop-mouse">
          {props.multiple ? i18n.t('Drop files here or click to choose') : i18n.t('Drop a file or click to choose')}
        </span>
        <span className="drop-touch">{props.multiple ? i18n.t('Choose files') : i18n.t('Choose file')}</span>
      </strong>
      <span className={`dlg-hint${touchHint !== undefined ? ' drop-mouse' : ''}`}>{hint}</span>
      {touchHint && <span className="dlg-hint drop-touch">{touchHint}</span>}
      <span className="request-drop-name" aria-live="polite">
        {props.multiple ? names : file?.name}
      </span>
      {previewStatus && (
        <span className="request-preview-status" role="status">
          {previewStatus}
        </span>
      )}
    </label>
  );
}
