/* A.D.A 専用の声の係。画面とは別の流れ（Web Worker）で動き、文を受け取って、できた所から波形を返す。
   受け取る: { turn, text, set } … 読む文　{ hush } … この番号より前の頼みは捨てる
   返す:     { turn, pcm, rate } … 波形の続き　{ turn, end } … 1 つの頼みの終わり　{ bad } … 使えない */
'use strict';
importScripts('yomi.js', 'koe.js');

var dic = null, voice = null, line = [], working = false, from = 0;
// 足ならし。同じ計算をくり返すと端末が速くなるので、起動したあとの空き時間に済ませておく。頼みが来たら、そちらが先
var warm = ['了解しました。', '今日の予定を、確認します。', '電力が低下しています。', '水分の補給を、推奨します。', 'ほかに必要なことはありますか？', '20時に知らせます。', '作戦を続行してください。', '問題は、見つかりませんでした。'];
function get(name) { return fetch(name).then(function (r) { if (!r.ok) throw new Error(name); return r; }); }
Promise.all([
  get('yomi.bin').then(function (r) { return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }).then(function (b) { dic = Yomi.open(b); }),
  get('tohoku-f01-neutral.htsvoice').then(function (r) { return r.arrayBuffer(); }).then(function (b) { voice = Koe.open(b); })
]).then(function () {
  postMessage({ ready: true });
  next();
}).catch(function (e) { postMessage({ bad: String(e && e.message || e) }); });

onmessage = function (e) {
  var m = e.data;
  if (m.hush !== undefined) { from = m.hush; line = line.filter(function (x) { return x.turn >= from; }); return; }
  (m.text.match(/[^。！？!?\n]+[。！？!?\n]*/g) || []).forEach(function (s) { line.push({ turn: m.turn, text: s, set: m.set }); });
  line.push({ turn: m.turn, end: true });
  next();
};
/** 1 文ずつ。文と文のあいだで、止める頼みを受け取れるようにする */
function next() {
  if (working || !voice || !dic || !(line.length || warm.length)) return;
  working = true;
  setTimeout(function () {
    var x = line.shift(), put = function (pcm) { if (x && pcm.length) postMessage({ turn: x.turn, pcm: pcm, rate: voice.rate }, [pcm.buffer]); };
    if (x && x.end) postMessage({ turn: x.turn, end: true });
    else try { Koe.speak(voice, Yomi.read(dic, x ? x.text : warm.shift()), x ? x.set : {}, put); } catch (err) { /* 読めない文は飛ばす */ }
    working = false;
    next();
  }, 0);
}
