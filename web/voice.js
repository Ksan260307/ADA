/* 音のすべて。電子音、読み上げ、聞き取り */
var Voice = (function () {
  'use strict';
  var P = { voice: true, sfx: true, comm: true, rate: 1, pitch: .8, lilt: .85, tone: 'ada' };     // 画面側の設定をそのまま見る
  var N = window.Native || null, ac = null, hooks = { state: function () {}, cut: function () {}, still: function () { return false; } };

  // ───────── 電子音 ─────────
  function ctx() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 }); } catch (e) { return null; } }
    if (ac.state === 'suspended') ac.resume().catch(function () {});
    return ac;
  }
  function tone(f, d, type, g, when, f2) {
    var a = ctx(); if (!a) return;
    var t = a.currentTime + (when || 0), o = a.createOscillator(), v = a.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
    v.gain.setValueAtTime(.0001, t); v.gain.linearRampToValueAtTime(g, t + .006); v.gain.exponentialRampToValueAtTime(.0001, t + d);
    o.connect(v); v.connect(a.destination); o.start(t); o.stop(t + d + .03);
  }
  function hiss(d, g, freq) {
    var a = ctx(); if (!a) return;
    var n = Math.floor(a.sampleRate * d), b = a.createBuffer(1, n, a.sampleRate), c = b.getChannelData(0);
    for (var i = 0; i < n; i++) c[i] = (Math.random() * 2 - 1) * (Math.random() < .3 ? 1 : .3);
    var s = a.createBufferSource(), f = a.createBiquadFilter(), v = a.createGain();
    s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = .8;
    v.gain.setValueAtTime(g, a.currentTime); v.gain.exponentialRampToValueAtTime(.0001, a.currentTime + d);
    s.connect(f); f.connect(v); v.connect(a.destination); s.start();
  }
  var SOUNDS = {
    tick: function () { tone(2600 + Math.random() * 500, .012, 'square', .01); },
    line: function () { tone(1250, .035, 'square', .014); },
    ok: function () { tone(1320, .07, 'sine', .035); tone(1760, .12, 'sine', .03, .07); },
    send: function () { tone(740, .06, 'triangle', .05); tone(1110, .09, 'triangle', .045, .06); },
    recv: function () { tone(1480, .05, 'sine', .035); tone(990, .1, 'sine', .035, .05); },
    off: function () { tone(880, .08, 'sine', .035); tone(587, .14, 'sine', .035, .08); },
    err: function () { tone(260, .16, 'square', .035); tone(200, .22, 'square', .03, .14); },
    hold: function () { tone(620, .1, 'sine', .022); tone(930, .12, 'sine', .018, .09); },
    warn: function () { for (var i = 0; i < 2; i++) { tone(980, .16, 'square', .04, i * .36); tone(650, .16, 'square', .04, i * .36 + .18); } },
    bell: function () { for (var i = 0; i < 3; i++) { tone(1760, .09, 'sine', .06, i * .22); tone(1318, .1, 'sine', .05, i * .22 + .1); } },
    glitch: function () { hiss(.14, .05, 2200 + Math.random() * 1500); },
    boot: function () { tone(48, 1.6, 'sawtooth', .035, 0, 96); tone(96, 1.2, 'sine', .03, .3, 192); }
  };
  var BUSY = { tick: 1, recv: 1, glitch: 1 };                         // 声で話しているあいだは鳴らさない音
  function sfx(name) { if (P.sfx && !(BUSY[name] && hooks.still()) && !(name === 'tick' && speaking)) SOUNDS[name](); }
  function commOpen() { if (P.comm && !hooks.still()) { hiss(.07, .035, 3200); tone(1900, .045, 'square', .02, .05); tone(2500, .05, 'square', .018, .1); } }
  function commClose() { if (P.comm && !hooks.still()) { tone(2300, .04, 'square', .016); tone(1500, .07, 'square', .016, .045); hiss(.09, .03, 2600); } }

  // ───────── 読み上げ。文ごとに順番待ちに入れる ─────────
  var left = 0, turn = 0, speaking = false, count = 0;                // count は、止めてから今までに頼まれた数
  function state(on) { if (speaking !== on) { speaking = on; if (!on) commClose(); hooks.state(on); } }
  function done(t) { if (t === turn && --left <= 0) { left = 0; state(false); } }
  function webVoices() { var s = window.speechSynthesis, all = s ? s.getVoices() : []; return all.filter(function (v) { return /^ja/i.test(v.lang); }); }
  function say(x, force) {
    x = Core.speakable(x);
    if ((!P.voice && !force) || !x) return;
    if (!left) commOpen();
    left++; count++;
    var t = turn;
    if (P.tone === 'ada' && load()) {
      state(true); own.todo.push({ t: t, x: x });
      own.w.postMessage({ turn: t, text: x, set: { speed: P.rate, shift: 12 * Math.log2(P.pitch / .8) - 3.5, range: P.lilt, echo: P.comm ? .16 : 0 } });
    } else device(t, x);
  }
  /** 端末に入っている声で読む */
  function device(t, x) {
    if (N) { state(true); N.say(String(t), x, P.rate, P.pitch, P.tone); return; }
    var ss = window.speechSynthesis;
    if (!ss) { done(t); return; }
    var u = new SpeechSynthesisUtterance(x), v = webVoices().filter(function (w) { return w.name === P.tone; })[0] || webVoices()[0];
    if (v) u.voice = v;
    u.lang = 'ja-JP'; u.rate = P.rate; u.pitch = P.pitch;
    u.onstart = function () { if (t === turn) state(true); };
    u.onend = u.onerror = function () { done(t); };
    ss.speak(u);
  }
  // ───────── A.D.A 専用の声。作るのは voice/ada.js。ここは、届いた波形を切れめなく並べて鳴らす ─────────
  var own = { w: null, bad: false, todo: [], on: [], at: 0, first: null };
  function load() {
    if (own.bad || !ctx()) return false;
    if (own.w) return true;
    try { own.w = new Worker('voice/ada.js'); } catch (e) { own.bad = true; return false; }
    own.w.onerror = lost;
    own.w.onmessage = function (e) {
      var m = e.data;
      if (m.bad) lost();
      else if (m.turn !== turn) return;
      else if (m.pcm) {                                                  // 鳴らし始めは、2 つたまってから。遅い端末でも途切れにくい
        if (own.first) { var q = own.first; own.first = null; play(q.pcm, q.rate); play(m.pcm, m.rate); }
        else if (own.at < ctx().currentTime + .02) own.first = m;
        else play(m.pcm, m.rate);
      } else if (m.end) {
        if (own.first) { play(own.first.pcm, own.first.rate); own.first = null; }
        own.todo.shift(); ended(m.turn);
      }
    };
    return true;
  }
  /** 声の波形を、画面の核が見られるように、途中に計器をはさむ */
  var meter = null, shape = null;
  function mouth() {
    if (!meter) { meter = ac.createAnalyser(); meter.fftSize = 1024; meter.connect(ac.destination); shape = new Float32Array(1024); }
    return meter;
  }
  /** いま鳴っている波形。専用の声で話しているときだけ */
  function wave() { if (!own.on.length || !meter) return null; meter.getFloatTimeDomainData(shape); return shape; }
  /** この端末では作れない。端末の声に切りかえて、残りを読む */
  function lost() {
    if (own.bad) return;
    own.bad = true; if (own.w) own.w.terminate(); own.w = null;
    own.todo.splice(0).forEach(function (q) { if (q.t === turn) device(q.t, q.x); });
    if (window.App && App.voicesChanged) App.voicesChanged();
  }
  function play(pcm, rate) {
    var a = ctx(), b = a.createBuffer(1, pcm.length, rate), s = a.createBufferSource();
    b.copyToChannel(pcm, 0); s.buffer = b; s.connect(mouth());
    if (own.at < a.currentTime + .02) own.at = a.currentTime + .06;       // とぎれたら、少し間を置いてつなぎ直す
    s.start(own.at); own.at += pcm.length / rate;
    own.on.push(s); s.onended = function () { over1(s); };
  }
  function over1(s) { own.on = own.on.filter(function (q) { return q !== s; }); if (s.then) s.then(); }
  /** t の頼みの波形が全部届いた。鳴り終わったら終わり */
  function ended(t) {
    var s = own.on[own.on.length - 1];
    if (!s) { done(t); return; }
    var was = s.then; s.then = function () { s.then = null; if (was) was(); done(t); };
    setTimeout(function () { if (s.then && own.at < ac.currentTime + .2 || s.then && ac.state !== 'running') { own.on = []; s.then(); } }, (own.at - ac.currentTime + 1.5) * 1000);   // 音を出せない時に、終わらないままにしない
  }

  function hush() {
    if (left) hooks.cut(count - left);
    turn++; left = count = 0;
    own.todo = []; own.first = null; own.on.splice(0).forEach(function (s) { s.onended = null; s.then = null; try { s.stop(); } catch (e) { /* もう止まっている */ } }); own.at = 0;
    if (own.w) own.w.postMessage({ hush: turn });
    if (N) N.hush(); else if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (speaking) { speaking = false; hooks.state(false); }
  }
  function voices() {
    var all = own.bad ? [] : [['ada', 'A.D.A 専用の声']];
    if (N) { try { return all.concat(JSON.parse(N.voices()).map(function (v) { return [v[0], 'スマホの' + v[1]]; })); } catch (e) { return all; } }
    return all.concat(webVoices().map(function (v) { return [v.name, v.name + (v.localService ? '' : '（オンライン）')]; }));
  }

  // ───────── 聞き取り ─────────
  var ear = null, rec = null;
  /** to は { text(途中), talk(話しはじめ), heard(決まった文), level(音の大きさ 0〜1), end(理由) }。end は必ず 1 回 */
  function listen(to) {
    unlisten();
    ear = to;
    if (N) { N.listen(); return; }
    var R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) { over('none'); return; }
    var r = rec = new R(), got = '';
    r.lang = 'ja-JP'; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = function (e) {
      var x = '', fin = true;
      for (var i = 0; i < e.results.length; i++) { x += e.results[i][0].transcript; if (!e.results[i].isFinal) fin = false; }
      if (ear !== to) return;
      got = x; to.text(x);
      if (fin) { ear = rec = null; to.heard(x); to.end(''); }
    };
    r.onstart = function () { if (ear === to) to.ready(); };
    r.onspeechstart = function () { if (ear === to) to.talk(); };
    r.onerror = function (e) { if (ear === to) over(e.error === 'not-allowed' ? 'denied' : e.error === 'network' ? 'net' : 'quiet'); };
    r.onend = function () { if (ear === to) { ear = rec = null; if (got) to.heard(got); to.end(got ? '' : 'quiet'); } };
    r.start();
  }
  function over(why) { var e = ear; ear = rec = null; if (e) e.end(why); }
  function unlisten() { if (!ear) return; var r = rec; over('stop'); if (N) N.unlisten(); else if (r) r.abort(); }

  Link.on('said', function (v) { done(Number(v.turn)); });
  Link.on('hear', function (v) { if (!ear) return; if (v.final) { var e = ear; ear = null; if (v.text) e.heard(v.text); e.end(v.text ? '' : 'quiet'); } else ear.text(v.text); });
  Link.on('open', function () { if (ear) ear.ready(); });
  Link.on('talk', function () { if (ear) ear.talk(); });
  Link.on('level', function (v) { if (ear) ear.level(v.n); });
  Link.on('deaf', function (v) { over(v.why); });

  return {
    use: function (prefs) { P = prefs; }, on: function (ev, fn) { hooks[ev] = fn; }, sfx: sfx, wake: function () { ctx(); if (P.voice && P.tone === 'ada') load(); },
    say: say, hush: hush, wave: wave, voices: voices, queued: function () { return count; }, speaking: function () { return speaking || left > 0; },
    listen: listen, unlisten: unlisten, listening: function () { return !!ear; }
  };
})();
if (!window.Native && window.speechSynthesis && speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', function () { if (window.App && App.voicesChanged) App.voicesChanged(); });
