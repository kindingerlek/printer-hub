// Spoolman's root websocket is an invalidation signal, not a source of truth.
// A periodic refresh covers missed events and servers without websocket support.
class SpoolmanSync {
  constructor({ client, refresh, notify, WebSocketImpl = globalThis.WebSocket, pollMs = 30000, debounceMs = 150, reconnectMs = 1000 }) {
    this.client = client; this.refresh = refresh; this.notify = notify;
    this.WebSocketImpl = WebSocketImpl; this.pollMs = pollMs; this.debounceMs = debounceMs; this.reconnectMs = reconnectMs;
    this.retryMs = reconnectMs; this.stopped = true; this.pending = false; this.refreshing = false;
  }
  start() {
    if (!this.client.url || !this.stopped) return;
    this.stopped = false;
    this.invalidate();
    this.poll = setInterval(() => this.invalidate(), this.pollMs);
    this.poll.unref?.();
    this.connect();
  }
  connect() {
    if (this.stopped || !this.WebSocketImpl) return;
    const url = new URL(this.client.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = `${url.pathname.replace(/\/$/, '')}/api/v1/`;
    let socket;
    try { socket = new this.WebSocketImpl(url.toString()); }
    catch { this.reconnect(); return; }
    this.socket = socket;
    socket.onopen = () => {
      if (this.stopped || this.socket !== socket) return;
      this.retryMs = this.reconnectMs;
      this.lastMessage = Date.now();
      this.invalidate(); // recover changes while the connection was down
      this.heartbeat = setInterval(() => {
        if (Date.now() - this.lastMessage > 90000) return socket.close();
        try { socket.send('ping'); } catch { socket.close(); }
      }, 25000);
      this.heartbeat.unref?.();
    };
    socket.onmessage = (event) => {
      if (this.stopped || this.socket !== socket) return;
      this.lastMessage = Date.now();
      try {
        const data = JSON.parse(String(event.data));
        if (data && data.status !== 'healthy') this.invalidate();
      } catch { this.invalidate(); }
    };
    socket.onerror = () => { try { socket.close(); } catch { /* close handler reconnects */ } };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      clearInterval(this.heartbeat);
      this.reconnect();
    };
  }
  reconnect() {
    if (this.stopped || this.retry) return;
    this.retry = setTimeout(() => { this.retry = null; this.connect(); }, this.retryMs);
    this.retry.unref?.();
    this.retryMs = Math.min(this.retryMs * 2, 30000);
  }
  invalidate() {
    if (this.stopped) return;
    this.pending = true;
    if (this.timer || this.refreshing) return;
    this.timer = setTimeout(() => { this.timer = null; void this.drain(); }, this.debounceMs);
    this.timer.unref?.();
  }
  async drain() {
    if (this.stopped || this.refreshing) return;
    this.refreshing = true;
    try {
      while (this.pending && !this.stopped) {
        this.pending = false;
        try { await this.refresh(); } catch { /* keep last snapshot; retry on next event or poll */ }
        if (!this.stopped) this.notify();
      }
    } finally { this.refreshing = false; }
  }
  stop() {
    this.stopped = true; this.pending = false;
    clearInterval(this.poll); clearInterval(this.heartbeat); clearTimeout(this.retry); clearTimeout(this.timer);
    this.retry = null; this.timer = null;
    const socket = this.socket; this.socket = null;
    try { socket?.close(); } catch { /* already closed */ }
  }
}
module.exports = { SpoolmanSync };
