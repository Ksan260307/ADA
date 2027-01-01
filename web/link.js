/* 画面と外とのつなぎ。スマホのアプリ（window.Native がある）と、PC のブラウザの違いは、ここで吸収する */
var Link = (function () {
  'use strict';
  var N = window.Native || null, phone = !!N, hooks = {}, waiting = {}, count = 0;
  function oops(code, message) { var e = new Error(message); e.code = code; return e; }
  function json(s, or) { try { return JSON.parse(s); } catch (e) { return or; } }
  function on(ev, fn) { hooks[ev] = fn; }
  function fire(ev, v) { if (hooks[ev]) hooks[ev](v); }

  // ───────── スマホ ─────────
  /** Android 側からの知らせ。頼みごとの返事は id で待ち手に渡す */
  function native(ev, text) {
    var v = json(text, null), w = v && v.id && waiting[v.id];
    if (w) w(v); else fire(ev, v);
  }
  function request(send, onPart) {
    var id = 'q' + (++count);
    return new Promise(function (ok, no) {
      waiting[id] = function (v) {
        if (v.end !== undefined) { delete waiting[id]; ok(v); }
        else if (v.error) { delete waiting[id]; no(oops(v.error.code, v.error.message)); }
        else if (onPart) onPart(v);
      };
      send(id);
    });
  }

  // ───────── PC ─────────
  function call(method, path, body) {
    return fetch('/api/' + path, { method: method, cache: 'no-store', credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (r.ok) return j; throw oops(j.code, j.message); }); }, away);
  }
  function away() { throw oops('away', 'PC の A.D.A とつながっていません。'); }
  var cut = null;
  function stream(ask, onPart, quiet) {
    var stopper = new AbortController();
    if (!quiet) cut = stopper;
    return fetch('/api/think', { method: 'POST', cache: 'no-store', signal: stopper.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ask) }).then(function (r) {
      var read = r.body.getReader(), dec = new TextDecoder(), rest = '', end = null;
      return (function more() {
        return read.read().then(function (p) {
          rest += p.done ? '' : dec.decode(p.value, { stream: true });
          for (var i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) {
            var v = json(rest.slice(0, i), {});
            if (v.error) throw oops(v.error.code, v.error.message);
            if (v.end !== undefined) end = v; else onPart(v);
          }
          if (!p.done) return more();
          if (!end) away();
          return end;
        });
      })();
    }, away).catch(function (e) { throw stopper.signal.aborted ? oops('cancelled', 'やめました。') : e; });
  }

  var battery = { level: -1, charging: false };
  if (!phone && navigator.getBattery) navigator.getBattery().then(function (b) {
    var see = function () { battery = { level: Math.round(b.level * 100), charging: b.charging }; fire('device'); };
    b.addEventListener('levelchange', see); b.addEventListener('chargingchange', see); see();
  }, function () {});

  var thinking = '';
  return {
    phone: phone, on: on, native: native, call: call,
    load: function () { return phone ? json(N.load(), null) : null; },
    save: function (v) { return phone ? N.save(JSON.stringify(v)) : true; },
    config: function () { return phone ? json(N.config(), {}) : { version: '', pc: true, api: false, mic: !!(window.isSecureContext && (window.SpeechRecognition || window.webkitSpeechRecognition)) }; },
    device: function () {
      if (!phone) return { place: 'pc', battery: battery.charging && battery.level === 100 ? -1 : battery.level, charging: battery.charging, net: '' };
      return Object.assign({ place: 'phone' }, json(N.device(), {}));
    },
    /** Claude に頼む。onText には、ここまでの全文が届く。答えは { text, via }。quiet は、裏で進めるもの（stop では止まらない） */
    think: function (ask, onText, quiet) {
      var text = '';
      var part = function (v) { if (v.over) text = ''; else if (v.t) text += v.t; if (onText) onText(text); };
      return (phone ? request(function (id) { if (!quiet) thinking = id; N.think(id, JSON.stringify(ask)); }, part) : stream(ask, part, quiet))
        .then(function (v) { return { text: v.end, via: v.via || 'pc' }; });
    },
    /** いまの返事をやめる。待ち手には、すぐに cancelled を返す */
    stop: function () {
      if (!phone) { if (cut) cut.abort(); return; }
      var w = waiting[thinking];
      if (w) { N.stop(thinking); w({ error: { code: 'cancelled', message: 'やめました。' } }); }
    },
    sync: function (body) {
      if (!phone) return call('POST', 'sync', body);
      return request(function (id) { N.sync(id, JSON.stringify(body)); }).then(function (v) { return v.end; });
    },
    setKey: function (key) { return request(function (id) { N.setKey(id, key); }); },
    tell: function (name) { if (phone) return N[name].apply(N, [].slice.call(arguments, 1)); },
    copy: function (x) {
      if (phone) return N.copy(x);
      if (navigator.clipboard) navigator.clipboard.writeText(x).catch(function () {});
    }
  };
})();
