// Requests that used to stop the hub or slip past a check.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { AuthStore, allowed } = require('../lib/auth');
const { Library } = require('../lib/library');
const { AnycubicDriver } = require('../drivers/anycubic');

const { startHub } = require('./start-hub');

test('bad requests get an error reply and the hub keeps running', async () => {
  const hub = await startHub();
  try {
    assert.equal(
      await hub.raw('/api/printers', { Cookie: 'hub_session=%E0%A4%A' }),
      401,
      'a cookie that can not be decoded'
    );
    assert.equal(await hub.raw('//'), 400, 'a path that is not a URL');
    assert.equal((await hub.call('/api/health')).status, 200);
    assert.ok(hub.alive());
  } finally {
    hub.stop();
  }
});

test('the G-code parser worker is served as JavaScript', async () => {
  const esbuild = require('esbuild');
  esbuild.buildSync({
    entryPoints: [path.join(__dirname, '..', 'node_modules', '@chestnutlabs', 'gcode-parser', 'dist', 'worker.js')],
    bundle: true,
    format: 'esm',
    target: 'es2020',
    outfile: path.join(__dirname, '..', 'public', 'build', 'gcode-worker.js'),
  });
  const hub = await startHub();
  try {
    const response = await fetch(`${hub.base}/build/gcode-worker.js`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/javascript/);
    assert.match(await response.text(), /onmessage/);
  } finally {
    hub.stop();
  }
});

test('the page loads a single copy of three.js', () => {
  const root = path.join(__dirname, '..');
  const { metafile } = require('esbuild').buildSync({
    absWorkingDir: root,
    entryPoints: ['frontend/index.tsx'],
    bundle: true,
    write: false,
    metafile: true,
    outfile: 'fork.js',
    logLevel: 'silent',
  });
  const copies = Object.keys(metafile.inputs).filter((file) => /three\/build\/three\.(core|cjs)/.test(file));
  assert.equal(copies.length, 1, copies.join(', '));
  assert.ok(metafile.inputs['frontend/model-preview.js'], 'the model preview shares the bundle');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8'), /importmap|vendor\/three/);
});

test('a file missing from disk is a 404, not a crash', async () => {
  const hub = await startHub();
  try {
    const up = await fetch(`${hub.base}/api/library?name=part.gcode`, {
      method: 'POST',
      headers: { Origin: hub.base, Cookie: hub.admin },
      body: 'G1 X1\n',
    });
    const item = await up.json();
    assert.equal(await hub.raw(`/api/library/${item.id}/download`, { Cookie: hub.admin }), 200);
    fs.rmSync(path.join(hub.dir, 'data', 'library', item.id, 'part.gcode'));
    assert.equal(await hub.raw(`/api/library/${item.id}/download`, { Cookie: hub.admin }), 404);
    assert.equal((await hub.call('/api/storage', { cookie: hub.admin })).status, 200);
    assert.equal((await hub.call('/api/health')).status, 200);
    assert.ok(hub.alive());
  } finally {
    hub.stop();
  }
});

test('printer settings stay admin-only however the path is written', async () => {
  const hub = await startHub();
  try {
    await hub.call('/api/users', {
      body: { username: 'oper', password: 'operator-pass-1', role: 'operator' },
      cookie: hub.admin,
    });
    const op = (await hub.call('/api/auth/login', { body: { username: 'oper', password: 'operator-pass-1' } })).cookie;
    assert.equal(await hub.raw('/api/printer-setup', { Cookie: op }), 403);
    assert.equal(await hub.raw('/api//printer-setup', { Cookie: op }), 403);
    assert.equal(
      await hub.raw('//api/printer-setup', { Cookie: op }),
      404,
      'read as another host: not a hub path at all'
    );
    assert.equal(await hub.raw('/api/printer-setup/', { Cookie: op }), 403);
    assert.equal(await hub.raw('/api//printer-setup', { Cookie: hub.admin }), 200, 'admins still get in');
    assert.equal(await hub.raw('/api/printers', { Cookie: op }), 200);
  } finally {
    hub.stop();
  }
});

test('allowed() treats doubled slashes as one', () => {
  assert.equal(allowed({ role: 'viewer' }, 'GET', '/api//printer-setup'), false);
  assert.equal(allowed({ role: 'operator' }, 'POST', '/api///users'), false);
  assert.equal(allowed({ role: 'operator' }, 'POST', '/api/printers/x/pause'), true);
  assert.equal(allowed({ role: 'viewer' }, 'POST', '/api/printers/x/pause'), false);
});

