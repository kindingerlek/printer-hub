// The live camera: splitting streams into pictures, reconnecting, and passing a
// broken or stalled camera on to the browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { mjpegParser, supervise } = require('../public/camera.js');
const { startHub } = require('./start-hub');
const { fakeMoonraker } = require('./fake-printers');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parse(type, text, size) {
  const frames = [];
  const push = mjpegParser(type, (frame, kind) => frames.push([Buffer.from(frame).toString('latin1'), kind]));
  const bytes = Buffer.from(text, 'latin1');
  for (let i = 0; i < bytes.length; i += size) push(new Uint8Array(bytes.subarray(i, i + size)));
  return frames;
}

test('MJPEG frames come out whole however the stream is cut up', () => {
  const withLength =
    '--b\r\nContent-Type: image/svg+xml\r\nContent-Length: 6\r\n\r\none--b\r\n--b\r\nContent-Length: 5\r\n\r\ntwo\r\n\r\n--b\r\n';
  const without = '\r\n--b\r\nContent-Type: image/jpeg\r\n\r\none\r\n--b\r\nContent-Type: image/jpeg\r\n\r\ntwo\r\n--b\r\n';
  for (const size of [1, 2, 7, 1000]) {
    assert.deepEqual(parse('multipart/x-mixed-replace; boundary=b', withLength, size), [
      ['one--b', 'image/svg+xml'],
      ['two\r\n', 'image/jpeg'],
    ]);
    for (const boundary of ['b', '--b', '"b"'])
      assert.deepEqual(
        parse(`multipart/x-mixed-replace;boundary=${boundary}`, without, size).map(([f]) => f.trim()),
        ['one', 'two']
      );
  }
});

test('a lost stream reconnects, with stills only until it is back', async () => {
  const streams = [];
  const log = [];
  const feed = supervise({
    live: (on) => {
      streams.push(on);
      return { close: () => log.push('live closed') };
    },
    stills: () => {
      log.push('stills');
      return { close: () => log.push('stills closed') };
    },
    retryMs: [5],
    stableMs: 0,
  });
  streams[0].onPicture();
  streams[0].onLost();
  streams[0].onLost(); // counted once
  assert.deepEqual(log, []); // the last picture stays up for the first try
  await wait(30);
  assert.equal(streams.length, 2);
  streams[1].onLost();
  assert.deepEqual(log, ['live closed', 'stills']);
  await wait(30);
  assert.equal(streams.length, 3); // stills working doesn't stop it going back to live
  streams[2].onPicture();
  assert.equal(log.at(-1), 'stills closed');
  streams[2].onLost();
  feed.destroy();
  await wait(30);
  assert.equal(streams.length, 3);
});

test('a camera that breaks halfway ends the picture in the browser too', async (t) => {
  let camera;
  const cam = http.createServer((req, res) => {
    camera = res;
    res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=b', 'Transfer-Encoding': 'chunked' });
    res.write('--b\r\n');
  });
  await new Promise((resolve) => cam.listen(0, '127.0.0.1', resolve));
  t.after(() => { cam.closeAllConnections(); cam.close(); });
  const fake = await fakeMoonraker();
  t.after(() => fake.server.close());
  const hub = await startHub({
    printers: [{ id: 'k', name: 'K', type: 'moonraker', host: fake.host, cameraUrl: `http://127.0.0.1:${cam.address().port}/` }],
  });
  t.after(() => hub.stop());
  const open = () => fetch(`${hub.base}/api/printers/k/camera`, { headers: { Cookie: hub.admin }, signal: AbortSignal.timeout(5000) });

  const reader = (await open()).body.getReader();
  await reader.read();
  camera.destroy();
  await assert.rejects(reader.read(), (err) => err.name !== 'TimeoutError');

  // And the browser leaving ends the hub's connection to the camera.
  const second = await open();
  const gone = new Promise((resolve) => camera.on('close', resolve));
  await second.body.cancel();
  await gone;
});
