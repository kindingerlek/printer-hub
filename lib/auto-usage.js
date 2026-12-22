// Records the usage of prints that complete while the Hub is watching. Anything
// it can't be sure of is left for a person to record from the job log.
class AutoUsage {
  constructor({ debits, usage, recorded = () => {}, log = console.log }) {
    Object.assign(this, { debits, usage, recorded, log });
    this.waiting = new Map(); // finished while Spoolman was unavailable
    this.busy = new Set();
  }
  async finished(job) {
    // A guessed slot could take the filament from someone else's spool.
    if (job.outcome !== 'completed' || job.manual || !job.slotsKnown || this.busy.has(job.id)) return;
    this.busy.add(job.id);
    try {
      const usage = this.usage(job);
      const spools = this.debits.pending(job.id, usage);
      this.waiting.delete(job.id);
      if (!spools.length) return;
      await this.debits.confirm(job, usage, { spools, soleWriter: true }, 'system', 'Slicer estimate, recorded automatically');
      this.recorded(job);
    } catch (err) {
      // Only an outage found before sending is safe to try again.
      if (err.retry) this.waiting.set(job.id, job);
      this.log(`Could not record the filament of ${job.file} in Spoolman: ${err.message}`);
    } finally {
      this.busy.delete(job.id);
    }
  }
  async retry() {
    for (const job of [...this.waiting.values()]) await this.finished(job);
  }
}

module.exports = { AutoUsage };