test('common expenses require finance permissions, retry-safe and private to each member', async () => {
  const hub = await startHub();
  try {
    const first = (
      await hub.call('/api/users', {
        body: { username: 'member-a', password: 'member-pass-a', role: 'member', partner: true },
        cookie: hub.admin,
      })
    ).data;
    const second = (
      await hub.call('/api/users', {
        body: { username: 'member-b', password: 'member-pass-b', role: 'member', partner: true },
        cookie: hub.admin,
      })
    ).data;
    const operator = (
      await hub.call('/api/users', {
        body: { username: 'oper', password: 'operator-pass-1', role: 'operator' },
        cookie: hub.admin,
      })
    ).data;
    assert.ok(operator.id);
    const a = (await hub.call('/api/auth/login', { body: { username: 'member-a', password: 'member-pass-a' } })).cookie;
    const b = (await hub.call('/api/auth/login', { body: { username: 'member-b', password: 'member-pass-b' } })).cookie;
    const op = (await hub.call('/api/auth/login', { body: { username: 'oper', password: 'operator-pass-1' } })).cookie;
    const body = {
      requestId: 'expense-request-0001',
      description: 'Shared filament',
      categoryId: 'other',
      paidBy: first.id,
      totalCents: 1001,
      members: [
        { id: first.id, weight: '1' },
        { id: second.id, weight: '1' },
      ],
    };
    assert.equal((await hub.call('/api/expense-options', { cookie: op })).status, 200);
    assert.equal((await hub.call('/api/expenses', { body, cookie: a })).status, 403);
    const made = await hub.call('/api/expenses', { body, cookie: hub.admin });
    assert.equal(made.status, 201);
    assert.equal(
      made.data.shares.reduce((sum, share) => sum + share.cents, 0),
      1001
    );
    const retry = await hub.call('/api/expenses', { body, cookie: hub.admin });
    assert.equal(retry.status, 200);
    assert.equal(retry.data.id, made.data.id);
    assert.equal(
      (await hub.call('/api/expenses', { body: { ...body, totalCents: 2000 }, cookie: hub.admin })).status,
      409
    );
    const general = '/api/statement-page?scope=general';
    assert.equal((await hub.call(general, { cookie: op })).status, 403);
    assert.equal((await hub.call(general, { cookie: b })).status, 403);
    const mine = (await hub.call('/api/statement-page', { cookie: b })).data;
    assert.deepEqual(
      mine.entries[0].detail.applied.map((s) => s.id),
      [second.id]
    );
    const all = (await hub.call(general, { cookie: hub.admin })).data;
    assert.equal(all.entries.length, 1);
    assert.equal(all.entries[0].detail.applied.length, 2);
    assert.equal(all.entries[0].cents, 1001);
    assert.equal(all.entries[0].partnerNames.length, 2);
    assert.equal(
      all.balances.reduce((n, r) => n + r.cents, 0),
      1001
    );
    const one = general + '&partner=' + first.id;
    const filtered = (await hub.call(one, { cookie: hub.admin })).data;
    assert.equal(filtered.entries.length, 1);
    assert.deepEqual(filtered.entries[0].partnerNames, ['member-a']);
    assert.ok([500, 501].includes(filtered.entries[0].cents));
    assert.equal(filtered.balances.length, 1);
    const both = (await hub.call(one + '&partner=' + second.id, { cookie: hub.admin })).data;
    assert.equal(both.entries.length, 1);
    assert.equal(both.entries[0].cents, 1001);
    const statementA = await hub.call('/api/statement', { cookie: a });
    const statementB = await hub.call('/api/statement', { cookie: b });
    assert.equal(statementA.data.length, 1);
    assert.equal(statementB.data.length, 1);
    assert.equal(statementA.data[0].cents + statementB.data[0].cents, 1001);
    assert.equal(JSON.stringify(statementA.data).includes(second.id), false);
    assert.equal((await hub.call(`/api/statement/${second.id}`, { cookie: a })).status, 403);
    assert.deepEqual((await hub.call('/api/statement', { cookie: op })).data, []);
    assert.equal((await hub.call('/api/statement')).status, 401);
    const payment = {
      requestId: 'payment-request-0001',
      userId: first.id,
      kind: 'payment',
      cents: 100,
      description: 'Transfer',
    };
    assert.equal((await hub.call('/api/financial-entries', { body: payment, cookie: op })).status, 403);
    assert.equal((await hub.call('/api/financial-entries', { body: payment, cookie: hub.admin })).status, 201);
    assert.equal((await hub.call('/api/financial-entries', { body: payment, cookie: hub.admin })).status, 200);
    assert.equal(
      (await hub.call('/api/financial-entries', { body: { ...payment, cents: 200 }, cookie: hub.admin })).status,
      409
    );
    assert.equal((await hub.call('/api/balance', { cookie: a })).data.cents, statementA.data[0].cents - 100);
    const reverse = {
      requestId: 'reversal-request-001',
      userId: first.id,
      kind: 'reversal',
      originalId: `expense:${made.data.id}`,
      description: 'Correction',
    };
    assert.equal((await hub.call('/api/financial-entries', { body: reverse, cookie: hub.admin })).status, 201);
    assert.equal(
      (
        await hub.call('/api/financial-entries', {
          body: { ...reverse, requestId: 'reversal-request-002' },
          cookie: hub.admin,
        })
      ).status,
      409
    );
    const activity = (await hub.call('/api/statement-page', { cookie: a })).data.entries;
    assert.equal(activity.find((e) => e.kind === 'payment').detail.recipient, null);
    assert.equal(activity.find((e) => e.kind === 'reversal').detail.description, 'Shared filament');
    assert.equal(activity.find((e) => e.kind === 'reversal').detail.cents, statementA.data[0].cents);
    assert.equal((await hub.call('/api/balance', { cookie: a })).data.cents, -100);
    assert.equal((await hub.call('/api/balance', { cookie: b })).data.cents, statementB.data[0].cents);
    assert.equal((await hub.call(`/api/member-statement/${second.id}`, { cookie: a })).status, 403);
    const review = await hub.call(`/api/member-statement/${second.id}`, { cookie: hub.admin });
    assert.equal(review.status, 200);
    assert.equal(review.data.balance, statementB.data[0].cents);
    assert.equal((await hub.call('/api/statement?limit=0', { cookie: a })).status, 400);
    assert.equal((await hub.call('/api/statement?limit=101', { cookie: a })).status, 400);
    assert.equal(
      (await hub.call(`/api/member-statement/${second.id}?limit=1&offset=1`, { cookie: hub.admin })).data.entries
        .length,
      0
    );
    assert.equal((await hub.call(`/api/member-statement/${second.id}?limit=1`, { cookie: a })).status, 403);
  } finally {
    hub.stop();
  }
});

