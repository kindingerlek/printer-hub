const { filamentUsed } = require('./jobs');

// A snapshot records what the Hub observed, not proof that a spool was used.
// The observations are immutable even when a job reopens or slots are changed.
class FilamentAssessment {
  constructor(db) { this.db = db; }
  observe(job, spools, observedAt = Date.now()) {
    const slots = spools.filter((spool) => spool.printerId === job.printerId).map((spool) => ({
      slot: spool.slot, spoolmanId: spool.spoolmanId || null, localId: spool.id,
      material: spool.material || null, brand: spool.brand || null,
      observedAt: spool.spoolmanUpdatedAt || null, installedAt: spool.installedAt,
      spoolPrice: spool.spoolPrice ?? null, spoolInitialWeight: spool.spoolInitialWeight ?? null,
      filamentPrice: spool.filamentPrice ?? null, filamentWeight: spool.filamentWeight ?? null,
      filamentDensity: spool.filamentDensity ?? null, filamentDiameter: spool.filamentDiameter ?? null,
      currency: spool.currency ?? null,
    }));
    this.db.prepare('INSERT OR IGNORE INTO job_filament_snapshots VALUES (?, ?, ?, ?, ?)')
      .run(job.id, job.printerId, observedAt, job.startedAt, JSON.stringify(slots));
  }
  get(job) {
    const snapshot = this.db.prepare('SELECT observed_at AS observedAt, started_at AS startedAt, slots_json AS slots FROM job_filament_snapshots WHERE job_id = ?').get(job.id);
    if (!snapshot) return { available: false, reason: 'No slot snapshot was recorded for this job.' };
    const slots = JSON.parse(snapshot.slots);
    const entries = job.filament || (job.outcome === 'printing' && job.filamentPlan ? filamentUsed(job) : null);
    if (!entries?.length) return { available: true, observedAt: snapshot.observedAt, slots, lines: [], needsReview: true, reason: 'Filament weight is unavailable.' };
    const lines = entries.map((entry) => {
      const binding = slots.find((slot) => slot.slot === entry.slot);
      const uncertain = !binding || entry.slot == null || !binding.spoolmanId || binding.installedAt > job.startedAt || snapshot.observedAt - job.startedAt > 60000;
      return { slot: entry.slot ?? null, grams: entry.grams, spool: binding || null, uncertain };
    });
    const grouped = new Map();
    for (const line of lines) {
      if (!line.spool?.spoolmanId || line.uncertain || !Number.isFinite(line.grams) || line.grams < 0) continue;
      const key = line.spool.spoolmanId;
      if (!grouped.has(key)) grouped.set(key, { spool: line.spool, weights: [] });
      grouped.get(key).weights.push(line.grams);
    }
    const costs = [...grouped.values()].map(({ spool, weights }) => {
      const price = spool.spoolPrice != null && spool.spoolInitialWeight > 0 ? spool.spoolPrice : spool.filamentPrice;
      const weight = spool.spoolPrice != null && spool.spoolInitialWeight > 0 ? spool.spoolInitialWeight : spool.filamentWeight;
      if (price == null || !(weight > 0)) return { spoolmanId: spool.spoolmanId, cents: null };
      let total = { n: 0n, d: 1n };
      for (const grams of weights) total = add(total, divide(multiply(decimal(grams), decimal(price)), decimal(weight)));
      return { spoolmanId: spool.spoolmanId, cents: roundCents(total), exact: total };
    });
    const complete = lines.every((line) => !line.uncertain && Number.isFinite(line.grams) && line.grams >= 0)
      && costs.every((cost) => cost.cents !== null);
    const exactTotal = costs.reduce((sum, cost) => cost.exact ? add(sum, cost.exact) : sum, { n: 0n, d: 1n });
    return { available: true, observedAt: snapshot.observedAt, slots, outcome: job.outcome,
      estimatedCents: complete ? roundCents(exactTotal) : null,
      costs: costs.map(({ spoolmanId, cents }) => ({ spoolmanId, cents })),
      origin: job.outcome === 'completed' ? 'slicer estimate' : job.stopUsage ? 'G-code up to the last layer' : 'slicer estimate adjusted for progress',
      stop: ['failed', 'cancelled'].includes(job.outcome) ? {
        layer: job.layer || null, totalLayers: job.totalLayers || null, step: job.step || null, progress: job.progress || 0,
        measured: job.stopUsage || null,
      } : null,
      lines, needsReview: true };
  }
  // Grams per spool for a completed print, or null if any of it needs a person to
  // work out. Failed and cancelled prints are only guesses, so never suggested.
  usage(job) {
    if (job.outcome !== 'completed') return null;
    const lines = (this.get(job).lines || []).filter((line) => line.grams !== 0);
    if (!lines.length || lines.some((line) => line.uncertain || !Number.isFinite(line.grams) || line.grams < 0)) return null;
    const spools = new Map();
    for (const { spool, grams } of lines) spools.set(spool.spoolmanId, (spools.get(spool.spoolmanId) || 0) + grams);
    return [...spools].map(([spoolId, grams]) => ({ spoolId, grams: Math.round(grams * 1000) / 1000 }))
      .filter((entry) => entry.grams > 0).sort((a, b) => a.spoolId - b.spoolId);
  }
}
module.exports = { FilamentAssessment };

function decimal(value) {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw new Error('Invalid decimal');
  const digits = BigInt(match[1] + (match[2] || ''));
  const exponent = Number(match[3] || 0) - (match[2] || '').length;
  if (Math.abs(exponent) > 30) throw new Error('Decimal exceeds supported precision');
  return exponent >= 0 ? { n: digits * 10n ** BigInt(exponent), d: 1n } : { n: digits, d: 10n ** BigInt(-exponent) };
}
function multiply(a, b) { return { n: a.n * b.n, d: a.d * b.d }; }
function divide(a, b) { return { n: a.n * b.d, d: a.d * b.n }; }
function add(a, b) { return { n: a.n * b.d + b.n * a.d, d: a.d * b.d }; }
function roundCents(value) {
  const cents = (value.n * 200n + value.d) / (2n * value.d);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Cost exceeds supported range');
  return Number(cents);
}
