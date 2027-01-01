'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { bring } = require('../tools/import.js');
const { serve, closeAll, msg } = require('./lib.js');
test.afterEach(closeAll);

test('前の記録を取りこむ。分けて送っても欠けず、2 度でも増えず、今の会話と新しい記憶は残る', async () => {
  const s = await serve(), T = Date.now() - 1e7;
  const old = { msgs: Array.from({ length: 950 }, (_, i) => ({ r: i % 2 ? 'a' : 'u', x: '昔 ' + i, t: T + i })), memo: '・古い記憶', memoUpto: T, lastSeen: T + 950, prefs: { callsign: 'ランナー' } };
  await s.call('POST', '/api/sync', { msgs: [msg('now', 'u', '今の会話', T + 5000)] });
  assert.deepEqual(await bring(old, s.base), { msgs: 950, memo: 5 }); await bring(old, s.base);
  const r = (await s.call('POST', '/api/sync', {})).body;
  assert.equal(r.msgs.length, 951); assert.equal(r.memo.x, '・古い記憶'); assert.equal(r.name.x, 'ランナー'); assert.ok(r.msgs.some(m => m.id === 'now'));
  await s.call('POST', '/api/sync', { memo: { x: '・新しい記憶', t: T + 9000, upto: T } }); await bring(old, s.base);
  assert.equal((await s.call('POST', '/api/sync', {})).body.memo.x, '・新しい記憶');
  await assert.rejects(bring({ msgs: [msg('a', 'u', '新しい形', T)] }, s.base), /前の A\.D\.A/);
});
