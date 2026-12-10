import { useRef, useState } from 'react';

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
  const [name, setName] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const select = (files: FileList | null) => {
    if (!files || files.length !== 1) {
      setName('');
      onChange(null);
      return;
    }
    setName(files[0].name);
    onChange(files[0]);
  };
  return (
    <label
      className={`dropzone small request-drop${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        select(e.dataTransfer.files);
      }}
    >
      <input key={resetKey} ref={input} type="file" onChange={(e) => select(e.target.files)} />
      <strong>Drop a file or click to choose</strong>
      <span className="dlg-hint">{hint}</span>
      <span className="request-drop-name" aria-live="polite">
        {name}
      </span>
    </label>
  );
}
