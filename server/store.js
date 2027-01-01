/* 会話と記憶の保存。data フォルダーの中だけに書く。
   会話は log.ndjson に 1 行ずつ足していき、記憶・呼び名・予告は state.json に置く */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const Core = require('../web/core.js');

/** 途中で電源が切れても前の分が残るように、別のファイルに書き終えてから入れ替える */
function writeFile(file, text) {
  const tmp = file + '.tmp', f = fs.openSync(tmp, 'w');
  try { fs.writeSync(f, text); fs.fsyncSync(f); } finally { fs.closeSync(f); }
  fs.renameSync(tmp, file);
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

class Store {
  constructor(dir) {
    this.dir = dir;
    this.logFile = path.join(dir, 'log.ndjson');
    this.smallFile = path.join(dir, 'state.json');
    fs.mkdirSync(dir, { recursive: true });
    const saved = readJson(this.smallFile) || readJson(this.smallFile + '.bak') || {};
    this.state = Object.assign(Core.empty(), Core.cleanSmall(saved));
    this.epoch = typeof saved.epoch === 'string' && saved.epoch ? saved.epoch : randomBytes(8).toString('hex');
    this.log = [];                                                   // 届いた順。つながった先は、ここの何番目まで持っているかを覚える
    this.ids = new Set();
    let raw = '';
    try { raw = fs.readFileSync(this.logFile, 'utf8'); } catch { /* はじめて */ }
    for (const line of raw.split('\n')) {                            // 書きかけで終わった行は読みとばす
      let m = null;
      try { m = Core.cleanMsg(JSON.parse(line)); } catch { continue; }
      if (m && m.t > this.state.wiped && !this.ids.has(m.id) && !this.lost(m.id)) { this.ids.add(m.id); this.log.push(m); }
    }
    if (raw && !raw.endsWith('\n')) fs.appendFileSync(this.logFile, '\n');
    if (!fs.existsSync(this.smallFile)) this.keepSmall();
  }
  /** 1 つずつ消された会話か */
  lost(id) { return this.state.gone.some(k => k.id === id); }
  keepSmall() {
    if (fs.existsSync(this.smallFile)) fs.copyFileSync(this.smallFile, this.smallFile + '.bak');
    writeFile(this.smallFile, JSON.stringify({ epoch: this.epoch, ...Core.small(this.state) }));
  }

  /** つながった先の新しいものを受け取り、向こうがまだ持っていないものを返す。
      epoch が違えば、消去などで並びが変わっている。全部を返し、again で「そちらの分も全部送って」と頼む */
  sync(ask) {
    const wiped = this.state.wiped;
    if (Core.mergeSmall(this.state, ask)) {
      if (this.state.wiped > wiped || this.state.gone.some(k => this.ids.has(k.id))) this.erase();
      Core.sweep(this.state, Date.now());
      this.keepSmall();
    }
    const sent = new Set(), fresh = [];
    for (const raw of Array.isArray(ask.msgs) ? ask.msgs : []) {
      const m = Core.cleanMsg(raw);
      if (!m || m.t <= this.state.wiped || this.lost(m.id)) continue;
      sent.add(m.id);
      if (!this.ids.has(m.id)) { this.ids.add(m.id); fresh.push(m); }
    }
    if (fresh.length) {
      fs.appendFileSync(this.logFile, fresh.map(m => JSON.stringify(m) + '\n').join(''));
      this.log.push(...fresh);
    }
    const same = ask.epoch === this.epoch, from = same && ask.seen >= 0 && ask.seen <= this.log.length ? Math.floor(ask.seen) : 0;
    return { epoch: this.epoch, seen: this.log.length, again: !same, msgs: this.log.slice(from).filter(m => !sent.has(m.id)), ...Core.small(this.state) };
  }
  /** 消去。控えも残さない */
  erase() {
    this.log = this.log.filter(m => m.t > this.state.wiped && !this.lost(m.id));
    this.ids = new Set(this.log.map(m => m.id));
    this.epoch = randomBytes(8).toString('hex');
    writeFile(this.logFile, this.log.map(m => JSON.stringify(m) + '\n').join(''));
    fs.rmSync(this.smallFile, { force: true });
    fs.rmSync(this.smallFile + '.bak', { force: true });
  }
}

module.exports = { Store, writeFile, readJson };
