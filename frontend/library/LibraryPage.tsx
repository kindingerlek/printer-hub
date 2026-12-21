import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { UploadProgress } from '../components/UploadProgress';
import type { UploadProgressState } from '../components/UploadProgress';
import { EditDialog, FolderDialog } from './LibraryDialogs';
import { LibraryRow, TagList } from './LibraryRows';
import { LibraryRequestDialog } from './RequestFromLibrary';
import { ShareDialog } from './ShareDialog';
import { VersionsDialog } from './VersionsDialog';
import { bytes, extensions, inScope, noFolder, selectItems, within } from './types';
import type { LibraryItem, LibraryScope, Printer, Slicer } from './types';

export function LibraryPage() {
  const snapshot = () => window.LibraryBridge?.snapshot();
  const [items, setItems] = useState<LibraryItem[]>(() => snapshot()?.library || []),
    [folders, setFolders] = useState<string[]>(() => snapshot()?.folders || []),
    [slicer, setSlicer] = useState<Slicer>(() => snapshot()?.slicer || { available: false, printers: [] });
  const [printers, setPrinters] = useState<Printer[]>(() => window.PrinterDashboard?.list() || []),
    [folder, setFolder] = useState(''),
    [tags, setTags] = useState(new Set<string>()),
    [query, setQuery] = useState('');
  const [kind, setKind] = useState<'model' | 'print'>(() => {
    try {
      return localStorage.getItem('libPanel') === 'model' ? 'model' : 'print';
    } catch {
      return 'print';
    }
  });
  const [editing, setEditing] = useState<LibraryItem | null>(null),
    [folderDialog, setFolderDialog] = useState<string | null | false>(false),
    [over, setOver] = useState(false),
    [uploading, setUploading] = useState(false),
    [message, setMessage] = useState(''),
    [bad, setBad] = useState(false),
    [free, setFree] = useState<number | null>(null);
  const canUpload = may('library:upload'),
    canFolder = may('library:manage'),
    seesAll = may('library:view', 'all');
  const [scope, setScope] = useState<LibraryScope>('mine'),
    [versions, setVersions] = useState(''),
    [sharing, setSharing] = useState(''),
    [request, setRequest] = useState<{ id: string; version: number } | null>(null);
  // Looked up each time, so an open dialog follows live updates.
  const find = (id: string) => items.find((item) => item.id === id);
  const [progress, setProgress] = useState<UploadProgressState>(null);
  useEffect(() => {
    const changed = () => {
      const state = snapshot();
      if (state) {
        setItems([...state.library]);
        setFolders([...state.folders]);
        setSlicer(state.slicer);
      }
    };
    const updatePrinters = (event: Event) => setPrinters((event as CustomEvent<Printer[]>).detail);
    window.addEventListener('hub:library', changed);
    window.addEventListener('hub:printers', updatePrinters);
    changed();
    setPrinters(window.PrinterDashboard?.list() || []);
    api<{ disk?: { free: number } }>('/api/storage')
      .then((data) => setFree(data.disk?.free ?? null))
      .catch(() => {});
    return () => {
      window.removeEventListener('hub:library', changed);
      window.removeEventListener('hub:printers', updatePrinters);
    };
  }, []);
  useEffect(() => {
    if (folder && folder !== noFolder && !folders.includes(folder)) setFolder('');
  }, [folders, folder]);
  const report = (text: string, error = false) => {
    setMessage(text);
    setBad(error);
  };
  const scoped = items.filter((item) => inScope(item, scope));
  const panel = scoped.filter((item) => (kind === 'model' ? item.kind === 'model' : item.kind !== 'model'));
  const changeScope = (value: LibraryScope) => {
    setScope(value);
    setFolder('');
    setTags(new Set());
  };
  const shown = selectItems(panel, folder, tags, query),
    inFolder = selectItems(panel, folder, new Set(), '');
  const tagNames = new Map<string, string>();
  for (const item of inFolder)
    for (const tag of item.tags || []) if (!tagNames.has(tag.toLowerCase())) tagNames.set(tag.toLowerCase(), tag);
  for (const tag of tags) if (!tagNames.has(tag)) tagNames.set(tag, tag);
  const toggleTag = (tag: string) =>
    setTags((previous) => {
      const next = new Set(previous),
        key = tag.toLowerCase();
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const changeKind = (value: 'model' | 'print') => {
    setKind(value);
    try {
      localStorage.setItem('libPanel', value);
    } catch {
      /* storage unavailable */
    }
  };
  const upload = async (files: File[]) => {
    setUploading(true);
    const into = folder && folder !== noFolder ? folder : '';
    for (const file of files) {
      try {
        const item = await window.LibraryBridge.upload(
          `/api/library?name=${encodeURIComponent(file.name)}${into ? `&folder=${encodeURIComponent(into)}` : ''}`,
          file,
          setProgress
        );
        report(
          i18n.t('Saved {{file}} to {{folder}}', {
            file: file.name,
            folder: into || i18n.t(item.kind === 'model' ? 'Models' : 'Print files'),
          })
        );
        if (scope !== 'mine') changeScope('mine');
        changeKind(item.kind === 'model' ? 'model' : 'print');
      } catch (err) {
        report(`${file.name}: ${(err as Error).message}`, true);
      }
    }
    setUploading(false);
  };
  const move = async (id: string, destination: string) => {
    try {
      await api(`/api/library/${encodeURIComponent(id)}`, 'PATCH', { folder: destination });
    } catch (err) {
      report((err as Error).message, true);
    }
  };
  const removeFolder = async (value: string) => {
    const count = items.filter((item) => inScope(item, 'mine') && within(item, value)).length,
      parent = value.split('/').slice(0, -1).join('/') || i18n.t('no folder');
    if (
      !confirm(
        count
          ? i18n.t('Remove the folder {{name}}? Its {{count}} file(s) move to {{parent}}. No files are deleted.', {
              name: value,
              count,
              parent,
            })
          : i18n.t('Remove the folder {{name}}?', { name: value })
      )
    )
      return;
    try {
      await api('/api/library/folders', 'DELETE', { folder: value });
    } catch (err) {
      report((err as Error).message, true);
    }
  };
  const row = (label: string, value: string, count: number, depth = 0) => (
    <li key={value}>
      <button
        type="button"
        className="lib-folder"
        style={{ paddingLeft: 8 + depth * 14 }}
        title={value && value !== noFolder ? value : label}
        aria-current={folder === value ? 'true' : undefined}
        onClick={() => setFolder(value)}
        onDragOver={(event) => {
          if (canFolder && value && event.dataTransfer.types.includes('application/x-lib-item')) {
            event.preventDefault();
            event.currentTarget.classList.add('over');
          }
        }}
        onDragLeave={(event) => event.currentTarget.classList.remove('over')}
        onDrop={(event) => {
          event.preventDefault();
          event.currentTarget.classList.remove('over');
          const id = event.dataTransfer.getData('application/x-lib-item');
          if (canFolder && value && id) void move(id, value === noFolder ? '' : value);
        }}
      >
        <span className="lib-folder-name">{label}</span>
        <span className="count">{count || ''}</span>
      </button>
      {canFolder && value && value !== noFolder && (
        <span className="lib-folder-tools">
          <Button
            size="small"
            variant="ghost"
            className="icon"
            title={i18n.t('Rename folder')}
            aria-label={i18n.t('Rename folder {{name}}', { name: value })}
            onClick={() => setFolderDialog(value)}
          >
            ✎
          </Button>
          <Button
            size="small"
            variant="ghost"
            className="icon"
            title={i18n.t('Remove folder')}
            aria-label={i18n.t('Remove folder {{name}}', { name: value })}
            onClick={() => void removeFolder(value)}
          >
            ✕
          </Button>
        </span>
      )}
    </li>
  );
  const noun = kind === 'model' ? '{{count}} models' : '{{count}} print files',
    total = (list: LibraryItem[]) => bytes(list.reduce((sum, item) => sum + (item.size || 0), 0));
  return (
    <>
      {canUpload && (
        <div
          className={`dropzone${over ? ' over' : ''}`}
          id="lib-drop"
          onDragEnter={(event) => {
            event.preventDefault();
            setOver(true);
          }}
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
            if (!uploading) void upload([...event.dataTransfer.files]);
          }}
        >
          <p>
            <strong>{i18n.t('Drop files here')}</strong> {i18n.t('or')}{' '}
            <label className="link-btn">
              {i18n.t('browse')}{' '}
              <input
                type="file"
                accept={extensions}
                multiple
                hidden
                disabled={uploading}
                onChange={(event) => {
                  const files = [...(event.target.files || [])];
                  event.target.value = '';
                  if (files.length) void upload(files);
                }}
              />
            </label>
          </p>
          <p className="dlg-hint">
            {i18n.t(
              'Print files (.gcode, .gx, .bgcode, sliced .3mf) or models to slice (.stl, .obj, .step, .3mf projects), up to 512 MB each.'
            )}
            {folder && folder !== noFolder ? i18n.t(' New files go into {{folder}}.', { folder }) : ''}
          </p>
          <UploadProgress value={progress} />
        </div>
      )}
      <div className="toolbar">
        <div className="seg" role="tablist" aria-label={i18n.t('Library section')}>
          <button type="button" role="tab" aria-selected={kind === 'print'} onClick={() => changeKind('print')}>
            {i18n.t('Print files')}{' '}
            <span className="count">{scoped.filter((item) => item.kind !== 'model').length || ''}</span>
          </button>
          <button type="button" role="tab" aria-selected={kind === 'model'} onClick={() => changeKind('model')}>
            {i18n.t('Models')}{' '}
            <span className="count">{scoped.filter((item) => item.kind === 'model').length || ''}</span>
          </button>
        </div>
        <label className="grow">
          {i18n.t('Search')}{' '}
          <input
            type="search"
            placeholder={i18n.t('File name, tag, folder or printer model')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <p className={`slicer-status${slicer.available ? '' : ' off'}`} title={slicer.error || ''}>
          {slicer.available
            ? i18n.t('Slicer ready · OrcaSlicer{{version}}', {
                version: slicer.version && slicer.version !== 'unknown' ? ` ${slicer.version}` : '',
              })
            : i18n.t('Slicer offline')}
        </p>
      </div>
      {message && (
        <p className={bad ? 'err' : 'dlg-hint'} role={bad ? 'alert' : 'status'}>
          {message}
        </p>
      )}
      <div className="lib-layout">
        <nav className="lib-folders" aria-label={i18n.t('Library')}>
          <ul className="lib-scopes">
            {(
              [
                ['mine', 'My files'],
                ['shared', 'Shared with me'],
                ...(seesAll ? [['others', 'Other users’ files']] : []),
              ] as [LibraryScope, string][]
            ).map(([value, label]) => (
              <li key={value}>
                <button
                  type="button"
                  className="lib-folder"
                  aria-current={scope === value ? 'true' : undefined}
                  onClick={() => changeScope(value)}
                >
                  <span className="lib-folder-name">{i18n.t(label)}</span>
                  <span className="count">{items.filter((item) => inScope(item, value)).length || ''}</span>
                </button>
              </li>
            ))}
          </ul>
          {scope === 'mine' && (
            <>
              <div className="lib-folders-h">
                <span>{i18n.t('Folders')}</span>
                {canFolder && (
                  <Button id="lib-new-folder" size="small" variant="ghost" onClick={() => setFolderDialog(null)}>
                    {i18n.t('New')}
                  </Button>
                )}
              </div>
              <ul>
                {row(i18n.t('All files'), '', panel.length)}
                {!!folders.length && row(i18n.t('No folder'), noFolder, panel.filter((item) => !item.folder).length)}
                {folders.map((value) => {
                  const parts = value.split('/');
                  return row(
                    parts[parts.length - 1],
                    value,
                    panel.filter((item) => within(item, value)).length,
                    parts.length - 1
                  );
                })}
              </ul>
            </>
          )}
        </nav>
        <div className="lib-main">
          {!!tagNames.size && (
            <div className="lib-tag-filter">
              <span className="lib-tag-label">{i18n.t('Tags')}</span>
              <TagList
                tags={[...tagNames.values()].sort((a, b) => a.localeCompare(b))}
                selected={tags}
                toggle={toggleTag}
              />
            </div>
          )}
          {!!panel.length && (
            <p className="storage-line">
              {shown.length === panel.length
                ? i18n.t('{{items}} · {{size}} on disk', {
                    items: i18n.t(noun, { count: panel.length }),
                    size: total(panel),
                  })
                : i18n.t('Showing {{shown}} of {{items}} · {{used}} of {{total}} on disk', {
                    shown: shown.length,
                    items: i18n.t(noun, { count: panel.length }),
                    used: total(shown),
                    total: total(panel),
                  })}
              {free != null && i18n.t(' · {{size}} free', { size: bytes(free) })}
            </p>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{kind === 'model' ? i18n.t('Model') : i18n.t('File')}</th>
                  <th>{kind === 'model' ? i18n.t('Sliced versions') : i18n.t('Sliced for')}</th>
                  <th className="num">{i18n.t('Size')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id={kind === 'model' ? 'model-body' : 'lib-body'}>
                {shown.map((item) => (
                  <LibraryRow
                    key={item.id}
                    item={item}
                    items={items}
                    printers={printers}
                    slicer={slicer}
                    folder={folder}
                    tags={tags}
                    toggleTag={toggleTag}
                    edit={setEditing}
                    versions={(entry) => setVersions(entry.id)}
                    share={(entry) => setSharing(entry.id)}
                    request={(entry) => setRequest({ id: entry.id, version: entry.version || 1 })}
                    report={report}
                  />
                ))}
              </tbody>
            </table>
            {!shown.length && (
              <p className="table-empty">
                {scope !== 'mine' && !query && !tags.size
                  ? i18n.t(
                      scope === 'shared' ? 'Nothing here has been shared with you.' : 'Nobody else has files here.'
                    )
                  : query || folder || tags.size
                    ? i18n.t('No {{kind}} match. Try another folder, tag or search.', {
                        kind: i18n.t(kind === 'model' ? 'models' : 'print files'),
                      })
                    : kind === 'model'
                      ? i18n.t('No models yet. Drop .stl, .obj, .step or .3mf files above.')
                      : i18n.t(
                          "No print files yet. Drop some above, slice a model, or upload from a printer's Start print dialog."
                        )}
              </p>
            )}
          </div>
        </div>
      </div>
      {find(versions) && (
        <VersionsDialog
          item={find(versions)!}
          close={() => setVersions('')}
          request={(version) => {
            setRequest({ id: versions, version });
            setVersions('');
          }}
        />
      )}
      {find(sharing) && <ShareDialog item={find(sharing)!} close={() => setSharing('')} />}
      {request && find(request.id) && (
        <LibraryRequestDialog item={find(request.id)!} version={request.version} close={() => setRequest(null)} />
      )}
      {editing && <EditDialog item={editing} items={items} folders={folders} close={() => setEditing(null)} />}
      {folderDialog !== false && (
        <FolderDialog
          existing={folderDialog}
          folder={folder}
          close={() => setFolderDialog(false)}
          saved={(value) => {
            setFolders((current) => (current.includes(value) ? current : [...current, value]));
            if (!folderDialog || folder === folderDialog) setFolder(value);
          }}
        />
      )}
    </>
  );
}
