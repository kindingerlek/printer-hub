import i18n from '../i18n';

export interface Stop {
  layer: number | null;
  totalLayers: number | null;
  step: string | null;
  progress: number;
  measured: { slot: number | null; grams: number }[] | null;
}
interface Line {
  grams: number;
  uncertain: boolean;
  spool: { spoolmanId: number | null } | null;
}

const round = (grams: number) => Math.round(grams * 100) / 100;
const steps: Record<string, string> = { heating: 'Heating', printing: 'Printing', paused: 'Paused' };

// Where the print stopped, e.g. "layer 57 of 240".
function place(stop: Stop): string {
  if (stop.layer && stop.totalLayers)
    return i18n.t('layer {{layer}} of {{total}}', { layer: stop.layer, total: stop.totalLayers });
  if (stop.layer) return i18n.t('layer {{layer}}', { layer: stop.layer });
  return `${Math.round(stop.progress)}%`;
}

export const stopReason = (stop: Stop) =>
  stop.measured
    ? i18n.t('G-code estimate, stopped at {{place}}', { place: place(stop) })
    : i18n.t('Progress estimate, stopped at {{place}}', { place: place(stop) });

export function usageBySpool(lines: Line[]): Record<number, number> {
  const result: Record<number, number> = {};
  for (const { spool, grams, uncertain } of lines)
    if (spool?.spoolmanId && !uncertain) result[spool.spoolmanId] = round((result[spool.spoolmanId] || 0) + grams);
  return result;
}

export function StoppedPrint({ stop, lines }: { stop: Stop; lines: Line[] }) {
  const grams = round(lines.reduce((sum, line) => sum + line.grams, 0));
  return (
    <div className="filament-stop">
      <p>
        <strong>{i18n.t('Estimated waste: {{grams}} g', { grams })}</strong>
      </p>
      <p>
        {i18n.t('Stopped at {{place}}', { place: place(stop) })}
        {stop.step && steps[stop.step] && ` · ${i18n.t(steps[stop.step])}`}
      </p>
      <p className="dlg-hint">
        {stop.measured
          ? i18n.t(
              'Measured from the G-code to the end of that layer and rounded up. Purged or spilled filament may add to it.'
            )
          : i18n.t('A rough estimate from the progress, rounded up: the file or the layer is not available.')}
      </p>
    </div>
  );
}
