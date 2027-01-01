'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../web/core.js');
const Mind = require('../web/mind.js');
const { msg } = require('./lib.js');
const DAY = 86400000, T = new Date(2027, 0, 1, 9, 30).getTime();
const make = (...m) => Core.clean({ msgs: m });

test('合図：予告と取消を読み取り、本文からは抜く', () => {
  const r = Core.readReply('A.D.A：了解。10分後に通知します。\n[[予告 2027-01-01 09:40|湯を止める]]\n[[取消 abc-1]]');
  assert.equal(r.text, '了解。10分後に通知します。');
  assert.deepEqual(r.adds, [{ at: new Date(2027, 0, 1, 9, 40).getTime(), x: '湯を止める' }]);
  assert.deepEqual(r.drops, ['abc-1']);
  for (const bad of ['2027-02-30 09:00|x', '2027-01-01 25:00|x', 'あした|x', '2027-01-01 09:00', '2027-01-01 09:00|']) assert.equal(Core.readReply('了解。[[予告 ' + bad + ']]').adds.length, 0, bad);
  assert.equal(Core.readReply('**重要**。[注記]は残る。').text, '重要。[注記]は残る。');
  const n = Core.readReply('了解。以後、そう呼称します。[[呼称 ランナー]]'); assert.equal(n.name, 'ランナー'); assert.equal(n.text, '了解。以後、そう呼称します。'); assert.equal(r.name, '');
});
test('書きかけ：閉じていない合図は見せない', () => {
  const all = '了解。通知します。\n[[予告 2027-01-01 09:40|湯を止める]]';
  for (let i = 1; i <= all.length; i++) { const v = Core.visible(all.slice(0, i)); assert.ok('了解。通知します。'.startsWith(v), v); }
});
test('読み上げ：言い終えた文ごとに区切り、記号は読まない', () => {
  const x = 'はい。状況を確認しました。次に進みます';
  assert.equal(x.slice(0, Core.sentenceEnd(x, 0, false)), 'はい。状況を確認しました。');
  assert.equal(Core.sentenceEnd('はい。', 0, false), 0);
  assert.equal(Core.sentenceEnd(x, 13, true), x.length);
  assert.equal(Core.speakable('A.D.A、起動。\n\n詳細は https://example.com/a です。'), 'エイダ、起動。詳細は  です。');
});
test('思い出す：近い話題だけを古い順に。新しい会話と、ありふれた言葉では呼ばない', () => {
  const s = make(msg('a', 'u', '木曜に歯医者の予約を入れた', T - 40 * DAY), msg('b', 'a', '了解。記録しました。', T - 40 * DAY + 1), msg('c', 'u', '猫のモカが薬を嫌がる', T - 30 * DAY),
    msg('d', 'u', '歯医者の予約を変更したい', T - 20 * DAY), msg('e', 'u', '今日はありがとうございました', T - 10 * DAY), msg('f', 'u', '歯医者の予約はいつだった', T));
  assert.deepEqual(Core.recall(s.msgs, '歯医者の予約はいつだった', 1, 6).map(m => m.id), ['a', 'd']);
  assert.deepEqual(Core.recall(s.msgs, 'モカ', 1, 6).map(m => m.id), ['c']);
  assert.deepEqual(Core.recall(s.msgs, 'ありがとうございます', 1, 6), []);
  assert.deepEqual(Core.search(s.msgs, '歯医者 変更', 9).map(m => m.id), ['d']);
});
test('合わせる：どちらから合わせても同じ。消去は広がり、消した後の会話は残る', () => {
  const a = make(msg('a', 'u', '一', T), msg('b', 'a', '二', T + 1)), b = make(msg('a', 'u', '一', T), msg('c', 'u', '三', T + 2));
  a.memo = { x: '・古い', t: T, upto: T }; b.memo = { x: '・新しい', t: T + 5, upto: T + 2 };
  a.tasks = [{ id: 'k', at: T + DAY, x: '薬', t: T, off: 1 }]; b.tasks = [{ id: 'k', at: T + DAY, x: '薬', t: T }];
  const both = (x, y) => { const s = Core.clean(x); Core.mergeSmall(s, y); Core.addMsgs(s, y.msgs); return s; }, ab = both(a, b), ba = both(b, a);
  assert.deepEqual(ab, ba);
  assert.deepEqual(ab.msgs.map(m => m.id), ['a', 'b', 'c']);
  assert.equal(ab.memo.x, '・新しい'); assert.equal(ab.tasks[0].off, 1);
  const w = Core.clean(a); Core.wipe(w, T + 1);
  const wb = both(b, w), bw = both(w, b);
  assert.deepEqual(wb, bw); assert.deepEqual(wb.msgs.map(m => m.id), ['c']); assert.deepEqual(wb.tasks, []); assert.equal(wb.memo.x, '・新しい');
});
test('前の A.D.A の記録を読む。二度読んでも増えない', () => {
  const old = { msgs: [{ r: 'u', x: '起動', t: T }, { r: 'a', x: '了解。', t: T }, { r: 's', x: '知らせ', t: T }, { r: 'a', x: '定時。', t: T + 9, c: 1, k: 'tx-1' }], memo: '・犬を飼っている', memoUpto: T, lastSeen: T + 10, prefs: { callsign: 'ランナー' } };
  const s = Core.fromOld(old), again = Core.fromOld(old);
  assert.deepEqual(s, again); assert.equal(s.msgs.length, 3); assert.equal(s.msgs[2].c, 1); assert.equal(s.name.x, 'ランナー'); assert.equal(s.memo.x, '・犬を飼っている');
  assert.equal(Core.fromOld(s), null);
});
test('頼む文：オペレーターから始まって交互に並び、最後はいまの発言', () => {
  const s = make(msg('a', 'a', '定時です。', T - 9), msg('b', 'u', '了解', T - 8), msg('c', 'u', '次は', T - 7), msg('d', 'a', '待機中。', T - 6), msg('e', 'u', '10分後に知らせて', T));
  s.tasks = [{ id: 'k1', at: T + DAY, x: '薬', t: T }, { id: 'k0', at: T - DAY, x: '過去', t: 1 }];
  const r = Mind.reply(s, { now: T, device: { place: 'phone', battery: 18, charging: false, net: 'Wi-Fi' } });
  assert.deepEqual(r.messages.map(m => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  assert.equal(r.messages[2].content, '了解\n次は'); assert.equal(r.messages[4].content, '10分後に知らせて');
  assert.match(r.now, /2027-01-01 09:30（金）/); assert.match(r.now, /電力18%、通信Wi-Fi/); assert.match(r.now, /k1　2027-01-02 09:30（土）　薬/); assert.ok(!r.now.includes('過去'));
  assert.equal(r.system, Mind.reply(s, { now: T + DAY, device: {} }).system, 'system は毎回同じ');
  assert.ok(!r.now.includes('入力：')); assert.match(Mind.reply(s, { now: T, device: {}, voice: true }).now, /\n入力：音声\n/); assert.match(Mind.reply(s, { now: T, device: {}, voice: false }).now, /\n入力：文字\n/);
  const flat = Mind.flat(r, 'ランナー'); assert.match(flat, /ランナー：了解/); assert.match(flat, /\[いまの発言\]\n10分後に知らせて/);
  const b = Mind.brief(s); assert.match(b.now, /\{\{NOW\}\}/); assert.match(b.now, /\{\{DEVICE\}\}/); assert.equal(b.messages.length, 1);
  assert.equal(Mind.readMemo('整理しました。\n・犬\n\n ・猫 \n以上'), '・犬\n・猫'); assert.equal(Mind.readMemo('できません'), '');
});

test('1 つずつ消した会話は、どちらの側からも消え、戻ってこない。合わせる順が違っても同じになる', () => {
  const C = require('../web/core.js'), A = require('node:assert/strict'), m = (id, t) => ({ id, r: 'u', x: '文' + id, t });
  const a = C.empty(), b = C.empty(); C.addMsgs(a, [m('p', 10), m('q', 20), m('r', 30)]); C.addMsgs(b, a.msgs);
  C.drop(a, [{ id: 'q', t: 100 }]); C.drop(b, [{ id: 'r', t: 90 }]);
  const x = C.clean(a), y = C.clean(b); C.mergeSmall(x, C.small(b)); C.mergeSmall(y, C.small(a));
  A.deepEqual(C.small(x), C.small(y)); A.deepEqual(x.msgs.map(k => k.id), ['p']); A.deepEqual(y.msgs.map(k => k.id), ['p']);
  A.equal(C.addMsgs(x, [m('q', 20)]).length, 0); C.wipe(x, 200); A.deepEqual(x.gone, []);
});
test('さえぎられた返事は、伝わった所までを渡す。消した発言は、記憶の整理に伝える', () => {
  const C = require('../web/core.js'), M = require('../web/mind.js'), A = require('node:assert/strict'), s = C.empty();
  C.addMsgs(s, [{ id: 'a', r: 'u', x: '説明して', t: 1 }, { id: 'b', r: 'a', x: '一つめ。二つめ。', t: 2, h: 4 }, { id: 'c', r: 'u', x: '次は？', t: 3 }, { id: 'd', r: 'a', x: '短い', t: 4, h: 9 }]);
  A.equal(s.msgs[1].h, 4); A.equal(s.msgs[3].h, undefined);
  const text = JSON.stringify(M.reply(s, { now: 5, device: {} }).messages); A.match(text, /一つめ。…（ここで中断/); A.doesNotMatch(text, /二つめ/);
  A.match(M.memo(s, [], [s.msgs[0]]).messages[0].content, /取り消された発言\][\s\S]*説明して/); A.doesNotMatch(M.memo(s, s.msgs).messages[0].content, /取り消された発言/);
});
test('PC の保存でも、消した会話はファイルから消え、古い側から届いても入らない', () => {
  const { Store } = require('../server/store.js'), fs = require('node:fs'), path = require('node:path'), A = require('node:assert/strict'), dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ada-gone-')), now = Date.now();
  const s = new Store(dir), msgs = ['p', 'q'].map((id, i) => ({ id, r: 'u', x: '秘密' + id, t: now + i })), one = s.sync({ msgs });
  const two = s.sync({ epoch: one.epoch, seen: one.seen, gone: [{ id: 'q', t: now + 9 }] }); A.equal(two.again, true); A.deepEqual(two.msgs.map(m => m.id), ['p']);
  A.doesNotMatch(fs.readFileSync(path.join(dir, 'log.ndjson'), 'utf8'), /秘密q/); s.sync({ msgs }); A.deepEqual(new Store(dir).log.map(m => m.id), ['p']);
  fs.rmSync(dir, { recursive: true });
});
test('合図：目標・達成・選択・警告を読み取る。形の合わない候補はボタンにしない', () => {
  const r = Core.readReply('[[警告]]作業を停止してください。続行しますか。\n[[選択 停止する｜続行する]]\n[[目標 換気扇の修理を頼む]]\n[[達成 g-1]]');
  assert.equal(r.text, '作業を停止してください。続行しますか。'); assert.equal(r.warn, true); assert.deepEqual(r.ask, ['停止する', '続行する']); assert.deepEqual(r.goals, ['換気扇の修理を頼む']); assert.deepEqual(r.wins, ['g-1']);
  for (const bad of ['肯定', '', '肯定|肯定', '1|2|3|4|5']) assert.deepEqual(Core.readReply('はい。[[選択 ' + bad + ']]').ask, [], bad);
  const all = '[[警告]]停止を推奨。\n[[選択 肯定|否定]]'; for (let i = 1; i <= all.length; i++) assert.ok('停止を推奨。'.startsWith(Core.visible(all.slice(0, i))), all.slice(0, i));
  const m = Core.cleanMsg({ id: 'a', r: 'a', x: '問い', t: T, q: ['肯定', '否定', 5, ''], w: true }); assert.deepEqual(m.q, ['肯定', '否定']); assert.equal(m.w, 1);
});
test('声の合図：言葉がそれだけのときに限る', () => {
  for (const x of ['交信終了', '交信を終了します。', '以上。', '待機して']) assert.equal(Core.signal(x), 'end', x);
  for (const x of ['もう一度', 'もう一度お願いします。', '復唱して']) assert.equal(Core.signal(x), 'again', x);
  for (const x of ['交信終了の時刻は', '以上の点を説明して', 'もう一度説明の仕方を変えて', '20度以上', '']) assert.equal(Core.signal(x), '', x);
});
test('目標：どちらから合わせても同じ。終わった印は戻らず、消去と片付けで消える', () => {
  const g = (id, t, more) => ({ id, x: '用件' + id, t, ...more }), a = Core.clean({ goals: [g('p', T), g('q', T + 1, { d: T + 50 }), g('r', T + 2, { d: T + 9 })] }), b = Core.clean({ goals: [g('p', T, { d: T + 40, off: 1 }), g('q', T + 1, { d: T + 30 }), g('s', T + 3)] });
  const x = Core.clean(a), y = Core.clean(b); Core.mergeSmall(x, Core.small(b)); Core.mergeSmall(y, Core.small(a));
  assert.deepEqual(Core.small(x), Core.small(y)); assert.deepEqual(x.goals.map(k => [k.id, k.d || 0, k.off || 0]), [['p', T + 40, 1], ['q', T + 30, 0], ['r', T + 9, 0], ['s', 0, 0]]);
  assert.equal(Core.mergeSmall(x, {}), false, '古い版から届いても、目標は減らない');
  const now = Mind.reply(Object.assign(Core.clean(x), { msgs: [msg('m', 'u', '次は', T)] }), { now: T + DAY, device: {} }).now; assert.match(now, /\[目標の一覧\]\ns　用件s/); assert.match(now, /達成ずみ　用件q/); assert.ok(!now.includes('用件p'));
  Core.sweep(x, T + 61 * DAY); assert.deepEqual(x.goals.map(k => k.id), ['s']); Core.wipe(x, T + 99 * DAY); assert.deepEqual(x.goals, []);
});
test('学習の段階：日数と回数の両方がそろうと進む。A.D.A の発言は数えない', () => {
  const talk = (days, each) => { const m = []; for (let d = 0; d < days; d++) for (let i = 0; i < each; i++) m.push(msg('u' + d + '-' + i, 'u', 'x', T + d * DAY + i), msg('a' + d + '-' + i, 'a', 'x', T + d * DAY + i + 500)); return Core.bond(m); };
  assert.deepEqual(talk(1, 300), { stage: 0, name: '初期', days: 1, talks: 300 }); assert.equal(talk(5, 1).name, '初期'); assert.equal(talk(4, 5).name, '適応'); assert.equal(talk(14, 9).name, '同調');
});
