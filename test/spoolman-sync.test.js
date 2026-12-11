const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SpoolmanSync } = require('../lib/spoolman-sync');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
class FakeSocket {
  static sockets = [];
  constructor(url) { this.url = url; FakeSocket.sockets.push(this); }
  open() { this.onopen?.(); }
  message(data) { this.onmessage?.({ data: JSON.stringify(data) }); }
  send(data) { this.sent = data; }
  close() { this.onclose?.(); }
}

test('websocket events invalidate once, reconnect refreshes, and polling covers outages', async () => {
  FakeSocket.sockets = [];
  let refreshes = 0, notifications = 0;
  const sync = new SpoolmanSync({ client: { url: new URL('https://example.test/spoolman') }, refresh: async () => { refreshes++; }, notify: () => { notifications++; }, WebSocketImpl: FakeSocket, pollMs: 500, debounceMs: 5, reconnectMs: 10 });
  try {
    sync.start();
    const first = FakeSocket.sockets[0];
    assert.equal(first.url, 'wss://example.test/spoolman/api/v1/');
    first.open();
    await pause(20);
    assert.equal(refreshes, 1);
    first.message({ resource: 'spool', type: 'updated' });
    first.message({ resource: 'filament', type: 'updated' });
    first.message({ status: 'healthy' });
    await pause(20);
    assert.equal(refreshes, 2, 'burst is coalesced');
    first.close();
    await pause(20);
    const second = FakeSocket.sockets[1];
    assert.ok(second);
    second.open();
    await pause(20);
    assert.ok(refreshes >= 3, 'reconnect or fallback rereads data');
    assert.equal(notifications, refreshes);
  } finally { sync.stop(); }
  const before = refreshes;
  await pause(80);
  assert.equal(refreshes, before, 'stop clears timers');
});

test('an event during an in-flight refresh is reread without overlapping requests', async () => {
  let count = 0, inFlight = 0, max = 0, release;
  const sync = new SpoolmanSync({ client: { url: new URL('http://example.test') }, refresh: async () => {
    count++; inFlight++; max = Math.max(max, inFlight);
    if (count === 1) await new Promise((resolve) => { release = resolve; });
    inFlight--;
  }, notify: () => {}, WebSocketImpl: null, pollMs: 10000, debounceMs: 1 });
  try {
    sync.start(); await pause(10);
    sync.invalidate(); sync.invalidate();
    release(); await pause(10);
    assert.equal(count, 2);
    assert.equal(max, 1);
  } finally { sync.stop(); }
});

test('polling refreshes when websocket is unavailable', async () => {
  let count = 0;
  const sync = new SpoolmanSync({ client: { url: new URL('http://example.test') }, refresh: async () => { count++; }, notify: () => {}, WebSocketImpl: null, pollMs: 20, debounceMs: 1 });
  try { sync.start(); await pause(65); assert.ok(count >= 2); } finally { sync.stop(); }
});
