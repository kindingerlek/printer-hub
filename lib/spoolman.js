// The buyer lives in a Spoolman custom field, as "Alice (<Hub user ID>)".
const BUYER_FIELD = 'printer_hub_buyer';

function parseBuyers(value) {
  let text;
  try { text = JSON.parse(value); } catch { return []; }
  if (typeof text !== 'string' || !text.trim()) return [];
  const buyers = text.split(/(?<=\)), /).map((entry) => /^(.+) \(([^()]+)\)$/.exec(entry.trim()));
  // A name typed in Spoolman has no Hub account, but is still worth showing.
  if (buyers.includes(null)) return [{ id: '', username: text.trim() }];
  return buyers.map(([, username, id]) => ({ id, username }));
}

// Older Hub versions kept buyers in the first lines of the comment.
function describePurchase(spool) {
  const lines = (spool.comment || '').split(/\r?\n/);
  const legacy = [];
  while (lines.length) {
    const match = /^\[Printer Hub\] Comprador: (.+) \(([^()]+)\)$/.exec(lines[0]);
    if (!match) break;
    legacy.push({ id: match[2], username: match[1] });
    lines.shift();
  }
  const value = spool.extra?.[BUYER_FIELD];
  return { ...spool, buyers: value == null ? legacy : parseBuyers(value), comment: lines.join('\n') };
}

