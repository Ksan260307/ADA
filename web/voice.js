/* 音のすべて。電子音、読み上げ、聞き取り */
var Voice = (function () {
  'use strict';
  var P = { voice: true, sfx: true, comm: true, rate: 1, pitch: .8, name: '' };     // 画面側の設定をそのまま見る
  var N = window.Native || null, ac = null, hooks = { state: function () {} };

  // ───────── 電子音 ─────────
  function ctx() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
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
    err: function () { tone(260, .16, 'square', .035); tone(200, .22, 'square', .03, .14); },
    bell: function () { for (var i = 0; i < 3; i++) { tone(1760, .09, 'sine', .06, i * .22); tone(1318, .1, 'sine', .05, i * .22 + .1); } },
    glitch: function () { hiss(.14, .05, 2200 + Math.random() * 1500); },
    boot: function () { tone(48, 1.6, 'sawtooth', .035, 0, 96); tone(96, 1.2, 'sine', .03, .3, 192); }
  };
  function sfx(name) { if (P.sfx) SOUNDS[name](); }
  function commOpen() { if (P.comm) { hiss(.07, .035, 3200); tone(1900, .045, 'square', .02, .05); tone(2500, .05, 'square', .018, .1); } }
  function commClose() { if (P.comm) { tone(2300, .04, 'square', .016); tone(1500, .07, 'square', .016, .045); hiss(.09, .03, 2600); } }

  // ───────── 読み上げ。文ごとに順番待ちに入れる ─────────
  var left = 0, turn = 0, speaking = false;
  function state(on) { if (speaking !== on) { speaking = on; if (!on) commClose(); hooks.state(on); } }
  function done(t) { if (t === turn && --left <= 0) { left = 0; state(false); } }
  function webVoices() { var s = window.speechSynthesis, all = s ? s.getVoices() : []; return all.filter(function (v) { return /^ja/i.test(v.lang); }); }
  function say(x, force) {
    x = Core.speakable(x);
    if ((!P.voice && !force) || !x) return;
    if (!left) commOpen();
    left++;
    var t = turn;
    if (N) { state(true); N.say(String(t), x, P.rate, P.pitch, P.name); return; }
    var ss = window.speechSynthesis;
    if (!ss) { left--; return; }
    var u = new SpeechSynthesisUtterance(x), v = webVoices().filter(function (w) { return w.name === P.name; })[0] || webVoices()[0];
    if (v) u.voice = v;
    u.lang = 'ja-JP'; u.rate = P.rate; u.pitch = P.pitch;
    u.onstart = function () { if (t === turn) state(true); };
    u.onend = u.onerror = function () { done(t); };
    ss.speak(u);
  }
  function hush() {
    turn++; left = 0;
    if (N) N.hush(); else if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (speaking) { speaking = false; hooks.state(false); }
  }
  function voices() {
    if (N) { try { return JSON.parse(N.voices()); } catch (e) { return []; } }
    return webVoices().map(function (v) { return [v.name, v.name + (v.localService ? '' : '（オンライン）')]; });
  }

  // ───────── 聞き取り ─────────
  var ear = null, rec = null;
  /** to は { text(途中), heard(決まった文), level(音の大きさ 0〜1), end(理由) }。end は必ず 1 回 */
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
    r.onerror = function (e) { if (ear === to) over(e.error === 'not-allowed' ? 'denied' : e.error === 'network' ? 'net' : 'quiet'); };
    r.onend = function () { if (ear === to) { if (got) to.heard(got); over(got ? '' : 'quiet'); } };
    r.start();
  }
  function over(why) { var e = ear; ear = rec = null; if (e) e.end(why); }
  function unlisten() { if (!ear) return; var r = rec; over('stop'); if (N) N.unlisten(); else if (r) r.abort(); }

  Link.on('said', function (v) { done(Number(v.turn)); });
  Link.on('hear', function (v) { if (!ear) return; if (v.final) { var e = ear; ear = null; if (v.text) e.heard(v.text); e.end(v.text ? '' : 'quiet'); } else ear.text(v.text); });
  Link.on('level', function (v) { if (ear) ear.level(v.n); });
  Link.on('deaf', function (v) { over(v.why); });

  return {
    use: function (prefs) { P = prefs; }, on: function (ev, fn) { hooks[ev] = fn; }, sfx: sfx, wake: ctx,
    say: say, hush: hush, voices: voices, speaking: function () { return speaking || left > 0; },
    listen: listen, unlisten: unlisten, listening: function () { return !!ear; }
  };
})();
if (!window.Native && window.speechSynthesis && speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', function () { if (window.App && App.voicesChanged) App.voicesChanged(); });
