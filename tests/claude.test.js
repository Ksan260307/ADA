'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Claude } = require('../server/claude.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-claude-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let n = 0;
function fake(set, options) { const file = path.join(dir, 'set' + ++n); fs.writeFileSync(file, JSON.stringify(set)); return { claude: new Claude({ command: [process.execPath, path.join(__dirname, 'fake-claude.js'), file], ...options }), asked: () => JSON.parse(fs.readFileSync(file + '.asked', 'utf8')) }; }

test('流れてくる返事を順に受け取る。道具は持たせず、API キーは引き継がない', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test'; process.env.CLAUDE_CODE_X = '1';
  const f = fake({ reply: { parts: ['状況、', '良好。'] } }), seen = [];
  assert.equal(await f.claude.think({ system: '人格', prompt: '状況は', model: 'haiku', onText: t => seen.push(t) }), '状況、良好。');
  assert.deepEqual(seen, ['状況、', '状況、良好。']);
  const a = f.asked(), arg = name => a.args[a.args.indexOf(name) + 1];
  assert.equal(a.input, '状況は'); assert.equal(a.system, '人格'); assert.deepEqual(a.env, []);
  assert.equal(arg('--tools'), ''); assert.equal(arg('--model'), 'haiku'); assert.equal(arg('--setting-sources'), ''); assert.ok(a.args.includes('--no-session-persistence')); assert.ok(a.args.includes('--strict-mcp-config'));
  const g = fake({ reply: { parts: ['可'] } }); await g.claude.think({ system: '', prompt: 'x', model: '--dangerous' }); assert.ok(!g.asked().args.includes('--dangerous'));
});
test('失敗の種類を見分ける', async () => {
  const cases = [[{ error: 'Please run /login' }, 'login'], [{ limit: 1, result: { is_error: true, result: 'Usage limit reached' } }, 'limit'], [{ result: { is_error: true, api_error_status: 529, result: 'x' } }, 'busy'],
    [{ error: 'fetch failed ENOTFOUND' }, 'offline'], [{ parts: [] }, 'broken'], [{ result: { subtype: 'success', is_error: false, stop_reason: 'refusal', result: '' } }, 'refused']];
  await Promise.all(cases.map(([reply, code]) => assert.rejects(fake({ reply }).claude.think({ system: '', prompt: 'x' }), e => e.code === code, code)));
});
test('時間切れと中止', async () => {
  const c = new AbortController(), p = fake({ reply: { hang: true } }).claude.think({ system: '', prompt: 'x', signal: c.signal });
  setTimeout(() => c.abort(), 400);
  await Promise.all([assert.rejects(p, { code: 'cancelled' }), assert.rejects(fake({ reply: { hang: true } }, { timeout: 500 }).claude.think({ system: '', prompt: 'x' }), { code: 'timeout' })]);
});
