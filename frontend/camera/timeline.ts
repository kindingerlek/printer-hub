// Where a running print is, and when each layer comes, from its G-code (`plan`)
// and what the printer reports. Without the G-code everything is spread evenly.
export interface LayerPlan {
  layers: number;
  time: number[]; // seconds by the end of layer n; 0 is the start G-code
  z: number[]; // height of layer n + 1
  used: Record<string, number[]>; // grams per tool by the end of layer n
  roughGrams: boolean;
}
export interface LayerInfo {
  job: string | null;
  status?: 'making' | 'ready' | 'none';
  plan?: LayerPlan | null;
  frames?: number;
  done?: number;
  times?: [number, number][]; // when layers started, as the hub saw it
  startedAt?: number;
  grams?: number | null;
  filament?: { slot: number | null; grams: number; tool?: number }[];
}
export interface TimelineJob {
  file?: string;
  progress?: number;
  layer?: number;
  totalLayers?: number;
  elapsed?: number | null;
  remaining?: number | null;
  estimate?: number | null;
  stage?: string;
  filamentTelemetry?: { slot?: number | null } | null;
}
export interface Moment {
  percent: number;
  layer: number | null;
  grams: number | null;
  roughGrams: boolean;
  printed: boolean;
  at: number | null;
  recorded: boolean;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const sum = (plan: LayerPlan, layer: number) =>
  Object.values(plan.used).reduce((total, grams) => total + (grams[layer] || 0), 0);

export function timeline(info: LayerInfo | null, job: TimelineJob, now: number) {
  const plan = info?.plan || null;
  const layers = plan?.layers || job.totalLayers || 0;
  const total = plan ? plan.time[plan.layers] : 0;
  const progress = clamp((job.progress || 0) / 100, 0, 1);
  // Both as a share of the bar.
  const start = (layer: number) => (plan ? plan.time[layer - 1] / total : (layer - 1) / layers);
  const end = (layer: number) => (plan ? plan.time[layer] / total : layer / layers);
  const layerAt = (position: number) => {
    if (!layers) return null;
    if (!plan) return clamp(Math.ceil(position * layers), 1, layers);
    let low = 1,
      high = layers;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (end(middle) >= position) high = middle;
      else low = middle + 1;
    }
    return low;
  };

  // The printer's layer is exact; its percentage may count bytes instead of time.
  const reported = job.totalLayers && job.layer ? clamp(job.layer, 1, layers) : null;
  const current = reported ?? (progress > 0 ? layerAt(progress) : null);
  const position = plan && reported ? clamp(progress, start(reported), end(reported)) : progress;
  const remaining =
    job.remaining ??
    (plan ? total * (1 - position) : job.estimate != null ? Math.max(0, job.estimate * (1 - position)) : null);

  const times = new Map(info?.times || []);
  const startedAt = info?.startedAt ?? (job.elapsed != null ? now - job.elapsed * 1000 : null);
  const clock = (at: number) => {
    if (at > position) return remaining == null ? null : now + (remaining * 1000 * (at - position)) / (1 - position);
    // Between the closest moments that are known.
    let before: [number, number] | null = startedAt == null ? null : [0, startedAt],
      after: [number, number] = [position, now];
    if (layers)
      for (const [layer, time] of times) {
        if (layer > layers) continue;
        const known = start(layer);
        if (known <= at && (!before || known >= before[0])) before = [known, time];
        else if (known > at && known < after[0]) after = [known, time];
      }
    if (!before) return null;
    const span = after[0] - before[0];
    return span > 0 ? before[1] + ((after[1] - before[1]) * (at - before[0])) / span : before[1];
  };

  const totalGrams = plan ? sum(plan, plan.layers) : (info?.grams ?? null);
  const roughGrams = plan ? plan.roughGrams : true;
  const gramsAt = (at: number, layer: number | null) => {
    if (totalGrams == null) return null;
    if (!plan || !layer) return totalGrams * at;
    const from = start(layer),
      share = end(layer) > from ? clamp((at - from) / (end(layer) - from), 0, 1) : 1;
    return sum(plan, layer - 1) + (sum(plan, layer) - sum(plan, layer - 1)) * share;
  };

  return {
    plan,
    layers,
    current,
    position,
    remaining,
    startedAt,
    totalGrams,
    roughGrams,
    grams: gramsAt(position, current),
    finish: remaining == null ? null : now + remaining * 1000,
    layerSeconds: plan && current ? plan.time[current] - plan.time[current - 1] : null,
    layerStarted: current ? (times.get(current) ?? null) : null,
    // What the bar says at a point: the layer there, when it starts and the filament used once it's done.
    at(point: number): Moment {
      const where = clamp(point, 0, 1),
        layer = layerAt(where),
        from = layer ? start(layer) : where;
      return {
        percent: where * 100,
        layer,
        grams: layer ? gramsAt(end(layer), layer) : gramsAt(where, null),
        roughGrams,
        printed: layer && current ? layer <= current : from <= position && position > 0,
        at: (layer && times.get(layer)) || clock(from),
        recorded: !!layer && times.has(layer),
      };
    },
    slots: (info?.filament || []).map((entry) => entry.slot),
    // Filament a slot has given and still has to give to this print.
    slot(slot: number) {
      const entries = (info?.filament || []).filter((entry) => entry.slot === slot);
      if (!entries.length) return null;
      const several = !!plan && Object.keys(plan.used).length > 1;
      let used = 0,
        needed = 0;
      for (const { grams, tool } of entries) {
        const own = several && tool != null ? plan!.used[tool] : null;
        const share = own
          ? (own[current || 0] || 0) / (own[own.length - 1] || 1)
          : totalGrams
            ? (gramsAt(position, current) || 0) / totalGrams
            : position;
        used += grams * share;
        needed += grams * (1 - share);
      }
      return { used, needed };
    },
  };
}
export type Timeline = ReturnType<typeof timeline>;

// The picture that shows a layer: there may be fewer pictures than layers.
export const frameOf = (layer: number, layers: number, frames: number) =>
  clamp(Math.ceil((layer * frames) / layers) - 1, 0, frames - 1);
