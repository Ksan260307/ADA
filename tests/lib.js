'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ClaudeError } = require('../server/claude.js');
const { createApp } = require('../server/app.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
/** server/claude.js の代わり。replies を順に返す: 文字の配列（少しずつ届く） か { fail } か { hang } */
class FakeClaude {
  constructor(replies) { Object.assign(this, { replies: [...replies], asked: [], cancelled: 0 }); }
  async status() { return { found: true, loggedIn: true, plan: 'Pro', billed: false }; }
  async login() { return true; }
  async think({ system, prompt, model, onText, signal }) {
    this.asked.push({ system, prompt, model });
    const r = this.replies.shift() || { fail: 'broken' };
    if (r.hang) { await new Promise(done => signal.addEventListener('abort', done)); this.cancelled++; throw new ClaudeError('cancelled', 'やめました。'); }
    if (r.fail) throw new ClaudeError(r.fail, 'にせの失敗：' + r.fail);
    let all = '';
    for (const t of r) { all += t; onText(all); await sleep(5); }
    return all;
  }
}
const alive = new Set();
const closeAll = async () => { for (const s of [...alive]) await s.close(); };
async function serve({ replies = [], addresses = async () => [] } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-test-')), claude = new FakeClaude(replies), data = path.join(tmp, 'data');
  const app = createApp({ dir: data, claude, addresses }), port = await app.listen(0), base = 'http://127.0.0.1:' + port;
  const s = {
    app, claude, port, base, data,
    async call(method, p, body, headers = {}) {
      const r = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      let json = null; try { json = JSON.parse(text); } catch { /* 1 行ずつの返事や HTML */ }
      return { status: r.status, headers: r.headers, text, body: json };
    },
    async close() { if (!alive.delete(s)) return; await app.close(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
  };
  alive.add(s);
  return s;
}
const msg = (id, r, x, t) => ({ id, r, x, t });
const ASK = { system: 'あなたはA.D.A', now: '[現在の状況]', messages: [{ role: 'user', content: '状況は' }], model: 'sonnet' };
module.exports = { serve, closeAll, sleep, msg, ASK };
