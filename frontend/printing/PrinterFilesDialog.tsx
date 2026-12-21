import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { thumbUrl } from '../library/types';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { UploadProgress } from '../components/UploadProgress';
import type { UploadProgressState } from '../components/UploadProgress';

interface LibraryItem {
  id: string;
  name: string;
  previousNames?: string[];
  thumb?: boolean;
}
interface Request {
  printerId: string;
  printerName: string;
  library: LibraryItem[];
}
interface PrinterFile {
  name: string;
  size?: number;
}
declare global {
  interface Window {
    PrinterFilesBridge: {
      uploadToPrinter: (
        file: File,
        printerId: string,
        options: { print: boolean; onProgress: (value: UploadProgressState) => void }
      ) => Promise<boolean>;
      openPrint: (printerId: string, file: string) => void;
    };
  }
}
const size = (value: number) =>
  value >= 1073741824
    ? `${(value / 1073741824).toFixed(1)} GB`
    : value >= 1048576
      ? `${(value / 1048576).toFixed(value < 10485760 ? 1 : 0)} MB`
      : `${Math.max(1, Math.round(value / 1024))} KB`;

export function FileDialog({ request, close }: { request: Request; close: () => void }) {
  const [files, setFiles] = useState<PrinterFile[]>([]),
    [query, setQuery] = useState(''),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [printAfter, setPrintAfter] = useState(true),
    [revision, setRevision] = useState(0);
  const [progress, setProgress] = useState<UploadProgressState>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    api<PrinterFile[]>(`/api/printers/${encodeURIComponent(request.printerId)}/files`)
      .then((result) => {
        if (active) {
          setFiles(result);
          setError('');
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request.printerId, revision]);
  useEffect(() => {
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('hub:refresh-printer-files', refresh);
    return () => window.removeEventListener('hub:refresh-printer-files', refresh);
  }, []);
  const filtered = files.filter((file) => file.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Modal titleId="printer-files-title" onClose={close} busy={busy}>
      <Modal.Body>
        <h3 id="printer-files-title">
          {i18n.t('Files on')} {request.printerName}
        </h3>
        {may('print:start') && may('library:upload') && (
          <div className="upload-row">
            <label className="btn primary file-pick">
              {i18n.t('Upload from computer…')}{' '}
              <input
                type="file"
                accept=".gcode,.gx,.3mf,.bgcode,.stl,.obj,.step,.stp,.amf"
                hidden
                disabled={busy}
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (!file) return;
                  setBusy(true);
                  try {
                    await window.PrinterFilesBridge.uploadToPrinter(file, request.printerId, {
                      print: printAfter,
                      onProgress: setProgress,
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={printAfter}
                disabled={busy}
                onChange={(event) => setPrintAfter(event.target.checked)}
              />{' '}
              {i18n.t('Print after upload')}
            </label>
          </div>
        )}
        <UploadProgress value={progress} />
        <p className="dlg-hint">
          {i18n.t("Pick a file to print. Uploads are also kept in the hub's")}{' '}
          <a href="#library" onClick={close}>
            {i18n.t('Library')}
          </a>
          .
        </p>
        <input
          type="search"
          className="file-filter"
          placeholder={i18n.t('Filter files')}
          aria-label={i18n.t('Filter files')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ul className="file-list">
          {loading ? (
            <li className="empty">{i18n.t('Loading…')}</li>
          ) : error ? (
            <li className="empty">{error}</li>
          ) : !files.length ? (
            <li className="empty">{i18n.t('No files on the printer yet — upload one above.')}</li>
          ) : (
            filtered.map((file) => {
              const item = request.library.find(
                (entry) => entry.name === file.name || entry.previousNames?.includes(file.name)
              );
              return (
                <li key={file.name}>
                  <button
                    type="button"
                    title={file.name}
                    disabled={busy || !may('print:start')}
                    onClick={() => {
                      close();
                      setTimeout(() => window.PrinterFilesBridge.openPrint(request.printerId, file.name), 0);
                    }}
                  >
                    {item?.thumb ? (
                      <img className="file-thumb" src={thumbUrl(item)} alt="" />
                    ) : (
                      <span className="file-thumb" />
                    )}
                    <span className="fname">{file.name}</span>
                    <span className="fsize">{file.size ? size(file.size) : ''}</span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
        <Modal.Actions>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {i18n.t('Close')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}

export function PrinterFilesDialogHost() {
  const [request, setRequest] = useState<Request | null>(null),
    [key, setKey] = useState(0);
  useEffect(() => {
    const open = (event: Event) => {
      setRequest((event as CustomEvent<Request>).detail);
      setKey((value) => value + 1);
    };
    const close = () => setRequest(null);
    window.addEventListener('hub:open-printer-files', open);
    window.addEventListener('hub:close-printer-files', close);
    return () => {
      window.removeEventListener('hub:open-printer-files', open);
      window.removeEventListener('hub:close-printer-files', close);
    };
  }, []);
  return request ? <FileDialog key={key} request={request} close={() => setRequest(null)} /> : null;
}