test('print requests keep files private and decisions bind to the submitted version', async () => {
  const hub = await startHub();
  try {
    for (const name of ['member-a', 'member-b'])
      await hub.call('/api/users', {
        body: { username: name, password: 'member-password', role: 'member' },
        cookie: hub.admin,
      });
    const a = (await hub.call('/api/auth/login', { body: { username: 'member-a', password: 'member-password' } }))
      .cookie;
    const b = (await hub.call('/api/auth/login', { body: { username: 'member-b', password: 'member-password' } }))
      .cookie;
    await hub.call('/api/users', {
      body: { username: 'watcher', password: 'watcher-password', role: 'viewer' },
      cookie: hub.admin,
    });
    const viewer = (await hub.call('/api/auth/login', { body: { username: 'watcher', password: 'watcher-password' } }))
      .cookie;
    assert.equal(
      (
        await hub.call('/api/print-requests', {
          cookie: viewer,
          body: { title: 'No access', fileName: 'x', fileBase64: 'eA==' },
        })
      ).status,
      403
    );
    const created = await hub.call('/api/print-requests', {
      cookie: a,
      body: {
        title: 'Private part',
        notes: 'Test',
        fileName: 'part.gcode',
        fileBase64: Buffer.from(
          '; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X1\n'
        ).toString('base64'),
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.status, 'pending');
    assert.equal(created.data.version, 1);
    const url = `/api/print-requests/${created.data.id}`;
    assert.equal((await hub.call(url, { cookie: b })).status, 404);
    assert.equal((await hub.call(`${url}/file`, { cookie: b })).status, 404);
    assert.deepEqual((await hub.call('/api/print-requests', { cookie: b })).data, []);
    assert.equal((await hub.call('/api/library', { cookie: b })).status, 403);
    assert.equal((await hub.call('/api/jobs.csv', { cookie: b })).status, 403);
    assert.equal((await hub.call('/api/printers', { cookie: b })).status, 200);
    assert.equal((await hub.call('/api/printers/sim/cancel', { cookie: b, body: {} })).status, 403);
    const file = await fetch(`${hub.base}${url}/file`, { headers: { Cookie: a } });
    assert.equal(
      await file.text(),
      '; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X1\n'
    );
    assert.equal((await hub.call(`${url}/file?version=2`, { cookie: a })).status, 409);
    assert.equal((await hub.call(`${url}/file?version=1`, { cookie: b })).status, 404);
    assert.equal(
      (await hub.call(`${url}/decision`, { cookie: a, body: { decision: 'approved', reason: '', version: 1 } })).status,
      403
    );
    assert.equal(
      (await hub.call(`${url}/decision`, { cookie: hub.admin, body: { decision: 'rejected', reason: '', version: 1 } }))
        .status,
      400
    );
    assert.equal(
      (await hub.call(`${url}/decision`, { cookie: hub.admin, body: { decision: 'approved', reason: '', version: 2 } }))
        .status,
      409
    );
    assert.equal(
      (
        await hub.call(`${url}/decision`, {
          cookie: hub.admin,
          body: { decision: 'approved', reason: '', version: 1, enqueue: true, cost: { pending: true } },
        })
      ).data.status,
      'approved'
    );
    assert.deepEqual((await hub.call('/api/print-requests/queue', { cookie: b })).data.items, [
      { position: 1, mine: false, ownerName: 'member-a', material: 'PLA', estimate: '1h', grams: 10, filament: null },
    ]);
    assert.equal(
      (
        await hub.call('/api/print-requests/queue', {
          method: 'PUT',
          cookie: b,
          body: { revision: 1, order: [created.data.id], reason: 'test' },
        })
      ).status,
      403
    );
    await hub.call('/api/users', {
      body: { username: 'operator', password: 'operator-password', role: 'operator' },
      cookie: hub.admin,
    });
    const operator = (
      await hub.call('/api/auth/login', { body: { username: 'operator', password: 'operator-password' } })
    ).cookie;
    const queue = (await hub.call('/api/print-requests/queue', { cookie: hub.admin })).data;
    assert.equal(
      (
        await hub.call('/api/print-requests/queue', {
          method: 'PUT',
          cookie: operator,
          body: { revision: queue.revision, order: [created.data.id] },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await hub.call('/api/print-requests/queue', {
          method: 'PUT',
          cookie: hub.admin,
          body: { revision: queue.revision + 1, order: [created.data.id] },
        })
      ).status,
      200
    );
    assert.equal(
      (await hub.call(`${url}/decision`, { cookie: hub.admin, body: { decision: 'approved', reason: '', version: 1 } }))
        .status,
      409
    );
    const replacement = {
      message: 'Adjusted geometry',
      version: 1,
      fileName: 'new.gcode',
      fileBase64: Buffer.from('G1 X2\n').toString('base64'),
    };
    assert.equal((await hub.call(`${url}/file`, { method: 'PUT', body: replacement, cookie: hub.admin })).status, 403);
    assert.equal((await hub.call(`${url}/file`, { method: 'PUT', body: replacement, cookie: b })).status, 404);
    const replaced = await hub.call(`${url}/file`, { method: 'PUT', body: replacement, cookie: a });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.version, 2);
    assert.equal(replaced.data.status, 'pending');
    assert.equal((await hub.call(`${url}/file?version=1`, { cookie: a })).status, 409);
    assert.deepEqual((await hub.call('/api/print-requests/queue', { cookie: b })).data.items, []);
    assert.notEqual(replaced.data.fileSha256, created.data.fileSha256);
    assert.equal((await hub.call(`${url}/file`, { method: 'PUT', body: replacement, cookie: a })).status, 409);
    assert.equal(
      (await hub.call(`${url}/decision`, { cookie: hub.admin, body: { decision: 'approved', reason: '', version: 1 } }))
        .status,
      409
    );
    const history = (await hub.call(`${url}/history`, { cookie: a })).data;
    assert.equal(history.length, 2);
    assert.equal(history[0].decision, null);
    assert.equal(history[1].decision, 'approved');
    assert.equal(history[1].fileSha256, created.data.fileSha256);
    assert.equal((await hub.call(`${url}/history`, { cookie: b })).status, 404);
    const invalid = await hub.call('/api/print-requests', {
      cookie: a,
      body: { title: 'Invalid', fileName: 'x', fileBase64: 'AA=A' },
    });
    assert.equal(invalid.status, 400);
    const large = await hub.call('/api/print-requests', {
      cookie: a,
      body: {
        title: 'Large file',
        fileName: 'large.gcode',
        fileBase64: Buffer.alloc(21 * 1024 * 1024, 65).toString('base64'),
      },
    });
    assert.equal(large.status, 201);
    assert.equal(
      (await hub.call(`/api/print-requests/${large.data.id}/cancel`, { cookie: b, body: { version: 1 } })).status,
      404
    );
    const cancelled = await hub.call(`/api/print-requests/${large.data.id}/cancel`, {
      cookie: a,
      body: { version: 1 },
    });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.data.status, 'cancelled');
    assert.equal(
      (await hub.call(`/api/print-requests/${large.data.id}/cancel`, { cookie: a, body: { version: 1 } })).status,
      409
    );
  } finally {
    hub.stop();
  }
});

test('spool accounts restrict registration and expose only the member’s own reserves', async () => {
  const roll = (id, archived = false) => ({
    id, archived, price: 99, location: 'Shelf', comment: 'private note', initial_weight: 1000, remaining_weight: 900,
    filament: { id: 3, name: 'Ocean', material: 'PLA', vendor: { id: 1, name: 'Example', comment: 'private note' } },
  });
  const inventory = require('node:http').createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/api/v1/spool') ? [roll(1), roll(2), roll(3, true)] : []));
  });
  await new Promise((resolve) => inventory.listen(0, '127.0.0.1', resolve));
  const hub = await startHub({ env: { SPOOLMAN_URL: `http://127.0.0.1:${inventory.address().port}` } });
  try {
    const users = [];
    for (const username of ['owner-a', 'owner-b']) {
      users.push(
        (
          await hub.call('/api/users', {
            cookie: hub.admin,
            body: { username, password: 'member-password', role: 'member', partner: true },
          })
        ).data
      );
    }
    const cookie = (
      await hub.call('/api/auth/login', { body: { username: users[0].username, password: 'member-password' } })
    ).cookie;
    const body = { action: 'register', spool: 1, grams: 1000, owners: users.map((u) => ({ id: u.id, paid: 5000 })) };
    for (const buyerIds of [[], users.map(u=>u.id)]) {
      const response = await hub.call('/api/spoolman/spools', { cookie: hub.admin, body: {buyerIds} });
      assert.equal(response.status, 400);
      assert.equal(response.data.error, 'Select a buyer');
    }
    const url = '/api/spool-accounts';
    assert.equal((await hub.call(url)).status, 401);
    assert.equal((await hub.call(url, { cookie, body })).status, 403);
    assert.equal((await hub.call(url, { cookie: hub.admin, body })).status, 200);
    const expense = await hub.call('/api/expenses', {
      cookie: hub.admin,
      body: {
        requestId: 'spool-shipping-00001',
        description: 'Shipping',
        kind: 'spool',
        asset: '1',
        categoryId: 'shipping',
        paidBy: users[0].id,
        totalCents: 1500,
        members: users.map(({ id }) => ({ id, weight: '1' })),
      },
    });
    assert.equal(expense.status, 201);
    await hub.call('/api/jobs', { cookie: hub.admin, body: { file: 'vase.gcode', printerId: 'sim' } });
    const other = (await hub.call('/api/auth/login', { body: { username: users[1].username, password: 'member-password' } })).cookie;
    const ask = async (title, fileName, cookie) => {
      const fileBase64 = Buffer.from('G1 X1 ; ' + title).toString('base64');
      const { data: item } = await hub.call('/api/print-requests', { cookie, body: { title, notes: '', fileName, fileBase64 } });
      await hub.call(`/api/print-requests/${item.id}/decision`, { cookie: hub.admin, body: { decision: 'approved', reason: '', version: 1, enqueue: false, cost: { pending: true } } });
      return item.id;
    };
    const asked = await ask('A vase', 'vase.gcode', cookie);
    const askedToo = await ask('The same vase', 'vase.gcode', other);
    await ask('Something else', 'box.gcode', cookie);
    const [job] = (await hub.call('/api/jobs', { cookie: hub.admin })).data.filter((j) => j.file === 'vase.gcode');
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(hub.dir, 'data', 'kobra-x.sqlite'));
    db.prepare("INSERT INTO spool_debits VALUES (?,1,12,'applied','op',1,'confirmed',1,'demo')").run(job.id);
    db.close();
    const overview = (await hub.call(url, { cookie: hub.admin })).data;
    assert.equal(overview.pending.length, 1);
    assert.equal(overview.pending[0].print.file, 'vase.gcode');
    assert.equal(overview.pending[0].print.printer, 'Sim');
    assert.deepEqual(overview.pending[0].matches.toSorted(), [asked, askedToo].toSorted()); // two people asked for it
    assert.deepEqual(overview.requests.map((r) => r.title).toSorted(), ['A vase', 'The same vase']); // only what matches a pending print
    assert.equal(overview.pending[0].print.startedAt, job.startedAt);
    assert.equal(overview.reserves.length, 2);
    assert.equal(overview.expenses.length, 2);
    assert.ok(overview.expenses.every((e) => e.spool === 1 && e.cents === 750));
    const report = (await hub.call(url, { cookie })).data;
    assert.equal(report.reserves.length, 1);
    assert.equal(report.reserves[0].ownerName, 'owner-a');
    assert.deepEqual(report.pending, []);
    assert.equal(report.reserves[0].remaining, 500000);
    assert.equal(JSON.stringify(report).includes(users[1].id), false);
    const rolls = await hub.call(url + '/spools', { cookie });
    assert.equal(rolls.status, 200);
    assert.deepEqual(rolls.data.spools.map((r) => r.id), [1]);
    assert.doesNotMatch(JSON.stringify(rolls.data), /private note|Shelf|price/);
    assert.equal((await hub.call(url + '/spools')).status, 401);
    const closed = await hub.call(url, { cookie: hub.admin, body: { action: 'close', job: job.id, spool: 1, request: askedToo, version: 1 } });
    assert.equal(closed.status, 200);
    const charge = async (cookie) => (await hub.call(url, { cookie })).data.usage[0];
    assert.equal((await charge(hub.admin)).print.title, 'The same vase');
    assert.equal((await charge(hub.admin)).print.listed, true);
    assert.equal((await charge(other)).print.own, true);
    const lent = await hub.call(url, { cookie });
    assert.doesNotMatch(JSON.stringify(lent.data.usage), /vase|print/); // someone else's print
  } finally {
    inventory.close();
    hub.stop();
  }
});

