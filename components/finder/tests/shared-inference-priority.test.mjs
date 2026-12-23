import test from 'node:test';
import assert from 'node:assert/strict';
import { AI } from '../desktop/ai.cjs';

test('interactive inference runs before waiting background image embeddings', async () => {
  const ai = new AI({});
  const sent = [];
  let finish;
  ai.send = async (op, args) => {
    sent.push(op === 'query' ? 'query' : args.imageBase64);
    if (sent.length === 1) await new Promise(resolve => { finish = resolve; });
  };
  const first = ai.call('embed', { background: true, imageBase64: 'first' });
  const waiting = ai.call('embed', { background: true, imageBase64: 'waiting' });
  const query = ai.call('query', { text: '菜单' });
  assert.deepEqual(sent, ['first']);
  finish();
  await Promise.all([first, waiting, query]);
  assert.deepEqual(sent, ['first', 'query', 'waiting']);
});
