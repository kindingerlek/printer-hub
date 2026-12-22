// Stopping a print with access only to one's own, on a simulated printer.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHub } = require('./start-hub');

const until = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Timed out: ${what}`);
};

test('a member stops only the print confirmed as theirs, until that is revoked', async () => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', startPrinting: true }] });
  try {
    const cookie = hub.admin;
    const accounts = {};
    for (const username of ['ana', 'bia']) {
      const made = await hub.call('/api/users', { cookie, body: { username, password: 'long-password-1', role: 'member' } });
      assert.ok(made.status < 300, JSON.stringify(made.data));
      accounts[username] = { cookie: (await hub.call('/api/auth/login', { body: { username, password: 'long-password-1' } })).cookie };
    }
    for (const user of (await hub.call('/api/users', { cookie })).data) if (accounts[user.username]) accounts[user.username].id = user.id;
    const { ana, bia } = accounts;
    const printer = async (who) => (await hub.call('/api/printers', { cookie: who.cookie })).data[0];
    const cancel = (who, job) => hub.call('/api/printers/sim/cancel', { cookie: who.cookie, body: { job } });
    const job = await until(async () => (await hub.call('/api/jobs', { cookie })).data.find((j) => j.outcome === 'printing'), 'job open');
    // An external print is nobody's.
    assert.equal((await printer(ana)).ownJob, undefined);
    assert.equal((await cancel(ana, job.id)).status, 403);
    const { revision } = (await hub.call(`/api/jobs/${job.id}/attempt`, { cookie })).data;
    const linked = await hub.call(`/api/jobs/${job.id}/attempt/link`, { cookie, body: { to: 'user', user: ana.id, reason: 'Made for ana', revision } });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    assert.equal((await printer(ana)).ownJob, job.id);
    assert.equal((await printer(bia)).ownJob, undefined);
    assert.equal((await cancel(bia, job.id)).status, 403);
    assert.equal((await cancel(ana, 'an-older-print')).status, 409, 'the page showed another print');
    // The same session loses it at once.
    const { PRESETS, revoke } = require('../lib/permissions');
    const allow = (claims) => hub.call(`/api/users/${ana.id}`, { cookie, method: 'PATCH', body: { permissions: { claims, printers: 'all' } } });
    assert.equal((await allow(revoke(PRESETS.member.claims, 'print:cancel'))).status, 200);
    assert.equal((await cancel(ana, job.id)).status, 403);
    assert.equal((await printer(ana)).ownJob, undefined);
    await allow(PRESETS.member.claims);
    assert.equal((await cancel(ana, job.id)).status, 200);
    await until(async () => (await printer(ana)).status !== 'printing', 'print stopped');
    assert.equal((await hub.call(`/api/closings/${job.id}`, { cookie: ana.cookie })).status, 403);
    assert.equal((await cancel(ana, job.id)).status, 403, 'nothing of theirs is running any more');
  } finally {
    await hub.stop();
  }
});