test('printer asset API restricts edits and computes shares from the registered printer', async () => {
  const hub = await startHub();
  try {
    const url = '/api/printer-assets';
    const admin = { cookie: hub.admin };
    const user = (
      await hub.call('/api/users', {
        ...admin,
        body: { username: 'owner', password: 'member-password', role: 'member', partner: true },
      })
    ).data;
    const cookie = (
      await hub.call('/api/auth/login', { body: { username: user.username, password: 'member-password' } })
    ).cookie;
    const body = { action: 'ownership', printer: 'sim', revision: 0, owners: [{ id: user.id, weight: '1' }] };
    assert.equal((await hub.call(url)).status, 401);
    assert.equal((await hub.call(url, { cookie, body })).status, 403);
    assert.equal((await hub.call(url, { ...admin, body: { ...body, printer: 'unknown' } })).status, 404);
    assert.equal((await hub.call(url, { ...admin, body })).status, 200);
    assert.equal((await hub.call(url, { ...admin, body })).status, 409);
    const cost = {
      action: 'cost',
      printer: 'sim',
      revision: 1,
      category: 'part',
      totalCents: 500,
      description: 'Nozzle',
      paidBy: user.id,
      requestId: 'asset-part-00000001',
      members: [],
    };
    assert.equal((await hub.call(url, { cookie, body: cost })).status, 403);
    assert.equal((await hub.call(url, { ...admin, body: cost })).status, 201);
    assert.equal((await hub.call(url, { ...admin, body: cost })).status, 200);
    const report = (await hub.call(url, { cookie })).data;
    assert.equal(report.assets[0].owners[0].username, 'owner');
    assert.equal(report.costs.length, 1);
    assert.equal(report.costs[0].cents, 500);
    assert.equal((await hub.call('/api/debts', { cookie })).data.transfers.length, 0);
  } finally {
    hub.stop();
  }
});

