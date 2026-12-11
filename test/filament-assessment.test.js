const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { FilamentAssessment } = require('../lib/filament-assessment');

test('snapshots survive changes and aggregate a shared spool with exact rounding', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filament-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new ExpenseStore(dir), review = new FilamentAssessment(store.db);
  const job = { id: 'one', printerId: 'p', startedAt: 1000, outcome: 'completed', filament: [{ slot: 0, grams: 10 }, { slot: 1, grams: 10 }] };
  const spool = { printerId: 'p', id: 'a', slot: 0, installedAt: 900, spoolmanId: 42, spoolPrice: 100, spoolInitialWeight: 1000, currency: 'BRL' };
  review.observe(job, [spool, { ...spool, id: 'b', slot: 1 }], 1000);
  review.observe(job, [{ ...spool, spoolmanId: 99 }], 1001);
  const result = review.get(job);
  assert.equal(result.lines[0].spool.spoolmanId, 42);
  assert.equal(result.costs.length, 1);
  assert.equal(result.estimatedCents, 200);
  assert.equal(result.needsReview, true);
  store.db.close();
  const reopened = new ExpenseStore(dir);
  assert.equal(new FilamentAssessment(reopened.db).get(job).lines[1].spool.spoolmanId, 42);
  reopened.db.close();
});

test('unknown mappings and late observations cannot produce a cost; currencies do not convert values', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filament-review-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new ExpenseStore(dir), review = new FilamentAssessment(store.db);
  t.after(() => store.db.close());
  const job = { id: 'x', printerId: 'p', startedAt: 1000, outcome: 'failed', filament: [{ slot: 0, grams: 20 }] };
  review.observe(job, [{ printerId: 'p', id: 'a', slot: 0, installedAt: 900, spoolmanId: 1, spoolPrice: 100, spoolInitialWeight: 1000, currency: 'USD' }], 1000);
  assert.equal(review.get(job).estimatedCents, 200);
  const late = { ...job, id: 'late' };
  review.observe(late, [{ printerId: 'p', id: 'a', slot: 0, installedAt: 900, spoolmanId: 1, spoolPrice: 0, spoolInitialWeight: 1000, currency: 'BRL' }], 62001);
  assert.equal(review.get(late).estimatedCents, null);
  assert.equal(review.get(late).lines[0].uncertain, true);
  const zero = { ...job, id: 'zero' };
  review.observe(zero, [{ printerId: 'p', id: 'a', slot: 0, installedAt: 900, spoolmanId: 1, spoolPrice: 0, spoolInitialWeight: 1000, currency: 'BRL' }], 1000);
  assert.equal(review.get(zero).estimatedCents, 0);
  assert.equal(review.get({ ...job, id: 'old' }).available, false);
});
