// Several library models sliced onto one plate, against a stand-in slicer.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { startHub } = require('./start-hub');
const { projectFixture } = require('../slicer/project-fixture');

async function fakeSlicer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-slicer-'));
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    let reply = { ok: true };
    if (req.url === '/slice') {
      const body = JSON.parse(text);
      calls.push(body);
      const output = path.join(dir, `${calls.length}.gcode`);
      // Like OrcaSlicer, the same input gives the same file.
      fs.writeFileSync(output, `; ${body.inputs.map((i) => `${fs.readFileSync(i.input, 'latin1').length}x${i.copies}`)}\nG1 X1\n`);
      reply = { id: String(calls.length), output, stats: { material: 'PLA', grams: 5, time: '1h', colors: [] } };
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    close: () => {
      server.closeAllConnections();
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('models share a plate, and only ones the user can open', async () => {
  const slicer = await fakeSlicer();
  const hub = await startHub({
    printers: [{ id: 'sim', name: 'Sim', type: 'mock', slicer: { vendor: 'V', machine: 'M' } }],
    env: { SLICER_URL: slicer.url },
  });
  try {
    const signIn = async (username) => {
      const password = 'a-long-password';
      const { data } = await hub.call('/api/users', { cookie: hub.admin, body: { username, password, role: 'operator' } });
      return { id: data.id, cookie: (await hub.call('/api/auth/login', { body: { username, password } })).cookie };
    };
    const ana = await signIn('ana'), bob = await signIn('bob');
    const upload = async (who, name, content) =>
      (await (await fetch(`${hub.base}/api/library?name=${name}`, { method: 'POST', headers: { Origin: hub.base, Cookie: who.cookie }, body: content })).json());
    const slice = (who, id, extras, more = {}) =>
      hub.call(`/api/library/${id}/slice`, { cookie: who.cookie, body: { printerId: 'sim', process: '0.20mm', filament: 'PLA', copies: 2, extras, ...more } });
    const board = await upload(ana, 'board.stl', 'solid board');
    const clip = await upload(ana, 'clip.stl', 'solid clip!!');
    const secret = await upload(bob, 'secret.stl', 'solid secret');
    const colors = await upload(ana, 'colors.3mf', projectFixture());

    const done = await slice(ana, board.id, [{ id: clip.id, copies: 3 }]);
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.deepEqual(slicer.calls[0].inputs.map((i) => [path.basename(i.input), i.copies]), [['board.stl', 2], ['clip.stl', 3]]);
    assert.match(done.data.name, /^board\+clip_sim_.*_x5\.gcode$/);
    assert.equal(done.data.copies, 5);
    assert.deepEqual(done.data.plate.map((p) => [p.name, p.copies, p.modelVersion, p.modelId]), [
      ['board.stl', 2, 1, board.id],
      ['clip.stl', 3, 1, clip.id],
    ]);
    // The same plate again isn't stored twice; the model on its own is another file.
    assert.equal((await slice(ana, board.id, [{ id: clip.id, copies: 3 }])).data.id, done.data.id);
    const alone = await slice(ana, board.id, []);
    assert.notEqual(alone.data.id, done.data.id);
    assert.equal(alone.data.plate, undefined);

    const sent = slicer.calls.length;
    const refused = await slice(ana, board.id, [{ id: secret.id }]);
    const unknown = await slice(ana, board.id, [{ id: 'nope' }]);
    assert.equal(refused.status, 400);
    assert.equal(refused.data.error, unknown.data.error, 'a private model looks like one that does not exist');
    assert.match((await slice(ana, board.id, [{ id: colors.id }])).data.error, /multi-color/);
    assert.match((await slice(ana, board.id, [{ id: clip.id, copies: 63 }])).data.error, /At most 64/);
    assert.match((await slice(ana, board.id, [{ id: clip.id }], { options: { vase: true } })).data.error, /Vase mode/);
    assert.match((await slice(ana, board.id, [{ id: done.data.id }])).data.error, /Only models/);
    assert.equal(slicer.calls.length, sent, 'nothing refused reaches the slicer');

    // Someone the print is shared with sees names, not links to models they can't open.
    const shared = await hub.call(`/api/library/${done.data.id}/shares`, { method: 'PUT', cookie: ana.cookie, body: { users: { [bob.id]: 'use' } } });
    assert.equal(shared.status, 200, JSON.stringify(shared.data));
    const seen = (await hub.call('/api/library', { cookie: bob.cookie })).data.find((i) => i.id === done.data.id);
    assert.deepEqual(seen.plate.map((p) => [p.name, p.modelId]), [['board.stl', undefined], ['clip.stl', undefined]]);
  } finally {
    await hub.stop();
    slicer.close();
  }
});
