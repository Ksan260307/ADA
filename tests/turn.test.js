'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Turn = require('../web/turn.js');

/** 手で進める時計と、台本どおりに聞こえる耳 */
function stage() {
  const s = { now: 0, jobs: [], ears: [], shown: null, out: [], stops: 0 };
  const clock = { set(f, ms) { const j = { f, at: s.now + ms }; s.jobs.push(j); return j; }, clear(j) { s.jobs = s.jobs.filter(x => x !== j); } };
  s.pass = ms => { const end = s.now + ms; for (;;) { const j = s.jobs.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!j) break; s.now = j.at; clock.clear(j); j.f(); } s.now = end; };
  s.turn = Turn.start({ listen: to => s.ears.push(to), stop() { s.stops++; }, show: (x, soon) => { s.shown = [x, soon]; }, level() {}, done: x => s.out.push(['done', x]), over: w => s.out.push(['over', w]) }, clock);
  s.ear = () => s.ears[s.ears.length - 1];
  s.say = (x, slow) => { const e = s.ear(); e.text(x); e.heard(x); e.end(''); if (!slow && s.ear() !== e) s.ear().ready(); };
  return s;
}
test('言い終えても、少し待ってから渡す', () => {
  const s = stage(); s.say('明日の朝');
  assert.deepEqual(s.shown, ['明日の朝', true]); s.pass(Turn.GAP - 1); assert.deepEqual(s.out, []);
  s.pass(1); assert.deepEqual(s.out, [['done', '明日の朝']]); assert.equal(s.stops, 1);
});
test('待つ間に続きを話すと、1 つの文になる。話している間は渡さない', () => {
  const s = stage(); s.say('明日の朝'); s.pass(1200);
  s.ear().talk(); s.pass(1000); s.ear().text('7時に'); s.pass(9000); assert.deepEqual(s.out, []); assert.deepEqual(s.shown, ['明日の朝、7時に', false]);
  s.ear().heard('7時に起こして'); s.ear().end(''); s.ear().ready(); s.pass(Turn.GAP);
  assert.deepEqual(s.out, [['done', '明日の朝、7時に起こして']]);
});
test('聞き直しの用意に時間がかかるときは、聞ける状態になってから数える。用意ができなくても、いつまでも待たせない', () => {
  const s = stage(); s.say('今日の夕飯だけど', true); assert.deepEqual(s.shown, ['今日の夕飯だけど', false]); s.pass(2300); assert.deepEqual(s.out, []);
  s.ear().ready(); assert.deepEqual(s.shown, ['今日の夕飯だけど', true]); s.pass(1400); s.ear().ready(); s.ear().text('カレーと'); s.pass(5000); s.ear().heard('カレーとシチューどちらがいい'); s.ear().end(''); s.ear().ready(); s.pass(Turn.GAP);
  assert.deepEqual(s.out, [['done', '今日の夕飯だけど、カレーとシチューどちらがいい']]);
  const t = stage(); t.say('了解', true); t.pass(3000); assert.deepEqual(t.out, [['done', '了解']]);
  const u = stage(); u.say('了解', true); u.ear().end('quiet'); u.pass(Turn.GAP); assert.deepEqual(u.out, [['done', '了解']]);
});
test('物音だけなら、待つのを延ばすのは 1 回まで', () => {
  const s = stage(); s.say('了解'); s.pass(1000); s.ear().talk(); s.pass(1000); s.ear().talk(); s.pass(500);
  assert.deepEqual(s.out, [['done', '了解']]);
});
test('続きが聞こえなくなったり、つながらなくなったりしても、聞こえた分は渡す', () => {
  for (const why of ['quiet', 'net']) {
    const s = stage(); s.say('報告して'); s.ear().end(why); s.pass(Turn.GAP); assert.deepEqual(s.out, [['done', '報告して']], why);
    const t = stage(); t.say('明日'); t.ear().text('の予定'); t.ear().heard('の予定は'); t.ear().end(''); t.ear().text('えっと'); t.ear().end(why); assert.equal(t.out.length, 1, why);
  }
});
test('何も聞こえなければ 1 回だけ聞き直し、理由を伝えて終わる。聞き直しの間に話せば渡す', () => {
  const s = stage(); s.ear().end('quiet'); assert.equal(s.ears.length, 2); assert.deepEqual(s.out, []); s.ear().end('quiet'); assert.deepEqual(s.out, [['over', 'quiet']]);
  const t = stage(); t.ear().end('quiet'); t.say('はい'); t.pass(Turn.GAP); assert.deepEqual(t.out, [['done', 'はい']]);
  const d = stage(); d.ear().end('denied'); assert.deepEqual(d.out, [['over', 'denied']]); assert.equal(d.ears.length, 1);
});
test('すぐ渡す、手で直す、やめる。終わったあとの知らせは無視する', () => {
  const a = stage(); a.ear().text('状況は'); a.turn.now(); a.ears[0].heard('状況は'); a.ears[0].end(''); a.pass(9000); assert.deepEqual(a.out, [['done', '状況は']]);
  const b = stage(); b.say('洗濯者を'); assert.equal(b.turn.take(), '洗濯者を'); b.pass(9000); assert.deepEqual(b.out, [['over', 'stop']]);
  const c = stage(); c.turn.now(); assert.deepEqual(c.out, []); c.turn.stop(); c.turn.stop(); c.ears[0].end('quiet'); assert.deepEqual(c.out, [['over', 'stop']]); assert.equal(c.ears.length, 1);
  assert.equal(Turn.join('OK', 'go'), 'OK go'); assert.equal(Turn.join('はい。', '次'), 'はい。次');
});
