import i18n from '../i18n';
import { Fragment, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Icon } from './LibrarySidebar';
import { Popover, RowMenu } from './RowMenu';
import { canPrint, fit, sendItem, suggested } from './SendDialog';
import type { MenuAction } from './RowMenu';
import { bytes, folderName, sliceSummary, thumbUrl } from './types';
import type { LibraryItem, Printer, Slicer } from './types';

type Props = {
  item: LibraryItem;
  items: LibraryItem[];
  // The print files listed under this model, and whether they show.
  prints?: LibraryItem[];
  expanded?: boolean;
  toggle?: () => void;
  child?: boolean;
  selected?: boolean;
  select?: () => void;
  // What dragging this row moves.
  dragging?: string[];
  printers: Printer[];
  slicer: Slicer;
  folder: string;
  tags: Set<string>;
  toggleTag: (tag: string) => void;
  edit: (item: LibraryItem) => void;
  versions: (item: LibraryItem) => void;
  share: (item: LibraryItem) => void;
  request: (item: LibraryItem) => void;
  send: (item: LibraryItem) => void;
  report: (message: string, bad?: boolean) => void;
};
// Where rows show short details and the warning icon. Same query as in styles.css.
const compactRows = '(max-width: 960px), (pointer: coarse)';
// Long names wrap after an underscore rather than in the middle of a word.
const breakable = (name: string) =>
  name.split('_').map((part, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <>
          _<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));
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
        <img className="lib-thumb" src={thumbUrl(source)} alt="" loading="lazy" draggable={false} />
      ) : (
        <span className="lib-thumb empty">{/\.([^.]+)$/.exec(item.name)?.[1]?.toUpperCase() || ''}</span>
      )}
    </button>
  );
}
export function LibraryRow({
  item,
  items,
  prints = [],
  expanded = false,
  toggle,
  child = false,
  selected = false,
  select,
  dragging,
  printers,
  slicer,
  folder,
  tags,
  toggleTag,
  edit,
  versions,
  share,
  request,
  send,
  report,
}: Props) {
  const model = item.kind === 'model',
    [busy, setBusy] = useState(false);
  const canEdit = !!item.can?.edit,
    mine = !item.access || item.access === 'owner',
    canStart = may('print:start'),
    canSlice = may('library:slice');
  const compatible = printers.some((entry) => fit(item, entry.id).ok);
  const printerName = (id?: string) => printers.find((p) => p.id === id)?.name || id || '—';
  const source = item.modelId && items.find((entry) => entry.id === item.modelId);
  const blocked = model
    ? slicer.available
      ? ''
      : i18n.t('The slicer service is not running')
    : compatible
      ? ''
      : i18n.t('Not sliced for any of your printers');
  // With a single printer that is ready there is nothing to choose.
  const print = async () => {
    const only = printers.length === 1 ? suggested(item, printers) : undefined;
    if (!only || !canPrint(item, only)) return send(item);
    setBusy(true);
    try {
      await sendItem(item, only, true);
      window.PrinterFilesBridge.openPrint(only.id, item.name);
    } catch (err) {
      report((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const unknownPrinter = !model && !item.printerModel && !item.slicedFor;
  const start = () => {
    if (blocked) report(blocked, true);
    else if (model) window.LibraryBridge.slice(item);
    else if (!busy) void print();
  };
  const remove = async () => {
    if (
      !(await askConfirm({
        message: model
          ? i18n.t('Delete {{name}} and all its versions? Its sliced print files stay in the library.', {
              name: item.name,
            })
          : i18n.t('Delete {{name}} from the hub library? Copies already on printers stay there.', { name: item.name }),
        action: i18n.t('Delete'),
        danger: true,
      }))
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
  const others = (item.plate || []).slice(1);
  const replaced = others.filter((part) => {
    const current = part.modelId && items.find((entry) => entry.id === part.modelId);
    return current && part.modelVersion && current.version !== part.modelVersion;
  });
  const actions: MenuAction[] = [
    ...(model && window.LibraryBridge?.supportsPreview(item.name)
      ? [{ label: i18n.t('Preview'), run: () => window.LibraryBridge.preview(item) }]
      : []),
    { label: i18n.t('Download'), href: `/api/library/${encodeURIComponent(item.id)}/download` },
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
    !folder && folderName(item),
    model
      ? i18n.t('Added {{date}}', {
          date: day(item.addedAt),
        })
      : source && (!child || outdated)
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
    !!others.length && i18n.t('On the same plate: {{names}}', { names: others.map((part) => part.name).join(', ') }),
    ...replaced.map((part) => i18n.t('{{name}} has a newer version', { name: part.name })),
    !model &&
      item.copies &&
      item.copies > 1 &&
      i18n.t(others.length ? '{{count}} objects' : '{{count}} copies', { count: item.copies }),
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
    unknownPrinter && i18n.t('Target printer unknown, check before printing'),
  ]
    .filter(Boolean)
    .join(' · ');
  const madeFor = model
    ? [...new Set(prints.map((entry) => printerName(entry.slicedFor)).filter((name) => name !== '—'))].join(', ')
    : item.printerModel || (item.slicedFor ? printerName(item.slicedFor) : '');
  const warnings = [
    unknownPrinter && i18n.t('Target printer unknown, check before printing'),
    !model &&
      item.bedTemp != null &&
      item.bedTemp < 45 &&
      i18n.t('bed only {{temp}}°C ({{plate}}), re-slice', {
        temp: item.bedTemp,
        plate: item.bedType || i18n.t('plate'),
      }),
    outdated &&
      i18n.t('Sliced from version {{number}} of {{name}}, now replaced', {
        number: item.modelVersion,
        name: source.name,
      }),
    ...replaced.map((part) => i18n.t('{{name}} has a newer version', { name: part.name })),
  ].filter((text): text is string => !!text);
  const shortDay = (time: number) =>
    new Date(time).toLocaleDateString(i18n.language, {
      month: 'short',
      day: 'numeric',
      year: new Date(time).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    });
  const job = model
    ? ''
    : [
        item.material,
        item.grams && `${Math.round(item.grams)} g`,
        // Seconds don't matter next to hours or minutes.
        item.estimate?.replace(/([dhm])\s*\d+s$/, '$1'),
      ]
        .filter(Boolean)
        .join(' · ');
  const where = [
    !folder && folderName(item),
    item.expiresAt ? i18n.t('deleted on {{date}}', { date: shortDay(item.expiresAt) }) : shortDay(item.addedAt),
  ]
    .filter(Boolean)
    .join(' · ');
  const owner = !mine && item.ownerName && <>{i18n.t('From {{name}}', { name: item.ownerName })} · </>;
  const version = `v${item.version}`,
    versionTitle = i18n.t('Version {{number}}', { number: item.version });
  return (
    <tr
      className={[child && 'lib-child', selected && 'lib-selected'].filter(Boolean).join(' ') || undefined}
      draggable={canEdit && mine}
      onDragStart={(event) => {
        event.dataTransfer.setData('application/x-lib-item', JSON.stringify(dragging || [item.id]));
        event.dataTransfer.effectAllowed = 'move';
      }}
    >
      <td className="lib-check">
        {select && (
          <input
            type="checkbox"
            checked={selected}
            aria-label={i18n.t('Select {{name}}', { name: item.name })}
            onChange={select}
          />
        )}
      </td>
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
            <span className="lib-title">
              <button
                type="button"
                className="lib-name lib-name-btn"
                disabled={model ? !canSlice : !canStart}
                title={model ? i18n.t('Slice this model') : i18n.t('Print this file')}
                onClick={start}
              >
                <span>{breakable(item.name)}</span>
              </button>
              {(item.version || 1) > 1 &&
                (item.can?.versions && !item.modelId ? (
                  <button
                    type="button"
                    className="lib-mark"
                    title={versionTitle}
                    aria-label={versionTitle}
                    onClick={() => versions(item)}
                  >
                    {version}
                  </button>
                ) : (
                  <span className="lib-mark" title={versionTitle}>
                    {version}
                  </span>
                ))}
              {(item.shares || item.viaFolder) && (
                <span className="lib-mark" role="img" title={i18n.t('Shared')} aria-label={i18n.t('Shared')}>
                  <Icon name="people" />
                </span>
              )}
            </span>
            <span className="lib-sub lib-full">
              {owner}
              {info}
            </span>
            {job && (
              <span className="lib-sub lib-brief">
                {job}
                {madeFor && <span className="lib-narrow"> · {madeFor}</span>}
              </span>
            )}
            <span className="lib-sub lib-brief">
              {owner}
              {where}
            </span>
            <span className="lib-row-tags">
              {!!prints.length && toggle && (
                <button type="button" className="lib-expand" aria-expanded={expanded} onClick={toggle}>
                  <span aria-hidden="true">▸</span> {i18n.t('{{count}} print files', { count: prints.length })}
                </button>
              )}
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
              {(item.tags || []).map((tag) => (
                <Tag
                  key={tag.toLowerCase()}
                  tag={tag}
                  selected={tags.has(tag.toLowerCase())}
                  toggle={() => toggleTag(tag)}
                />
              ))}
            </span>
          </span>
        </div>
      </td>
      <td className="lib-made-for" title={madeFor}>
        {madeFor || '—'}
      </td>
      <td className="num nowrap lib-size">{bytes(item.size)}</td>
      <td className="actions">
        <div className="row-actions">
          {!!warnings.length && (
            <Popover
              className="btn small ghost icon lib-warn"
              label={warnings.join(' · ')}
              content={<Icon name="warning" />}
            >
              {() => warnings.map((text) => <p key={text}>{text}</p>)}
            </Popover>
          )}
          {(model ? canSlice : canStart) && (
            <Button size="small" variant="primary" disabled={!!blocked || busy} title={blocked} onClick={start}>
              {model ? i18n.t('Slice…') : i18n.t('Print…')}
            </Button>
          )}
          <RowMenu
            label={i18n.t('More actions for {{name}}', { name: item.name })}
            actions={actions}
            note={[info, madeFor, bytes(item.size)].filter(Boolean).join(' · ')}
          />
        </div>
      </td>
    </tr>
  );
}
