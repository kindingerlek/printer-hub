// The cost forecast of a print request: made when it's approved, from the rolls
// the approver picks, and kept as it was approved.
const { can } = require('./permissions');
const { fileColors } = require('./dispatch');
const { materialMatches } = require('./print-validation');
const { POLICY, decimalText, rollPrice, buildForecast, composeFinal } = require('./cost-forecast');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const CHANGED = 'Prices or rolls changed. Review the forecast again.';
const MAX = { price: 100000, kwh: 1000, tariff: 1000 };

// A number typed by a person: optional, not negative and within reason.
function typed(value, max, message) {
  if (value == null || value === '') return null;
  const text = decimalText(value);
  if (text == null || Number(text) > max || (text.split('.')[1] || '').length > 6) throw fail(message);
  return text;
}

const rgbOf = (hex) => (/^#?[0-9a-f]{6}/i.test(hex || '') ? [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16)) : null);
const NEAR = 100; // farther apart than this, it's another color

// The roll that fits a color best: same material and a similar color, first
// those with enough filament, then those already in a printer.
function suggestRoll(color, rolls) {
  const same = rolls.filter((roll) => materialMatches(color.material, roll.material));
  const wanted = rgbOf(color.color);
  if (!wanted) {
    const loaded = same.filter((roll) => roll.loaded.length);
    return loaded.length === 1 ? loaded[0] : same.length === 1 ? same[0] : null;
  }
  const rank = (roll) => {
    const rgb = rgbOf(roll.color);
    if (!rgb) return null;
    const distance = Math.hypot(...rgb.map((value, i) => value - wanted[i]));
    if (distance > NEAR) return null;
    return [roll.remaining != null && roll.remaining < (color.grams || 0) ? 1 : 0, Math.round(distance / 10), roll.loaded.length ? 0 : 1];
  };
  return same
    .map((roll, index) => ({ roll, index, rank: rank(roll) }))
    .filter((entry) => entry.rank)
    .sort((a, b) => a.rank.map((value, i) => value - b.rank[i]).find(Boolean) || a.index - b.index)[0]?.roll || null;
}

class RequestCosts {
  constructor(db, requests, spoolman) {
    Object.assign(this, { db, requests, spoolman });
  }

  // ---- Settings ------------------------------------------------------------------

  settings() {
    return { energyTariff: this.db.prepare('SELECT energy_tariff AS tariff FROM cost_settings WHERE id = 1').get().tariff };
  }
  configure(actor, { energyTariff }) {
    if (!can(actor, 'settings:manage')) throw fail('Permission denied', 403);
    if (energyTariff === undefined) throw fail('Enter a valid energy tariff');
    const tariff = typed(energyTariff, MAX.tariff, 'Enter a valid energy tariff');
    this.db.prepare('UPDATE cost_settings SET energy_tariff = ?, updated_by = ?, updated_at = ? WHERE id = 1').run(tariff, actor.id, Date.now());
    return this.settings();
  }

  // ---- What the approver chooses from ----------------------------------------------

  // The filaments a request's current file uses. Unknown weights stay unknown.
  colors(item) {
    const file = this.db.prepare('SELECT substr(file_data, 1, 262144) AS head, substr(file_data, -262144) AS tail FROM print_requests WHERE id = ?').get(item.id);
    const colors = fileColors(Buffer.concat([Buffer.from(file.head), Buffer.from('\n'), Buffer.from(file.tail)]), item.grams);
    return colors.map((color) => ({ ...color, grams: color.grams > 0 ? color.grams : null }));
  }
  // Every roll with its price as it is now. `loaded` are the rolls in printer
  // slots the approver may see, with the printer's name.
  async rolls(loaded) {
    const rolls = [];
    let unavailable = false;
    if (this.spoolman.url) {
      try {
        const [list, currency] = await Promise.all([this.spoolman.list(), this.spoolman.currency().catch(() => null)]);
        for (const spool of list) {
          if (spool.archived) continue;
          const filament = spool.filament || {};
          const slots = loaded.filter((roll) => roll.spoolmanId === spool.id);
          rolls.push({
            key: `spoolman:${spool.id}`, spoolmanId: spool.id, rollId: slots[0]?.id ?? null,
            name: filament.name || filament.material || `#${spool.id}`,
            detail: [`#${spool.id}`, filament.vendor?.name, filament.material].filter(Boolean).join(' · '),
            material: filament.material || filament.name || null, color: filament.color_hex || null,
            remaining: Number.isFinite(spool.remaining_weight) ? spool.remaining_weight : null,
            loaded: slots.map((roll) => roll.printerName), pricing: rollPrice(spool, currency),
          });
        }
      } catch {
        unavailable = true;
        rolls.length = 0;
      }
    }
    for (const roll of loaded) {
      if (roll.spoolmanId && (!unavailable || rolls.some((entry) => entry.spoolmanId === roll.spoolmanId))) continue;
      rolls.push({
        key: roll.spoolmanId ? `spoolman:${roll.spoolmanId}` : `roll:${roll.id}`, spoolmanId: roll.spoolmanId || null, rollId: roll.id,
        name: roll.material || (roll.spoolmanId ? `#${roll.spoolmanId}` : 'Local'),
        detail: [roll.spoolmanId && `#${roll.spoolmanId}`, roll.brand, roll.printerName].filter(Boolean).join(' · '),
        material: roll.material || null, color: roll.color ? roll.color.map((value) => value.toString(16).padStart(2, '0')).join('') : null,
        remaining: roll.remainingGrams ?? null, loaded: [roll.printerName],
        // A price read earlier may have changed since, so it isn't used.
        pricing: { price: null, netGrams: null, source: null, missing: roll.spoolmanId ? 'unavailable' : 'no-price', evidence: null },
      });
    }
    return { rolls, unavailable };
  }
  async options(item, loaded) {
    if (item.status !== 'pending' || !this.requests.isQueueEligible(item)) throw fail('This request has no cost to forecast', 409);
    const colors = this.colors(item);
    const { rolls, unavailable } = await this.rolls(loaded);
    return {
      version: item.version, colors, rolls, unavailable, ...this.settings(),
      suggested: Object.fromEntries(colors.map((color) => [color.index, suggestRoll(color, rolls)?.key ?? null])),
    };
  }

  // ---- Approving -------------------------------------------------------------------

  // Reads the prices again and resolves with the function that saves the forecast,
  // which `decide` runs in the same transaction as the approval.
  async prepare(id, { decision, version, cost }, loaded) {
    const item = this.requests.get(id);
    if (decision !== 'approved' || !item || !this.requests.isQueueEligible(item)) return () => {};
    // Someone else decided or replaced it: `decide` refuses that by itself.
    if (item.status !== 'pending' || item.version !== version) return () => { throw fail('Request is missing or no longer pending at this version', 409); };
    if (!cost || typeof cost !== 'object') throw fail('Review the cost forecast, or approve with the cost pending.');
    const picks = cost.colors ?? [];
    if (!Array.isArray(picks) || typeof (cost.pending ?? false) !== 'boolean') throw fail('Invalid cost forecast');
    const colors = this.colors(item);
    const rolls = picks.some((pick) => pick?.roll) ? (await this.rolls(loaded)).rolls : [];
    const choices = {}, prices = new Map();
    for (const pick of picks) {
      if (!colors.some((color) => color.index === pick?.index) || choices[pick.index]) throw fail('Invalid cost forecast');
      const roll = pick.roll == null ? null : rolls.find((entry) => entry.key === pick.roll);
      if (roll === undefined) throw fail(CHANGED, 409);
      const manualPrice = typed(pick.manualPrice, MAX.price, 'Enter a valid price in BRL');
      if (roll && roll.pricing.price == null) {
        if (prices.has(roll.key) && prices.get(roll.key) !== manualPrice) throw fail('Colors on the same roll need the same price');
        prices.set(roll.key, manualPrice);
      }
      choices[pick.index] = { roll, manualPrice };
    }
    const forecast = buildForecast({ colors, choices, energy: this.energy(cost.energy) });
    // The approver agreed to the total on the page, not to whatever it is by now.
    if ((cost.expectedCents ?? null) !== forecast.totalCents) throw fail(CHANGED, 409);
    if (forecast.status === 'pending' && !cost.pending) throw fail('Enter the missing price in BRL, or approve with the cost pending.');
    return (actor, now) => this.freeze(item, forecast, actor, now);
  }
  energy(input) {
    const kwh = typed(input?.kwh, MAX.kwh, 'Enter a valid amount of energy');
    if (kwh == null) return null;
    const standard = this.settings().energyTariff;
    const tariff = typed(input.tariff, MAX.tariff, 'Enter a valid energy tariff') ?? standard;
    if (tariff == null) throw fail('Enter the energy tariff');
    return { kwh, tariff, source: standard != null && Number(tariff) === Number(standard) ? 'default' : 'manual' };
  }
  // Runs inside the approval's transaction.
  freeze(item, forecast, actor, now) {
    const saved = this.db.prepare(`INSERT INTO request_forecasts (request_id, version, file_sha256, status, total_cents, data, approved_by, approved_at)
      SELECT request_id, version, file_sha256, ?, ?, ?, ?, ? FROM request_versions WHERE request_id = ? AND version = ? AND file_sha256 = ?`)
      .run(forecast.status, forecast.totalCents, JSON.stringify(forecast), actor.id, now, item.id, item.version, item.fileSha256);
    if (!saved.changes) throw fail('Request is missing or no longer pending at this version', 409);
  }

  // ---- What was approved ------------------------------------------------------------

  // The forecast approved with a version, or null for older approvals. This is
  // what `composeFinal` takes as `approved`.
  approved(id, version) {
    const row = this.db.prepare('SELECT data, file_sha256 AS fileSha256, approved_by AS approvedBy, approved_at AS approvedAt FROM request_forecasts WHERE request_id = ? AND version = ?').get(id, version);
    return row ? { ...JSON.parse(row.data), version, fileSha256: row.fileSha256, approvedBy: row.approvedBy, approvedAt: row.approvedAt } : null;
  }
  // Their own request's with access to their own costs; anyone else's with access to all.
  visible(actor, item) {
    return can(actor, 'costs:view', item.ownerId === actor.id ? 'own' : 'all');
  }
}

const migration = `
  BEGIN IMMEDIATE;
  CREATE TABLE request_forecasts (
    request_id TEXT NOT NULL, version INTEGER NOT NULL, file_sha256 TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('complete', 'pending')),
    total_cents INTEGER CHECK(total_cents >= 0), data TEXT NOT NULL,
    approved_by TEXT NOT NULL, approved_at INTEGER NOT NULL,
    PRIMARY KEY (request_id, version),
    FOREIGN KEY (request_id, version) REFERENCES request_versions(request_id, version),
    CHECK((status = 'complete') = (total_cents IS NOT NULL))
  );
  CREATE TRIGGER request_forecasts_frozen BEFORE UPDATE ON request_forecasts
    BEGIN SELECT RAISE(ABORT, 'An approved forecast does not change'); END;
  CREATE TABLE cost_settings (id INTEGER PRIMARY KEY CHECK(id = 1), energy_tariff TEXT, updated_by TEXT, updated_at INTEGER);
  INSERT INTO cost_settings (id) VALUES (1);
  PRAGMA user_version = 26;
  COMMIT;`;

module.exports = { RequestCosts, migration, suggestRoll, composeFinal, POLICY };
