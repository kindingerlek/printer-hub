// A port for a hub under test. The hub listens on every address, and on macOS that can
// succeed even if another program already has the port on 127.0.0.1, which then answers
// the test's requests. So the port has to be free there too.
const net = require('node:net');

const tryPort = (...where) =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(...where, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function freePort() {
  for (;;) {
    const port = await tryPort(0);
    try {
      return await tryPort(port, '127.0.0.1');
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
    }
  }
}

module.exports = { freePort };