test('ownership transfer API restricts writes, private terms and installment payments', async () => {
  const hub = await startHub();
  try {
    const url = '/api/asset-transfers';
    const admin = { cookie: hub.admin };
    const members = [];
    for (const username of ['seller', 'buyer', 'observer']) {
      const credentials = { username, password: 'member-password' };
      const { id } = (
        await hub.call('/api/users', { ...admin, body: { ...credentials, role: 'member', partner: true } })
      ).data;
      const { cookie } = await hub.call('/api/auth/login', { body: credentials });
      members.push({ id, cookie });
    }
    const [seller, buyer, observer] = members;
    const owners = [seller, observer].map(({ id }) => ({ id, weight: '1' }));
    assert.equal(
      (
        await hub.call('/api/printer-assets', {
          ...admin,
          body: { action: 'ownership', printer: 'sim', revision: 0, owners },
        })
      ).status,
      200
    );
    const body = {
      action: 'transfer',
      id: 'asset-transfer-000001',
      kind: 'printer',
      asset: 'sim',
      revision: 1,
      quantity: 10000,
      seller: seller.id,
      buyer: buyer.id,
      mode: 'pending',
      cents: 100000,
      effective: '2025-01-01',
    };
    assert.equal((await hub.call(url)).status, 401);
    assert.equal((await hub.call(url, { cookie: buyer.cookie, body })).status, 403);
    assert.equal((await hub.call(url, { ...admin, body })).status, 200);
    assert.equal((await hub.call(url, { ...admin, body })).status, 200);
    const outside = (await hub.call(url, observer)).data;
    assert.deepEqual(outside.events, []);
    assert.deepEqual(outside.history, []);
    const view = (await hub.call(url, seller)).data;
    assert.equal(view.events.length, 1);
    assert.equal(view.events[0].snapshot[0].percent, 50);
    assert.equal(JSON.stringify(view).includes(observer.id), false);
    assert.equal((await hub.call('/api/debts', buyer)).data.transfers[0].cents, 100000);
    const pay = { action: 'pay', id: body.id, number: 1 };
    assert.equal((await hub.call(url, { cookie: buyer.cookie, body: pay })).status, 403);
    assert.equal((await hub.call(url, { ...admin, body: pay })).status, 200);
    assert.equal((await hub.call('/api/debts', buyer)).data.transfers.length, 0);
    assert.equal((await hub.call('/api/balance', buyer)).data.cents, 0);
  } finally {
    hub.stop();
  }
});

