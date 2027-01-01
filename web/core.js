/* 記録の形と決まり。画面・PC のサーバー・テストで同じものを使う。画面や通信には触らない */
var Core = (function () {
  'use strict';
  var MAX_TEXT = 8000, MAX_MEMO = 3000, MAX_NAME = 24, MAX_TASKS = 200, MAX_GONE = 500, MAX_GOALS = 200;
  var DAY = 86400000;

  function newId(t) { return (t || Date.now()).toString(36) + Math.random().toString(36).slice(2, 8); }
  function empty() { return { v: 1, msgs: [], memo: { x: '', t: 0, upto: 0 }, name: { x: 'オペレーター', t: 0 }, tasks: [], goals: [], gone: [], wiped: 0 }; }

  // ───────── 受け取ったものを、決まった形にそろえる ─────────
  var time = function (v) { v = Number(v); return v > 0 && v < 1e14 ? Math.floor(v) : 0; };
  var text = function (v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; };
  var goodId = function (v) { return typeof v === 'string' && /^[\w-]{1,40}$/.test(v); };
  function cleanMsg(m) {
    if (!m || typeof m !== 'object' || !goodId(m.id) || (m.r !== 'u' && m.r !== 'a') || !time(m.t) || !text(m.x, 1)) return null;
    var o = { id: m.id, r: m.r, x: text(m.x, MAX_TEXT), t: time(m.t) };
    if (m.c) o.c = 1;                                                // 定期通信で届いたもの
    if (m.h > 0 && m.h < o.x.length) o.h = Math.floor(m.h);          // 声で伝えた所まで。続きは、さえぎられて聞かれていない
    if (m.w) o.w = 1;                                                // 警告
    var q = choices(m.q);
    if (q.length) o.q = q;                                           // 答えの候補。いちばん新しい発言のときだけ、ボタンになる
    return o;
  }
  /** 答えの候補は 2〜4 個。形が合わなければ、なし */
  function choices(v) {
    var q = (Array.isArray(v) ? v : []).map(function (x) { return text(x, 16).trim(); }).filter(function (x, i, all) { return x && all.indexOf(x) === i; });
    return q.length > 1 && q.length < 5 ? q : [];
  }
  function cleanTask(k) {
    if (!k || typeof k !== 'object' || !goodId(k.id) || !time(k.at) || !text(k.x, 1)) return null;
    var o = { id: k.id, at: time(k.at), x: text(k.x, 200), t: time(k.t) };
    if (k.off) o.off = 1;                                            // 取り消した、または知らせ終えた
    return o;
  }
  /** 時刻のない用件。d は終わった時刻、off は達成ではなく取り消し */
  function cleanGoal(k) {
    if (!k || typeof k !== 'object' || !goodId(k.id) || !time(k.t) || !text(k.x, 1)) return null;
    var o = { id: k.id, x: text(k.x, 200), t: time(k.t) };
    if (time(k.d)) { o.d = time(k.d); if (k.off) o.off = 1; }
    return o;
  }
  function cleanGone(k) { return k && goodId(k.id) && time(k.t) ? { id: k.id, t: time(k.t) } : null; }
  var list = function (v, fn) { return Array.isArray(v) ? v.map(fn).filter(Boolean) : []; };
  function cleanSmall(raw) {
    var d = raw && typeof raw === 'object' ? raw : {}, e = empty(), memo = d.memo || {}, name = d.name || {};
    return {
      memo: { x: text(memo.x, MAX_MEMO), t: time(memo.t), upto: time(memo.upto) },
      name: text(name.x, MAX_NAME).trim() ? { x: text(name.x, MAX_NAME).trim(), t: time(name.t) } : e.name,
      tasks: list(d.tasks, cleanTask).slice(-MAX_TASKS), goals: list(d.goals, cleanGoal).slice(-MAX_GOALS), gone: list(d.gone, cleanGone).slice(-MAX_GONE), wiped: time(d.wiped)
    };
  }
  function clean(raw) {
    var s = Object.assign(empty(), cleanSmall(raw));
    addMsgs(s, raw && raw.msgs);
    return s;
  }

  // ───────── 2 つの場所で進んだ記録を合わせる（どちらから合わせても同じ答えになる） ─────────
  /** まだ持っていない会話だけを足し、足したものを返す */
  function addMsgs(s, msgs) {
    var have = {}, added = [];
    s.msgs.concat(s.gone).forEach(function (m) { have[m.id] = 1; });     // 消した会話は、つながった先から戻ってきても入れない
    list(msgs, cleanMsg).forEach(function (m) { if (!have[m.id] && m.t > s.wiped) { have[m.id] = 1; added.push(m); } });
    if (added.length) s.msgs = s.msgs.concat(added).sort(function (a, b) { return a.t - b.t || (a.id < b.id ? -1 : 1); });
    return added;
  }
  var newer = function (a, b) { return b.t > a.t || (b.t === a.t && b.x > a.x) ? b : a; };
  /** 会話のほか（記憶、呼び名、予告、消去の印）。変わったら true */
  function mergeSmall(s, raw) {
    var d = cleanSmall(raw), before = JSON.stringify(small(s)), by = {};
    if (d.wiped > s.wiped) wipe(s, d.wiped);
    if (d.memo.t > s.wiped || !s.wiped) s.memo = newer(s.memo, d.memo);
    s.name = newer(s.name, d.name);
    s.tasks.concat(d.tasks).forEach(function (k) {
      var h = by[k.id];
      if (k.t <= s.wiped && s.wiped) return;
      if (!h) by[k.id] = k; else if (k.off && !h.off) by[k.id] = k;
    });
    s.tasks = Object.keys(by).map(function (id) { return by[id]; }).sort(function (a, b) { return a.at - b.at || (a.id < b.id ? -1 : 1); });
    s.goals = joinGoals(s.goals.concat(d.goals), s.wiped);
    drop(s, d.gone);
    return JSON.stringify(small(s)) !== before;
  }
  /** 終わった印は、先に付いたほうを残す */
  function joinGoals(all, wiped) {
    var by = {};
    all.forEach(function (k) {
      var h = by[k.id];
      if (wiped && k.t <= wiped) return;
      if (!h || (k.d && (!h.d || k.d < h.d || (k.d === h.d && k.off && !h.off)))) by[k.id] = k;
    });
    return Object.keys(by).map(function (id) { return by[id]; }).sort(function (a, b) { return a.t - b.t || (a.id < b.id ? -1 : 1); });
  }
  function small(s) { return { memo: s.memo, name: s.name, tasks: s.tasks, goals: s.goals, gone: s.gone, wiped: s.wiped }; }
  /** 1 つずつ消す。[{ id, t: 消した時刻 }] の印が残るので、つながった先でも消える */
  function drop(s, marks) {
    var by = {};
    s.gone.concat(marks).forEach(function (k) { if (k.t > s.wiped && (!by[k.id] || k.t < by[k.id].t)) by[k.id] = { id: k.id, t: k.t }; });
    s.gone = Object.keys(by).map(function (id) { return by[id]; }).sort(function (a, b) { return a.t - b.t || (a.id < b.id ? -1 : 1); }).slice(-MAX_GONE);
    if (marks.length) s.msgs = s.msgs.filter(function (m) { return !by[m.id]; });
  }
  /** その時刻までの会話と記憶と予告を消す。印が残るので、つながった先でも消える */
  function wipe(s, t) {
    s.wiped = Math.max(s.wiped, t);
    s.msgs = s.msgs.filter(function (m) { return m.t > s.wiped; });
    s.tasks = s.tasks.filter(function (k) { return k.t > s.wiped; });
    s.goals = s.goals.filter(function (k) { return k.t > s.wiped; });
    s.gone = s.gone.filter(function (k) { return k.t > s.wiped; });
    if (s.memo.t <= s.wiped) s.memo = { x: '', t: s.wiped, upto: 0 };
  }
  /** 古い予告と、終わった目標を片付ける。しばらくは、つながった先に「終わった」と伝えるために残す */
  function sweep(s, now) {
    s.tasks = s.tasks.filter(function (k) { return k.at > now - 3 * DAY; });
    s.goals = s.goals.filter(function (k) { return !k.d || k.d > now - 60 * DAY; });
  }

  // ───────── 学習の段階。話した日数と回数だけで決まるので、どの端末でも同じになる ─────────
  var STAGES = [['初期', 0, 0], ['適応', 3, 20], ['同調', 14, 120]];
  function bond(msgs) {
    var days = {}, talks = 0, stage = 0;
    msgs.forEach(function (m) { if (m.r === 'u') { var d = new Date(m.t); days[d.getFullYear() * 400 + d.getMonth() * 31 + d.getDate()] = 1; talks++; } });
    var n = Object.keys(days).length;
    STAGES.forEach(function (s, i) { if (n >= s[1] && talks >= s[2]) stage = i; });
    return { stage: stage, name: STAGES[stage][0], days: n, talks: talks };
  }

  // ───────── 前の A.D.A（Claude の画面の中で動く版）の記録を読む ─────────
  function fromOld(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.msgs) || (d.msgs[0] && d.msgs[0].id)) return null;
    var seen = {}, s = empty(), p = d.prefs || {};
    d.msgs.forEach(function (m) {
      if (!m || (m.r !== 'u' && m.r !== 'a') || !time(m.t)) return;
      var id = 'old-' + time(m.t).toString(36) + m.r;
      while (seen[id]) id += 'x';
      seen[id] = 1;
      addMsgs(s, [{ id: id, r: m.r, x: m.x, t: m.t, c: m.c }]);
    });
    if (typeof d.memo === 'string') s.memo = { x: d.memo.slice(0, MAX_MEMO), t: time(d.lastSeen) || 1, upto: time(d.memoUpto) };
    if (typeof p.callsign === 'string' && p.callsign.trim()) s.name = { x: p.callsign.trim().slice(0, MAX_NAME), t: time(d.lastSeen) || 1 };
    return s;
  }

  // ───────── 前に話したことを思い出す ─────────
  var grams = typeof WeakMap === 'function' ? new WeakMap() : null;
  /** 2 文字ずつの切れはし。ひらがなだけのもの（です、ます など）は手がかりにならないので使わない */
  function pieces(x) {
    var out = {}, words = String(x).toLowerCase().split(/[\s、。，．・！？!?「」『』（）()\[\]…〜~:：;；"'`|\/\\*#=+<>-]+/);
    words.forEach(function (w) {
      if (/^[a-z0-9_.]+$/.test(w)) { if (w.length > 1) out[w] = 1; return; }
      for (var i = 0; i + 1 < w.length; i++) { var g = w.substr(i, 2); if (!/^[\u3040-\u309f\u30fc]+$/.test(g)) out[g] = 1; }
    });
    return Object.keys(out);
  }
  function piecesOf(m) {
    if (!grams) return pieces(m.x);
    var g = grams.get(m);
    if (!g) grams.set(m, g = pieces(m.x));
    return g;
  }
  /** ask に近い会話を、古い順に limit 個まで。skip は、もう会話として渡している新しいほうの数 */
  function recall(msgs, ask, skip, limit) {
    var old = msgs.slice(0, Math.max(0, msgs.length - skip)), want = {}, count = {}, any = false;
    pieces(ask).forEach(function (g) { want[g] = 1; any = true; });
    if (!any || !old.length) return [];
    old.forEach(function (m) { piecesOf(m).forEach(function (g) { if (want[g]) count[g] = (count[g] || 0) + 1; }); });
    return old.map(function (m) {
      var g = piecesOf(m), score = 0, hit = 0;
      g.forEach(function (p) { if (want[p]) { hit++; score += Math.log(1 + old.length / count[p]); } });
      return { m: m, hit: hit, score: score / Math.sqrt(8 + g.length) };
    }).filter(function (r) { return r.hit >= 2 || (r.hit && Object.keys(want).length < 3); })
      .sort(function (a, b) { return b.score - a.score || b.m.t - a.m.t; }).slice(0, limit)
      .sort(function (a, b) { return a.m.t - b.m.t; }).map(function (r) { return r.m; });
  }
  /** 画面の検索。空白で区切った語を全部ふくむ会話を、新しい順に */
  function search(msgs, words, limit) {
    var w = String(words).toLowerCase().split(/\s+/).filter(Boolean), out = [];
    if (!w.length) return out;
    for (var i = msgs.length - 1; i >= 0 && out.length < limit; i--) {
      var x = msgs[i].x.toLowerCase();
      if (w.every(function (q) { return x.indexOf(q) >= 0; })) out.push(msgs[i]);
    }
    return out;
  }

  // ───────── 返事の中の合図（予告、目標、達成、取消、選択、警告、呼称） ─────────
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  function stamp(t) { var d = new Date(t); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); }
  function at(s) {
    var m = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})[ T](\d{1,2}):(\d{2})/.exec(s.trim());
    if (!m) return 0;
    var d = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
    return d.getMonth() === m[2] - 1 && d.getDate() === +m[3] && +m[4] < 24 && +m[5] < 60 ? d.getTime() : 0;
  }
  /** 合図を抜いた文と、頼まれたことに分ける。取消は、予告と目標のどちらの番号でもよい */
  function readReply(raw) {
    var adds = [], drops = [], goals = [], wins = [], ask = [], warn = false, name = '';
    var x = String(raw || '').replace(/\[\[\s*(予告|取消|呼称|目標|達成|選択|警告)\s*([^\]]*)\]\]/g, function (_all, what, rest) {
      if (what === '警告') { warn = true; return ''; }
      if (what === '選択') { ask = choices(rest.split(/[|｜]/)); return ''; }
      if (what === '目標') { var goal = rest.trim().slice(0, 200); if (goal) goals.push(goal); return ''; }
      if (what === '達成') { if (goodId(rest.trim())) wins.push(rest.trim()); return ''; }
      if (what === '取消') { if (goodId(rest.trim())) drops.push(rest.trim()); return ''; }
      if (what === '呼称') { name = rest.replace(/[\s\[|｜]+/g, ' ').trim().slice(0, MAX_NAME); return ''; }
      var i = rest.search(/[|｜]/), t = i > 0 ? at(rest.slice(0, i)) : 0, say = i > 0 ? rest.slice(i + 1).trim().slice(0, 200) : '';
      if (t && say) adds.push({ at: t, x: say });
      return '';
    });
    return { text: tidy(x), adds: adds, drops: drops, goals: goals, wins: wins, ask: ask, warn: warn, name: name };
  }
  function tidy(x) { return x.replace(/^\s*A\.?D\.?A\.?\s*[:：]\s*/i, '').replace(/\*\*/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }
  /** 書きかけの返事のうち、もう見せてよい所まで。閉じていない合図は見せない */
  function visible(raw) {
    var x = readReply(raw).text, i = x.indexOf('[[');
    if (i >= 0) x = x.slice(0, i);
    return x.replace(/\[$/, '').replace(/\s+$/, '');
  }

  /** 声だけで済む合図。言葉がそれだけのときに限る（文の中に出てきたものは、ふつうの発言） */
  function signal(x) {
    x = String(x).replace(/[\s、。，．！？!?・]/g, '');
    if (/^(以上|(交信|通信|会話)を?(終了|終わり|おわり|終わる)(です|する|します|して|してください)?|待機(して|してください|せよ)?)$/.test(x)) return 'end';
    if (/^((もう一度|もう一回|もういっかい)(言って|お願い|読んで|聞かせて)?(ください|します)?|復唱(して|してください|せよ)?|(繰り返|くりかえ)して(ください)?)$/.test(x)) return 'again';
    return '';
  }

  // ───────── 読み上げ ─────────
  function speakable(x) { return x.replace(/https?:\/\/\S+/g, '').replace(/[#*_`>|~\[\]]/g, '').replace(/A\.D\.A\.?/g, 'エイダ').replace(/\s*\n+\s*/g, '。').replace(/。{2,}/g, '。').replace(/([、！？!?])。/g, '$1').trim(); }
  /** from より後ろで、言い終えた文の終わり。なければ from。短すぎる切れはしは次の文とまとめる */
  function sentenceEnd(x, from, done) {
    if (done) return x.length;
    var best = from, re = /[。！？!?\n]/g, m;
    re.lastIndex = from;
    while ((m = re.exec(x))) if (m.index + 1 - from >= 6) best = m.index + 1;
    return best;
  }

  return {
    newId: newId, empty: empty, clean: clean, cleanMsg: cleanMsg, cleanSmall: cleanSmall, addMsgs: addMsgs, mergeSmall: mergeSmall, small: small, drop: drop, wipe: wipe, sweep: sweep, bond: bond, signal: signal,
    fromOld: fromOld, pieces: pieces, recall: recall, search: search, stamp: stamp, readReply: readReply, visible: visible, speakable: speakable, sentenceEnd: sentenceEnd,
    MAX_TEXT: MAX_TEXT, MAX_MEMO: MAX_MEMO, MAX_NAME: MAX_NAME
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
