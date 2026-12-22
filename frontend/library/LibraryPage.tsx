import { FileDrop } from '../components/FileDrop';
import i18n from '../i18n';
import { Fragment, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { UploadProgress } from '../components/UploadProgress';
import type { UploadProgressState } from '../components/UploadProgress';
import { EditDialog, FolderDialog } from './LibraryDialogs';
import { BulkBar, BulkDialog, movable, moveItems } from './BulkActions';
import { LibraryRow } from './LibraryRows';
import { LibrarySidebar, scopeLabels } from './LibrarySidebar';
import { LibraryToolbar } from './LibraryToolbar';
import { LibraryRequestDialog } from './RequestFromLibrary';
import { SendDialog } from './SendDialog';
import { FolderShareDialog, ShareDialog } from './ShareDialog';
import { folderWarning, moveWarning, noInfo, sharedNames, sharesOver } from './folders';
import type { LibraryInfo } from './folders';
import { SpaceLine } from './Space';
import { VersionsDialog } from './VersionsDialog';
import { bytes, extensions, groupItems, inScope, noFolder, selectItems, sortGroups, within } from './types';
import type { LibraryItem, LibraryKind, LibraryScope, LibrarySort, Printer, Slicer } from './types';

// Remembered in this browser, when it allows that.
function useStored<T>(key: string, initial: T, valid: (value: T) => boolean): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      return saved !== null && valid(saved) ? saved : initial;
    } catch {
      return initial;
    }
  });
  return [
    value,
    (next) => {
      setValue(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
    },
  ];
}
const toggled = (set: Set<string>, value: string) => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