test('member debt summary limits transfers to the signed-in member', async () => {
  const hub = await startHub();
  try {
    const users = [];
    for (const name of ['member-a', 'member-b', 'member-c']) {
      users.push(
        (
          await hub.call('/api/users', {
            cookie: hub.admin,
            body: { username: name, password: 'member-password', role: 'member', partner: true },
          })
        ).data
      );
    }
    const cookies = [];
    for (const user of users)
      cookies.push(
        (await hub.call('/api/auth/login', { body: { username: user.username, password: 'member-password' } })).cookie
      );
    assert.equal(
      (
        await hub.call('/api/expenses', {
          cookie: hub.admin,
          body: {
            requestId: 'expense-request-0001',
            description: 'Shared',
            categoryId: 'other',
            reason: 'Single partner',
            totalCents: 1000,
            paidBy: users[1].id,
            members: [{ id: users[0].id, weight: '1' }],
          },
        })
      ).status,
      201
    );
    assert.equal(
      (
        await hub.call('/api/expenses', {
          cookie: hub.admin,
          body: {
            requestId: 'expense-request-0002',
            description: 'Other',
            categoryId: 'other',
            reason: 'Single partner',
            totalCents: 500,
            paidBy: users[2].id,
            members: [{ id: users[1].id, weight: '1' }],
          },
        })
      ).status,
      201
    );
    const all = (await hub.call('/api/debts', { cookie: hub.admin })).data.transfers;
    assert.equal(
      all.reduce((sum, entry) => sum + entry.cents, 0),
      1000
    );
    const visible = (await hub.call('/api/debts', { cookie: cookies[2] })).data.transfers;
    assert.ok(visible.every((entry) => entry.from === users[2].id || entry.to === users[2].id));
    assert.equal((await hub.call('/api/debts')).status, 401);
  } finally {
    hub.stop();
  }
});

