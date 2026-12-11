import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { ControlPrinter, Slot, Spool } from '../control/types';

type Confirm = { name: string; file: string; confirm: () => void };
type Picture = { name: string; id: string };
type Roll = { mode: 'new' | 'adjust'; state: ControlPrinter; slot: Slot; roll?: Spool };
export function RollDialog({ request, close }: { request: Roll; close: () => void }) {
  const { mode, state, slot, roll } = request,
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const where = slot.single ? state.name : `${state.name}, slot ${slot.index + 1}`;
  const hex = (color?: number[] | null) =>
    '#' + (color || [204, 204, 204]).map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
  const capacity =
    roll?.capacityGrams && [1000, 750, 500, 250, 2000, 3000].includes(roll.capacityGrams) ? roll.capacityGrams : 1000;
  return (
    <Modal titleId="roll-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="roll-title">{mode === 'new' ? i18n.t('New roll') : i18n.t('Adjust roll')}</h3>
        <p className="dlg-hint">
          {mode === 'new'
            ? i18n.t('Loaded into {{where}}. Filament used by prints on this slot is subtracted from here on.', { where })
            : i18n.t('{{where}}: estimated {{remaining}} g left of {{capacity}} g.', { where, remaining: roll?.remainingGrams, capacity: roll?.capacityGrams })}
        </p>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setBusy(true);
            setError('');
            try {
              if (mode === 'new') {
                const color = String(data.get('color'));
                await api('/api/spools', 'POST', {
                  printerId: state.id,
                  slot: slot.index,
                  capacityGrams: Number(data.get('capacity')),
                  remainingGrams: data.get('remaining') === '' ? undefined : Number(data.get('remaining')),
                  material: String(data.get('material') || '').trim() || null,
                  color: [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)),
                  brand: String(data.get('brand') || '').trim() || null,
                });
              } else
                await api(`/api/spools/${encodeURIComponent(roll!.id)}`, 'PATCH', {
                  remainingGrams: Number(data.get('adjust')),
                });
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          {mode === 'new' ? (
            <>
              <div className="form-row">
                <label>
                  {i18n.t('Roll size')}
                  <select name="capacity" defaultValue={capacity}>
                    {[
                      [1000, '1 kg'],
                      [750, '750 g'],
                      [500, '500 g'],
                      [250, '250 g'],
                      [2000, '2 kg'],
                      [3000, '3 kg'],
                    ].map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {i18n.t('Filament left (g)')}
                  <input name="remaining" type="number" min="0" max="10000" placeholder={i18n.t('Full roll')} />
                </label>
              </div>
              <div className="form-row">
                <label>
                  {i18n.t('Material')}
                  <input
                    name="material"
                    maxLength={40}
                    placeholder="PLA"
                    defaultValue={slot.type || roll?.material || ''}
                  />
                </label>
                <label>
                  {i18n.t('Color')}
                  <input name="color" type="color" defaultValue={hex(slot.color || roll?.color)} />
                </label>
              </div>
              <label>
                {i18n.t('Brand (optional)')}
                <input name="brand" maxLength={40} defaultValue={roll?.brand || ''} />
              </label>
            </>
          ) : (
            <>
              <label>
                {i18n.t('Filament left on the roll (g)')}
                <input name="adjust" type="number" min="0" max="10000" defaultValue={roll?.remainingGrams} />
              </label>
              <p className="dlg-hint">
                {i18n.t('Tip: weigh the roll and subtract the empty spool (about 200–250 g for most 1 kg rolls).')}
              </p>
            </>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            {mode === 'adjust' && roll && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  if (!confirm(i18n.t('Stop tracking the roll in {{where}}?', { where }))) return;
                  setBusy(true);
                  try {
                    await api(`/api/spools/${encodeURIComponent(roll.id)}`, 'DELETE');
                    close();
                  } catch (err) {
                    setError((err as Error).message);
                    setBusy(false);
                  }
                }}
              >
                {i18n.t('Remove roll')}
              </Button>
            )}
            <span className="grow" />
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {i18n.t('Save')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
export function SharedDialogHost() {
  const [confirmation, setConfirmation] = useState<Confirm | null>(null),
    [picture, setPicture] = useState<Picture | null>(null),
    [roll, setRoll] = useState<Roll | null>(null);
  useEffect(() => {
    const openConfirm = (event: Event) => setConfirmation((event as CustomEvent<Confirm>).detail),
      openPicture = (event: Event) => setPicture((event as CustomEvent<Picture>).detail),
      openRoll = (event: Event) => setRoll((event as CustomEvent<Roll>).detail);
    window.addEventListener('hub:confirm-cancel', openConfirm);
    window.addEventListener('hub:picture', openPicture);
    window.addEventListener('hub:roll', openRoll);
    return () => {
      window.removeEventListener('hub:confirm-cancel', openConfirm);
      window.removeEventListener('hub:picture', openPicture);
      window.removeEventListener('hub:roll', openRoll);
    };
  }, []);
  return (
    <>
      {confirmation && (
        <Modal titleId="cancel-title" onClose={() => setConfirmation(null)}>
          <Modal.Body>
            <h3 id="cancel-title">
              {i18n.t('Cancel print on')} {confirmation.name}?
            </h3>
            <p>
              {confirmation.file || i18n.t('The current job')} {i18n.t("will be stopped. This can't be undone.")}
            </p>
            <Modal.Actions>
              <Button variant="ghost" onClick={() => setConfirmation(null)}>
                {i18n.t('Keep printing')}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmation(null);
                  confirmation.confirm();
                }}
              >
                {i18n.t('Cancel print')}
              </Button>
            </Modal.Actions>
          </Modal.Body>
        </Modal>
      )}
      {picture && (
        <Modal titleId="picture-title" onClose={() => setPicture(null)}>
          <Modal.Body>
            <h3 id="picture-title">{picture.name}</h3>
            <img className="td-img" alt="" src={`/api/library/${encodeURIComponent(picture.id)}/thumb`} />
            <Modal.Actions>
              <Button variant="ghost" onClick={() => setPicture(null)}>
                {i18n.t('Close')}
              </Button>
            </Modal.Actions>
          </Modal.Body>
        </Modal>
      )}
      {roll && <RollDialog request={roll} close={() => setRoll(null)} />}
    </>
  );
}