// Consumption is deliberately not sent until a
// confirmed, durable per-job reconciliation is available.
class Spoolman {
  constructor(url, fetchImpl = fetch) {
    this.url = url ? new URL(url) : null;
    if (this.url && (!['http:', 'https:'].includes(this.url.protocol) || this.url.username || this.url.password || this.url.search || this.url.hash)) throw new Error('Invalid Spoolman URL');
    this.fetch = fetchImpl;
  }
  async request(path, body, method = 'POST') {
    if (!this.url) throw new Error('Spoolman is not configured');
    const base = this.url.toString().replace(/\/$/, '');
    const response = await this.fetch(`${base}/api/v1${path}`, {
      signal: AbortSignal.timeout(5000), redirect: 'error',
      ...(body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw Object.assign(new Error(`Spoolman returned HTTP ${response.status}`), { status: response.status });
    return response.json();
  }
  async get(path) { return this.request(path); }
  async listResource(resource) {
    const all = [];
    for (let offset = 0; ; offset += 100) {
      const page = await this.get(`/${resource}?limit=100&offset=${offset}`);
      if (!Array.isArray(page)) throw new Error('Invalid Spoolman response');
      all.push(...page);
      if (page.length < 100) return all;
      if (offset >= 9900) throw new Error('Too many Spoolman spools');
    }
  }
  async list() { return this.listResource('spool'); }
  async filaments() { return this.listResource('filament'); }
  async currency() {
    const setting = await this.get('/setting/currency');
    try { const value = JSON.parse(setting.value); return typeof value === 'string' ? value : null; } catch { return null; }
  }
  async searchCatalog(query, offset = 0) {
    return this.get(`/external/filament/search?${new URLSearchParams({ query, limit: '30', offset: String(offset) })}`);
  }
  async importFilament(id) {
    if (typeof id !== 'string' || !id || id.length > 256) throw new Error('Invalid catalog filament');
    const existing = (await this.filaments()).find((f) => f.external_id === id);
    if (existing) return existing;
    const catalog = await this.get('/external/filament');
    const item = catalog.find((f) => f.id === id);
    if (!item) throw new Error('Catalog filament not found');
    const vendors = await this.listResource('vendor');
    let vendor = vendors.find((v) => v.name?.toLowerCase() === item.manufacturer.toLowerCase());
    if (!vendor) vendor = await this.request('/vendor', { name: item.manufacturer, external_id: item.manufacturer });
    const body = { name: item.name, vendor_id: vendor.id, material: item.material, density: item.density,
      diameter: item.diameter, weight: item.weight, spool_weight: item.spool_weight, color_hex: item.color_hex,
      settings_extruder_temp: item.extruder_temp, settings_bed_temp: item.bed_temp, external_id: item.id };
    if (item.color_hexes?.length) { body.multi_color_hexes = item.color_hexes.join(','); body.multi_color_direction = item.multi_color_direction; }
    return this.request('/filament', body);
  }
  async createCustomFilament(input) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const material = typeof input.material === 'string' ? input.material.trim() : '';
    const density = Number(input.density), diameter = Number(input.diameter), weight = Number(input.weight);
    const color = typeof input.color === 'string' ? input.color.replace(/^#/, '') : '';
    if (!name || name.length > 64 || !material || material.length > 64 || !Number.isFinite(density) || density <= 0 || density > 100 || !Number.isFinite(diameter) || diameter <= 0 || diameter > 10 || !Number.isFinite(weight) || weight <= 0 || weight > 100000 || !/^[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid custom filament');
    const result = await this.request('/filament', { name, material, density, diameter, weight, color_hex: color });
    if (!Number.isSafeInteger(result?.id) || result.id <= 0) throw new Error('Invalid Spoolman response');
    return result;
  }
  spoolBody(input) {
    const id = Number(input.filamentId);
    const initial = Number(input.initialWeight);
    const remaining = Number(input.remainingWeight);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Select a filament');
    if (input.initialWeight == null || input.initialWeight === '' || !Number.isFinite(initial) || initial <= 0 || initial > 100000) throw new Error('Invalid initial weight');
    if (input.remainingWeight == null || input.remainingWeight === '' || !Number.isFinite(remaining) || remaining < 0 || remaining > initial) throw new Error('Invalid remaining weight');
    const body = { filament_id: id, initial_weight: initial, remaining_weight: remaining };
    if (input.price != null && input.price !== '') {
      const price = Number(input.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000000) throw new Error('Invalid price');
      body.price = price;
    }
    if (input.location != null && input.location !== '') {
      if (typeof input.location !== 'string' || input.location.length > 64) throw new Error('Invalid location');
      body.location = input.location.trim();
    }
    for (const [key, target, max] of [['lotNumber', 'lot_nr', 64], ['comment', 'comment', 1024]]) {
      if (input[key] != null && input[key] !== '') {
        if (typeof input[key] !== 'string' || input[key].length > max) throw new Error('Invalid spool details');
        body[target] = input[key].trim();
      }
    }
    if (input.spoolWeight != null && input.spoolWeight !== '') {
      const weight = Number(input.spoolWeight);
      if (!Number.isFinite(weight) || weight < 0 || weight > 100000) throw new Error('Invalid spool details');
      body.spool_weight = weight;
    }
    for (const [key, target] of [['firstUsed', 'first_used'], ['lastUsed', 'last_used']]) {
      if (input[key]) {
        if (typeof input[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input[key]) || !Number.isFinite(Date.parse(input[key]))) throw new Error('Invalid spool details');
        body[target] = new Date(input[key] + 'T12:00:00Z').toISOString();
      }
    }
    return body;
  }
  async updateFilament(id, input) {
    const keys = Object.keys(input || {});
    if (!Number.isSafeInteger(id) || id <= 0 || keys.length !== 1) throw new Error('Invalid filament details');
    const key = keys[0], value = input[key];
    if (key === 'color') return this.updateFilamentColor(id, value);
    if (key === 'diameter' || key === 'density') return this.updateFilamentMeasurement(id, input);
    if (key === 'vendor_id') {
      if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) throw new Error('Invalid filament details');
    } else if (!['name', 'material', 'article_number'].includes(key) ||
               (value !== null && (typeof value !== 'string' || value.length > 64))) {
      throw new Error('Invalid filament details');
    }
    return this.patchFilament(id, { [key]: value });
  }
  async updateFilamentColor(id, color) {
    if (!Number.isSafeInteger(id) || id <= 0 || typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color))
      throw new Error('Invalid filament color');
    return this.patchFilament(id, { color_hex: color.slice(1) });
  }
  async updateFilamentMeasurement(id, input) {
    const [key] = Object.keys(input);
    const value = input[key];
    if (!Number.isSafeInteger(id) || id <= 0 || Object.keys(input).length !== 1 ||
        !['diameter', 'density'].includes(key) || !Number.isFinite(value) ||
        value < 0.001 || value > (key === 'diameter' ? 10 : 100))
      throw new Error('Invalid filament measurement');
    return this.patchFilament(id, { [key]: value });
  }
  async patchFilament(id, body) {
    const updated = await this.request('/filament/' + id, body, 'PATCH');
    if (updated?.id !== id) throw new Error('Invalid Spoolman response');
    return updated;
  }
  // Spoolman rejects values for fields that have not been defined.
  async buyerExtra(buyers) {
    const fields = await this.get('/field/spool');
    if (!Array.isArray(fields)) throw new Error('Invalid Spoolman response');
    if (!fields.some((field) => field.key === BUYER_FIELD))
      await this.request('/field/spool/' + BUYER_FIELD, { name: 'Buyer', field_type: 'text', order: fields.length });
    return { [BUYER_FIELD]: JSON.stringify(buyers.map(({ id, username }) => `${username} (${id})`).join(', ')) };
  }
  async updateSpoolBuyers(id, buyers) {
    const spool = await this.spool(id);
    const { comment } = describePurchase(spool);
    const patch = { extra: await this.buyerExtra(buyers) };
    if (comment !== (spool.comment || '')) patch.comment = comment || null;
    const updated = await this.request('/spool/' + id, patch, 'PATCH');
    if (updated?.id !== id) throw new Error('Invalid Spoolman response');
    return updated;
  }
  async updateSpool(id, input) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Invalid spool details');
    const body = this.spoolBody(input);
    const previous = this.spoolBody(input.original || {});
    const patch = {};
    for (const key of new Set([...Object.keys(previous), ...Object.keys(body)])) {
      if (body[key] !== previous[key]) patch[key] = body[key] ?? null;
    }
    if ('comment' in patch) {
      // Replacing the comment would drop a buyer still recorded there.
      const spool = await this.spool(id);
      const { buyers } = describePurchase(spool);
      if (buyers.length && spool.extra?.[BUYER_FIELD] == null) patch.extra = await this.buyerExtra(buyers);
    }
    if (!Object.keys(patch).length) return this.spool(id);
    const updated = await this.request('/spool/' + id, patch, 'PATCH');
    if (updated?.id !== id) throw new Error('Invalid Spoolman response');
    return updated;
  }
  async createSpool(input, buyers = []) {
    const body = this.spoolBody(input);
    if (buyers.length) body.extra = await this.buyerExtra(buyers);
    const created = await this.request('/spool', body);
    if (!Number.isSafeInteger(created?.id) || created.id <= 0) throw new Error('Invalid Spoolman response');
    return created;
  }
  async useWeight(id, grams) {
    if (!this.url) throw new Error('Spoolman is not configured');
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(grams) || grams <= 0) throw new Error('Invalid spool or weight');
    const response = await this.fetch(`${this.url.toString().replace(/\/$/, '')}/api/v1/spool/${id}/use`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ use_weight: grams }),
      signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!response.ok) throw new Error(`Spoolman returned HTTP ${response.status}`);
    const result = await response.json();
    if (result?.id !== id) throw new Error('Invalid Spoolman response');
    return result;
  }
  async spool(id) {
    if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw new Error('Invalid Spoolman spool ID');
    return this.get(`/spool/${Number(id)}`);
  }
}
module.exports = { Spoolman, describePurchase };
