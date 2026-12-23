// Runs the demo's story through the hub's API. No browser is needed or installed.
const os = require('node:os');
const path = require('node:path');

module.exports = {
  testDir: __dirname,
  testMatch: 'story.spec.js',
  workers: 1,
  retries: 0,
  timeout: 10 * 60 * 1000,
  outputDir: path.join(os.tmpdir(), 'printer-hub-demo-seed'),
  reporter: [['list', { printSteps: true }]],
};