test('wrong passwords lock the address, not the account, and old entries go', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
  try {
    const auth = new AuthStore(dir);
    await auth.createUser({ username: 'admin', password: 'right-password', role: 'admin' });
    for (let i = 0; i < 8; i++)
      await assert.rejects(auth.login({ username: 'admin', password: 'nope' }, { ip: '10.0.0.66' }), /Wrong/);
    await assert.rejects(
      auth.login({ username: 'admin', password: 'right-password' }, { ip: '10.0.0.66' }),
      /Too many/
    );
    const ok = await auth.login({ username: 'admin', password: 'right-password' }, { ip: '10.0.0.5' });
    assert.ok(ok.token, 'the owner still gets in from their own device');
    assert.ok([...auth.failures.keys()].every((k) => !k.startsWith('user:')));
    for (const f of auth.failures.values()) {
      f.at -= 16 * 60 * 1000;
      f.until = 0;
    }
    await assert.rejects(auth.login({ username: 'x', password: 'y' }, { ip: '10.0.0.7' }));
    assert.deepEqual([...auth.failures.keys()], ['ip:10.0.0.7']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an upload that breaks off closes its file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
  try {
    const lib = new Library(dir);
    const opened = [];
    const create = fs.createWriteStream;
    fs.createWriteStream = (...a) => {
      const s = create(...a);
      opened.push(s);
      return s;
    };
    try {
      const broken = new Readable({
        read() {
          this.push(Buffer.from('G1 X1\n'));
          this.destroy(new Error('connection lost'));
        },
      });
      await assert.rejects(lib.addFromStream('part.gcode', broken), /connection lost/);
    } finally {
      fs.createWriteStream = create;
    }
    assert.equal(opened.length, 1);
    assert.equal(opened[0].destroyed, true);
    assert.equal(opened[0].closed, true, 'the file is closed before its folder is removed');
    assert.equal(lib.list().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A Kobra X driver with a stand-in for its MQTT connection.
function kobra(opts = {}) {
  const d = new AnycubicDriver(
    { id: 'k', name: 'Kobra X', type: 'anycubic', host: '127.0.0.1' },
    { confirmMs: 150, ...opts }
  );
  d.hs = { modelId: 'm', deviceId: 'dev' };
  d.sent = [];
  d.client = { connected: true, publish: (topic, payload) => d.sent.push(JSON.parse(payload)) };
  d.reply = (type, action, data) =>
    d.onMessage(
      `x/printer/public/m/dev/${type}/report`,
      Buffer.from(JSON.stringify({ type, action, code: 200, data }))
    );
  return d;
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('Kobra X: two requests of one kind each get their own answer', async () => {
  const d = kobra();
  const a = d.request('file', 'fileDetails', { filename: 'a.gcode' });
  const b = d.request('file', 'fileDetails', { filename: 'b.gcode' });
  await tick();
  assert.deepEqual(
    d.sent.map((m) => m.data.filename),
    ['a.gcode'],
    'the second waits for the first'
  );
  d.reply('file', 'fileDetails', { name: 'a' });
  assert.equal((await a).data.name, 'a');
  await tick();
  assert.deepEqual(
    d.sent.map((m) => m.data.filename),
    ['a.gcode', 'b.gcode']
  );
  d.reply('file', 'fileDetails', { name: 'b' });
  assert.equal((await b).data.name, 'b');
});

test('Kobra X: a request that fails does not hold up the next', async () => {
  const d = kobra();
  d.client.connected = false;
  await assert.rejects(d.request('light', 'control', {}), /not connected/);
  d.client.connected = true;
  const next = d.request('light', 'control', {});
  await tick();
  d.reply('light', 'control', {});
  await next;
});

test('Kobra X: cancel and pause succeed only when the status shows it', async () => {
  const d = kobra();
  d.update({ online: true, status: 'printing' });
  await assert.rejects(d.cancel(), /didn’t confirm the cancel/);
  assert.equal(d.sent.at(-1).action, 'stop');
  const cancel = d.cancel();
  d.update({ status: 'cancelling' });
  await cancel;
  d.update({ status: 'printing' });
  const pause = d.pause();
  d.update({ status: 'printing' });
  d.update({ status: 'pausing' });
  await pause;
  await assert.rejects(d.pause(), /didn’t confirm the pause/, 'still printing is not a pause');
  d.client.connected = false;
  await assert.rejects(d.cancel(), /not connected/);
  assert.equal(d.listenerCount('update'), 0, 'no listeners left behind');
});

test('Kobra X: a driver stopped while connecting stays stopped', async () => {
  // Port 9 refuses at once, so the handshake fails; stop() lands before it does.
  const d = new AnycubicDriver({ id: 'k', name: 'Kobra X', type: 'anycubic', host: '127.0.0.1:9' }, {});
  d.start();
  await d.stop();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(d.retryTimer, undefined, 'no reconnect is scheduled');
  assert.equal(d.client, undefined);
});

test('currency display setting is shared, admin-only and leaves balances unchanged', async () => {
  const hub = await startHub();
  try {
    const user = (
      await hub.call('/api/users', {
        body: { username: 'currency-member', password: 'member-pass-a', role: 'member' },
        cookie: hub.admin,
      })
    ).data;
    const member = (
      await hub.call('/api/auth/login', { body: { username: 'currency-member', password: 'member-pass-a' } })
    ).cookie;
    assert.equal((await hub.call('/api/display-settings', { cookie: member })).data.currency, 'BRL');
    assert.equal(
      (await hub.call('/api/display-settings', { method: 'PATCH', body: { currency: 'USD' }, cookie: member })).status,
      403
    );
    assert.equal(
      (await hub.call('/api/display-settings', { method: 'PATCH', body: { currency: 'XYZ' }, cookie: hub.admin }))
        .status,
      400
    );
    const before = (await hub.call('/api/balance', { cookie: member })).data.cents;
    assert.equal(
      (await hub.call('/api/display-settings', { method: 'PATCH', body: { currency: 'USD' }, cookie: hub.admin })).data
        .currency,
      'USD'
    );
    assert.equal((await hub.call('/api/display-settings', { cookie: member })).data.currency, 'USD');
    assert.equal((await hub.call('/api/balance', { cookie: member })).data.cents, before);
    assert.ok(user.id);
  } finally {
    hub.stop();
  }
});

test('operators manage categories and record expenses; only admins grant eligible partners ownership', async () => {
  const hub = await startHub();
  try {
    const create = async (username, role, partner = false) => {
      const credentials = { username, password: 'member-password' };
      const created = await hub.call('/api/users', { cookie: hub.admin, body: { ...credentials, role, partner } });
      assert.equal(created.status, 200);
      return { ...created.data, cookie: (await hub.call('/api/auth/login', { body: credentials })).cookie };
    };
    const op = await create('oper', 'operator');
    const a = await create('owner', 'member', true);
    const b = await create('guest', 'viewer');
    const patch = (id, body) => hub.call('/api/users/' + id, { method: 'PATCH', cookie: hub.admin, body });
    assert.equal((await patch(b.id, { partner: true })).status, 400);
    assert.equal((await patch(op.id, { partner: true })).data.partner, true);
    assert.equal((await patch(op.id, { partner: false })).data.partner, false);
    const opts = await hub.call('/api/expense-options', op);
    assert.deepEqual(
      opts.data.partners.map((p) => p.id),
      [a.id]
    );
    const body = { action: 'create', name: 'Shipping charges', scopes: ['none'] };
    for (const user of [a, b]) {
      assert.equal((await hub.call('/api/expense-categories', { cookie: user.cookie, body })).status, 403);
      assert.equal((await hub.call('/api/expense-options', user)).status, 403);
    }
    const cat = (await hub.call('/api/expense-categories', { cookie: op.cookie, body })).data.created;
    const expense = {
      requestId: 'partner-expense-00001',
      description: 'Shipment',
      paidBy: a.id,
      categoryId: cat.id,
      totalCents: 1500,
      members: [{ id: a.id, weight: '1' }],
    };
    assert.equal((await hub.call('/api/expenses', { cookie: op.cookie, body: expense })).status, 201);
    assert.equal(
      (await hub.call('/api/expense-categories', { cookie: op.cookie, body: { action: 'remove', id: cat.id } })).status,
      200
    );
    assert.equal((await hub.call('/api/expense-history', a)).data[0].category, body.name);
    assert.equal((await hub.call('/api/expense-history', b)).data.length, 0);
    const ownership = { action: 'ownership', printer: 'sim', revision: 0, owners: expense.members };
    assert.equal(
      (
        await hub.call('/api/printer-assets', {
          cookie: hub.admin,
          body: { ...ownership, owners: [{ id: op.id, weight: '1' }] },
        })
      ).status,
      400
    );
    assert.equal((await hub.call('/api/printer-assets', { cookie: hub.admin, body: ownership })).status, 200);
    assert.equal((await patch(a.id, { partner: false })).status, 409);
    assert.equal((await patch(a.id, { role: 'viewer' })).status, 409);
  } finally {
    hub.stop();
  }
});
