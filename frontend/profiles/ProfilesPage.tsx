import { FileDrop } from '../components/FileDrop';
import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { can } from '../permissions';
import type { User } from '../types';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Panel } from '../components/Panel';

interface Printer {
  id: string;
  name: string;
  type: string;
}
interface Preset {
  kind: string;
  name: string;
  inherits: string;
  source?: string;
  at?: number;
}
interface ImportResult {
  imported: { kind: string; name: string; changes: number; base: string }[];
  skipped: { name: string; reason: string }[];
}
const links: Record<string, { title: string; url: string; about: string }[]> = {
  flashforge: [
    {
      title: 'Adventurer 5M Pro Orca profile',
      url: 'https://www.printables.com/model/998738-flashforge-adventurer-5m-pro-orca-profile-new-04mm',
      about: 'Viking3DK, on Printables · Tuned PLA for 0.4 and 0.6 mm nozzles; PETG, ASA and TPU in progress.',
    },
    {
      title: 'Orca filament profiles',
      url: 'https://eolasprints.com/en-us/blogs/3d-filament-print-profiles/orca-flashforge-flash-studio-filament-profiles-eolas-prints',
      about: 'Eolas Prints · 18 presets for Eolas PLA, PETG, ABS, ASA and TPU.',
    },
  ],
  anycubic: [
    {
      title: 'Anycubic Kobra LAN (OrcaSlicer add-on)',
      url: 'https://cloud.orcaslicer.com/p/530b0570abc7',
      about: "OrcaSlicer cloud · Anycubic Slicer Next's qualities and filaments for the Kobra X.",
    },
  ],
};

