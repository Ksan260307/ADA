/* 画面を配り、記憶を預かり、Claude に取り次ぐサーバー。
   画面を開けるのは、この PC（127.0.0.1）からだけ。「スマホとつなぐ」を入れた時だけ家の Wi-Fi と Tailscale の側にも窓口を開くが、
   そこで答えるのは、つなぐ案内のページと、合言葉を持つスマホのアプリ（中身は暗号）だけ。 */
'use strict';
const http = require('node:http');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { Store, writeFile, readJson } = require('./store.js');
const { Claude, ClaudeError } = require('./claude.js');
const { drawing } = require('./qr.js');
const { keyFor, wrap, open } = require('./seal.js');
const Mind = require('../web/mind.js');
const { version } = require('../package.json');

const WEB = path.join(__dirname, '..', 'web');
const JS = 'text/javascript; charset=utf-8', CSS = 'text/css; charset=utf-8', HTML = 'text/html; charset=utf-8', BIN = 'application/octet-stream';
const FILES = { '/index.html': HTML, '/style.css': CSS, '/icon.svg': 'image/svg+xml', '/core.js': JS, '/mind.js': JS, '/sync.js': JS, '/link.js': JS, '/voice.js': JS, '/turn.js': JS, '/app.js': JS,
  '/voice/ada.js': JS, '/voice/yomi.js': JS, '/voice/koe.js': JS, '/voice/yomi.bin': BIN, '/voice/tohoku-f01-neutral.htsvoice': BIN };
const OUTSIDE = { '/pair': ['pair.html', HTML], '/pair.js': ['pair.js', JS], '/pair.css': ['pair.css', CSS], '/icon.svg': ['icon.svg', 'image/svg+xml'] };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store'
};
const MAX_BODY = 12 * 1024 * 1024, MAX_ASK = 400000, MAX_THINKING = 3;
const TURN_LIFE = 60000, MAX_TURNS = 500, LOOK_AGAIN = 30000;

class HttpError extends Error { constructor(status, code, message) { super(message); Object.assign(this, { status, code }); } }

/** 家の Wi-Fi でのこの PC の番地（外へ出る時に使う口。何も送らない）と、あれば Tailscale の番地 */
function homeAddresses() {
  const all = Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address);
  const mine = all.filter(a => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)), tail = all.filter(a => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a));
  return new Promise(done => {
    const s = dgram.createSocket('udp4'), end = a => { try { s.close(); } catch { /* もう閉じている */ } done([mine.includes(a) ? a : mine[0], ...tail].filter(Boolean)); };
    s.on('error', () => end(''));
    s.connect(53, '192.0.2.1', () => end(s.address().address));
  });
}

