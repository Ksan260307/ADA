/* 前の A.D.A（Claude の画面の中で動く版）の記録を、この A.D.A に取りこむ。

     node tools/import.js 記録.json [--port 5317]

   先に A.D.A を動かしておく（npm start）。動いている A.D.A に渡すので、つないだスマホにも届く。
   同じファイルを 2 度取りこんでも増えない。今ある会話は消さない。
   記録の形: { msgs: [{ r: "u" か "a", x: 文, t: 時刻 }], memo: 記憶メモ, memoUpto, lastSeen, prefs: { callsign } } */
'use strict';
const fs = require('node:fs');
const { parseArgs } = require('node:util');
const Core = require('../web/core.js');
const Sync = require('../web/sync.js');
const PART = 400;

async function bring(old, base) {
  const s = Core.fromOld(old);
  if (!s) throw new Error('前の A.D.A の記録ではないようです。');
  const mark = { epoch: '', seen: 0, un: [] }, all = s.msgs.map(m => m.id);
  for (let i = 0; i < Math.max(1, all.length); i += PART) {
    mark.un = all.slice(i, i + PART);
    const ask = Sync.ask(s, mark);
    const r = await fetch(base + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask) });
    if (!r.ok) throw new Error('A.D.A が受け取りませんでした（' + r.status + '）。');
  }
  return { msgs: all.length, memo: s.memo.x.length };
}
module.exports = { bring };

if (require.main === module) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '5317' } } });
  if (!positionals[0]) { console.error('使い方: node tools/import.js 記録.json [--port 5317]'); process.exit(1); }
  bring(JSON.parse(fs.readFileSync(positionals[0], 'utf8')), 'http://127.0.0.1:' + Number(values.port))
    .then(r => console.log('会話 ' + r.msgs + ' 件と、記憶メモ ' + r.memo + ' 字を渡しました。'), e => { console.error(e.cause ? 'A.D.A につながりません。先に npm start で動かしてください。' : e.message); process.exit(1); });
}