export function ProfilesPage() {
  const [printers, setPrinters] = useState<Printer[]>([]),
    [printerId, setPrinterId] = useState(''),
    [available, setAvailable] = useState(false),
    [presets, setPresets] = useState<Preset[]>([]);
  const [result, setResult] = useState<ImportResult | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [authorized, setAuthorized] = useState(false);
  useEffect(() => {
    let active = true;
    api<{ user: User }>('/api/auth/me')
      .then(({ user }) => {
        if (!can(user, 'slicer:manage')) throw new Error(i18n.t('Permission denied'));
        if (active) setAuthorized(true);
        return Promise.all([
          api<{ available: boolean; printers: string[] }>('/api/slicer'),
          api<Printer[]>('/api/printers'),
        ]);
      })
      .then(([slicer, list]) => {
        if (!active) return;
        const choices = slicer.available ? list.filter((p) => slicer.printers.includes(p.id)) : [];
        setAvailable(slicer.available);
        setPrinters(choices);
        setPrinterId((current) => (choices.some((p) => p.id === current) ? current : choices[0]?.id || ''));
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    if (!printerId) {
      setPresets([]);
      return;
    }
    api<Preset[]>(`/api/slicer/imported?printerId=${encodeURIComponent(printerId)}`)
      .then((list) => {
        if (active) setPresets(list);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [printerId, revision]);
  const community = links[printers.find((p) => p.id === printerId)?.type || ''] || [];
  if (!authorized)
    return error ? (
      <p className="err" role="alert">
        {error}
      </p>
    ) : null;
  return (
    <>
      <Panel>
        <Panel.Header>
          <Panel.Title>{i18n.t('Imported slicer profiles')}</Panel.Title>
          <label className="sp-printer">
            {i18n.t('For')}{' '}
            <select
              value={printerId}
              disabled={!printers.length}
              onChange={(e) => {
                setPrinterId(e.target.value);
                setResult(null);
              }}
            >
              {printers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </Panel.Header>
        <p className="dlg-hint">
          {i18n.t(
            'Add print and filament settings other people share, or your own from OrcaSlicer, and pick them in the Slice dialog under'
          )}{' '}
          <strong>{i18n.t('Imported')}</strong>
          {i18n.t(". Each one builds on this printer's stock preset and keeps only what it changes.")}
        </p>
        {!!printers.length && (
          <form
            className="form sp-import"
            onSubmit={async (event) => {
              event.preventDefault();

              if (!file || !printerId) return;
              setBusy(true);
              try {
                const response = await fetch(
                  `/api/slicer/import?printerId=${encodeURIComponent(printerId)}&name=${encodeURIComponent(file.name)}`,
                  { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file }
                );
                const body = await response.json().catch(() => ({}));
                if (response.status === 401) {
                  location.replace('/login?next=%23profiles');
                  return;
                }
                if (!response.ok)
                  throw new Error(body.error || i18n.t('Import failed ({{status}})', { status: response.status }));
                setResult(body);
                setFile(null);
                setRevision((n) => n + 1);
              } catch (e) {
                setResult({ imported: [], skipped: [{ name: file.name, reason: (e as Error).message }] });
              } finally {
                setBusy(false);
              }
            }}
          >
            <FileDrop
              key={revision}
              hint={i18n.t('Preset file')}
              accept=".json,.3mf,.zip,.orca_printer,.orca_filament"
              disabled={busy}
              previewModel={false}
              onChange={setFile}
            />
            <p className="dlg-hint">
              {i18n.t(
                'Import an OrcaSlicer preset, preset bundle, or 3MF project. Printer settings and post-processing scripts are never imported.'
              )}
            </p>
            <div>
              <Button variant="primary" type="submit" disabled={busy || !file}>
                {busy ? i18n.t('Importing…') : i18n.t('Import')}
              </Button>
            </div>
            {result && (
              <div className={`sp-result ${result.imported.length ? 'ok' : 'err'}`} role="status">
                <p>
                  {result.imported.length
                    ? i18n.t('Imported {{count}} preset(s).', { count: result.imported.length })
                    : i18n.t('Nothing was imported.')}
                </p>
                <ul>
                  {result.imported.map((p, i) => (
                    <li className="ok" key={`i${i}`}>
                      <strong>{p.name}</strong> · {p.kind === 'process' ? i18n.t('Print settings') : i18n.t('Filament')}
                      , {p.changes} {i18n.t('changes from')} {p.base}
                    </li>
                  ))}
                  {result.skipped.map((p, i) => (
                    <li className="err" key={`s${i}`}>
                      <strong>{p.name}</strong> {i18n.t('· not imported:')} {p.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </form>
        )}
        <h3 className="sub-h">{i18n.t('Where to find profiles')}</h3>
        <p className="dlg-hint">
          {i18n.t('Profiles other people share for this printer. Check their settings before importing.')}
        </p>
        <ul className="ps-list sp-links">
          {community.length ? (
            community.map((link) => (
              <li key={link.url}>
                <div className="ps-info">
                  <a href={link.url} target="_blank" rel="noopener noreferrer">
                    {link.title}
                  </a>
                  <span className="ps-where">{link.about}</span>
                </div>
              </li>
            ))
          ) : (
            <li className="ps-empty">{i18n.t('No shared profiles listed for this printer yet.')}</li>
          )}
          <li className="ps-empty">
            {i18n.t(
              'Your own: in OrcaSlicer, File → Export → Export Preset Bundle, or import a .3mf project you printed well.'
            )}
          </li>
        </ul>
        {(['process', 'filament'] as const).map((kind) => (
          <div key={kind}>
            <h3 className="sub-h">{kind === 'process' ? i18n.t('Print settings') : i18n.t('Filaments')}</h3>
            <ul className="ps-list">
              {presets.filter((p) => p.kind === kind).length ? (
                presets
                  .filter((p) => p.kind === kind)
                  .map((p) => (
                    <li key={`${p.kind}:${p.name}`}>
                      <div className="ps-info">
                        <strong>{p.name}</strong>
                        <span className="ps-where">
                          {[
                            i18n.t('Based on {{name}}', { name: p.inherits }),
                            p.source && i18n.t('from {{name}}', { name: p.source }),
                            p.at && new Date(p.at).toLocaleDateString([], { dateStyle: 'medium' }),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                      <Button
                        size="small"
                        variant="ghost"
                        onClick={async () => {
                          if (
                            !(await askConfirm({
                              message: i18n.t('Remove "{{name}}"? Files already sliced with it stay as they are.', {
                                name: p.name,
                              }),
                              action: i18n.t('Remove'),
                              danger: true,
                            }))
                          )
                            return;
                          try {
                            await api(`/api/slicer/imported?printerId=${encodeURIComponent(printerId)}`, 'DELETE', {
                              kind: p.kind,
                              name: p.name,
                            });
                            setRevision((n) => n + 1);
                          } catch (e) {
                            setError((e as Error).message);
                          }
                        }}
                      >
                        {i18n.t('Remove')}
                      </Button>
                    </li>
                  ))
              ) : (
                <li className="ps-empty">{i18n.t('None imported yet. The stock presets are always there.')}</li>
              )}
            </ul>
          </div>
        ))}
        {!printers.length && (
          <p className="ps-empty">
            {available
              ? i18n.t('None of your printers can slice in the hub yet.')
              : i18n.t("The slicer service isn't running, so profiles can't be imported right now.")}
          </p>
        )}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
      </Panel>
    </>
  );
}
