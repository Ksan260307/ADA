/* 抑揚と音。yomi.js が決めたアクセント句の並びから、声の波形を作る。

   1. 音 1 つずつに、前後の音・アクセントの位置・文の中の位置を書いた札を付ける
   2. 声の素材（.htsvoice）の決定木をたどり、長さ・高さ・声色の目安を選ぶ
   3. 目安のあいだをなめらかにつなぎ、A.D.A らしい落ち着いた高さと抑揚の幅に整える
   4. 声帯の 1 回ごとの音（と息の音）に声色を掛け、重ねて波形にする

   画面の外（Web Worker）でも Node でも動く */
var Koe = (function () {
  'use strict';

  // ───────── 声の素材 ─────────
  function open(buffer) {
    var bytes = new Uint8Array(buffer), td = new TextDecoder(), mark = '[DATA]\n', head = td.decode(bytes.subarray(0, 8192)), at = head.indexOf(mark) + mark.length, get = {};
    head.slice(0, at).split('\n').forEach(function (l) { var i = l.indexOf(':'); if (i > 0) get[l.slice(0, i)] = l.slice(i + 1); });
    var spans = function (k) { return get[k].split(',').map(function (s) { var p = s.split('-'); return bytes.slice(at + Number(p[0]), at + Number(p[1]) + 1); }); };
    var v = { rate: Number(get.SAMPLING_FREQUENCY), step: Number(get.FRAME_PERIOD), states: Number(get.NUM_STATES), alpha: Number(/ALPHA=([\d.]+)/.exec(get['OPTION[MCP]'])[1]), ask: [], asked: {} };
    function stream(key, size, windows, msd) {
      var trees = forest(v, td.decode(spans(key === 'DUR' ? 'DURATION_TREE' : 'STREAM_TREE[' + key + ']')[0])), raw = spans(key === 'DUR' ? 'DURATION_PDF' : 'STREAM_PDF[' + key + ']')[0];
      var n = new Uint32Array(raw.buffer, 0, trees.length), width = size * windows * 2 + (msd ? 1 : 0), all = new Float32Array(raw.buffer, trees.length * 4), first = [], o = 0;
      for (var i = 0; i < n.length; i++) { first.push(o); o += n[i] * width; }
      return { size: size, windows: windows, trees: trees, width: width, first: first, all: all, count: n };
    }
    v.dur = stream('DUR', v.states, 1, false);
    v.mcp = stream('MCP', Number(get['VECTOR_LENGTH[MCP]']), 3, false);
    v.lf0 = stream('LF0', 1, 3, true);
    v.lpf = stream('LPF', Number(get['VECTOR_LENGTH[LPF]']), 1, false);
    v.win = spans('STREAM_WIN[MCP]').map(function (b) { return td.decode(b).trim().split(/\s+/).slice(1).map(Number); });
    var f = v.lf0, sum = 0, c = 0;                                       // この声のふだんの高さ
    for (var i = 0; i < f.all.length; i += f.width) if (f.all[i + 6] > .5) { sum += f.all[i]; c++; }
    v.usual = sum / c;
    return v;
  }
  /** 質問と決定木を読む。枝は [質問の番号, いいえ, はい]。葉は負の数 */
  function forest(v, text) {
    var names = {}, trees = [], tree = null;
    text.split('\n').forEach(function (l) {
      var m = /^QS\s+(\S+)\s*\{(.*)\}/.exec(l);
      if (m) {
        if (!(m[2] in v.asked)) {
          v.asked[m[2]] = v.ask.length;
          v.ask.push(new RegExp('^(?:' + m[2].split(',').map(function (p) { return p.trim().replace(/^"|"$/g, '').replace(/[.+^$|()\[\]\\\/]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'); }).join('|') + ')$'));
        }
        names[m[1]] = v.asked[m[2]];
      } else if (/^\{\*\}\[\d+\]/.test(l)) { tree = { nodes: [], leaf: 0 }; trees.push(tree); }
      else if (tree && (m = /^\s*-?(\d+)\s+(\S+)\s+(\S+)\s+(\S+)/.exec(l))) tree.nodes[Number(m[1])] = [names[m[2]], child(m[3]), child(m[4])];
      else if (tree && (m = /^\s*(".*")\s*$/.exec(l))) tree.leaf = child(m[1]);
    });
    return trees;
  }
  /** 葉は -(番号)、枝は番号そのもの */
  function child(s) { return s[0] === '"' ? -Number(/_(\d+)"$/.exec(s)[1]) : Math.abs(Number(s)); }
  function look(v, tree, label, memo) {
    if (!tree.nodes.length) return -tree.leaf - 1;
    for (var n = 0; n >= 0;) {
      var q = tree.nodes[n], a = memo[q[0]];
      if (a === undefined) a = memo[q[0]] = v.ask[q[0]].test(label) ? 1 : 0;
      n = a ? q[2] : q[1];
    }
    return -n - 1;
  }

  // ───────── 札 ─────────
  var WORD = { 形容詞: '01', 名詞: '02', 副詞: '06', 連体詞: '07', 接続詞: '08', 感動詞: '09', 助動詞: '10', 助詞: '23', 接頭詞: '16', 動詞: '20', フィラー: '09' };
  var PART = { サ変接続: '03', 代名詞: '04', 数: '05', 固有名詞: '18', 形容動詞語幹: '19', 接尾: '15', 副助詞: '11', 接続助詞: '12', 格助詞: '13', 終助詞: '14', 係助詞: '24', 非自立: '17' };
  function word(w) { var k = w.tail.k; return (k[0] === '動詞' && k[1] === '非自立' ? '17' : k[0] !== '動詞' && PART[k[1]]) || WORD[k[0]] || 'xx'; }
  /** 文を、札の付いた音の並びに。[{ name, label, end }] */
  function labels(groups) {
    var all = [], total = 0, phrases = 0, cap = function (n) { return Math.min(49, n); };
    groups.forEach(function (g) { g.moras = g.phrases.reduce(function (s, w) { return s + w.beats.length; }, 0); g.at = total; g.nth = phrases; total += g.moras; phrases += g.phrases.length; });
    var info = function (w, g) { var ask = g.end === 4 && w === g.phrases[g.phrases.length - 1] ? 1 : 0; return cap(w.beats.length) + '_' + cap(w.acc || w.beats.length) + (ask ? '?1' : '?0'); };
    all.push({ name: 'sil' });
    groups.forEach(function (g, gi) {
      var m = 0;
      g.phrases.forEach(function (w, wi) {
        w.sounds.forEach(function (p, i) { p.forEach(function (name, k) { all.push({ name: name, g: g, gi: gi, w: w, wi: wi, mora: i + 1, at: m + 1, last: i === w.sounds.length - 1 && k === p.length - 1, tail: k === p.length - 1 }); }); });
        m += w.beats.length;
      });
      all.push({ name: gi < groups.length - 1 ? 'pau' : 'sil', end: g.end, gi: gi });
    });
    var K = '/K:' + groups.length + '+' + phrases + '-' + Math.min(199, total);
    all.forEach(function (x, i) {
      var n = function (d) { var y = all[i + d]; return y ? y.name : 'xx'; }, s = n(-2) + '^' + n(-1) + '-' + x.name + '+' + n(1) + '=' + n(2), g = x.g, w = x.w, before, after, bg, ag;
      if (w) { before = g.phrases[x.wi - 1] || (x.gi ? last(groups[x.gi - 1]) : null); after = g.phrases[x.wi + 1] || (groups[x.gi + 1] ? groups[x.gi + 1].phrases[0] : null); bg = groups[x.gi - 1]; ag = groups[x.gi + 1]; }
      else { bg = x.gi === undefined ? null : groups[x.gi]; ag = x.gi === undefined ? groups[0] : groups[x.gi + 1]; before = bg ? last(bg) : null; after = ag ? ag.phrases[0] : null; }
      var near = function (y, sep) { return y ? info(y, groups.filter(function (q) { return q.phrases.indexOf(y) >= 0; })[0]).replace('?', sep) : 'xx_xx' + sep + 'xx'; };
      if (w) { var acc = w.acc || w.beats.length; s += '/A:' + (x.mora - acc) + '+' + cap(x.mora) + '+' + cap(w.beats.length - x.mora + 1); } else s += '/A:xx+xx+xx';
      s += '/B:' + (before ? word(before) : 'xx') + '-xx_xx/C:' + (w ? word(w) : 'xx') + '_xx+xx/D:' + (after ? word(after) : 'xx') + '+xx_xx';
      s += '/E:' + near(before, '!') + '_xx-' + (w && before ? (x.wi ? 1 : 0) : 'xx');
      s += w ? '/F:' + near(w, '#') + '_xx@' + (x.wi + 1) + '_' + (g.phrases.length - x.wi) + '|' + cap(x.at) + '_' + cap(g.moras - x.at + 1) : '/F:xx_xx#xx_xx@xx_xx|xx_xx';
      s += '/G:' + near(after, '%') + '_xx-' + (w && after ? (x.wi < g.phrases.length - 1 ? 1 : 0) : 'xx');
      s += '/H:' + (bg ? bg.phrases.length + '_' + cap(bg.moras) : 'xx_xx');
      s += w ? '/I:' + g.phrases.length + '-' + cap(g.moras) + '@' + (x.gi + 1) + '+' + (groups.length - x.gi) + '&' + (g.nth + 1) + '-' + (phrases - g.nth) + '|' + (g.at + 1) + '+' + (total - g.at) : '/I:xx-xx@xx+xx&xx-xx|xx+xx';
      x.label = s + '/J:' + (ag ? ag.phrases.length + '_' + cap(ag.moras) : 'xx_xx') + K;
    });
    return all;
  }
  function last(g) { return g.phrases[g.phrases.length - 1]; }

  // ───────── 目安をなめらかにつなぐ ─────────
  /** mean・ivar は [窓][コマ]。今の値と、前後との差の両方にいちばん合う線を引く */
  function smooth(mean, ivar, win, T) {
    var d = [new Float64Array(T), new Float64Array(T), new Float64Array(T)], g = new Float64Array(T), t, i, s, j;
    for (t = 0; t < T; t++) for (i = 0; i < win.length; i++) {
      var r = win[i].length >> 1;
      for (s = -r; s <= r; s++) {
        var c = win[i][r - s];
        if (t + s < 0 || t + s >= T || !c) continue;
        var w = c * ivar[i][t + s];
        g[t] += w * mean[i][t + s];
        for (j = 0; j < 3 && t + j < T; j++) if (j - s <= r && win[i][r + j - s]) d[j][t] += w * win[i][r + j - s];
      }
    }
    for (t = 0; t < T; t++) {
      if (t > 0) { d[0][t] -= d[1][t - 1] * d[1][t - 1] * d[0][t - 1]; d[1][t] -= d[1][t - 1] * d[2][t - 1] * d[0][t - 1]; g[t] -= d[1][t - 1] * g[t - 1]; }
      if (t > 1) { d[0][t] -= d[2][t - 2] * d[2][t - 2] * d[0][t - 2]; g[t] -= d[2][t - 2] * g[t - 2]; }
      d[1][t] /= d[0][t]; d[2][t] /= d[0][t];
    }
    for (t = T - 1; t >= 0; t--) g[t] = g[t] / d[0][t] - (t + 1 < T ? d[1][t] * g[t + 1] : 0) - (t + 2 < T ? d[2][t] * g[t + 2] : 0);
    return g;
  }

  // ───────── 声の設計図 ─────────
  /* speed 速さ、shift 高さ（半音）、range 抑揚の幅（1 で素材のまま）、fall 文の終わりへ向けて下がる幅（半音）、rise 問いの終わりの上がり（半音）、
     clear 声色のはっきりさ（0〜1）、breath 高い音にまぜる息の量（0〜1）、body 響きの低さ（0 で素材のまま。0.02 で声の通り道が 6% ほど長くなる）、echo 通信ごしの響き */
  var ADA = { speed: 1, shift: -3.5, range: .85, fall: 3, rise: 0, clear: .8, body: .012, breath: .25, echo: .16, rest: 1 };
  var REST = { 1: 130, 2: 230, 3: 420, 4: 420 };                        // 息つぎの長さ（ミリ秒）
  function plan(v, groups, o) {
    var all = labels(groups), S = v.states, T = 0, ms = v.step / v.rate * 1000, i, s, k, m, t, left = 0;
    all.forEach(function (x) {
      x.memo = {};
      var D = v.dur, p = D.first[0] + look(v, D.trees[0], x.label, x.memo) * D.width, mean = 0, vari = 0;
      for (s = 0; s < S; s++) { mean += D.all[p + s]; vari += D.all[p + S + s]; }
      var want = mean / o.speed;
      if (x.name === 'pau') want = REST[x.end] / ms / Math.sqrt(o.speed) * o.rest;
      else if (x.name === 'sil') want = x.end ? 16 : 8;
      var rho = (want - mean) / vari;
      x.from = T; x.len = [];
      for (s = 0; s < S; s++) { var w = Math.max(x.g ? 1 : .2, D.all[p + s] + rho * D.all[p + S + s]) + left, n = Math.max(1, Math.round(w)); left = Math.max(-2, Math.min(2, w - n)); x.len.push(n); T += n; }
      x.to = T;
    });
    // コマごとに、どの葉を使うか
    var M = v.mcp.size, pm = new Int32Array(T), pf = new Int32Array(T), pl = new Int32Array(T), voiced = new Uint8Array(T), quiet = new Uint8Array(T);
    all.forEach(function (x) {
      t = x.from;
      for (s = 0; s < S; s++) {
        var a = v.mcp.first[s] + look(v, v.mcp.trees[s], x.label, x.memo) * v.mcp.width, b = v.lf0.first[s] + look(v, v.lf0.trees[s], x.label, x.memo) * v.lf0.width, c = v.lpf.first[s] + look(v, v.lpf.trees[s], x.label, x.memo) * v.lpf.width;
        for (k = 0; k < x.len[s]; k++, t++) { pm[t] = a; pf[t] = b; pl[t] = c; voiced[t] = x.g && v.lf0.all[b + 6] > .5 ? 1 : 0; quiet[t] = x.g ? 0 : 1; }
      }
    });
    // 声色
    var mcep = new Float32Array(T * M), A = v.mcp.all, mean = [0, 0, 0].map(function () { return new Float64Array(T); }), ivar = [0, 0, 0].map(function () { return new Float64Array(T); });
    for (m = 0; m < M; m++) {
      for (t = 0; t < T; t++) for (i = 0; i < 3; i++) { mean[i][t] = A[pm[t] + i * M + m]; ivar[i][t] = i && (t === 0 || t === T - 1) ? 0 : 1 / A[pm[t] + (i + 3) * M + m]; }
      var line = smooth(mean, ivar, v.win, T);
      // つなぐと平らになりすぎて、こもって聞こえる。素材がもともと持つ変化の大きさまで戻す
      var n = 0, e = 0, e2 = 0, q = 0, q2 = 0;
      for (t = 0; t < T; t++) if (!quiet[t]) { n++; e += line[t]; e2 += line[t] * line[t]; q += mean[0][t]; q2 += mean[0][t] * mean[0][t] + 1 / ivar[0][t]; }
      var real = e2 / n - e / n * (e / n), goal = q2 / n - q / n * (q / n), gain = m && n > 10 ? Math.pow(Math.min(4, Math.max(1, goal / real)), o.clear / 2) : 1;
      for (t = 0; t < T; t++) mcep[t * M + m] = quiet[t] ? line[t] : e / n + (line[t] - e / n) * gain;
    }
    return { T: T, mcep: mcep, lf0: pitch(v, all, pf, voiced, T, o), voiced: voiced, lpf: pl, sounds: all };
  }
  function pitch(v, all, pf, voiced, T, o) {
    var F = v.lf0.all, lf0 = new Float64Array(T), at = [], t, i;
    for (t = 0; t < T; t++) if (voiced[t]) at.push(t);
    var n = at.length, mean = [0, 0, 0].map(function () { return new Float64Array(n); }), ivar = [0, 0, 0].map(function () { return new Float64Array(n); });
    for (i = 0; i < n; i++) {
      var edge = at[i - 1] !== at[i] - 1 || at[i + 1] !== at[i] + 1;
      for (var k = 0; k < 3; k++) { mean[k][i] = F[pf[at[i]] + k]; ivar[k][i] = k && edge ? 0 : 1 / F[pf[at[i]] + 3 + k]; }
    }
    if (n) { var line = smooth(mean, ivar, v.win, n); for (i = 0; i < n; i++) lf0[at[i]] = v.usual + (line[i] - v.usual) * o.range + o.shift * Math.LN2 / 12; }
    sentences(all).forEach(function (c) {                               // 言い終わりへ向けて、少しずつ下げる。素材のままだと高いまま終わる
      var long = Math.min(1, c.beats / 12), span = c.to - c.from;
      for (var t = c.from; t < c.to; t++) { var u = (t - c.from) / span, z = Math.max(0, (t - c.tail) / (c.to - c.tail)); lf0[t] += (o.fall * long * (.35 - u * .8) - o.fall * .3 * z) * Math.LN2 / 12; }
    });
    all.forEach(function (x, j) {                                       // たずねる文は、終わりの 1 音だけ静かに上げる
      if (x.end !== 4 || !x.len) return;
      var y = all[j - 1], len = Math.max(1, y.to - y.from);
      for (var t = y.from; t < y.to; t++) if (voiced[t]) { var u = (t - y.from) / len; lf0[t] += o.rise * Math.LN2 / 12 * u * u * (3 - 2 * u); }
    });
    return lf0;
  }

  /** 文の範囲。tail は最後のアクセント句の始まり */
  function sentences(all) {
    var r = [], c = null;
    all.forEach(function (x) {
      if (x.g) { if (!c) { c = { from: x.from, beats: 0, w: null, tail: x.from }; r.push(c); } if (c.w !== x.w) { c.w = x.w; c.beats += x.w.beats.length; c.tail = x.from; } c.to = x.to; }
      else if (x.end >= 3) c = null;
    });
    return r;
  }

  // ───────── 波形 ─────────
  function Fourier(n) {
    var c = new Float64Array(n / 2), s = new Float64Array(n / 2), rev = new Uint32Array(n), bits = Math.log2(n), i;
    for (i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = Math.sin(2 * Math.PI * i / n); }
    for (i = 0; i < n; i++) { var r = 0; for (var b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << bits - 1 - b; rev[i] = r; }
    /** 向きは sign（-1 で波形から周波数へ、1 で逆。割り算はしない） */
    return function (re, im, sign) {
      for (var i = 0; i < n; i++) { var j = rev[i]; if (j > i) { var a = re[i]; re[i] = re[j]; re[j] = a; a = im[i]; im[i] = im[j]; im[j] = a; } }
      for (var size = 2; size <= n; size *= 2) {
        var half = size / 2, step = n / size;
        for (var k = 0; k < half; k++) {
          var wr = c[k * step], wi = sign * s[k * step];
          for (var p = k; p < n; p += size) { var q = p + half, xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; }
        }
      }
    };
  }
  var tool = null;
  function tools(v, body, breath) {
    if (tool && tool.v === v && tool.body === body && tool.breath === breath) return tool;
    var N = 1024, K = N / 2 + 1, M = v.mcp.size, L = v.lpf.size, cos = new Float32Array(K * M), sin = new Float32Array(K * M), low = {};
    for (var k = 0; k < K; k++) {
      var w = Math.PI * k / (K - 1), f = v.alpha + body, u = w + 2 * Math.atan(f * Math.sin(w) / (1 - f * Math.cos(w)));      // 耳の感じ方に合わせて低い音を細かく
      for (var m = 0; m < M; m++) { cos[k * M + m] = Math.cos(m * u); sin[k * M + m] = Math.sin(m * u); }
    }
    return (tool = { v: v, body: body, breath: breath, N: N, K: K, fft: Fourier(N), cos: cos, sin: sin,
      /** 声帯の音がどの高さまで届くか。残りは息の音 */
      low: function (p) {
        if (!low[p]) { var r = new Float32Array(K); for (var k = 0; k < K; k++) { var x = 0; for (var n = 0; n < L; n++) x += v.lpf.all[p + n] * Math.cos((n - (L - 1) / 2) * Math.PI * k / (K - 1)); var f = k * v.rate / N, u = Math.max(0, Math.min(1, (f - 2000) / 4000)); r[k] = Math.max(0, Math.min(1, x)) * (1 - breath * u * u * (3 - 2 * u)); } low[p] = r; }
        return low[p];
      } });
  }
  function Noise(seed) { var x = seed || 1; return function () { var s = 0; for (var i = 0; i < 3; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; s += (x >>> 0) / 4294967296; } return (s - 1.5) * 2; }; }
  /** できた所から put(波形, ここまでで終わりか) に渡す */
  function wave(v, p, o, put) {
    var z = tools(v, o.body, o.breath), N = z.N, K = z.K, M = v.mcp.size, total = p.T * v.step, out = new Float32Array(total + N), sent = 0, PIECE = v.rate / 4, re = new Float64Array(N), im = new Float64Array(N), noise = Noise(20270101), c = new Float32Array(M), G = new Float64Array(K), H = new Float64Array(K), top = -99, n;
    for (n = 0; n < p.T; n++) top = Math.max(top, p.mcep[n * M]);
    for (var at = 0; at < total;) {
      var f = at / v.step - .5, a = Math.max(0, Math.min(p.T - 1, Math.floor(f))), b = Math.min(p.T - 1, a + 1), r = Math.max(0, Math.min(1, f - a)), now = Math.min(p.T - 1, Math.floor(at / v.step)), on = p.voiced[now];
      var gap = on ? v.rate / Math.exp(p.voiced[a] && p.voiced[b] ? p.lf0[a] + (p.lf0[b] - p.lf0[a]) * r : p.lf0[now]) : 180, whole = Math.floor(at), frac = at - whole, span = Math.floor(at + gap) - whole, k, m;
      for (m = 0; m < M; m++) c[m] = p.mcep[a * M + m] + (p.mcep[b * M + m] - p.mcep[a * M + m]) * r;
      if (!on && c[0] < top - 7) { at += gap; continue; }                // 息つぎの間は、何も鳴らさない
      for (k = 0; k < K; k += k < 128 ? 1 : k < 256 ? 2 : 4) {           // 声色の、高さごとの大きさとずれ。高い所は変化がゆるいので、とびとびに求めて間をつなぐ
        var g = 0, h = 0, q = k * M;
        for (m = 0; m < M; m++) { g += c[m] * z.cos[q + m]; h -= c[m] * z.sin[q + m]; }
        G[k] = g; H[k] = h;
      }
      for (k = 129; k < 256; k += 2) { G[k] = (G[k - 1] + G[k + 1]) / 2; H[k] = (H[k - 1] + H[k + 1]) / 2; }
      for (k = 256; k < K - 1; k += 4) for (m = 1; m < 4; m++) { G[k + m] = G[k] + (G[k + 4] - G[k]) * m / 4; H[k + m] = H[k] + (H[k + 4] - H[k]) * m / 4; }
      re.fill(0); im.fill(0);
      for (k = 0; k < span; k++) re[k] = noise();
      z.fft(re, im, -1);
      var low = z.low(p.lpf[now]), beat = Math.sqrt(gap);
      for (k = 0; k < K; k++) {
        var x = re[k], y = im[k], e = Math.exp(G[k]), cr = e * Math.cos(H[k]), ci = e * Math.sin(H[k]);
        if (on) { var tone = low[k] * beat, air = Math.sqrt(1 - low[k] * low[k]), u = -Math.PI * k / (K - 1) * frac; x = x * air + tone * Math.cos(u); y = y * air + tone * Math.sin(u); }
        re[k] = x * cr - y * ci; im[k] = x * ci + y * cr;
      }
      im[0] = im[K - 1] = 0;
      for (k = K; k < N; k++) { re[k] = re[N - k]; im[k] = -im[N - k]; }
      z.fft(re, im, 1);
      for (k = 0; k < N && whole + k < out.length; k++) out[whole + k] += re[k] / N;
      at += gap;
      if (at < total && Math.floor(at) - sent >= PIECE) { put(out.subarray(sent, Math.floor(at)), false); sent = Math.floor(at); }
    }
    put(out.subarray(sent, total), true);
  }
  /** 仕上げ。大きさをそろえ、通信ごしのような薄い響きを少しだけ足す。続きの波形を順に渡していく */
  function Polish(rate, o) {
    var hp = Math.exp(-2 * Math.PI * 80 / rate), px = 0, py = 0, low = 0, d1 = Math.round(rate * .0113), d2 = Math.round(rate * .0197), past = new Float32Array(2048), at = 0;
    return function (x) {
      var out = new Float32Array(x.length);
      for (var i = 0; i < x.length; i++, at++) {
        py = x[i] - px + hp * py; px = x[i];                             // 聞こえない低い音を切る
        var s = past[at & 2047] = py * LOUD, w = past[at - d1 & 2047] * .6 - past[at - d2 & 2047] * .4;
        low += (w - low) * .18;                                          // 響きからは低い音を抜いて、声をこもらせない
        s += (w - low) * o.echo * 2.2;
        out[i] = Math.abs(s) > .7 ? Math.sign(s) * (.7 + .28 * Math.tanh((Math.abs(s) - .7) / .28)) : s;
      }
      return out;
    };
  }
  var LOUD = 1 / 52000;
  /** 文（Yomi.read の結果）を波形に。1 秒あたり v.rate 個、-1〜1。put(波形, 終わりか) を、できた所から順に呼ぶ */
  function speak(v, groups, o, put) {
    if (!groups.length) { put(new Float32Array(0), true); return; }
    o = Object.assign({}, ADA, o);
    var polish = Polish(v.rate, o);
    wave(v, plan(v, groups, o), o, function (x, end) { put(polish(x), end); });
  }

  return { open: open, speak: speak, plan: plan, labels: labels, ADA: ADA };
})();
if (typeof module !== 'undefined') module.exports = Koe;
