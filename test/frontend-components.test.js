const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');

const entry = path.join(__dirname, '..', 'frontend', 'test-entry.tsx');
const output = esbuild.buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', packages: 'external', write: false });
const componentModule = new Module(path.join(__dirname, 'frontend-components.cjs'), module);
componentModule.filename = path.join(__dirname, 'frontend-components.cjs');
componentModule.paths = module.paths;
componentModule._compile(output.outputFiles[0].text, componentModule.filename);
const { renderRequest, renderActivity, renderExpenseDialog, renderAtoms } = componentModule.exports;

test('request components expose actions according to role and ownership', () => {
  const item = { id: 'request', ownerId: 'owner', title: '<unsafe>', notes: '', status: 'pending', fileName: 'part.stl', version: 1, createdAt: 0, decisionReason: null };
  const owner = renderRequest(item, { id: 'owner', role: 'member', username: 'owner' });
  assert.match(owner, /Cancel request/);
  assert.match(owner, /Submit new version/);
  assert.doesNotMatch(owner, />Approve</);
  assert.match(owner, /&lt;unsafe&gt;/);
  const operator = renderRequest(item, { id: 'operator', role: 'operator', username: 'operator' });
  assert.match(operator, />Approve</);
  assert.match(operator, />Reject</);
  assert.doesNotMatch(operator, /Cancel request/);
});

test('statement components render escaped entries and pagination controls', () => {
  const html = renderActivity([{ id: 'entry-1', kind: 'payment', description: '<unsafe>', cents: -100, createdAt: 0 }], 0, false);
  assert.match(html, /&lt;unsafe&gt;/);
  assert.match(html, /entry-1/);
  assert.match(html, /Payment/);
  assert.match(html, /Page 1/);
  assert.match(html, /disabled/);
  assert.match(renderActivity([], 10, true), /Page 2/);
});

test('expense form renders its member table and payer selector', () => {
  const html = renderExpenseDialog([{ id: 'member-1', username: 'alice', role: 'member' }]);
  assert.match(html, /Shared expense/);
  assert.match(html, /Member name/);
  assert.match(html, /Computed value/);
  assert.match(html, /Weight for alice/);
  assert.match(html, /name="paidBy"/);
});

test('atomic components compose semantic elements and preserve attributes', () => {
  const html = renderAtoms();
  assert.match(html, /<section aria-label="Example" class="panel sample">/);
  assert.match(html, /<h3>Title<\/h3>/);
  assert.match(html, /<article class="item">/);
  assert.match(html, /type="button" class="btn primary small"/);
});
