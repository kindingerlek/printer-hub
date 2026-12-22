const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Spoolman, describePurchase } = require('../lib/spoolman');

test('spool creation uses the generated ID and edits preserve concurrent consumption', async () => {
  const writes = [];
  const client = new Spoolman('http://inventory', async (url, init) => {
    writes.push([url, init.method, JSON.parse(init.body)]);
    return Response.json({ id: 37 });
  });
  const original = { filamentId: '4', initialWeight: '1000', remainingWeight: '900', price: 40, location: 'A', lotNumber: '12' };
  const { id } = await client.createSpool(original);
  await client.updateSpool(id, { ...original, original, location: 'B', lotNumber: '' });
  assert.deepEqual(writes, [
    [
      'http://inventory/api/v1/spool',
      'POST',
      { filament_id: 4, initial_weight: 1000, remaining_weight: 900, price: 40, location: 'A', lot_nr: '12' },
    ],
    ['http://inventory/api/v1/spool/37', 'PATCH', { location: 'B', lot_nr: null }],
  ]);
  await assert.rejects(
    client.updateSpool(id, { ...original, original, remainingWeight: '1001' }),
    /Invalid remaining weight/
  );
  assert.equal(writes.length, 2);
});

test('changing the filament color patches only color_hex and rejects malformed colors', async () => {
  const client = new Spoolman('http://inventory', async (url, init) => {
    assert.equal(url, 'http://inventory/api/v1/filament/7');
    assert.equal(init.method, 'PATCH');
    assert.deepEqual(JSON.parse(init.body), { color_hex: '1155aa' });
    return Response.json({ id: 7, color_hex: '1155aa' });
  });
  assert.equal((await client.updateFilamentColor(7, '#1155aa')).color_hex, '1155aa');
  await assert.rejects(client.updateFilamentColor(7, '#xyz'), /Invalid filament color/);
});

test('filament diameter and density are saved individually with validated bounds', async () => {
  const patches = [];
  const client = new Spoolman('http://inventory', async (url, init) => {
    assert.equal(url, 'http://inventory/api/v1/filament/7');
    assert.equal(init.method, 'PATCH');
    patches.push(JSON.parse(init.body));
    return Response.json({ id: 7 });
  });
  await client.updateFilamentMeasurement(7, { diameter: 1.75 });
  await client.updateFilamentMeasurement(7, { density: 1.24 });
  for (const input of [{ diameter: 0 }, { density: 101 }, { diameter: 11 }, { density: 1, price: 2 }])
    await assert.rejects(client.updateFilamentMeasurement(7, input), /Invalid filament measurement/);
  assert.deepEqual(patches, [{ diameter: 1.75 }, { density: 1.24 }]);
});

test('manufacturer and article changes target the filament and reject spool data', async () => {
  const changes = [];
  const client = new Spoolman('http://inventory', async (url, init) => {
    assert.equal(url, 'http://inventory/api/v1/filament/2');
    assert.equal(init.method, 'PATCH');
    changes.push(JSON.parse(init.body));
    return Response.json({ id: 2 });
  });
  await client.updateFilament(2, { vendor_id: 7 });
  await client.updateFilament(2, { article_number: 'P-42' });
  await client.updateFilament(2, { vendor_id: null });
  for (const body of [{ vendor_id: -1 }, { remaining_weight: 1 }, { vendor_id: 7, weight: 0 }])
    await assert.rejects(client.updateFilament(2, body), /Invalid filament details/);
  assert.deepEqual(changes, [{ vendor_id: 7 }, { article_number: 'P-42' }, { vendor_id: null }]);
});

// A Spoolman that, like the real one, rejects values for undefined fields.
function fakeSpoolman(spool) {
  const fake = { spool, fields: [], definitions: 0 };
  fake.client = new Spoolman('http://inventory', async (url, init) => {
    const body = init.body && JSON.parse(init.body);
    if (url.includes('/field/spool')) {
      if (init.method === 'POST') {
        fake.definitions++;
        fake.fields.push({ key: url.split('/').pop(), ...body });
      }
      return Response.json(fake.fields);
    }
    if (body) {
      if (Object.keys(body.extra || {}).some((key) => !fake.fields.some((f) => f.key === key)))
        return Response.json({ message: 'Unknown extra field' }, { status: 400 });
      fake.spool = { id: 8, ...fake.spool, ...body, extra: { ...fake.spool.extra, ...body.extra } };
    }
    return Response.json(fake.spool);
  });
  return fake;
}

test('buyers move from the comment to a custom field and keep other fields and notes', async () => {
  const buyers = [{ id: '1', username: 'Alice' }, { id: '2', username: 'Bruno' }];
  const fake = fakeSpoolman({ id: 8, extra: { mine: '"x"' }, comment: '[Printer Hub] Comprador: Alice (1)\nOld note' });
  assert.deepEqual(describePurchase(fake.spool).buyers, buyers.slice(0, 1));
  await fake.client.updateSpoolBuyers(8, buyers);
  assert.deepEqual(fake.spool, { id: 8, comment: 'Old note', extra: { mine: '"x"', printer_hub_buyer: '"Alice (1), Bruno (2)"' } });
  assert.deepEqual(describePurchase(fake.spool).buyers, buyers);
  await fake.client.updateSpoolBuyers(8, buyers.slice(1));
  assert.deepEqual(describePurchase(fake.spool).buyers, buyers.slice(1));
  assert.equal(fake.definitions, 1);
  assert.equal(fake.fields[0].field_type, 'text');
});

test('editing the note of an older spool keeps its buyer', async () => {
  const fake = fakeSpoolman({ id: 8, comment: '[Printer Hub] Comprador: Alice (1)\nOld note' });
  const original = { filamentId: 2, initialWeight: 1000, remainingWeight: 750, comment: 'Old note' };
  await fake.client.updateSpool(8, { ...original, original, comment: 'New note' });
  assert.equal(fake.spool.comment, 'New note');
  assert.deepEqual(describePurchase(fake.spool).buyers, [{ id: '1', username: 'Alice' }]);
});

test('new spools store the buyer in the custom field and leave the comment alone', async () => {
  const fake = fakeSpoolman({});
  await fake.client.createSpool({ filamentId: 2, initialWeight: 1000, remainingWeight: 1000, comment: 'Note' }, [
    { id: '1', username: 'Alice' },
  ]);
  assert.equal(fake.spool.comment, 'Note');
  assert.equal(fake.spool.extra.printer_hub_buyer, '"Alice (1)"');
});

test('a buyer typed in Spoolman is shown even without a Hub account', () => {
  const buyers = (value) => describePurchase({ extra: { printer_hub_buyer: value } }).buyers;
  assert.deepEqual(buyers('"Carla"'), [{ id: '', username: 'Carla' }]);
  assert.deepEqual(buyers('""'), []);
});
