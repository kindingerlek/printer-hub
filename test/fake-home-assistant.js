// A pretend Home Assistant with one smart plug per printer, for trying the
// power button without a real one. Each plug takes commands by webhook or MQTT
// and reports its state on a retained MQTT topic:
//   POST /api/webhook/<id>-power   {"action":"power_on"} or {"action":"power_off"}
//   plugs/<id>/set                 ON or OFF
//   plugs/<id>/state               ON or OFF (published)
//   GET or POST /plugs/<id>        {"state":"on"}: read it, or flip it like someone at the plug
const http = require('node:http');
const { fakeBroker } = require('./fake-broker');

async function fakeHomeAssistant({ plugs = ['sim'], host = '127.0.0.1', port = 0, mqttPort = 0 } = {}) {
  const states = new Map(plugs.map((id) => [id, 'on']));
  const calls = []; // every webhook call: { id, action }
  const set = (id, state) => {
    if (!states.has(id) || !['on', 'off'].includes(state)) return false;
    states.set(id, state);
    broker.inject(`plugs/${id}/state`, state.toUpperCase(), { retain: true });
    return true;
  };
  const broker = await fakeBroker({
    host,
    port: mqttPort,
    onPublish: (topic, payload) => {
      const id = /^plugs\/([^/]+)\/set$/.exec(topic)?.[1];
      if (id) set(id, payload.toLowerCase());
    },
  });
  for (const id of plugs) set(id, 'on');

  const server = http.createServer(async (req, res) => {
    const reply = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    try {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : {};
      const { pathname } = new URL(req.url, 'http://x');
      const hook = /^\/api\/webhook\/(.+)-power$/.exec(pathname)?.[1];
      if (hook && req.method === 'POST') {
        calls.push({ id: hook, action: body.action });
        set(hook, String(body.action).replace('power_', ''));
        return reply(200, {}); // like the real one, also for a webhook it doesn't know
      }
      const plug = /^\/plugs\/([^/]+)$/.exec(pathname)?.[1];
      if (!states.has(plug)) return reply(404, { error: 'Not found' });
      if (req.method === 'POST' && !set(plug, body.state)) return reply(400, { error: 'Send the state as on or off' });
      return reply(200, { state: states.get(plug) });
    } catch (err) {
      return reply(400, { error: err.message });
    }
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    broker, states, calls, set,
    close: async () => {
      await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
      await broker.close();
    },
  };
}

module.exports = { fakeHomeAssistant };

// `node test/fake-home-assistant.js ad5m kobrax` runs it on fixed ports (docs/development.md).
if (require.main === module) {
  const plugs = process.argv.slice(2);
  const host = process.env.HOST || '127.0.0.1';
  fakeHomeAssistant({ plugs: plugs.length ? plugs : ['ad5m', 'kobrax'], host, port: 8123, mqttPort: 1883 }).then(({ states }) =>
    console.log(`Fake Home Assistant on ${host}:8123, MQTT on ${host}:1883, plugs: ${[...states.keys()].join(', ')}`)
  );
}
