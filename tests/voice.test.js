'use strict';
// A.D.A 専用の声。読み・アクセント・波形と、画面のファイルの配り忘れ
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const Yomi = require('../web/voice/yomi.js');
const Koe = require('../web/voice/koe.js');

const WEB = path.join(__dirname, '..', 'web'), cut = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
const dic = Yomi.open(cut(zlib.gunzipSync(fs.readFileSync(path.join(WEB, 'voice/yomi.bin')))));
const voice = Koe.open(cut(fs.readFileSync(path.join(WEB, 'voice/tohoku-f01-neutral.htsvoice'))));
const say = x => Yomi.show(Yomi.read(dic, x));
function make(x, o) { const p = []; let ends = 0; Koe.speak(voice, Yomi.read(dic, x), o, (w, end) => { p.push(...w); if (end) ends++; }); assert.equal(ends, 1); return p; }

test('読みとアクセント。’ の所で下がる', () => {
  for (const [x, want] of Object.entries({
    '橋の端で箸を使う。': 'ハシ’ノ ハシデ ハ’シヲ ツカウ。',
    '雨が降ったので、飴を食べた。': 'ア’メガ フ’ッタノデ、アメヲ タベ’タ。',
    '服用した薬に、注意書きはありますか。': 'フクヨーシタ クスリニ、チューイガキワ アリマ’スカ？',
    '傘を持っていくことを推奨します。': 'カ’サヲ モ’ッテイクコトヲ スイショーシマ’ス。',
    '読んでいます。使っています。': 'ヨ’ンデイマス。ツカッテイマ’ス。',
    'しばらくお待ちください。': 'シバ’ラク オマチクダサ’イ。',
    '今日は何をしましょうか。': 'キョ’ーワ ナ’ニヲ シマショ’ーカ？',
    '安全確認。': 'アンゼンカ’クニン。',
    '必要な手順です。': 'ヒツヨーナ テジュンデ’ス。'
  })) assert.equal(say(x), want);
});
test('数と数え方', () => {
  for (const [x, want] of Object.entries({
    '20時13分に知らせます。': 'ニジュ’ージ ジューサ’ンプンニ シラセマ’ス。',
    '14:30。': 'ジューヨ’ジ サンジュ’ップン。',
    '3本、6本、8本。': 'サ’ンボン、ロ’ッポン、ハ’ッポン。',
    '1月5日、14日、20日。': 'イチガツ’ イツカ、ジュ’ーヨッカ、ハツカ。',
    '1人、2人、3人、4人。': 'ヒト’リ、フタリ’、サンニ’ン、ヨニ’ン。',
    '3.5度。': 'サ’ンテン ゴ’ド。',
    '1,280円。': 'セ’ン ニヒャク’ ハチジュ’ーエン。',
    '10分後。': 'ジュップンゴ。',
    '二十三人。': 'ニ’ジュー サンニ’ン。'
  })) assert.equal(say(x), want);
  assert.equal(say('20%'), 'ニジューパーセ’ント。');
});
test('英字の名前と略語、読めない字', () => {
  assert.equal(say('ADAとGPS。'), 'エ’イダト ジーピーエ’ス。');
  assert.equal(say('Wi-FiとClaude。'), 'ワイファイト クロ’ード。');
  for (const x of ['', '……', '★☆♪', '😀', '\n\n', 'ʕ•ᴥ•ʔ', '((()))', '𠮷野家', 'a'.repeat(300), '1'.repeat(40), '-', '.', '1.2.3', '０９０−１２３４']) assert.doesNotThrow(() => Yomi.read(dic, x), x);
  assert.deepEqual(Yomi.read(dic, '……'), []);
});
test('声にならない母音', () => {
  const s = x => Yomi.read(dic, x).flatMap(g => g.phrases.flatMap(w => w.sounds.flat())).join(' ');
  assert.equal(s('推奨します。'), 's u i sh o o sh i m a s U');
  assert.match(s('ですか？'), /d e s U k a/);
  assert.match(s('薬です。'), /^k U s u r i/);
});
test('札には、音の前後とアクセントの位置が入る', () => {
  const all = Koe.labels(Yomi.read(dic, '雨です。'));
  assert.deepEqual(all.map(x => x.name), ['sil', 'a', 'm', 'e', 'd', 'e', 's', 'U', 'sil']);
  assert.match(all[1].label, /^xx\^sil-a\+m=e\/A:0\+1\+4\/B:/);
  assert.match(all[3].label, /\/A:1\+2\+3\/.*\/F:4_1#0_xx@1_1\|1_4\//);
});
test('波形。長さ・大きさ・高さ', () => {
  const x = '電力が低下しています。充電してください。', a = make(x), sec = a.length / voice.rate;
  assert.ok(sec > 2.5 && sec < 6, sec);
  assert.ok(a.every(v => Number.isFinite(v) && Math.abs(v) <= 1));
  const loud = a.filter(v => Math.abs(v) > .03), rms = Math.sqrt(loud.reduce((n, v) => n + v * v, 0) / loud.length);
  assert.ok(rms > .06 && rms < .3, rms);
  assert.ok(make(x, { speed: 1.4 }).length < a.length * .8);
  assert.deepEqual(make(x), a);                                       // 同じ文は、いつも同じ声
  const hz = o => { const p = Koe.plan(voice, Yomi.read(dic, x), Object.assign({}, Koe.ADA, o)); let n = 0, s = 0, top = -9, low = 99; for (let t = 0; t < p.T; t++) if (p.voiced[t]) { n++; s += p.lf0[t]; top = Math.max(top, p.lf0[t]); low = Math.min(low, p.lf0[t]); } return [Math.exp(s / n), top - low]; };
  const usual = hz({}), flat = hz({ range: .3, fall: 0 }), high = hz({ shift: 0 });
  assert.ok(usual[0] > 190 && usual[0] < 260, usual[0]);
  assert.ok(flat[1] < usual[1] * .6);
  assert.ok(Math.abs(high[0] / usual[0] - Math.pow(2, 3.5 / 12)) < .01);
  assert.equal(make('……').length, 0);
});
test('画面のファイルは、PC でもスマホでも全部配る', () => {
  const list = fs.readdirSync(WEB, { recursive: true }).map(f => f.replace(/\\/g, '/')).filter(f => fs.statSync(path.join(WEB, f)).isFile() && !/^pair\.|LICENSE/.test(f)).sort();
  const java = fs.readFileSync(path.join(__dirname, '../android/app/src/io/github/ksan260307/ada/MainActivity.java'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '../server/app.js'), 'utf8');
  assert.deepEqual([.../FILES = \{([^}]*)\}/.exec(java)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]).sort(), list);
  assert.deepEqual([.../FILES = \{([^}]*)\}/.exec(app)[1].matchAll(/'\/([^']+)'/g)].map(m => m[1]).sort(), list);
});
