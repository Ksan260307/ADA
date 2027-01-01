/* 読みとアクセント。文を、ひと息ぶんずつの「アクセント句」に直す。

   1. 数字・英字・記号を、先に読み方の決まったことばに置きかえる
   2. 辞書（yomi.bin）とつながりやすさの表で、いちばんもっともらしい区切り方を選ぶ
   3. ことばをつないでアクセント句にまとめ、つながったあとのアクセントの位置を決める
   4. 音にしない母音（「です」の「す」など）に印を付ける

   画面の外（Web Worker）でも Node でも動く。アクセントは「何拍めの後で下がるか」。0 は下がらない */
var Yomi = (function () {
  'use strict';

  // ───────── 辞書 ─────────
  function open(buffer) {
    var b = new Uint8Array(buffer), n = new DataView(buffer).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n))), at = 4 + n;
    var p = head.parts.map(function (len) { var x = b.subarray(at, at + len); at += len; return x; });
    var words = p[0].length, size = 0, i, j, k, o;
    for (i = 0; i < words; i++) size += p[0][i] + p[1][i];
    var text = new Uint16Array(size), start = new Uint32Array(words + 1), first = new Uint32Array(words + 1);
    for (i = o = k = 0; i < words; i++) {                                // 出だしを省いて詰めてあるので、もとに戻す
      for (j = 0; j < p[0][i]; j++) text[o + j] = text[start[i - 1] + j];
      o += j;
      for (j = 0; j < p[1][i]; j++, k++) text[o++] = p[2][k] << 8 | p[3][k];
      start[i + 1] = o; first[i + 1] = first[i] + p[4][i];
    }
    var items = p[5].length, sayAt = new Uint32Array(items + 1);
    for (i = size = 0; i < items; i++) size += p[5][i] + p[6][i];
    var say = new Uint8Array(size);
    for (i = o = k = 0; i < items; i++) {
      for (j = 0; j < p[5][i]; j++) say[o + j] = say[sayAt[i - 1] + j];
      o += j;
      for (j = 0; j < p[6][i]; j++) say[o++] = p[7][k++];
      sayAt[i + 1] = o;
    }
    var side = head.kinds.length, join = p[13].slice();
    for (i = side; i < join.length; i++) join[i] += join[i - side];      // 上の行との差で入っている
    return { words: words, text: text, start: start, first: first, sayAt: sayAt, say: say, kana: head.kana, hi: p[8], lo: p[9],
      cost: new Int8Array(p[10].buffer, p[10].byteOffset, items), acc: p[11], rule: p[12], rules: head.rules, kinds: head.kinds, side: side, join: join, low: head.low, unknown: head.unknown };
  }
  /** x の i 文字めから始まることばを全部。put(長さ, 何番目のことばか) */
  function find(d, x, i, put) {
    var lo = 0, hi = d.words, t = d.text, s = d.start;
    for (var n = 0; i + n < x.length; n++) {
      var c = x.charCodeAt(i + n), a = lo, b = hi, m;
      while (a < b) { m = a + b >> 1; if (s[m + 1] - s[m] <= n || t[s[m] + n] < c) a = m + 1; else b = m; }
      lo = a; b = hi;
      while (a < b) { m = a + b >> 1; if (t[s[m] + n] <= c) a = m + 1; else b = m; }
      hi = a;
      if (lo >= hi) return;
      if (s[lo + 1] - s[lo] === n + 1) put(n + 1, lo);
    }
  }
  function spell(d, item) { var x = ''; for (var i = d.sayAt[item]; i < d.sayAt[item + 1]; i++) x += d.kana[d.say[i]]; return x; }

  // ───────── 拍 ─────────
  var SMALL = /[ァィゥェォャュョヮ]/;
  /** カタカナを拍に分ける。「キョー」は キョ・ー */
  function beats(kana) { var r = []; for (var i = 0; i < kana.length; i++) { if (SMALL.test(kana[i]) && r.length) r[r.length - 1] += kana[i]; else r.push(kana[i]); } return r; }
  function kata(x) { return x.replace(/[ぁ-ゖ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 96); }); }
  /** 外来語のアクセント。後ろから 3 拍め。そこが「ー・ン・ッ」なら 1 つ前 */
  function loan(b) { if (b.length < 3) return 1; var a = b.length - 2; while (a > 1 && /^[ーンッ]$/.test(b[a - 1])) a--; return a; }

  // ───────── 数 ─────────
  var ONE = [['ゼロ', 1], ['イチ', 2], ['ニ', 1], ['サン', 1], ['ヨン', 1], ['ゴ', 1], ['ロク', 2], ['ナナ', 2], ['ハチ', 2], ['キュー', 1]];
  var TEN = [0, ['ジュー', 1], ['ニジュー', 1], ['サンジュー', 1], ['ヨンジュー', 1], ['ゴジュー', 2], ['ロクジュー', 3], ['ナナジュー', 2], ['ハチジュー', 3], ['キュージュー', 1]];
  var HUN = [0, ['ヒャク', 2], ['ニヒャク', 3], ['サンビャク', 1], ['ヨンヒャク', 1], ['ゴヒャク', 3], ['ロッピャク', 4], ['ナナヒャク', 2], ['ハッピャク', 4], ['キューヒャク', 1]];
  var THO = [0, ['セン', 1], ['ニセン', 2], ['サンゼン', 3], ['ヨンセン', 3], ['ゴセン', 2], ['ロクセン', 3], ['ナナセン', 3], ['ハッセン', 3], ['キューセン', 3]];
  var BIG = ['', 'マン', 'オク', 'チョー'];
  function len(kana) { return beats(kana).length; }
  /** 整数を、アクセント句の並びに。最後の句には、どの数で終わるか（last）を付ける */
  function count(x) {
    x = x.replace(/^0+(?=\d)/, '');
    if (x === '0') return [{ kana: 'ゼロ', acc: 1, last: 0 }];
    var r = [], groups = [];
    for (var i = x.length; i > 0; i -= 4) groups.unshift(x.slice(Math.max(0, i - 4), i));
    groups.forEach(function (g, gi) {
      var v = Number(g), big = BIG[groups.length - 1 - gi] || '', t = v / 1000 | 0, h = (v / 100 | 0) % 10, e = (v / 10 | 0) % 10, o = v % 10;
      if (!v) return;
      var put = function (w, last) { r.push({ kana: w[0], acc: w[1], last: last }); };
      if (t) put(THO[t], 1000);
      if (h) put(HUN[h], 100);
      if (e === 1 && o) put(['ジュー' + ONE[o][0], { 3: 1, 5: 1, 9: 3 }[o] || 2 + (o === 7 ? 1 : ONE[o][1])], o);
      else { if (e) put(TEN[e], 10); if (o) put(ONE[o], o); }
      if (!big) return;
      var w = r[r.length - 1], m = len(w.kana);
      if (big === 'チョー') { w.kana = w.kana.replace(/イチ$/, 'イッ').replace(/ハチ$/, 'ハッ').replace(/ジュー$/, 'ジュッ'); w.acc = m + 1; }
      else if (big === 'マン') w.acc = m + 1;
      w.kana += big; w.last = 10000;
    });
    var z = r[r.length - 1];
    if (r.length === 1 && z.kana === 'ナナ') z.acc = 1;
    return r;
  }
  /* 数え方。[書き方, 読み, アクセント, 音の変わり方, 4・7・9 の特別な読み]
     アクセントは、a = 数の側に置く、数字 = 数の後ろから数えて何拍めか、0 = 下がらない。
     音の変わり方は、k・s = 「いっ」「はっ」になる、p = 「いっぷん・さんぷん」、b = 「いっぽん・さんぼん」、h = 「いっぱく・さんぱく」 */
  var UNITS = [
    ['時間', 'ジカン', 2, '', { 4: 'ヨ', 7: 'シチ', 9: 'ク' }], ['時', 'ジ', 'a', '', { 4: 'ヨ', 7: 'シチ', 9: 'ク' }], ['分', 'フン', 'a', 'p'], ['秒', 'ビョー', 'a', ''],
    ['(?:か|ヶ|カ|ヵ|ケ|箇)月', 'カゲツ', 1, 'k'], ['週間', 'シューカン', 1, 's'], ['週', 'シュー', 'a', 's'], ['年', 'ネン', 'a', '', { 4: 'ヨ' }], ['世紀', 'セーキ', 1, 's'],
    ['人前', 'ニンマエ', 0, '', { 4: 'ヨ' }], ['人', 'ニン', 1, '', { 4: 'ヨ' }], ['名', 'メー', 'a', ''], ['歳', 'サイ', 'a', 's'], ['才', 'サイ', 'a', 's'],
    ['回', 'カイ', 1, 'k'], ['階', 'カイ', 0, 'k'], ['個', 'コ', 'a', 'k'], ['件', 'ケン', 'a', 'k'], ['軒', 'ケン', 'a', 'k'], ['台', 'ダイ', 'a', ''], ['枚', 'マイ', 'a', ''],
    ['本', 'ホン', 'a', 'b'], ['匹', 'ヒキ', 'a', 'b'], ['杯', 'ハイ', 'a', 'b'], ['泊', 'ハク', 'a', 'h'], ['歩', 'ホ', 'a', 'h'], ['冊', 'サツ', 'a', 's'], ['度', 'ド', 'a', ''], ['倍', 'バイ', 0, ''],
    ['割', 'ワリ', 1, ''], ['点', 'テン', 'a', 's'], ['番', 'バン', 'a', ''], ['号', 'ゴー', 'a', ''], ['位', 'イ', 'a', ''], ['円', 'エン', 'a', '', { 4: 'ヨ' }], ['通', 'ツー', 'a', 's'],
    ['文字', 'モジ', 'a', ''], ['字', 'ジ', 'a', ''], ['行', 'ギョー', 'a', ''], ['曲', 'キョク', 'a', 'k'], ['食', 'ショク', 'a', 's'], ['章', 'ショー', 'a', 's'], ['種類', 'シュルイ', 1, 's'], ['品', 'ヒン', 'a', 'h'],
    ['束', 'タバ', 'a', ''], ['錠', 'ジョー', 'a', ''], ['粒', 'ツブ', 1, ''], ['丁目', 'チョーメ', 3, 's'], ['ページ', 'ページ', 1, ''], ['ポイント', 'ポイント', 1, ''], ['パーセント', 'パーセント', 3, ''], ['%', 'パーセント', 3, ''],
    ['km/h|キロ毎時', 'キロ', 1, 'k'], ['km|キロメートル', 'キロメートル', 3, 'k'], ['kg|キログラム', 'キログラム', 3, 'k'], ['キロ', 'キロ', 1, 'k'], ['cm|センチメートル|センチ', 'センチ', 1, 's'], ['mm|ミリメートル|ミリ', 'ミリ', 1, ''],
    ['mg|ミリグラム', 'ミリグラム', 3, ''], ['ml|mL|ミリリットル', 'ミリリットル', 3, ''], ['m|メートル', 'メートル', 1, ''], ['g|グラム', 'グラム', 1, ''], ['L|リットル', 'リットル', 1, ''],
    ['GB|ギガバイト', 'ギガバイト', 3, ''], ['MB|メガバイト', 'メガバイト', 3, ''], ['TB', 'テラバイト', 3, 's'], ['℃|°C', 'ド', 'a', ''], ['ドル', 'ドル', 1, '']
  ].map(function (u) { return { re: new RegExp('^(?:' + u[0] + ')'), kana: u[1], acc: u[2], turn: u[3], odd: u[4] || {} }; });
  var TAILS = [[/^後(?![半ろの方])/, 'ゴ', 0], [/^目/, 'メ', 1], [/^前/, 'マエ', 1], [/^半(?!分)/, 'ハン', 1], [/^間(?!近|際)/, 'カン', -1], [/^(?:頃|ごろ)/, 'ゴロ', 1], [/^(?:過ぎ|すぎ)/, 'スギ', 1], [/^度(?=[、。のにはをがも]|$)/, 'ド', -1], [/^代/, 'ダイ', 0]];
  var DAYS = [0, 0, ['フツカ', 0], ['ミッカ', 0], ['ヨッカ', 0], ['イツカ', 0], ['ムイカ', 0], ['ナノカ', 0], ['ヨーカ', 0], ['ココノカ', 4], ['トーカ', 0]];
  var THINGS = [0, ['ヒトツ', 2], ['フタツ', 3], ['ミッツ', 3], ['ヨッツ', 3], ['イツツ', 2], ['ムッツ', 3], ['ナナツ', 2], ['ヤッツ', 3], ['ココノツ', 2]];
  var MONTHS = [0, ['イチガツ', 4], ['ニガツ', 3], ['サンガツ', 1], ['シガツ', 3], ['ゴガツ', 1], ['ロクガツ', 4], ['シチガツ', 4], ['ハチガツ', 4], ['クガツ', 1], ['ジューガツ', 4], ['ジューイチガツ', 6], ['ジューニガツ', 5]];
  var SOFT = { k: [1, 6, 8, 10, 100], s: [1, 8, 10], p: [1, 6, 8, 10, 100], b: [1, 6, 8, 10, 100], h: [1, 6, 8, 10, 100] };
  var VOICE = { b: { フ: 'ブ', ホ: 'ボ', ヒ: 'ビ', ハ: 'バ' }, p: { フ: 'プ', ホ: 'ポ', ヒ: 'ピ', ハ: 'パ' } };
  function swap(kana, to) { return (VOICE[to][kana[0]] || kana[0]) + kana.slice(1); }
  function unit(parts, u) {
    var w = parts[parts.length - 1], l = w.last, kana = u.kana, teen = /^ジュー./.test(w.kana) && l > 0 && l < 10 ? 2 : 0, on;
    if (u.odd[l]) { w.kana = w.kana.replace(/(ヨン|ナナ|キュー)$/, u.odd[l]); on = len(w.kana) - (l === 7 ? 0 : 0); if (l === 4 || l === 9) on = len(w.kana); }
    else if (u.turn && SOFT[u.turn].indexOf(l) >= 0) { w.kana = w.kana.replace(/(.)[チクー]$/, '$1ッ').replace(/ジュッ$/, 'ジュッ'); on = len(w.kana) - 1; if (/[pbh]/.test(u.turn)) kana = swap(kana, 'p'); }
    else {
      if (u.turn === 'p' && (l === 3 || l === 4 || l === 1000 || l === 10000)) kana = swap(kana, 'p');
      if (u.turn === 'h' && (l === 3 || l === 4 || l === 1000)) kana = swap(kana, 'p');
      if (u.turn === 'b' && (l === 3 || l === 1000 || l === 10000)) kana = swap(kana, 'b');
      on = l > 0 && l < 10 ? teen + ONE[l][1] : l === 10 || l === 1000 || l === 10000 ? len(w.kana) - 1 : l === 100 ? len(w.kana) : w.acc;
    }
    var m = len(w.kana);
    w.acc = u.acc === 'a' ? on : u.acc === 0 ? 0 : m + u.acc;
    w.kana += kana; w.unit = len(kana);
  }
  /** 数字と、後ろの数え方を読む。[アクセント句の並び, 数え方の文字数] */
  function number(x, rest) {
    var m = /^(-?)(\d[\d,]*)(?:\.(\d+))?$/.exec(x), whole = m[2].replace(/,/g, ''), dec = m[3], parts, used = 0, v = Number(whole), c;
    if (!dec && whole.length > 1 && whole[0] === '0' || whole.length > 16) return [digits(whole), 0];
    if (dec === undefined && !m[1]) {
      if ((c = /^日(?!本|曜|程)/.exec(rest)) && v >= 1 && v <= 99) {
        var d = v === 1 ? [/^日(?:間|目|後|前)/.test(rest) ? 'イチニチ' : 'ツイタチ', 4] : v <= 10 ? DAYS[v] : v === 20 ? ['ハツカ', 0] : v % 10 === 4 ? [v === 14 ? 'ジューヨッカ' : 'ヨッカ', v === 14 ? 1 : 0] : null;
        if (d) parts = (v > 20 && v % 10 === 4 ? count(String(v - 4)) : []).concat([{ kana: d[0], acc: d[1], unit: 1 }]);
        else { parts = count(whole); unit(parts, { kana: 'ニチ', acc: 1, turn: '', odd: { 9: 'ク' } }); if (v % 10 && v % 10 !== 3 && v % 10 !== 5) parts[parts.length - 1].acc++; }
        used = 1;
      } else if (/^月(?!曜|間)/.test(rest) && v >= 1 && v <= 12) { parts = [{ kana: MONTHS[v][0], acc: MONTHS[v][1], unit: 2 }]; used = 1; }
      else if (/^つ/.test(rest) && v >= 1 && v <= 9) { parts = [{ kana: THINGS[v][0], acc: THINGS[v][1], unit: 1 }]; used = 1; }
      else if (/^人(?!前|間|工|類|物|数|気)/.test(rest) && (v === 1 || v === 2)) { parts = [{ kana: ['ヒトリ', 'フタリ'][v - 1], acc: v === 1 ? 2 : 3, unit: 1 }]; used = 1; }
      else if (/^[歳才]/.test(rest) && v === 20) { parts = [{ kana: 'ハタチ', acc: 1, unit: 1 }]; used = 1; }
    }
    if (!parts) {
      if (dec) {
        var w = count(whole), e = w[w.length - 1], l = v === 0 ? 'レーテン' : e.last === 1 ? 'イッテン' : e.last === 2 ? 'ニーテン' : e.last === 5 ? 'ゴーテン' : e.last === 8 ? 'ハッテン' : e.last === 10 ? 'ジュッテン' : '';
        e.kana = l ? (v === 0 ? l : e.kana.replace(/(イチ|ニ|ゴ|ハチ|ジュー)$/, l)) : e.kana + 'テン';
        if (/ッテン$/.test(e.kana)) e.acc = len(e.kana) - 1;
        var k = Number(dec[dec.length - 1]), before = dec.slice(0, -1).replace(/\d/g, function (c) { return ['ゼロ', 'イチ', 'ニー', 'サン', 'ヨン', 'ゴー', 'ロク', 'ナナ', 'ハチ', 'キュー'][c]; });
        parts = w.concat([{ kana: before + ONE[k][0], acc: len(before) + (k === 7 && !before ? 1 : ONE[k][1]), last: k }]);
      } else parts = count(whole);
      for (var i = 0; i < UNITS.length; i++) if ((c = UNITS[i].re.exec(rest))) { if (/^(?:[A-Za-z])/.test(c[0]) && /^[A-Za-z]/.test(rest.slice(c[0].length))) continue; unit(parts, UNITS[i]); used = c[0].length; break; }
    }
    if (m[1]) parts.unshift({ kana: 'マイナス', acc: 0 });
    var z = parts[parts.length - 1];
    if (used && z.unit) for (i = 0; i < TAILS.length; i++) if ((c = TAILS[i][0].exec(rest.slice(used)))) {
      var t = TAILS[i], n = len(z.kana);
      z.acc = t[2] > 0 ? n + t[2] : t[2] < 0 ? n - z.unit + 1 : 0;
      z.kana += t[1]; used += c[0].length; break;
    }
    return [parts, used];
  }
  function digits(x) {
    var NAME = ['ゼロ', 'イチ', 'ニー', 'サン', 'ヨン', 'ゴー', 'ロク', 'ナナ', 'ハチ', 'キュー'], r = [];
    for (var i = 0; i < x.length; i += 2) r.push({ kana: NAME[x[i]] + (x[i + 1] ? NAME[x[i + 1]] : ''), acc: x[i + 1] ? 3 : 1 });
    return r;
  }
  var KAN = { 〇: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }, UP = { 十: 10, 百: 100, 千: 1000 };
  /** 「二十三」を 23 に。数だけでできていて、位の字（十・百・千・万）があるときだけ */
  function kanji(x) {
    return x.replace(/[一二三四五六七八九十百千万億]{2,}/g, function (s, at) {
      if (!/[十百千]/.test(s) || /^[万億千百]/.test(s) || /[一二三四五六七八九]{2}/.test(s) || /^十分/.test(x.slice(at))) return s;
      var all = 0, part = 0, n = 0;
      for (var i = 0; i < s.length; i++) {
        var c = s[i];
        if (KAN[c] !== undefined) n = KAN[c];
        else if (UP[c]) { part += (n || 1) * UP[c]; n = 0; }
        else { all += (part + n) * (c === '万' ? 1e4 : 1e8); part = n = 0; }
      }
      return String(all + part + n);
    });
  }

  // ───────── 英字 ─────────
  var LETTER = { A: 'エー', B: 'ビー', C: 'シー', D: 'ディー', E: 'イー', F: 'エフ', G: 'ジー', H: 'エイチ', I: 'アイ', J: 'ジェー', K: 'ケー', L: 'エル', M: 'エム', N: 'エヌ', O: 'オー', P: 'ピー', Q: 'キュー', R: 'アール', S: 'エス', T: 'ティー', U: 'ユー', V: 'ブイ', W: 'ダブリュー', X: 'エックス', Y: 'ワイ', Z: 'ゼット' };
  var OWN = { ada: ['エイダ', 1], 'a.d.a': ['エイダ', 1], claude: ['クロード', 2], anthropic: ['アンソロピック', 5], 'wi-fi': ['ワイファイ', 0], wifi: ['ワイファイ', 0], ok: ['オーケー', 1], app: ['アプリ', 1], web: ['ウェブ', 1], email: ['イーメール', 3], mail: ['メール', 0],
    android: ['アンドロイド', 5], iphone: ['アイフォーン', 3], ipad: ['アイパッド', 3], windows: ['ウィンドーズ', 2], google: ['グーグル', 1], youtube: ['ユーチューブ', 3], github: ['ギットハブ', 4], python: ['パイソン', 1], java: ['ジャバ', 1], javascript: ['ジャバスクリプト', 7], line: ['ライン', 1],
    bluetooth: ['ブルートゥース', 5], online: ['オンライン', 3], amazon: ['アマゾン', 1], twitter: ['ツイッター', 0], excel: ['エクセル', 0], word: ['ワード', 1], zoom: ['ズーム', 1], chatgpt: ['チャットジーピーティー', 9], openai: ['オープンエーアイ', 7], new: ['ニュー', 1], and: ['アンド', 1], the: ['ザ', 0], no: ['ナンバー', 1], vs: ['バーサス', 1] };
  var ROMAN = (function () {
    var r = {}, rows = { '': 'アイウエオ', k: 'カキクケコ', s: 'サシスセソ', t: 'タチツテト', n: 'ナニヌネノ', h: 'ハヒフヘホ', m: 'マミムメモ', r: 'ラリルレロ', g: 'ガギグゲゴ', z: 'ザジズゼゾ', d: 'ダヂヅデド', b: 'バビブベボ', p: 'パピプペポ' };
    Object.keys(rows).forEach(function (c) { 'aiueo'.split('').forEach(function (v, i) { r[c + v] = rows[c][i]; }); });
    [['ky', 'キ'], ['sy', 'シ'], ['sh', 'シ'], ['ty', 'チ'], ['ch', 'チ'], ['ny', 'ニ'], ['hy', 'ヒ'], ['my', 'ミ'], ['ry', 'リ'], ['gy', 'ギ'], ['j', 'ジ'], ['by', 'ビ'], ['py', 'ピ']].forEach(function (p) { r[p[0] + 'a'] = p[1] + 'ャ'; r[p[0] + 'u'] = p[1] + 'ュ'; r[p[0] + 'o'] = p[1] + 'ョ'; });
    Object.assign(r, { ya: 'ヤ', yu: 'ユ', yo: 'ヨ', wa: 'ワ', wo: 'ヲ', shi: 'シ', chi: 'チ', tsu: 'ツ', fu: 'フ', ji: 'ジ', n: 'ン' });
    return r;
  })();
  function roman(x) {
    var r = '';
    x = x.toLowerCase();
    while (x) {
      if (/^([kstpgdbcz])\1/.test(x)) { r += 'ッ'; x = x.slice(1); continue; }
      for (var n = 3; n; n--) if (ROMAN[x.slice(0, n)] && (x.slice(0, n) !== 'n' || !/^n[aiueoy]/.test(x))) break;
      if (!n) return '';
      r += ROMAN[x.slice(0, n)]; x = x.slice(n);
    }
    return r;
  }
  function letters(x) {
    var up = x.toUpperCase().replace(/[^A-Z0-9]/g, ''), kana = '', end = 1;
    for (var i = 0; i < up.length; i++) { var k = LETTER[up[i]] || ONE[up[i]][0]; end = len(kana) + 1; kana += k; }
    return { kana: kana, acc: end };
  }

  // ───────── 先に読みを決めるもの ─────────
  var HOLD = 0xE000;
  /** 数字と英字を、読みの決まった 1 文字（E000 から）に置きかえる */
  function prepare(d, x) {
    var held = [], hold = function (parts, kind) { held.push({ parts: parts, kind: kind }); return String.fromCharCode(HOLD + held.length - 1); };
    x = x.normalize('NFKC').replace(/[\r\n]+/g, '。').replace(/(\d)\s*[〜~]\s*(?=\d)/g, '$1から').replace(/[〜~]/g, 'ー').replace(/(\d{1,2}):([0-5]\d)(?!\d)/g, function (_, h, m) { return Number(h) + '時' + (Number(m) ? Number(m) + '分' : ''); })
      .replace(/(\d{4})\/(\d{1,2})\/(\d{1,2})/g, '$1年$2月$3日').replace(/[¥]([\d,]+)/g, '$1円').replace(/\$([\d,.]+\d)/g, '$1ドル').replace(/&/g, 'アンド').replace(/\+/g, 'プラス').replace(/=/g, 'イコール').replace(/\bNo\.(?=\d)/g, 'ナンバー');
    x = kanji(x).replace(/([一二])人(?![称前当者暮旅息芝娘相三っ])/g, function (_, c) { return hold([{ kana: c === '一' ? 'ヒトリ' : 'フタリ', acc: c === '一' ? 2 : 3, unit: 1 }], 'num'); });
    var out = '', m;
    while (x) {
      if ((m = /^-?\d[\d,]*(?:\.\d+)?/.exec(x))) {
        var s = m[0].replace(/,+$/, ''), before = /[A-Za-z\d\uE000-\uF8FF]$/.test(out);
        if (s[0] === '-' && before) { out += '、'; s = s.slice(1); x = x.slice(1); }
        if (/^\d+(?:\.\d+){2,}/.test(x)) { s = /^\d+(?:\.\d+)+/.exec(x)[0]; out += hold([].concat.apply([], s.split('.').map(function (p, i) { var c = count(p); if (i) c[0] = { kana: 'テン' + c[0].kana, acc: 2 + c[0].acc, last: c[0].last }; return c; })), 'num'); x = x.slice(s.length); continue; }
        var n = number(s, x.slice(s.length)); out += hold(n[0], 'num'); x = x.slice(s.length + n[1]);
      } else if ((m = /^[A-Za-z](?:[A-Za-z']|[.\-](?=[A-Za-z]))*/.exec(x))) {
        var w = m[0], low = w.toLowerCase(), k;
        if (!OWN[low] && /[.\-]/.test(w)) { w = /^[A-Za-z']+/.exec(w)[0]; low = w.toLowerCase(); }
        if (OWN[low]) k = { kana: OWN[low][0], acc: OWN[low][1] };
        else if (w.length > 1 && /^[A-Z]+$/.test(w) && w.length <= 5) k = letters(w);
        else if ((k = lookup(d, low))) { /* 辞書の読み */ }
        else if (w.length > 2 && roman(w)) { var r = roman(w); k = { kana: r, acc: loan(beats(r)) }; }
        else k = letters(w);
        out += hold([k], 'name'); x = x.slice(w.length); if (x[0] === '.' && /\.[A-Za-z]/.test(w)) x = x.slice(1);
      } else { out += x[0]; x = x.slice(1); }
    }
    return { text: out.replace(/[!-/:-@[-`{-~]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0xFEE0); }), held: held };
  }
  /** 英単語を辞書で引く。辞書では全角 */
  function lookup(d, low) {
    var full = function (s) { return s.replace(/[a-z]/gi, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0xFEE0); }); }, got = null;
    [low, low[0].toUpperCase() + low.slice(1), low.toUpperCase()].forEach(function (s) { find(d, full(s), 0, function (n, w) { if (!got && n === s.length) { var k = spell(d, d.first[w]); if (/^[ァ-ヺー]+$/.test(k)) got = { kana: k, acc: d.acc[d.first[w]] }; } }); });
    return got;
  }

  // ───────── 区切る ─────────
  function sort(c) {
    if (/[\u30A1-\u30FA\u30FC]/.test(c)) return 'KATAKANA';
    if (/[\u3041-\u3096\u309D\u309E]/.test(c)) return 'HIRAGANA';
    if (/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF々〆]/.test(c)) return 'KANJI';
    return 'SYMBOL';
  }
  /** いちばんもっともらしい区切り方。[{ s, kana, acc, rule, k }] */
  function split(d, x, held) {
    var n = x.length, at = [], i, NUM = kindOf(d, ['名詞', '接尾', '助数詞']), NAME = kindOf(d, ['名詞', '固有名詞', '一般']);
    for (i = 0; i <= n; i++) at.push([]);
    at[0].push({ kind: 0, sum: 0, prev: null });
    function add(from, size, kind, cost, more) {
      var best = null, sum = 1e9, row = kind * d.side;
      for (var j = 0; j < at[from].length; j++) { var p = at[from][j], c = p.sum + d.join[row + p.kind] - d.low; if (c < sum) { sum = c; best = p; } }
      if (!best) return;
      var node = more; node.kind = kind; node.sum = sum + cost; node.prev = best; node.from = from; node.size = size; at[from + size].push(node);
    }
    for (i = 0; i < n; i++) {
      if (!at[i].length) continue;
      var c = x[i], h = c.charCodeAt(0) - HOLD, known = false;
      if (h >= 0 && h < held.length) { add(i, 1, held[h].kind === 'num' ? NUM : NAME, 0, { held: held[h] }); continue; }
      find(d, x, i, function (size, w) { known = true; for (var t = d.first[w]; t < d.first[w + 1]; t++) add(i, size, d.hi[t] << 8 | d.lo[t], d.cost[t] + 60, { item: t }); });
      var type = sort(c), u = d.unknown[type] || d.unknown.DEFAULT;
      if (!known || type === 'KATAKANA') {
        var run = 1;
        if (type !== 'KANJI' && type !== 'SYMBOL') while (i + run < n && sort(x[i + run]) === type && run < 40) run++;
        if (type === 'HIRAGANA') for (var q = 1; q <= Math.min(2, run); q++) add(i, q, u[0], u[1] + 20, {});
        else add(i, run, u[0], u[1], {});
      }
    }
    add(n, 0, 0, 0, { end: true });
    var r = [], e = at[n][at[n].length - 1];
    for (e = e.prev; e && e.prev; e = e.prev) {
      var s = x.substr(e.from, e.size), k = d.kinds[e.kind];
      if (e.held) r.unshift({ s: s, parts: e.held.parts, k: k, rule: 'C0' });
      else if (e.item !== undefined) r.unshift({ s: s, kana: spell(d, e.item), acc: d.acc[e.item], rule: d.rules[d.rule[e.item]], k: k });
      else { var y = kata(s).replace(/[^ァ-ヺー]/g, ''); r.unshift({ s: s, kana: y, acc: y ? loan(beats(y)) : 0, rule: 'C1', k: k, odd: true }); }
    }
    return r;
  }
  function kindOf(d, want) { for (var i = 0; i < d.kinds.length; i++) if (want.every(function (w, j) { return d.kinds[i][j] === w; })) return i; return 0; }

  // ───────── アクセント句 ─────────
  function is(t, a, b) { return t.k[0] === a && (b === undefined || t.k[1] === b); }
  var JOINT = /^(?:助詞|助動詞)$/, KANJI = /^[一-龥々]+$/;
  /** b は、前の a と同じアクセント句か。a までの句が w */
  function sticks(a, b, w) {
    var A = a.k, B = b.k, joint = JOINT.test(A[0]);
    if (b.parts) return is(a, '接頭詞');
    if (a.s === 'と' && b.s === 'し' && B[0] === '動詞') return true;      // 「〜として」
    if (/^くださ/.test(b.s) && A[0] === '名詞') return true;              // 「お待ちください」「ご確認ください」
    if (JOINT.test(B[0])) return true;
    if (B[1] === '接尾') return true;
    if (is(a, '接頭詞')) return true;
    if (B[0] === '動詞' && B[1] === '非自立') {
      if (!(A[0] === '動詞' || A[0] === '助動詞' || a.s === 'て' || a.s === 'で')) return false;
      return !(w.acc && b.beats.length >= 4);                           // 「まって・ください」
    }
    if (B[0] === '形容詞' && B[1] === '非自立') return A[0] === '動詞' || A[0] === '形容詞';
    if (B[0] === '名詞' && B[1] === '非自立') return A[0] !== '名詞' && !(joint && a.s === 'の') && b.rule !== '*' ;
    if (joint || A[0] === '記号') return false;
    if (/^(?:副詞|接続詞|連体詞|感動詞|フィラー)$/.test(A[0]) || /^(?:副詞|接続詞|連体詞|感動詞|フィラー|接頭詞)$/.test(B[0])) return false;
    if (A[1] === '副詞可能' || B[1] === '副詞可能') return false;
    if (A[0] === '名詞' && B[0] === '名詞') {
      if (a.unit || A[1] === '形容動詞語幹' && !(KANJI.test(a.s) && KANJI.test(b.s)) || A[1] === '接尾' && (A[2] === '地域' || !/C[1-4]/.test(b.rule)) || A[3] === '姓' || B[3] === '名' || A[1] === '代名詞' || B[1] === '代名詞') return false;
      return !(w.beats.length >= 8 && b.beats.length >= 3);             // 長い名前は途中で分ける
    }
    if (is(a, '名詞') && is(b, '動詞')) return A[1] === 'サ変接続' && /^(?:する|し|さ|せ|すれ|しろ|せよ|できる|でき|できれ|致し|いたし|いたす)$/.test(b.s);
    return false;
  }
  function chain(w, a, b) {
    var m = w.beats.length, rule = b.rule, add = 0, c;
    if (is(a, '接頭詞') && w.items === 1) rule = /^P/.test(a.rule) ? a.rule : 'P1';
    else if (rule.indexOf('%') > 0) {
      c = rule.split('/').filter(function (r) { return a.k[0].indexOf(r.split('%')[0]) >= 0; })[0];
      c = c ? /%?(F\d)(?:@(-?\d))?/.exec(c) : null; rule = c ? c[1] : '*'; add = c && c[2] ? Number(c[2]) : 0;
    }
    if (w.fix && JOINT.test(b.k[0]) && w.acc) { /* 「読んでいます」は「読んで」の所で下がったまま */ }
    else if (is(b, '動詞', '非自立') && /^[てで]$/.test(a.s)) { if (w.acc) w.fix = true; else w.acc = b.acc ? m + b.acc : 0; }
    else if (/^くださ/.test(b.s)) { if (!w.acc) w.acc = m + 3; }
    else if (is(a, '名詞', 'サ変接続') && is(b, '動詞')) { if (!w.acc) { if (/^(?:でき)/.test(b.s)) w.acc = m + b.acc; } }
    else if (b.s === 'な' && b.k[0] === '助動詞') { /* 「必要な」は、ことばのアクセントのまま */ }
    else if (!w.acc && b.k[0] === '助動詞' && /^(?:なけれ|なかっ)$/.test(b.s)) w.acc = m + 1;
    else if (!w.acc && a.k[0] === '形容詞' && /^でし?[すたょ]?/.test(b.s) && b.k[0] === '助動詞') w.acc = m - 1;
    else if (!w.acc && b.k[4] === '特殊・タ') { /* 下がらない動詞は「た」が付いても下がらない */ }
    else if (is(b, '名詞', '非自立') && b.beats.length > 1) { if (!w.acc) w.acc = b.acc ? m + b.acc : 0; }
    else if (rule === 'F2') { if (!w.acc) w.acc = m + add; }
    else if (rule === 'F3') { if (w.acc) w.acc = m + add; }
    else if (rule === 'F4') w.acc = m + add;
    else if (rule === 'F5' || rule === 'C4') w.acc = 0;
    else if (rule === 'C1' || rule === 'P1') w.acc = b.acc ? m + b.acc : 0;
    else if (rule === 'C2') w.acc = m + 1;
    else if (rule === 'C3') w.acc = m;
    else if (rule === 'P2') w.acc = m + (b.acc || 1);
    else if (rule === '*' && !w.acc && b.acc && !/^(?:助詞)$/.test(b.k[0])) w.acc = m + b.acc;
    w.beats = w.beats.concat(b.beats); w.items++; w.tail = b;
  }
  function phrases(tokens) {
    var r = [], w = null, last = null;
    tokens.forEach(function (t) {
      var stop = pause(t);
      if (stop) { if (stop > 1) r.push({ pause: stop, s: t.s }); w = last = null; return; }
      if (t.parts) {
        t.beats = [];
        t.parts.forEach(function (p, i) { var q = { s: t.s, kana: p.kana, acc: p.acc, beats: beats(p.kana), rule: 'C0', k: t.k, parts: i ? null : t.parts, unit: p.unit }; if (!i && w && last && sticks(last, q, w)) { w.beats = w.beats.concat(q.beats); w.acc = w.beats.length - q.beats.length + q.acc; w.tail = q; } else { w = { beats: q.beats, acc: q.acc, items: 1, tail: q }; r.push(w); } last = q; });
        return;
      }
      if (t.s === 'う' && t.k[0] === '助動詞') t.kana = 'ー';
      t.kana = t.kana.replace(/[^ァ-ヺー’]/g, '');
      t.mute = t.kana.indexOf('’') >= 0; t.beats = beats(t.kana.replace(/’/g, ''));
      if (!t.beats.length) return;
      if (w && last && sticks(last, t, w)) chain(w, last, t); else { w = { beats: t.beats.slice(), acc: t.acc, items: 1, tail: t }; r.push(w); }
      last = t;
    });
    return r;
  }
  /** 0 読む、1 句を分けるだけ、2 短く休む、3 文の終わり、4 たずねる文の終わり */
  function pause(t) {
    if (t.k[0] !== '記号' && !/^[^ぁ-ヺー一-龥々\uE000-\uF8FF]+$/.test(t.s)) return 0;
    if (/[？?]/.test(t.s)) return 4;
    if (/[。．！!]/.test(t.s)) return 3;
    if (/[、，,：:；;…‥―—（）()\/／]/.test(t.s)) return 2;
    if (t.k[0] === '記号' && /[ァ-ヺー]/.test(t.kana || '') && /[ぁ-ヺ一-龥α-ωΑ-Ω]/.test(t.s)) return 0;
    return 1;
  }

  // ───────── 拍を音に ─────────
  var ROWS = { ア: '', カ: 'k', ガ: 'g', サ: 's', ザ: 'z', タ: 't', ダ: 'd', ナ: 'n', ハ: 'h', バ: 'b', パ: 'p', マ: 'm', ラ: 'r' };
  var SOUND = (function () {
    var r = { ン: ['N'], ッ: ['cl'], ヤ: ['y', 'a'], ユ: ['y', 'u'], ヨ: ['y', 'o'], ワ: ['w', 'a'], ヮ: ['w', 'a'], ヰ: ['i'], ヱ: ['e'], ヲ: ['o'], ヴ: ['b', 'u'] };
    ['アイウエオ', 'カキクケコ', 'ガギグゲゴ', 'サシスセソ', 'ザジズゼゾ', 'タチツテト', 'ダヂヅデド', 'ナニヌネノ', 'ハヒフヘホ', 'バビブベボ', 'パピプペポ', 'マミムメモ', 'ラリルレロ'].forEach(function (row) {
      for (var i = 0; i < 5; i++) r[row[i]] = ROWS[row[0]] ? [ROWS[row[0]], 'aiueo'[i]] : ['aiueo'[i]];
    });
    'ァィゥェォ'.split('').forEach(function (c, i) { r[c] = ['aiueo'[i]]; });
    Object.assign(r, { シ: ['sh', 'i'], ジ: ['j', 'i'], チ: ['ch', 'i'], ヂ: ['j', 'i'], ツ: ['ts', 'u'], ヅ: ['z', 'u'], フ: ['f', 'u'], ャ: ['y', 'a'], ュ: ['y', 'u'], ョ: ['y', 'o'] });
    [['キ', 'ky'], ['ギ', 'gy'], ['シ', 'sh'], ['ジ', 'j'], ['チ', 'ch'], ['ヂ', 'j'], ['ニ', 'ny'], ['ヒ', 'hy'], ['ビ', 'by'], ['ピ', 'py'], ['ミ', 'my'], ['リ', 'ry']].forEach(function (p) { r[p[0] + 'ャ'] = [p[1], 'a']; r[p[0] + 'ュ'] = [p[1], 'u']; r[p[0] + 'ョ'] = [p[1], 'o']; r[p[0] + 'ェ'] = [p[1], 'e']; });
    Object.assign(r, { ティ: ['t', 'i'], ディ: ['d', 'i'], トゥ: ['t', 'u'], ドゥ: ['d', 'u'], テュ: ['ty', 'u'], デュ: ['dy', 'u'], ファ: ['f', 'a'], フィ: ['f', 'i'], フェ: ['f', 'e'], フォ: ['f', 'o'], フュ: ['hy', 'u'], ウィ: ['w', 'i'], ウェ: ['w', 'e'], ウォ: ['w', 'o'], イェ: ['y', 'e'],
      ヴァ: ['b', 'a'], ヴィ: ['b', 'i'], ヴェ: ['b', 'e'], ヴォ: ['b', 'o'], ヴュ: ['by', 'u'], ツァ: ['ts', 'a'], ツィ: ['ts', 'i'], ツェ: ['ts', 'e'], ツォ: ['ts', 'o'], クヮ: ['k', 'a'], グヮ: ['g', 'a'], スィ: ['s', 'i'], ズィ: ['z', 'i'] });
    return r;
  })();
  var HARD = /^(?:k|ky|s|sh|t|ty|ch|ts|h|hy|f|p|py)$/;
  function sounds(w, prev) {
    return w.beats.map(function (b) {
      var p = b === 'ー' ? [/^[aiueo]$/.test(prev) ? prev : 'a'] : (SOUND[b] || SOUND[b[0]] || ['a']).slice();
      prev = p[p.length - 1];
      return p;
    });
  }
  /** 声にならない母音は大文字にする。続けては付けない */
  function whisper(group, end) {
    var all = [];
    group.forEach(function (w) { w.sounds.forEach(function (p, i) { all.push({ p: p, w: w, i: i }); }); });
    for (var i = 0, was = false; i < all.length; i++) {
      var p = all[i].p, n = all[i + 1], v = p[p.length - 1], now = false;
      if (p.length === 2 && HARD.test(p[0]) && (v === 'i' || v === 'u')) {
        if (n) now = !was && n.p.length === 2 && HARD.test(n.p[0]) && !(/^(?:s|sh|h|f|hy)$/.test(p[0]) && /^(?:h|f|hy|s|sh)$/.test(n.p[0])) && !(all[i].w.acc === all[i].i + 1 && all[i].w !== n.w);
        else now = end !== 4 && all[i].w.tail.mute;
      }
      if (now) p[1] = v.toUpperCase();
      was = now;
    }
  }

  // ───────── 文 ─────────
  var GOOD = /^[はがでてをにもとらばど]$/;
  /** 長い文は、息の続く長さで分ける */
  function breathe(group) {
    var n = group.reduce(function (s, w) { return s + w.beats.length; }, 0);
    if (n <= 30 || group.length < 3) return [group];
    var best = -1, top = -1e9, sum = 0;
    for (var i = 0; i < group.length - 1; i++) {
      sum += group[i].beats.length;
      var s = group[i].tail.s, score = -Math.abs(sum - n / 2) + (s === 'は' ? 9 : group[i].tail.k[0] === '助詞' && group[i].tail.k[1] === '接続助詞' ? 10 : GOOD.test(s[s.length - 1]) ? 5 : s === 'の' ? -12 : 0);
      if (sum >= 7 && n - sum >= 7 && score > top) { top = score; best = i; }
    }
    return best < 0 ? [group] : breathe(group.slice(0, best + 1)).concat(breathe(group.slice(best + 1)));
  }
  /** 文を読む。[{ phrases: [{ beats, sounds, acc }], end }] end は 1 息つぎ、2 読点、3 文の終わり、4 たずねる */
  function read(d, text) {
    var pre = prepare(d, text), r = [], group = [];
    function close(end) {
      if (!group.length) { if (r.length && end > r[r.length - 1].end) r[r.length - 1].end = end; return; }
      breathe(group).forEach(function (g, i, all) { r.push({ phrases: g, end: i < all.length - 1 ? 1 : end }); });
      group = [];
    }
    phrases(split(d, pre.text, pre.held)).forEach(function (w) { if (w.pause) close(w.pause); else group.push(w); });
    close(3);
    r.forEach(function (g) {
      var t = g.phrases[g.phrases.length - 1].tail;
      if (g.end === 3 && t.s === 'か' && t.k[0] === '助詞') g.end = 4;
      var prev = '';
      g.phrases.forEach(function (w) {
        while (w.acc > 1 && /^[ーンッ]$/.test(w.beats[w.acc - 1])) w.acc--;
        if (w.acc > w.beats.length) w.acc = w.beats.length;
        w.sounds = sounds(w, prev); prev = w.sounds[w.sounds.length - 1].slice(-1)[0];
      });
      whisper(g.phrases, g.end);
    });
    return r;
  }
  /** 確かめる用。「カクニン シマ’シタ」のように、下がる所に ’ を付けて書く */
  function show(groups) { return groups.map(function (g) { return g.phrases.map(function (w) { return w.beats.slice(0, w.acc).join('') + (w.acc ? '’' : '') + w.beats.slice(w.acc).join(''); }).join(' ') + ['', '｜', '、', '。', '？'][g.end]; }).join(''); }

  return { open: open, read: read, show: show, split: function (d, x) { var p = prepare(d, x); return split(d, p.text, p.held); } };
})();
if (typeof module !== 'undefined') module.exports = Yomi;
