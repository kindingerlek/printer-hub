// Raw counters are experimental evidence. Slot attribution remains a candidate
// until reviewed because Kobra X loaded_slot can be stale across color changes.
class FilamentTelemetry {
  constructor(db) { this.db = db; }
  observe(job, sample, currentRolls) {
    if (!sample || !['anycubic.supplies_usage', 'mock.supplies_usage'].includes(sample.source) || !Number.isFinite(sample.lengthMm) || sample.lengthMm < 0 || !Number.isSafeInteger(sample.observedAt)) return;
    const prior = this.db.prepare('SELECT observed_at, total_mm, slot, reason FROM filament_telemetry WHERE job_id = ? ORDER BY observed_at DESC LIMIT 1').get(job.id);
    if (prior && sample.observedAt <= prior.observed_at) return;
    const snap = this.db.prepare('SELECT slots_json FROM job_filament_snapshots WHERE job_id = ?').get(job.id);
    const slots = snap ? JSON.parse(snap.slots_json) : [];
    const candidateSlot = Number.isInteger(sample.slot) && sample.slot >= 0 && sample.observedAt - sample.slotObservedAt >= 0 && sample.observedAt - sample.slotObservedAt <= 8000 ? sample.slot : null;
    const recorded = slots.find((item) => item.slot === candidateSlot);
    const current = currentRolls.find((item) => item.printerId === job.printerId && item.slot === candidateSlot);
    const stable = recorded?.spoolmanId && recorded.localId === current?.id;
    let reason = 'baseline', delta = null, slot = null;
    if (prior) {
      delta = sample.lengthMm - prior.total_mm;
      if (delta < 0) { delta = null; reason = 'counter_reset'; }
      else if (sample.observedAt - prior.observed_at > 15000) reason = 'gap';
      else if (candidateSlot == null) reason = 'slot_unknown';
      else if (recorded && !stable) reason = 'roll_changed';
      else if (prior.slot == null) reason = 'slot_unknown';
      else if (prior.slot !== candidateSlot) reason = 'slot_changed';
      else if (!stable) reason = 'roll_changed';
      else { reason = 'candidate_unverified'; slot = candidateSlot; }
    }
    // Keep a fresh slot on baseline too, so the next interval can be assessed.
    if (!prior && candidateSlot != null && stable) slot = candidateSlot;
    // An unassigned interval must not prevent subsequent samples from recovering.
    if (prior && reason !== 'candidate_unverified' && candidateSlot != null && stable) slot = candidateSlot;
    this.db.prepare('INSERT OR IGNORE INTO filament_telemetry VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(job.id, sample.observedAt, sample.lengthMm, delta, slot, reason, sample.source);
  }
  get(jobId) {
    const rows = this.db.prepare('SELECT observed_at AS observedAt, total_mm AS totalMm, delta_mm AS deltaMm, slot, reason, source FROM filament_telemetry WHERE job_id = ? ORDER BY observed_at').all(jobId);
    const candidates = new Map(); let unassignedMm = rows.length ? rows[0].totalMm : 0;
    for (const row of rows) {
      if (row.deltaMm == null) continue;
      if (row.reason === 'candidate_unverified' && row.slot != null) candidates.set(row.slot, (candidates.get(row.slot) || 0) + row.deltaMm);
      else unassignedMm += row.deltaMm;
    }
    const snap = this.db.prepare('SELECT slots_json FROM job_filament_snapshots WHERE job_id = ?').get(jobId);
    const slots = snap ? JSON.parse(snap.slots_json) : [];
    return { source: rows.length ? rows[rows.length - 1].source : null, unit: 'mm', verified: false,
      latest: rows.length ? { ...rows[rows.length - 1] } : null,
      candidates: [...candidates].map(([slot, lengthMm]) => {
        const spool = slots.find((item) => item.slot === slot);
        const diameter = spool?.filamentDiameter, density = spool?.filamentDensity;
        return { slot, lengthMm, estimatedGrams: diameter > 0 && density > 0 ? Math.round(lengthMm * Math.PI * diameter * diameter / 4 * density / 1000 * 1000) / 1000 : null };
      }), unassignedMm,
      interruptions: rows.filter((row) => ['counter_reset', 'gap', 'slot_changed', 'slot_unknown', 'roll_changed'].includes(row.reason)).length };
  }
}
module.exports = { FilamentTelemetry };
