import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
test('default standalone packaging excludes optional runtime binaries', () => {
  const config = require('../package.json').build;
  const targets = config.extraResources.map(resource => resource.to);
  assert.ok(!targets.includes('worker'));
  assert.ok(!targets.includes('media-tools'));
});