function createApp({ dir, claude = new Claude(), addresses = homeAddresses }) {
  const store = new Store(dir), settingsFile = path.join(dir, 'settings.json'), saved = readJson(settingsFile) || {};
  const phone = { on: saved.phone === true, key: typeof saved.key === 'string' && saved.key.length >= 20 ? saved.key : randomBytes(16).toString('base64url'), doors: new Map(), error: '' };
  const keep = () => writeFile(settingsFile, JSON.stringify({ phone: phone.on, key: phone.key }));
  const turns = new Map();                                           // アプリに渡した整理券 → 期限
  let port = 0, opening = null, watch = null, thinking = 0;

  /** よその Web ページから、このアプリを動かされないようにする */
  function guard(req, hosts) {
    const host = req.headers.host || '', origin = req.headers.origin;
    if (!hosts.includes(host)) throw new HttpError(403, 'host', 'この番地からは開けません。');
    if (origin !== undefined && origin !== 'http://' + host) throw new HttpError(403, 'origin', 'ほかのページからは使えません。');
  }
  async function bytes(req, type) {
    if (!(req.headers['content-type'] || '').startsWith(type)) throw new HttpError(415, 'type', '読めない形の頼みです。');
    const parts = [];
    let size = 0;
    for await (const d of req) { size += d.length; if (size > MAX_BODY) throw new HttpError(413, 'big', 'データが大きすぎます。'); parts.push(d); }
    return Buffer.concat(parts).toString('utf8');
  }
  function parse(text) {
    try { const o = JSON.parse(text); if (o && typeof o === 'object') return o; } catch { /* 下へ */ }
    throw new HttpError(400, 'bad', '読めない頼みです。');
  }

  // ───────── Claude への取り次ぎ ─────────
  function checkAsk(b) {
    const text = v => typeof v === 'string', m = b.messages;
    if (!text(b.system) || !text(b.now) || !Array.isArray(m) || !m.length || !m.every(t => t && (t.role === 'user' || t.role === 'assistant') && text(t.content))) throw new HttpError(400, 'bad', '読めない頼みです。');
    if (b.system.length + b.now.length + m.reduce((n, t) => n + t.content.length, 0) > MAX_ASK) throw new HttpError(413, 'big', '会話が長すぎます。');
  }
  /** 書けた所から put に渡す。届いた続きだけを { t } で、終わりに { end } か { error } を送る */
  async function think(b, put, signal) {
    try {
      checkAsk(b);
      if (thinking >= MAX_THINKING) throw new ClaudeError('busy', '応答モジュールが処理中です。少し待って、もう一度送ってください。');
      thinking++;
      try {
        let sent = 0;
        const text = await claude.think({ system: b.system, prompt: Mind.flat(b, store.state.name.x), model: b.model, signal, onText: t => { if (t.length < sent) { sent = 0; put({ over: true }); } if (t.length > sent) { put({ t: t.slice(sent) }); sent = t.length; } } });
        put({ end: text });
      } finally { thinking--; }
    } catch (e) { put({ error: words(e) }); }
  }
  function words(e) {
    if (e instanceof HttpError || e instanceof ClaudeError) return { code: e.code, message: e.message };
    console.error(e);
    return { code: 'error', message: e.code === 'ENOSPC' ? 'PC の空き容量が足りず、保存できませんでした。' : 'PC 側で問題が起きました。もう一度ためしてください。' };
  }
  function cutWith(res) { const c = new AbortController(); res.on('close', () => c.abort()); return c.signal; }

  // ───────── スマホの窓口 ─────────
  /** Wi-Fi が変わって番地が変わった時や、あとからつながった時も、開き直す */
  function keepPhone() {
    return opening ||= (async () => {
      const want = phone.on ? await addresses() : [];
      for (const [a, s] of phone.doors) if (!want.includes(a)) { phone.doors.delete(a); await shut(s); }
      phone.error = phone.on && !want.length ? '家の Wi-Fi（ネットワーク）につながっていないようです。' : '';
      for (const a of want) {
        if (phone.doors.has(a)) continue;
        const s = http.createServer((q, r) => outside(q, r, a));
        const bad = await new Promise(done => { s.once('error', e => done('スマホの窓口を開けませんでした（' + e.code + '）。')); s.listen(port, a, () => done('')); });
        if (bad) { if (a === want[0]) phone.error = bad; } else phone.doors.set(a, s);
      }
    })().finally(() => { opening = null; });
  }
  const shut = s => new Promise(done => { s.close(() => done()); s.closeAllConnections(); });
  const places = () => [...phone.doors.keys()].map(a => a + ':' + port);
  async function phoneView() {
    await keepPhone();
    if (!phone.on || !phone.doors.size) return { on: phone.on, error: phone.error };
    const at = places(), url = 'http://' + at[0] + '/pair#k=' + phone.key;
    return { on: true, error: '', key: phone.key, at: at.join(','), qr: drawing(url) };
  }

  /** スマホのアプリからの頼み。整理券は 1 回で使い切る */
  async function fromApp(req, res) {
    const sealed = await bytes(req, 'text/plain'), turn = String(req.headers['x-ada-turn'] || ''), end = turns.get(turn);
    turns.delete(turn);
    const text = end >= Date.now() ? open(keyFor(phone.key, 'app'), turn + '/ask', sealed) : null;
    if (text === null) throw new HttpError(401, 'key', 'PC とのつなぎが切れています。つなぎ直してください。');
    const b = parse(text), key = keyFor(phone.key, 'pc');
    let n = 0;
    const put = value => { if (!res.writableEnded) res.write(wrap(key, turn + '/' + n++, JSON.stringify(value)) + '\n'); };
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/octet-stream' });
    if (b.do === 'think') await think(b, put, cutWith(res));
    else if (b.do === 'sync') { try { put({ end: { ...store.sync(b), at: places().join(',') } }); } catch (e) { put({ error: words(e) }); } }
    else put({ error: { code: 'old', message: 'PC の A.D.A が古い版です。' } });
    res.end();
  }
  function outside(req, res, address) {
    return answer(res, async send => {
      guard(req, [address + ':' + port]);
      const name = new URL(req.url, 'http://x').pathname, key = req.method + ' ' + name;
      if (req.method === 'GET' && Object.hasOwn(OUTSIDE, name)) return file(res, ...OUTSIDE[name]);
      if (key === 'GET /api/hello') {
        for (const [t, end] of turns) if (end < Date.now() || turns.size >= MAX_TURNS) turns.delete(t);
        const turn = randomBytes(16).toString('hex');
        turns.set(turn, Date.now() + TURN_LIFE);
        return send(200, { app: 'ada', turn });
      }
      if (key === 'POST /api/app') return fromApp(req, res);
      throw new HttpError(404, 'none', '見つかりません。');
    });
  }

  // ───────── この PC の画面 ─────────
  const API = {
    'GET /api/start': () => ({ version }),
    'POST /api/sync': b => store.sync(b),
    'GET /api/claude': (_b, q) => claude.status(q.get('fresh') === '1'),
    'POST /api/claude/login': async () => ({ opened: await claude.login() }),
    'GET /api/phone': () => phoneView(),
    'POST /api/phone': b => {
      if (b.renew) phone.key = randomBytes(16).toString('base64url');
      if (typeof b.on === 'boolean') phone.on = b.on;
      keep();
      return phoneView();
    }
  };
  function inside(req, res) {
    return answer(res, async send => {
      guard(req, ['127.0.0.1:' + port, 'localhost:' + port]);
      const url = new URL(req.url, 'http://x'), name = url.pathname === '/' ? '/index.html' : url.pathname, key = req.method + ' ' + name;
      if (req.method === 'GET' && Object.hasOwn(FILES, name)) return file(res, name.slice(1), FILES[name]);
      if (key === 'POST /api/think') {
        const b = parse(await bytes(req, 'application/json'));
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
        await think(b, value => { if (!res.writableEnded) res.write(JSON.stringify(value) + '\n'); }, cutWith(res));
        return res.end();
      }
      if (!Object.hasOwn(API, key)) throw new HttpError(404, 'none', '見つかりません。');
      send(200, await API[key](req.method === 'GET' ? null : parse(await bytes(req, 'application/json')), url.searchParams));
    });
  }
  async function file(res, name, type) {
    const data = await fs.promises.readFile(path.join(WEB, name));
    res.writeHead(200, { ...HEADERS, 'Content-Type': type });
    res.end(data);
  }
  async function answer(res, work) {
    const send = (status, value) => { res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
    try { await work(send); } catch (e) {
      if (res.headersSent) return res.destroy();
      send(e instanceof HttpError ? e.status : e instanceof ClaudeError ? 409 : 500, words(e));
    }
  }

  const server = http.createServer(inside);
  return {
    store, phone,
    async listen(want) {
      await new Promise((ok, no) => { server.once('error', no); server.listen(want, '127.0.0.1', ok); });
      port = server.address().port;
      await keepPhone();
      watch = setInterval(() => keepPhone().catch(e => console.error(e)), LOOK_AGAIN).unref();
      return port;
    },
    async close() {
      clearInterval(watch);
      await opening;
      for (const s of phone.doors.values()) await shut(s);
      phone.doors.clear();
      await shut(server);
    }
  };
}

module.exports = { createApp, homeAddresses };
