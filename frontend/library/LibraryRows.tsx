import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { RowMenu } from './RowMenu';
import type { MenuAction } from './RowMenu';
import { bytes, sliceSummary, thumbUrl } from './types';
import type { LibraryItem, Printer, Slicer } from './types';

type Props = {
  item: LibraryItem;
  items: LibraryItem[];
  printers: Printer[];
  slicer: Slicer;
  folder: string;
  tags: Set<string>;
  toggleTag: (tag: string) => void;
  edit: (item: LibraryItem) => void;
  versions: (item: LibraryItem) => void;
  share: (item: LibraryItem) => void;
  request: (item: LibraryItem) => void;
  report: (message: string, bad?: boolean) => void;
};
function Tag({ tag, selected, toggle }: { tag: string; selected: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className={`lib-tag${selected ? ' on' : ''}`}
      aria-pressed={selected}
      title={selected ? i18n.t('Stop filtering by {{tag}}', { tag }) : i18n.t('Show files tagged {{tag}}', { tag })}
      onClick={toggle}
    >
      {tag}
    </button>
  );
}
export function TagList({
  tags,
  selected,
  toggle,
}: {
  tags: string[];
  selected: Set<string>;
  toggle: (tag: string) => void;
}) {
  return (
    <>
      {tags.map((tag) => (
        <Tag key={tag.toLowerCase()} tag={tag} selected={selected.has(tag.toLowerCase())} toggle={() => toggle(tag)} />
      ))}
    </>
  );
}
function Thumbnail({ item, items }: { item: LibraryItem; items: LibraryItem[] }) {
  const source = item.thumb
    ? item
    : item.kind === 'model'
      ? items.find((entry) => entry.modelId === item.id && entry.thumb)
      : undefined;
  return (
    <button
      type="button"
      className="lib-thumb-btn"
      title={i18n.t('Preview')}
      aria-label={i18n.t('Preview {{name}}', { name: item.name })}
      onClick={() => window.LibraryBridge.preview(item)}
    >
      {source ? (
        <img className="lib-thumb" src={thumbUrl(source)} alt="" loading="lazy" />
      ) : (
        <span className="lib-thumb empty">{/\.([^.]+)$/.exec(item.name)?.[1]?.toUpperCase() || ''}</span>
      )}
    </button>
  );
}
const fit = (item: LibraryItem, id: string) => item.fits?.[id] || { ok: true, unknown: true };
function suggested(item: LibraryItem, printers: Printer[]) {
  const model = (item.printerModel || '').toLowerCase();
  return (
    printers.find((p) => fit(item, p.id).ok && !fit(item, p.id).unknown) ||
    printers.find(
      (p) =>
        model &&
        p.model &&
        (model.includes(p.model.toLowerCase()) || p.model.toLowerCase().includes(model)) &&
        fit(item, p.id).ok
    ) ||
    printers.find((p) => model.includes('kobra') && p.type === 'anycubic' && fit(item, p.id).ok) ||
    printers.find(
      (p) =>
        (model.includes('flashforge') || model.includes('adventurer')) && p.type === 'flashforge' && fit(item, p.id).ok
    ) ||
    printers.find((p) => fit(item, p.id).ok)
  );
}
export function LibraryRow({
  item,
  items,
  printers,
  slicer,
  folder,
  tags,
  toggleTag,
  edit,
  versions,
  share,
  request,
  report,
}: Props) {
  const model = item.kind === 'model',
    [selected, setSelected] = useState(() => suggested(item, printers)?.id || ''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!printers.some((p) => p.id === selected && fit(item, p.id).ok))
      setSelected(suggested(item, printers)?.id || '');
  }, [item, printers, selected]);
  const canEdit = !!item.can?.edit,
    mine = !item.access || item.access === 'owner',
    canStart = may('print:start'),
    canSlice = may('library:slice');
  const printer = printers.find((entry) => entry.id === selected),
    compatible = fit(item, selected).ok;
  const canSend = compatible && !!printer?.online && !!printer.capabilities?.files;
  const canPrint = canSend && !!printer && ['idle', 'completed'].includes(printer.status);
  const reason = !compatible
    ? `This file ${fit(item, selected).reason}`
    : printer && !canPrint
      ? `${printer.name} is ${printer.online ? printer.status : 'offline'}`
      : '';
  const printerName = (id?: string) => printers.find((p) => p.id === id)?.name || id || '—';
  const source = item.modelId && items.find((entry) => entry.id === item.modelId);
  const slices = items.filter((entry) => entry.modelId === item.id);
  const send = async (print: boolean) => {
    setBusy(true);
    try {
      if (!print || !(item.sentTo || []).includes(selected)) {
        await api(`/api/library/${encodeURIComponent(item.id)}/send`, 'POST', { printerId: selected });
        report(i18n.t('Sent to {{name}}', { name: printerName(selected) }));
      }
      if (print) window.PrinterFilesBridge.openPrint(selected, item.name);
    } catch (err) {
      report((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (
      !confirm(
        model
          ? i18n.t('Delete {{name}} and all its versions? Its sliced print files stay in the library.', {
              name: item.name,
            })
          : i18n.t('Delete {{name}} from the hub library? Copies already on printers stay there.', { name: item.name })
      )
    )
      return;
    try {
      await api(`/api/library/${encodeURIComponent(item.id)}`, 'DELETE');
    } catch (err) {
      report((err as Error).message, true);
    }
  };
  const day = (time: number) =>
    new Date(time).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric', year: 'numeric' });
  const outdated = !!source && !!item.modelVersion && item.modelVersion !== source.version;
  const actions: MenuAction[] = [
    ...(item.can?.versions && !item.modelId ? [{ label: i18n.t('Versions…'), run: () => versions(item) }] : []),
    ...(item.can?.share ? [{ label: i18n.t('Share…'), run: () => share(item) }] : []),
    ...(may('print:submit') ? [{ label: i18n.t('Request print…'), run: () => request(item) }] : []),
    ...(canEdit
      ? [
          { label: i18n.t(mine ? 'Rename, move or tag…' : 'Rename or tag…'), run: () => edit(item) },
          { label: i18n.t('Delete…'), run: () => void remove(), danger: true },
        ]
      : []),
  ];
  const info = [
    !mine && item.ownerName && i18n.t('From {{name}}', { name: item.ownerName }),
    !folder && item.folder,
    model
      ? i18n.t('Added {{date}}', {
          date: day(item.addedAt),
        })
      : source
        ? outdated
          ? i18n.t('Sliced from version {{number}} of {{name}}, now replaced', {
              number: item.modelVersion,
              name: source.name,
            })
          : i18n.t('Sliced from {{name}}', { name: source.name })
        : i18n.t('Added {{date}}', {
            date: day(item.addedAt),
          }),
    item.expiresAt && i18n.t('deleted on {{date}}', { date: day(item.expiresAt) }),
    !model && item.copies && item.copies > 1 && i18n.t('{{count}} copies', { count: item.copies }),
    !model && item.material,
    !model && item.grams && `${Math.round(item.grams)} g`,
    !model && item.estimate,
    !model &&
      item.bedTemp != null &&
      (item.bedTemp < 45
        ? i18n.t('bed only {{temp}}°C ({{plate}}), re-slice', {
            temp: item.bedTemp,
            plate: item.bedType || i18n.t('plate'),
          })
        : i18n.t('bed {{temp}}°C', { temp: item.bedTemp })),
    !model && item.sentTo?.length && `On ${item.sentTo.map(printerName).join(', ')}`,
    !model && !item.printerModel && !item.slicedFor && i18n.t('Target printer unknown, check before printing'),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <tr
      draggable={canEdit && mine}
      onDragStart={(event) => {
        event.dataTransfer.setData('application/x-lib-item', item.id);
        event.dataTransfer.effectAllowed = 'move';
      }}
    >
      <td
        className="item lib-item"
        title={[
          item.name,
          sliceSummary(item),
          item.slicer && i18n.t('Sliced with {{name}}', { name: item.slicer }),
          item.material,
          item.estimate && i18n.t('Est. {{time}}', { time: item.estimate }),
        ]
          .filter(Boolean)
          .join('\n')}
      >
        <div className="lib-row">
          <Thumbnail item={item} items={items} />
          <span className="lib-text">
            <button
              type="button"
              className="lib-name lib-name-btn"
              disabled={model ? !canSlice : !canStart}
              title={model ? i18n.t('Slice this model') : i18n.t('Print this file')}
              onClick={() => {
                if (model) {
                  if (slicer.available) window.LibraryBridge.slice(item);
                  else report(i18n.t('The slicer service is not running'), true);
                } else if (canPrint && !busy) void send(true);
                else report(reason || i18n.t('This file can’t be printed right now'), true);
              }}
            >
              {item.name}
            </button>
            <span className="lib-sub">{info}</span>
            <span className="lib-row-tags">
              {(item.version || 1) > 1 &&
                (item.can?.versions ? (
                  <button type="button" className="lib-tag" title={i18n.t('Versions…')} onClick={() => versions(item)}>
                    {i18n.t('Version {{number}}', { number: item.version })}
                  </button>
                ) : (
                  <span className="pill tag">{i18n.t('Version {{number}}', { number: item.version })}</span>
                ))}
              {item.shares && <span className="pill tag">{i18n.t('Shared')}</span>}
              {item.colors &&
                item.colors.length > 1 &&
                item.colors.map((color) => (
                  <span
                    key={color.index}
                    className="swatch lib-dot"
                    title={`Color ${color.index + 1} · ${color.material}${color.grams ? ` · ${Math.round(color.grams)} g` : ''}`}
                    style={{ background: color.color }}
                  />
                ))}
              <TagList tags={item.tags || []} selected={tags} toggle={toggleTag} />
            </span>
          </span>
        </div>
      </td>
      <td className="nowrap">
        {model
          ? slices.length
            ? [...new Set(slices.map((slice) => printerName(slice.slicedFor)))]
                .map((name) => `${name} (${slices.filter((slice) => printerName(slice.slicedFor) === name).length})`)
                .join(', ')
            : '—'
          : item.printerModel || (item.slicedFor ? printerName(item.slicedFor) : '—')}
      </td>
      <td className="num nowrap">{bytes(item.size)}</td>
      <td className="actions">
        <div className="row-actions">
          {model ? (
            <>
              {window.LibraryBridge.supportsPreview(item.name) && (
                <Button size="small" onClick={() => window.LibraryBridge.preview(item)}>
                  {i18n.t('Preview')}
                </Button>
              )}
              {canSlice && (
                <Button
                  size="small"
                  variant="primary"
                  disabled={!slicer.available}
                  title={slicer.available ? '' : i18n.t('The slicer service is not running')}
                  onClick={() => window.LibraryBridge.slice(item)}
                >
                  {i18n.t('Slice…')}
                </Button>
              )}
            </>
          ) : (
            canStart && (
              <>
                <select
                  className="small"
                  aria-label={i18n.t('Printer')}
                  value={selected}
                  disabled={!selected}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  {printers.map((p) => (
                    <option key={p.id} value={p.id} disabled={!fit(item, p.id).ok}>
                      {fit(item, p.id).ok ? p.name : i18n.t('{{name}} (sliced for another printer)', { name: p.name })}
                    </option>
                  ))}
                </select>
                <Button size="small" disabled={!canSend || busy} title={reason} onClick={() => void send(false)}>
                  {i18n.t('Send')}
                </Button>
                <Button
                  size="small"
                  variant="primary"
                  disabled={!canPrint || busy}
                  title={reason}
                  onClick={() => void send(true)}
                >
                  {i18n.t('Print…')}
                </Button>
              </>
            )
          )}
          <a
            className="btn small ghost icon"
            title={i18n.t('Download')}
            aria-label={i18n.t('Download {{name}}', { name: item.name })}
            href={`/api/library/${encodeURIComponent(item.id)}/download`}
          >
            ⤓
          </a>
          <RowMenu label={i18n.t('More actions for {{name}}', { name: item.name })} actions={actions} />
        </div>
      </td>
    </tr>
  );
}