export function LibraryPage() {
  const snapshot = () => window.LibraryBridge?.snapshot();
  const [items, setItems] = useState<LibraryItem[]>(() => snapshot()?.library || []),
    [folders, setFolders] = useState<string[]>(() => snapshot()?.folders || []),
    [info, setInfo] = useState<LibraryInfo>(() => snapshot()?.info || noInfo),
    [slicer, setSlicer] = useState<Slicer>(() => snapshot()?.slicer || { available: false, printers: [] });
  const [printers, setPrinters] = useState<Printer[]>(() => window.PrinterDashboard?.list() || []),
    [folder, setFolder] = useState(''),
    [tags, setTags] = useState(new Set<string>()),
    [query, setQuery] = useState('');
  const [kind, setKind] = useStored<LibraryKind>('libKind', 'all', (value) =>
      ['all', 'model', 'print'].includes(value)
    ),
    [sort, setSort] = useStored<LibrarySort>('libSort', { by: 'date', desc: true }, (value) =>
      ['date', 'name', 'size', 'time'].includes(value.by)
    );
  const [expanded, setExpanded] = useState(new Set<string>()),
    [selection, setSelection] = useState(new Set<string>()),
    [bulk, setBulk] = useState<'move' | 'tag' | 'share' | null>(null),
    [sending, setSending] = useState(''),
    [placesOpen, setPlacesOpen] = useState(false);
  const page = useRef<HTMLDivElement>(null),
    known = useRef<Set<string> | null>(null);
  const [editing, setEditing] = useState<LibraryItem | null>(null),
    [folderDialog, setFolderDialog] = useState<string | null | false>(false),
    [over, setOver] = useState(false),
    [uploading, setUploading] = useState(false),
    [message, setMessage] = useState(''),
    [bad, setBad] = useState(false),
    [free, setFree] = useState<number | null>(null);
  const canUpload = may('library:upload'),
    canFolder = may('library:manage'),
    canShare = may('library:share'),
    seesAll = may('library:view', 'all');
  const [scope, setScope] = useState<LibraryScope>('mine'),
    [versions, setVersions] = useState(''),
    [sharing, setSharing] = useState(''),
    [sharingFolder, setSharingFolder] = useState(''),
    [request, setRequest] = useState<{ id: string; version: number } | null>(null);
  // Looked up each time, so an open dialog follows live updates.
  const find = (id: string) => items.find((item) => item.id === id);
  const [progress, setProgress] = useState<UploadProgressState>(null);
  useEffect(() => {
    const changed = () => {
      const state = snapshot();
      if (state) {
        // Something was just sliced: show it under its model.
        const before = known.current,
          sliced = before ? state.library.filter((item) => item.modelId && !before.has(item.id)) : [];
        if (sliced.length) setExpanded((previous) => new Set([...previous, ...sliced.map((item) => item.modelId!)]));
        known.current = new Set(state.library.map((item) => item.id));
        setItems([...state.library]);
        setFolders([...state.folders]);
        setInfo(state.info || noInfo);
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
  const root = scope === 'shared' ? info.shared.find((entry) => folder.split('/')[0] === entry.id) : undefined;
  const gone =
    scope === 'shared'
      ? !root || (folder !== root.id && !root.folders.includes(folder.slice(root.id.length + 1)))
      : folder !== noFolder && !folders.includes(folder);
  useEffect(() => {
    if (folder && gone) setFolder('');
  }, [folder, gone]);
  const report = (text: string, error = false) => {
    setMessage(text);
    setBad(error);
  };
  const go = (nextScope: LibraryScope, nextFolder = '') => {
    setScope(nextScope);
    setFolder(nextFolder);
    setTags(new Set());
    setSelection(new Set());
    setPlacesOpen(false);
    setMessage('');
  };
  const toggleTag = (tag: string) => setTags((previous) => toggled(previous, tag.toLowerCase()));
  const scoped = items.filter((item) => inScope(item, scope)),
    inFolder = selectItems(scoped, folder, new Set(), ''),
    matching = selectItems(inFolder, '', tags, query).filter(
      (item) => kind === 'all' || (item.kind === 'model') === (kind === 'model')
    ),
    groups = sortGroups(groupItems(scoped, folder, tags, query, kind), sort);
  const isOpen = (group: (typeof groups)[number]) => group.forced || expanded.has(group.item.id);
  // Only rows on screen count as selected, so nothing out of sight is changed.
  const rows = groups.flatMap((group) => [group.item, ...(isOpen(group) ? group.prints : [])]),
    selectable = rows.filter((item) => item.can?.edit || item.can?.share),
    picked = selectable.filter((item) => selection.has(item.id));
  const tagNames = new Map<string, string>();
  for (const item of inFolder)
    for (const tag of item.tags || []) if (!tagNames.has(tag.toLowerCase())) tagNames.set(tag.toLowerCase(), tag);
  for (const tag of tags) if (!tagNames.has(tag)) tagNames.set(tag, tag);
  const into = scope === 'mine' && folder !== noFolder ? folder : '';
  const upload = async (files: File[]) => {
    setUploading(true);
    for (const file of files) {
      try {
        const item = await window.LibraryBridge.upload(
          `/api/library?name=${encodeURIComponent(file.name)}${into ? `&folder=${encodeURIComponent(into)}` : ''}`,
          file,
          setProgress
        );
        if (scope !== 'mine') go('mine');
        if (kind !== 'all' && (item.kind === 'model') !== (kind === 'model')) setKind('all');
        report(
          i18n.t('Saved {{file}} to {{folder}}', {
            file: file.name,
            folder: into || i18n.t('My files'),
          })
        );
      } catch (err) {
        report(`${file.name}: ${(err as Error).message}`, true);
      }
    }
    setUploading(false);
  };
  const latest = useRef(upload);
  latest.current = upload;
  const busy = useRef(uploading);
  busy.current = uploading;
  // Files can be dropped anywhere while this page shows and no dialog is open.
  useEffect(() => {
    if (!canUpload) return;
    const ours = (event: DragEvent) =>
      !!event.dataTransfer?.types.includes('Files') &&
      !!page.current?.offsetParent &&
      !document.querySelector('dialog[open]');
    const drag = (event: DragEvent) => {
      if (!ours(event)) return;
      event.preventDefault();
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    };
    const drop = (event: DragEvent) => {
      setOver(false);
      if (!ours(event) || event.defaultPrevented) return;
      event.preventDefault();
      const files = [...event.dataTransfer!.files];
      if (files.length && !busy.current) void latest.current(files);
    };
    window.addEventListener('dragenter', drag);
    window.addEventListener('dragover', drag);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', drag);
      window.removeEventListener('dragover', drag);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [canUpload]);
  const move = async (ids: string[], destination: string) => {
    const moving = items.filter((item) => ids.includes(item.id));
    const warning = moveWarning(info, moving, items, destination);
    if (warning && !(await askConfirm({ message: warning, action: i18n.t('Move'), title: i18n.t('Move anyway?') })))
      return;
    try {
      await moveItems(moving, destination);
      setSelection(new Set());
    } catch (err) {
      report((err as Error).message, true);
    }
  };
  const removeFolder = async (value: string) => {
    const count = items.filter((item) => inScope(item, 'mine') && within(item, value)).length,
      parent = value.split('/').slice(0, -1).join('/') || i18n.t('no folder');
    const shared = info.mine.some((share) => share.folder === value);
    if (
      !(await askConfirm({
        message: [
          count
            ? i18n.t('Remove the folder {{name}}? Its {{count}} file(s) move to {{parent}}. No files are deleted.', {
                name: value,
                count,
                parent,
              })
            : i18n.t('Remove the folder {{name}}?', { name: value }),
          shared && i18n.t('Its sharing ends too.'),
          folderWarning(info, folders, items, value, value.split('/').slice(0, -1).join('/')),
        ]
          .filter(Boolean)
          .join(' '),
        action: i18n.t('Remove folder'),
        danger: true,
      }))
    )
      return;
    try {
      await api('/api/library/folders', 'DELETE', { folder: value });
    } catch (err) {
      report((err as Error).message, true);
    }
  };
  const total = (list: LibraryItem[]) => bytes(list.reduce((sum, item) => sum + (item.size || 0), 0));
  const filtered = !!query.trim() || !!tags.size || kind !== 'all';
  const crumbs =
    !folder || folder === noFolder
      ? []
      : folder.split('/').map((name, index, parts) => ({
          key: parts.slice(0, index + 1).join('/'),
          name: root && !index ? root.name : name,
        }));
  const place =
    folder === noFolder ? i18n.t('No folder') : crumbs[crumbs.length - 1]?.name || i18n.t(scopeLabels[scope]);
  const audience = into ? sharesOver(info, into) : [];
  const row = (item: LibraryItem, more: Partial<Parameters<typeof LibraryRow>[0]> = {}) => {
    const selected = picked.includes(item);
    return (
      <LibraryRow
        key={item.id}
        item={item}
        items={items}
        selected={selected}
        select={selectable.includes(item) ? () => setSelection((previous) => toggled(previous, item.id)) : undefined}
        dragging={selected ? picked.filter(movable).map((entry) => entry.id) : undefined}
        printers={printers}
        slicer={slicer}
        folder={folder}
        tags={tags}
        toggleTag={toggleTag}
        edit={setEditing}
        versions={(entry) => setVersions(entry.id)}
        share={(entry) => setSharing(entry.id)}
        request={(entry) => setRequest({ id: entry.id, version: entry.version || 1 })}
        send={(entry) => setSending(entry.id)}
        report={report}
        {...more}
      />
    );
  };
  const fileTypes = i18n.t(
    'Print files (.gcode, .gx, .bgcode, sliced .3mf) or models to slice (.stl, .obj, .step, .3mf projects), up to 512 MB each.'
  );
  const shortFileTypes = i18n.t('G-code, 3MF, STL, OBJ or STEP, up to 512 MB');
  return (
    <div className="lib-page" ref={page}>
      <header className="lib-head">
        <h2 className="lib-crumbs">
          {crumbs.length || folder === noFolder ? (
            <button type="button" onClick={() => go(scope)}>
              {i18n.t(scopeLabels[scope])}
            </button>
          ) : (
            <span>{place}</span>
          )}
          {folder === noFolder && (
            <>
              <span aria-hidden="true">/</span>
              <span>{place}</span>
            </>
          )}
          {crumbs.map(({ key, name }, index) => (
            <Fragment key={key}>
              <span aria-hidden="true">/</span>
              {index === crumbs.length - 1 ? (
                <span>{name}</span>
              ) : (
                <button type="button" onClick={() => go(scope, key)}>
                  {name}
                </button>
              )}
            </Fragment>
          ))}
        </h2>
        {canUpload && (scope !== 'mine' || scoped.length > 0) && (
          <FileDrop
            multiple
            accept={extensions}
            hint={fileTypes}
            touchHint={shortFileTypes}
            disabled={uploading}
            onChange={(files) => {
              if (files.length) void upload(files);
            }}
          />
        )}
        <button
          type="button"
          className="btn lib-places"
          aria-expanded={placesOpen}
          aria-controls="lib-places"
          onClick={() => setPlacesOpen(!placesOpen)}
        >
          <span>{place}</span> <span aria-hidden="true">▾</span>
        </button>
      </header>
      {!!audience.length && (
        <p className="dlg-hint">
          {i18n.t('Everything in this folder is open to: {{names}}.', { names: sharedNames(info, audience) })}
        </p>
      )}
      <UploadProgress value={progress} />
      {message && (
        <p className={bad ? 'err' : 'dlg-hint'} role={bad ? 'alert' : 'status'}>
          {message}
        </p>
      )}
      <div className="lib-layout">
        <LibrarySidebar
          id="lib-places"
          open={placesOpen}
          items={items}
          folders={folders}
          info={info}
          scope={scope}
          folder={folder}
          seesAll={seesAll}
          canFolder={canFolder}
          share={canShare ? setSharingFolder : undefined}
          go={go}
          move={(ids, destination) => void move(ids, destination)}
          create={() => setFolderDialog(null)}
          rename={setFolderDialog}
          remove={(value) => void removeFolder(value)}
        />
        <div className="lib-main">
          {picked.length ? (
            <BulkBar items={picked} clear={() => setSelection(new Set())} open={setBulk} report={report} />
          ) : (
            <LibraryToolbar
              query={query}
              setQuery={setQuery}
              kind={kind}
              setKind={setKind}
              tagNames={[...tagNames.values()].sort((a, b) => a.localeCompare(b))}
              tags={tags}
              toggleTag={toggleTag}
              sort={sort}
              setSort={setSort}
            />
          )}
          {!slicer.available && may('library:slice') && inFolder.some((item) => item.kind === 'model') && (
            <p className="slicer-status off" title={slicer.error || ''}>
              {i18n.t('Slicer offline: models can’t be sliced until its service is running.')}
            </p>
          )}
          {groups.length ? (
            <div className="table-wrap">
              <table className="table lib-table">
                <thead>
                  <tr>
                    <th className="lib-check">
                      {!!selectable.length && (
                        <input
                          type="checkbox"
                          aria-label={i18n.t('Select all')}
                          checked={picked.length === selectable.length}
                          ref={(input) => {
                            if (input) input.indeterminate = !!picked.length && picked.length < selectable.length;
                          }}
                          onChange={() =>
                            setSelection(
                              new Set(picked.length === selectable.length ? [] : selectable.map((item) => item.id))
                            )
                          }
                        />
                      )}
                    </th>
                    <th>{i18n.t('File')}</th>
                    <th className="lib-made-for">{i18n.t('Printer')}</th>
                    <th className="num lib-size">{i18n.t('Size')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <Fragment key={group.item.id}>
                      {row(group.item, {
                        prints: group.prints,
                        expanded: isOpen(group),
                        toggle: group.forced
                          ? undefined
                          : () => setExpanded((previous) => toggled(previous, group.item.id)),
                      })}
                      {isOpen(group) && group.prints.map((item) => row(item, { child: true }))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          ) : scope === 'mine' && !scoped.length && canUpload ? (
            <FileDrop
              multiple
              accept={extensions}
              hint={fileTypes}
              touchHint={shortFileTypes}
              disabled={uploading}
              onChange={(files) => {
                if (files.length) void upload(files);
              }}
            />
          ) : (
            <div className="table-wrap">
              <p className="table-empty">
                {filtered
                  ? i18n.t('Nothing matches. Try another search, type or tag.')
                  : scope === 'shared' && !folder
                    ? i18n.t('Nothing here has been shared with you.')
                    : scope === 'others'
                      ? i18n.t('Nobody else has files here.')
                      : folder
                        ? i18n.t('This folder is empty.')
                        : i18n.t('You have no files yet.')}
              </p>
            </div>
          )}
          {!!inFolder.length && (
            <p className="storage-line">
              {filtered
                ? i18n.t('Showing {{shown}} of {{items}} · {{used}} of {{total}} on disk', {
                    shown: matching.length,
                    items: i18n.t('{{count}} files', { count: inFolder.length }),
                    used: total(matching),
                    total: total(inFolder),
                  })
                : i18n.t('{{items}} · {{size}} on disk', {
                    items: i18n.t('{{count}} files', { count: inFolder.length }),
                    size: total(inFolder),
                  })}
              {free != null && i18n.t(' · {{size}} free', { size: bytes(free) })}
            </p>
          )}
          {scope === 'mine' && info.space && (info.space.quota !== null || info.space.used > 0) && (
            <SpaceLine space={info.space} />
          )}
        </div>
      </div>
      {over && (
        <div className="lib-drop" aria-hidden="true">
          <strong>{i18n.t('Drop to upload to {{folder}}', { folder: into || i18n.t('My files') })}</strong>
        </div>
      )}
      {bulk && (
        <BulkDialog
          task={bulk}
          items={picked}
          all={items}
          folders={folders}
          info={info}
          close={() => setBulk(null)}
          done={(text) => {
            report(text);
            setSelection(new Set());
          }}
        />
      )}
      {find(sending) && (
        <SendDialog
          item={find(sending)!}
          printers={printers}
          close={() => setSending('')}
          sent={(printer, print) => {
            if (print) window.PrinterFilesBridge.openPrint(printer.id, find(sending)!.name);
            else report(i18n.t('Sent to {{name}}', { name: printer.name }));
          }}
        />
      )}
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
      {folders.includes(sharingFolder) && (
        <FolderShareDialog folder={sharingFolder} info={info} close={() => setSharingFolder('')} />
      )}
      {request && find(request.id) && (
        <LibraryRequestDialog item={find(request.id)!} version={request.version} close={() => setRequest(null)} />
      )}
      {editing && (
        <EditDialog item={editing} items={items} folders={folders} info={info} close={() => setEditing(null)} />
      )}
      {folderDialog !== false && (
        <FolderDialog
          existing={folderDialog}
          folder={into}
          folders={folders}
          items={items}
          info={info}
          close={() => setFolderDialog(false)}
          saved={(value) => {
            setFolders((current) => (current.includes(value) ? current : [...current, value]));
            if (!folderDialog || folder === folderDialog) go('mine', value);
          }}
        />
      )}
    </div>
  );
}
