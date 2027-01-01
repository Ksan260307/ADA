/* 画面の流れ。会話、記憶、予告、設定 */
var App = (function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var PREFS = 'ada-prefs', KEEP = 4000, PAGE = 80, CPS = { 1: 16, 2: 38, 3: 95 };
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var saved = Link.load() || {}, S = Core.clean(saved.state), mark = Sync.clean(saved.mark), cfg = Link.config();
  var P = { voice: true, sfx: true, comm: true, rate: 1, pitch: .8, lilt: .85, tone: 'ada', speed: 2, fx: 2, idle: 15, model: 'opus', loop: true, watch: true, times: [] };
  var booted = false, busy = false, typing = false, skip = false, dirty = false, shown = PAGE, byVoice = false, via = '', down = '', claude = null;
  var here = true, fixing = '', talk = null, seen = 0, lost = [];      // 最後に話したのはこの端末か、言い直している発言、声で伝えている返事、画面に出た文字数、記憶からも消す発言

  (function () {
    var p = saved.prefs;
    if (!Link.phone) try { p = JSON.parse(localStorage.getItem(PREFS)); } catch (e) { /* はじめて */ }
    Object.keys(P).forEach(function (k) { if (p && typeof p[k] === typeof P[k]) P[k] = p[k]; });
    P.times = (Array.isArray(P.times) ? P.times : []).filter(function (t) { return /^\d\d:\d\d$/.test(t); }).slice(0, 3);
  })();
  Voice.use(P);

  // ───────── 保存と同期 ─────────
  var saveTimer = 0, syncing = null, later = false;
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 250); }
  function flush() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (!Link.phone) { try { localStorage.setItem(PREFS, JSON.stringify(P)); } catch (e) { /* 保存できないブラウザでも使える */ } return; }
    if (S.msgs.length > KEEP) S.msgs = S.msgs.slice(-KEEP);
    if (!Link.save({ state: S, prefs: P, mark: mark })) note('記録を保存できませんでした。スマホの空き容量を確かめてください。', true);
    Link.tell('alarms', JSON.stringify(live().map(function (k) { return { id: k.id, at: k.at, x: k.x }; })));
    Link.tell('brief', JSON.stringify({ times: P.times, ask: P.times.length ? Object.assign(Mind.brief(S), { model: P.model }) : null }));
  }
  function add(m) { Core.addMsgs(S, [m]); mark.un.push(m.id); return m; }
  function changed() { save(); sync(); }
  /** つないだ先と合わせる。返事を待っている間の発言は、まだ送らない（失敗したら取り消すため） */
  function sync() {
    if (Link.phone && !cfg.pc) return Promise.resolve();
    if (syncing || busy) { later = true; return syncing || Promise.resolve(); }
    later = false;
    var ask = Sync.ask(S, mark);
    return (syncing = Link.sync(ask).then(function (r) {
      var got = Sync.take(S, mark, ask, r);
      if (down) { down = ''; hud(); }
      if (Link.phone && r.at) Link.tell('places', r.at);
      if (booted) elsewhere(got.added);
      if (got.added.length || got.changed || got.erased) { save(); refresh(got.added.length || got.erased); } else if (ask.msgs.length) save();
      if (got.more) later = true;
    }, function (e) { if (e.code !== 'none') { down = e.code; hud(); } }).then(function () { syncing = null; if (later && !down) return sync(); }));
  }
  /** つながった先で、いま会話が進んだ。沈黙はそこから数え直し、こちらからは話しかけない */
  function elsewhere(added) {
    var now = added.filter(function (m) { return !m.c && Date.now() - m.t < 90000; });
    if (!now.length) return;
    if (now.some(function (m) { return m.r === 'u'; })) { here = false; silent = 0; } else silent++;
    poke();
  }
  document.addEventListener('pointerdown', function () { here = true; }, true);
  document.addEventListener('keydown', function () { here = true; }, true);
  function refresh(log) {
    if (log) { if (typing) dirty = true; else render(); }
    fillSettings(); hud();
  }

  // ───────── 会話の表示 ─────────
  var lines = $('lines'), logEl = $('log'), lastDay = '';
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  var hm = function (t) { var d = new Date(t); return two(d.getHours()) + ':' + two(d.getMinutes()); };
  var dayOf = function (t) { var d = new Date(t); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function near() { return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 140; }
  function bottom() { logEl.scrollTop = logEl.scrollHeight; }
  /** キーボードが出たり、入力欄が伸びたりしても、最新の会話が隠れないようにする */
  var tall = 0;
  if (window.ResizeObserver) new ResizeObserver(function () { var h = logEl.clientHeight, gap = logEl.scrollHeight - logEl.scrollTop - h; if (h < tall && gap - (tall - h) < 140) bottom(); tall = h; }).observe(logEl);
  function bubble(m) {
    var d = el('div', 'msg ' + m.r + (m.id === fixing ? ' fix' : '')), h = el('div', 'h'), b = el('div', 'b', m.h ? m.x.slice(0, m.h) : m.x);
    if (m.h) b.appendChild(el('span', 'un', m.x.slice(m.h)));
    h.appendChild(el('b', '', m.r === 'a' ? 'A.D.A' : S.name.x)); h.appendChild(el('span', '', hm(m.t)));
    if (m.c) h.appendChild(el('i', '', '定期通信'));
    if (m.w) { h.appendChild(el('i', 'wn', '警告')); d.classList.add('w'); }
    d.appendChild(h); d.appendChild(b);
    if (S.msgs.length && S.msgs[S.msgs.length - 1].id === m.id) offer(d, m);
    d.addEventListener('click', function () { if (!typing && !String(window.getSelection())) actions(d, m); });
    return d;
  }
  /** 答えの候補をボタンにする。いちばん新しい発言にだけ付ける */
  function buttons(box, m, spoken) {
    box.textContent = '';
    (m.q || []).forEach(function (x) { var b = el('button', '', x); b.onclick = function (e) { e.stopPropagation(); choose(m, x, spoken); }; box.appendChild(b); });
  }
  function offer(d, m) { if (!m.q) return; var c = el('div', 'chips'); buttons(c, m); d.appendChild(c); }
  function choose(m, x, spoken) {
    if (busy || typing) return;
    if (turn) turn.take();
    if (/^bell-/.test(m.id)) rang(m, x); else send(x, spoken);
  }
  function actions(d, m) {
    var old = d.querySelector('.acts');
    if (old) { old.remove(); return; }
    var a = el('div', 'acts'), c = el('button', '', 'コピー'), v = el('button', '', '読み上げ');
    c.onclick = function (e) { e.stopPropagation(); Link.copy(m.x); c.textContent = 'コピーしました'; };
    v.onclick = function (e) { e.stopPropagation(); Voice.wake(); Voice.hush(); talk = null; Voice.say(m.x, true); };
    a.appendChild(c); if (m.r === 'a') a.appendChild(v);
    if (m.r === 'u' && S.msgs.filter(function (x) { return x.r === 'u'; }).pop().id === m.id) {
      var r = el('button', '', '言い直す'); a.appendChild(r);
      r.onclick = function (e) { e.stopPropagation(); if (busy) return; a.remove(); fixing = m.id; d.classList.add('fix'); $('in').value = m.x; grow(); $('in').focus(); };
    }
    var x = el('button', '', '削除'), sure = false; a.appendChild(x);
    x.onclick = function (e) { e.stopPropagation(); if (busy) return; if (!sure) { sure = true; x.textContent = '本当に削除'; x.classList.add('red'); return; } forget(S.msgs.filter(function (q) { return q.id === m.id; })); tidy(10); };
    d.appendChild(a);
  }
  function unfix() { if (!fixing) return; fixing = ''; var d = lines.querySelector('.fix'); if (d) d.classList.remove('fix'); }
  /** 発言を消す。つながった先からも、記憶メモからも消えるようにする */
  function forget(list) {
    var now = Date.now(), ids = list.map(function (m) { return m.id; });
    Core.drop(S, ids.map(function (id) { return { id: id, t: now }; }));
    mark.un = mark.un.filter(function (id) { return ids.indexOf(id) < 0; });
    lost = lost.concat(list.filter(function (m) { return m.t <= S.memo.upto; }));
    render(); changed(); fillMemo();
  }
  /** 言い直し。その発言からあとを消し、そこで設定した予告も取り消す */
  function redo() {
    var i = S.msgs.map(function (m) { return m.id; }).indexOf(fixing); fixing = '';
    if (i < 0) return;
    var t = S.msgs[i].t, off = S.tasks.filter(function (k) { return !k.off && k.t >= t; });
    off.forEach(function (k) { k.off = 1; });
    var now = Date.now(), set = S.goals.filter(function (k) { return !k.d && k.t >= t; }), won = S.goals.filter(function (k) { return k.d >= t && k.t < t; });
    set.forEach(function (k) { k.d = now; k.off = 1; });
    won.forEach(function (k, n) { S.goals.push({ id: Core.newId(now), x: k.x, t: now + n }); k.off = 1; });     // 終わった印は戻せないので、同じ目標を立て直す
    forget(S.msgs.slice(i)); if (off.length || set.length || won.length) { fillTasks(); fillGoals(); note('前の発言での予告と目標の変更を、取り消しました。'); }
  }
  function put(m, to) {
    if (!to) [].forEach.call(lines.querySelectorAll('.chips'), function (c) { c.remove(); });
    var day = dayOf(m.t), d = bubble(m);
    if (day !== lastDay) { lastDay = day; (to || lines).appendChild(el('div', 'day', day)); }
    (to || lines).appendChild(d);
    return d;
  }
  function render() {
    var stay = logEl.scrollTop, stick = near() || !lines.childNodes.length, f = document.createDocumentFragment();
    dirty = false; lastDay = '';
    S.msgs.slice(-shown).forEach(function (m) { put(m, f); });
    lines.textContent = ''; lines.appendChild(f);
    $('more').hidden = S.msgs.length <= shown;
    if (stick) bottom(); else logEl.scrollTop = stay;
  }
  $('more').onclick = function () { var h = logEl.scrollHeight - logEl.scrollTop; shown += PAGE; render(); logEl.scrollTop = logEl.scrollHeight - h; };
  /** 会話には残らない、端末からの知らせ。ボタンを 1 つ付けられる */
  function note(text, bad, label, act) {
    var d = el('div', 'note' + (bad ? ' e' : ''), text), nb = near();
    if (label) { var b = el('button', '', label); b.onclick = function () { act(d); }; d.appendChild(b); }
    lines.appendChild(d); if (nb) bottom();
    if (bad) Voice.sfx('err');
    return d;
  }

  /** 会話には残さない、A.D.A 自身の報告 */
  function report(x, bad) { note(x, bad).classList.add('sys'); if (!bad) Voice.sfx('line'); Voice.say(x); }

  // ───────── グリッチ ─────────
  function glitch(strong) {
    if (!P.fx || calm) return;
    var t = $('mark'), f = $('flash');
    t.classList.remove('g'); void t.getBoundingClientRect(); t.classList.add('g');
    if (strong && P.fx > 1) { f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); Voice.sfx('glitch'); }
  }
  (function again() { setTimeout(function () { if (booted && !document.hidden) glitch(Math.random() < .25); again(); }, 7000 + Math.random() * 11000); })();

  /** 警告。赤くするのは、しばらくのあいだか、次に話すまで */
  var red = 0;
  function calmDown() { clearTimeout(red); document.body.classList.remove('alert'); }
  function alarm() { calmDown(); document.body.classList.add('alert'); red = setTimeout(calmDown, 12000); Voice.sfx('warn'); glitch(false); }

  // ───────── 返事。届いた所から、文字と声にする ─────────
  var HOLD = ['解析中です。', '照合しています。', '検討しています。'], held = 0;
  function env() { return { now: Date.now(), device: Link.device() }; }
  function setBusy(on) { busy = on; if (on) { later = true; } draw(); if (!on) poke(); }
  /** 返事をもらって表示し、会話に残す。失敗したら例外 */
  function answer(ask, loud) {
    var wait = el('div', 'think'), target = '', over = false, said = 0, box = null, face = null, m = { id: Core.newId(), r: 'a', x: '', t: Date.now() };
    for (var i = 0; i < 3; i++) wait.appendChild(el('i'));
    lines.appendChild(wait); bottom();
    document.body.classList.add('thinking');
    skip = halted = false; seen = 0;
    var mine = talk = loud && byVoice && P.voice ? { id: m.id, base: Voice.queued(), ends: [], h: 0 } : null;
    /** 声で待っている人に、届いていることを伝える。はじめは小さな音、長引いたら一言 */
    var hold = mine ? [setTimeout(function () { Voice.sfx('hold'); }, 1500), setTimeout(function () { Voice.say(HOLD[held++ % HOLD.length]); mine.base = Voice.queued(); }, 5500)] : [];
    function ready() { hold.splice(0).forEach(clearTimeout); }
    function speak() {
      if (!loud || halted) return;
      var e = Core.sentenceEnd(target, said, over);
      if (e > said) target.slice(said, e).match(/[\s\S]{1,6}[^。！？!?\n]*[。！？!?\n]*/g).forEach(function (p) { var n = Voice.queued(); Voice.say(p); said += p.length; if (mine) { if (Voice.queued() > n) mine.ends.push(said); else if (mine.ends.length) mine.ends[mine.ends.length - 1] = said; } });
    }
    function begin() {
      if (box) return box;
      ready(); document.body.classList.remove('thinking'); wait.remove();
      if (m.w) alarm(); else Voice.sfx('recv');
      if (P.fx > 1 && Math.random() < .3) glitch(false);
      m.x = ' ';
      var d = face = put(m); if (P.fx && !calm) d.classList.add('gin');
      return (box = type(d.querySelector('.b'), function () { return target; }, function () { return over; }));
    }
    ask.model = P.model;
    return Link.think(ask, function (raw) {
      target = Core.visible(raw);
      if (!box && Core.readReply(raw).warn) m.w = 1;
      if (target) { begin(); speak(); }
    }).then(function (r) { via = r.via; down = ''; return r.text; }, function (e) {
      if (e.code === 'cancelled' && target && (seen || (mine && mine.h))) {   // 途中でやめた。見せた所まで、声なら伝えた所に印を付けて残す
        if (mine && mine.h) { m.h = mine.h; dirty = true; } else target = target.slice(0, seen);
        return (target = target.replace(/\s+$/, '') + '…');
      }
      ready(); wait.remove(); document.body.classList.remove('thinking'); over = true;
      if (box) { target = ''; skip = true; box.then(function () { render(); }); }
      throw e;
    }).then(function (raw) {
      var r = Core.readReply(raw);
      target = r.text || (r.name ? '呼称を更新しました。' : r.goals.length || r.wins.length ? '目標を更新しました。' : r.adds.length || r.drops.length ? '予告を更新しました。' : r.ask.length ? '選択してください。' : '応答データに欠損があります。再送信を要求します。');
      over = true; m.x = target; m.t = Date.now();
      if (r.warn) m.w = 1;
      if (r.ask.length) m.q = r.ask;
      add(m); book(r); save(); hud();
      var shownAll = begin(); speak();
      return shownAll.then(function () { if (dirty) render(); else { offer(face, m); bottom(); } });
    });
  }
  /** 文字送り。get は今見せてよい全文、end は書き終えたか */
  function type(b, get, end) {
    typing = true; b.textContent = '';
    var cur = el('span', 'cur'), i = 0, acc = 0, ticks = 0, last = performance.now();
    return new Promise(function (done) {
      function step(now) {
        var text = get(), slow = /[。、！？!?\n]/.test(text.charAt(i - 1)) ? .35 : 1, n = i;
        acc = Math.min(acc + (now - last) / 1000 * CPS[P.speed] * slow, 60); last = now;
        while (acc >= 1 && n < text.length) { n++; acc--; }
        if (n >= text.length) acc = 0;
        if (halted && !end()) n = i; else if (skip) n = text.length;
        if (n !== i) {
          var nb = near();
          ticks += n - i; seen = i = n;
          b.textContent = text.slice(0, i); b.appendChild(cur);
          if (ticks >= 2 && !skip) { ticks = 0; Voice.sfx('tick'); }
          if (nb) bottom();
        }
        if (!end() || i < get().length) return requestAnimationFrame(step);
        b.textContent = get(); typing = false; done();
      }
      requestAnimationFrame(step);
    });
  }
  logEl.addEventListener('click', function () { if (typing) skip = true; });

  var WHY = { away: '設定を開く', none: '設定を開く', key: '設定を開く', login: '設定を開く', missing: '設定を開く', badkey: '設定を開く' };
  function trouble(e) {
    if (e.code === 'cancelled') return;
    if (WHY[e.code]) down = e.code;
    note(e.message || '通信エラー。再送信してください。', true, WHY[e.code], function () { openDrawer('drawer'); }); hud();
  }
  /** 返事の途中で送られた、次の発言。いまの返事を止めてから送る */
  var next = '', halted = false;
  function halt() { halted = skip = true; Link.stop(); Voice.hush(); }
  /** 返事が終わった。次の発言が待っていれば送って true */
  function free() { var x = next; next = ''; setBusy(false); if (!Voice.speaking()) talk = null; if (x) send(x); return !!x; }
  function send(text, spoken) {
    text = text.trim().slice(0, Core.MAX_TEXT);
    if (!text || busy) return;
    Voice.wake(); Voice.hush(); byVoice = !!spoken; silent = 0; here = true;
    if (fixing) redo();
    calmDown(); Voice.sfx('send');
    var m = add({ id: Core.newId(), r: 'u', x: text, t: Date.now() }), d = put(m);
    bottom(); setBusy(true); save();
    answer(Mind.reply(S, Object.assign(env(), { voice: !!spoken })), true).then(function () { var more = free(); changed(); if (!more) { tidy(10); resumeEar(); } }, function (e) {
      if (e.code === 'cancelled' && next) { save(); free(); return; }        // 返事の前に話し足した。前の発言は残し、続けて答えてもらう
      if (next) { text += '\n' + next; next = ''; }
      S.msgs = S.msgs.filter(function (x) { return x.id !== m.id; }); mark.un = mark.un.filter(function (i) { return i !== m.id; });
      d.remove(); if (S.msgs.length && S.msgs[S.msgs.length - 1].q) render();
      if (!$('in').value) $('in').value = text;
      byVoice = false; save(); trouble(e); setBusy(false); grow(); sync();
    });
  }
  /** A.D.A のほうから話す（あいさつ、途切れたとき）。うまくいかなくても騒がない */
  function open(ask, tell) {
    if (busy) return Promise.resolve();
    setBusy(true);
    return answer(ask, true).then(function () { free(); changed(); }, function (e) { if (tell) trouble(e); free(); });
  }

  // ───────── 予告 ─────────
  function live() { return S.tasks.filter(function (k) { return !k.off && k.at > Date.now() - 86400000; }); }
  function book(r) {
    var now = Date.now(), late = 0, put = 0;
    r.adds.forEach(function (a) {
      if (a.at <= now) { late++; return; }
      if (S.tasks.some(function (k) { return !k.off && k.at === a.at && k.x === a.x; })) return;
      S.tasks.push({ id: Core.newId(now), at: a.at, x: a.x, t: now }); put++;
    });
    r.drops.forEach(function (id) { S.tasks.forEach(function (k) { if (k.id === id) k.off = 1; }); finish(id, true); });
    r.goals.forEach(function (x, n) { aim(x, now + n); });
    r.wins.forEach(function (id) { if (finish(id)) Voice.sfx('ok'); });
    if (r.goals.length || r.wins.length || r.drops.length) fillGoals();
    if (r.name && r.name !== S.name.x) { S.name = { x: r.name, t: now }; $('cs').value = r.name; dirty = true; }
    if (late) note('過ぎた時刻の予告は設定しませんでした。', true);
    if (put && Link.phone && !cfg.notify) note('通知が許可されていないため、アプリを閉じていると予告が届きません。', false, '通知を許可する', function (d) { d.remove(); Link.tell('askNotify'); });
    if (put || r.drops.length) fillTasks();
  }
  /** 目標。終わった印は消せない（つながった先と食い違わないように） */
  function aims() { return S.goals.filter(function (k) { return !k.d; }); }
  function aim(x, t) { if (!aims().some(function (k) { return k.x === x; })) S.goals.push({ id: Core.newId(t), x: x, t: t }); }
  function finish(id, off) { var k = aims().filter(function (g) { return g.id === id; })[0]; if (k) { k.d = Date.now(); if (off) k.off = 1; } return !!k; }

  var DONE = '完了', LATER = '10分後に再通知';
  function bells() {
    var now = Date.now(), due = live().filter(function (k) { return k.at <= now; });
    if (!due.length || busy || typing || (Link.phone && document.hidden)) return;
    if (turn) { if ($('heard').textContent) return; var loop = byVoice; turn.stop(); byVoice = loop; }      // 話している途中なら、終わるまで待つ
    due.forEach(function (k) {
      k.off = 1;
      var m = { id: 'bell-' + k.id, r: 'a', x: '予告の時刻です。' + k.x, t: now - k.at < 90000 ? now : k.at };
      if (now - k.at < 90000) m.q = [DONE, LATER];
      if (S.msgs.some(function (x) { return x.id === m.id; })) return;
      add(m);
      if (now - k.at < 90000) { Voice.sfx('bell'); glitch(true); setTimeout(function () { Voice.say(m.x); }, 700); }
    });
    render(); bottom(); fillTasks(); changed(); hud();
  }
  /** 予告の知らせへの答え。Claude には頼まず、その場で済ませる */
  function rang(m, x) {
    var now = Date.now(), k = S.tasks.filter(function (t) { return 'bell-' + t.id === m.id; })[0], at = now + 600000;
    Voice.wake(); Voice.hush(); poke();
    put(add({ id: Core.newId(now), r: 'u', x: x, t: now }));
    if (x === LATER) S.tasks.push({ id: Core.newId(now), at: at, x: k ? k.x : m.x.replace('予告の時刻です。', ''), t: now });
    var a = put(add({ id: Core.newId(now), r: 'a', x: x === LATER ? '了解。' + hm(at) + 'に再通知します。' : '了解。完了として記録します。', t: now + 1 }));
    Voice.say(a.querySelector('.b').textContent); bottom(); fillTasks(); hud(); changed();
  }
  /** 閉じているあいだに、通知の「10分後に再通知」を押した分を取りこむ */
  function snoozed() {
    if (!Link.phone) return;
    var got = [];
    try { got = JSON.parse(Link.tell('snoozed')); } catch (e) { /* なし */ }
    got.forEach(function (k) {
      var id = 'bell-' + k.from, b = S.msgs.filter(function (m) { return m.id === id; })[0];
      S.tasks.forEach(function (t) { if (t.id === k.from) t.off = 1; });
      if (!S.tasks.some(function (t) { return t.id === k.id; })) S.tasks.push({ id: k.id, at: k.at, x: k.x, t: k.t });
      if (b) delete b.q; else add({ id: id, r: 'a', x: '予告の時刻です。' + k.x + '（10分後に再通知）', t: k.t });
    });
    if (got.length) { save(); if (booted) { if (typing) dirty = true; else render(); fillTasks(); } }
  }

  // ───────── 端末の異常を、自分から知らせる ─────────
  var warned = -1, lostNet = 0;                                      // 電力の知らせを済ませた段、途絶が続いている回数（-1 は知らせた）
  function watch() {
    if (!P.watch || busy || typing || turn || byVoice || document.hidden || Voice.speaking()) return;
    var d = Link.device(), n = d.battery, low = n < 0 || d.charging ? 0 : n <= 10 ? 2 : n <= 20 ? 1 : 0;
    if (warned < 0) warned = low;
    else if (low > warned) { warned = low; report(low > 1 ? '電力、残り' + n + '%。機能の停止が近づいています。充電してください。' : '電力が' + n + '%に低下しました。充電を推奨します。', true); return; }
    else if (warned && d.charging) { warned = 0; report('外部電源を検出。電力の警告を解除します。'); return; }
    if (d.net === '圏外') { if (lostNet >= 0 && ++lostNet > 2) { lostNet = -1; report('通信が途絶しました。回復するまで、応答モジュールは使用できません。', true); } }
    else { if (lostNet < 0) report('通信が回復しました。'); lostNet = 0; }
  }

  // ───────── 記憶 ─────────
  var sorting = false;
  function tidy(n) { if (lost.length || Mind.unsorted(S).length >= n) sort(false); }
  function sort(loud) {
    var fresh = Mind.unsorted(S), out = lost;
    if (sorting) return;
    if (!fresh.length && !out.length) { if (loud) $('memInfo').textContent = '整理する新しい会話はありません。'; return; }
    sorting = true; $('bMemo').disabled = true; $('bMemo').textContent = '整理しています…';
    Link.think(Object.assign(Mind.memo(S, fresh, out), { model: P.model }), null, true).then(function (r) {
      var x = Mind.readMemo(r.text);
      if (!x && !(out.length && /^（?なし）?$/.test(r.text.trim()))) throw new Error('記憶の整理に失敗しました。');
      S.memo = { x: x, t: Date.now(), upto: fresh.length ? fresh[fresh.length - 1].t : S.memo.upto }; lost = lost.slice(out.length);
      changed(); fillMemo(); if (loud) { $('memInfo').textContent = '記憶の整理が完了しました。'; Voice.sfx('ok'); }
    }).catch(function (e) { if (loud) $('memInfo').textContent = e.message; })
      .then(function () { sorting = false; $('bMemo').disabled = false; $('bMemo').textContent = '今すぐ記憶を整理'; });
  }

  // ───────── 途切れたとき、A.D.A から話す ─────────
  var acted = Date.now(), silent = 0;
  function poke() { acted = Date.now(); }
  function tick() {
    if (!booted) return;
    bells(); hud(); watch();
    if (busy || !here || !P.idle || silent >= 3 || document.hidden || down || turn || Voice.speaking() || $('in').value || document.querySelector('aside.open')) return;
    var mins = function () { return (Date.now() - acted) / 60000; }, least = P.idle * (silent + 1) + (Link.phone && cfg.pc ? 1 : 0);   // PC と同時に話しかけないように、スマホは少し待つ
    if (mins() >= least) sync().then(function () { if (busy || down || !here || mins() < least) return; silent++; open(Mind.idle(S, env(), Math.round(mins()), silent > 1)); });
  }

  // ───────── 声で話す ─────────
  var turn = null, told = null;
  function listen() {
    if (turn) return;
    Voice.wake(); Voice.hush(); poke();
    if (told) { told.remove(); told = null; }
    var asks = S.msgs[S.msgs.length - 1] || {};
    $('hopts').hidden = !asks.q; buttons($('hopts'), asks, true);
    $('hear').hidden = false; document.body.classList.add('listening');
    var ended = false, mine = Turn.start({
      listen: Voice.listen, stop: Voice.unlisten,
      show: function (x, soon) { $('heard').textContent = x; $('hear').classList.toggle('soon', soon); $('hsay').textContent = soon ? '続けて話せます。なければ送信します' : '受信中'; $('hacts').hidden = !x; if (x) $('hopts').hidden = true; },
      level: function (n) { $('eye').style.transform = 'scale(' + (1 + Math.max(0, Math.min(1, n)) * 2.2).toFixed(2) + ')'; },
      done: function (x) {
        var s = Core.signal(x), last = S.msgs.filter(function (m) { return m.r === 'a'; }).pop();
        ended = true; closeEar();
        if (s === 'end') { byVoice = false; stay(); report('交信を終了します。'); }
        else if (s === 'again' && last) { byVoice = true; if (last.h) { delete last.h; save(); render(); } Voice.say(last.x, true); }
        else send(x, true);
      },
      over: function (why) {
        var loop = byVoice;
        ended = true; closeEar(); byVoice = false; stay();
        if (why === 'denied') note('マイクが許可されていません。' + (Link.phone ? 'スマホ' : 'ブラウザ') + 'の設定で、A.D.A にマイクを許可してください。', true);
        else if (why === 'net') note('音声認識が通信できません。', true);
        else if (why === 'none') note('この端末では音声認識を使えません。', true);
        else if (why === 'quiet') { Voice.sfx('off'); told = note(loop ? '声が聞こえないため、連続交信を終えました。' : '声を聞き取れませんでした。', false, 'もう一度話す', listen); }
        else if (why === 'away') told = note('画面が閉じたため、聞き取りを終えました。', false, 'もう一度話す', listen);
      }
    });
    if (!ended) turn = mine;
    draw();
  }
  function closeEar() { turn = null; $('hear').hidden = true; document.body.classList.remove('listening'); $('eye').style.transform = ''; draw(); }
  /** 声で話しているあいだと、読み上げているあいだは、画面を消さない */
  var lit = false;
  function stay() { var on = !!turn || Voice.speaking() || (byVoice && (busy || typing)); if (on !== lit) { lit = on; Link.tell('awake', on); } }
  function resumeEar() { if (byVoice && P.loop && cfg.mic && !busy && !typing && !Voice.speaking() && !turn && !document.hidden && !document.querySelector('aside.open')) listen(); stay(); }
  $('hear').onclick = function () { if (turn) turn.stop(); };
  $('hnow').onclick = function (e) { e.stopPropagation(); if (turn) turn.now(); };
  $('hfix').onclick = function (e) { e.stopPropagation(); if (!turn) return; var x = turn.take(); $('in').value = ($('in').value ? $('in').value + '\n' : '') + x; grow(); $('in').focus(); };
  Voice.on('still', function () { return byVoice || !!turn; });
  /** 読み上げが途中で止まった。done は、終わりまで読めた数。読みかけの文までを、伝わった所とする */
  Voice.on('cut', function (done) {
    var t = talk, m; talk = null;
    if (!t) return;
    t.h = done < t.base ? 0 : t.ends[done - t.base] || t.ends[t.ends.length - 1] || 0;
    m = S.msgs.filter(function (x) { return x.id === t.id; })[0];
    if (m && t.h && t.h < m.x.length) { m.h = t.h; save(); if (typing) dirty = true; else render(); }
  });
  /** 話しているあいだ、核の輪を声の波形にする。左右は同じ形 */
  var beating = false;
  function beat() {
    var on = Voice.speaking(), w = on && !turn && !calm ? Voice.wave() : null, top = 0, d = '';
    document.body.classList.toggle('own', !!w);
    if (w) {
      for (var i = 0; i < 96; i++) {
        var v = w[(i <= 48 ? i : 96 - i) * 10], a = i / 48 * Math.PI - Math.PI / 2, q = 54 + Math.max(-16, Math.min(24, v * 70));
        top = Math.max(top, Math.abs(v)); d += (i ? 'L' : 'M') + (Math.cos(a) * q).toFixed(1) + ' ' + (Math.sin(a) * q).toFixed(1);
      }
      $('wave').setAttribute('d', d + 'Z'); $('eye').style.transform = 'scale(' + (1 + Math.min(1, top * 1.6)).toFixed(2) + ')';
    }
    if (on) requestAnimationFrame(beat); else { beating = false; if (!turn) $('eye').style.transform = ''; }
  }
  Voice.on('state', function (on) { if (on && !beating) { beating = true; requestAnimationFrame(beat); } if (!on && !busy) talk = null; document.body.classList.toggle('speaking', on); stay(); if (!on) setTimeout(resumeEar, 250); });
  /** はじめてマイクを使うとき、許可をたずねる画面から戻ってきた */
  Link.on('mic', function (v) { if (v.ok) { cfg = Link.config(); listen(); } else if (!turn) note('マイクが許可されていません。スマホの設定で、A.D.A にマイクを許可してください。', true); });

  // ───────── 入力 ─────────
  function draw() {
    var g = $('go'), what = $('in').value.trim() ? 'send' : busy ? 'halt' : cfg.mic ? 'mic' : 'send';
    g.className = what === 'mic' ? '' : what;
    g.setAttribute('aria-label', { halt: '止める', send: '送信', mic: '話す' }[what]);
    stay();
  }
  function grow() { var i = $('in'); i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight + 2, 140) + 'px'; draw(); }
  $('in').addEventListener('input', function () { poke(); if (!$('in').value) unfix(); grow(); });
  /** スマホのキーボードは、変換の途中だと Enter を改行として送ってくる。送信にそろえる */
  $('in').addEventListener('beforeinput', function (e) { if (Link.phone && /^insert(LineBreak|Paragraph)$/.test(e.inputType)) { e.preventDefault(); go(); } });
  $('in').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); go(); } });
  $('f').addEventListener('submit', function (e) { e.preventDefault(); go(); });
  function go() {
    var i = $('in'), x = i.value;
    if (busy) { if (x.trim()) { next = x; i.value = ''; grow(); } halt(); return; }
    if (x.trim()) { i.value = ''; grow(); send(x); } else if (cfg.mic) listen();
  }

  // ───────── 上の段 ─────────
  function hud() {
    var d = Link.device(), l = $('hLink'), n = live().length, none = Link.phone ? !cfg.pc && !cfg.api : claude && !claude.loggedIn, bad = none || (down && down !== 'away') || (down === 'away' && !(Link.phone && cfg.api));
    l.textContent = none ? '未接続' : bad ? '切断' : 'LINK ' + (Link.phone ? (via || (cfg.pc && !down ? 'pc' : 'api')).toUpperCase() : 'PC');
    l.classList.toggle('off', !!bad);
    $('hPower').textContent = d.battery >= 0 ? '電力 ' + d.battery + '%' + (d.charging ? '+' : '') : '';
    $('hPower').classList.toggle('low', d.battery >= 0 && d.battery <= 20 && !d.charging);
    $('hTasks').hidden = !n; $('hTasks').textContent = '予告 ' + n;
    $('hGoals').hidden = !aims().length; $('hGoals').textContent = '目標 ' + aims().length;
    $('hClock').textContent = hm(Date.now());
  }
  $('hTasks').onclick = function () { openDrawer('drawer'); $('sTasks').scrollIntoView(); };
  $('hGoals').onclick = function () { openDrawer('drawer'); $('sGoals').scrollIntoView(); };

  // ───────── 設定 ─────────
  function openDrawer(id) { ['drawer', 'finder'].forEach(function (d) { $(d).classList.toggle('open', d === id); $(d).inert = d !== id; }); if (id) { if (turn) turn.stop(); Voice.sfx('line'); } }
  function pressed(seg, v) { [].forEach.call(seg.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); }); }
  function fillSettings() {
    [].forEach.call(document.querySelectorAll('.seg[data-k]'), function (g) { var v = P[g.dataset.k]; pressed(g, typeof v === 'boolean' ? +v : v); });
    $('bVoice').classList.toggle('off', !P.voice); $('bVoice').setAttribute('aria-pressed', String(P.voice));
    if (document.activeElement !== $('cs')) $('cs').value = S.name.x;
    $('vRate').value = P.rate; $('vRateV').textContent = P.rate.toFixed(2); $('vPitch').value = P.pitch; $('vPitchV').textContent = P.pitch.toFixed(2); $('vLilt').value = P.lilt; $('vLiltV').textContent = P.lilt.toFixed(2);
    fillMemo(); fillTasks(); fillGoals(); fillLink(); fillTimes();
    $('about').textContent = 'A.D.A ' + (cfg.version || '');
  }
  function fillMemo() {
    if (document.activeElement !== $('memo')) $('memo').value = S.memo.x;
    $('memInfo').textContent = '会話 ' + S.msgs.length + ' 件、記憶 ' + S.memo.x.length + ' 字。' + (Link.phone ? cfg.pc ? 'このスマホと、つないだ PC に保存しています。' : 'このスマホに保存しています。' : 'この PC に保存しています。');
    var b = Core.bond(S.msgs);
    $('bond').textContent = '学習の段階：' + b.name + '（交信 ' + b.days + ' 日、発言 ' + b.talks + ' 回）。交信を重ねると、A.D.A の言葉の選び方が少しずつ変わります。';
  }
  function fillTasks() {
    var box = $('tasks'), all = live();
    box.textContent = '';
    if (!all.length) { box.appendChild(el('p', 'nt', '予告はありません。「10分後に知らせて」のように頼むと、ここに並びます。')); return; }
    all.forEach(function (k) {
      var d = el('div', 'item'), t = el('div'), b = el('button', '', '取り消す');
      t.appendChild(el('time', '', Mind.nowText(k.at))); t.appendChild(document.createTextNode(k.x));
      b.onclick = function () { k.off = 1; fillTasks(); hud(); changed(); };
      d.appendChild(t); d.appendChild(b); box.appendChild(d);
    });
  }
  function fillGoals() {
    var box = $('goals'), left = aims(), won = S.goals.filter(function (k) { return k.d > Date.now() - 86400000 && !k.off; }).slice(-5);
    box.textContent = '';
    if (!left.length && !won.length) box.appendChild(el('p', 'nt', '目標はありません。「牛乳を買うのを覚えておいて」のように頼むと、ここに並びます。'));
    left.concat(won).forEach(function (k) {
      var d = el('div', 'item' + (k.d ? ' won' : '')), t = el('div', '', k.x);
      d.appendChild(t);
      if (!k.d) [['達成', 'ok', false], ['やめる', '', true]].forEach(function (a) {
        var b = el('button', a[1], a[0]);
        b.onclick = function () { finish(k.id, a[2]); if (!a[2]) Voice.sfx('ok'); fillGoals(); hud(); changed(); };
        d.appendChild(b);
      });
      box.appendChild(d);
    });
  }
  $('goalForm').onsubmit = function (e) { e.preventDefault(); var x = $('goalIn').value.trim(); if (!x) return; aim(x, Date.now()); $('goalIn').value = ''; fillGoals(); hud(); changed(); };
  function fillTimes() {
    if (!Link.phone) return;
    var box = $('times');
    box.textContent = '';
    P.times.forEach(function (t, i) {
      var d = el('div', 'item'), f = el('input'), b = el('button', '', '外す');
      f.type = 'time'; f.value = t; f.setAttribute('aria-label', '定期通信の時刻');
      f.onchange = function () { if (f.value) { P.times[i] = f.value.slice(0, 5); save(); } };
      b.onclick = function () { P.times.splice(i, 1); save(); fillTimes(); };
      d.appendChild(f); d.appendChild(b); box.appendChild(d);
    });
    $('bTime').hidden = P.times.length >= 3;
    $('notifyOff').hidden = $('bNotify').hidden = !!cfg.notify;
  }
  $('bTime').onclick = function () { P.times.push(['07:30', '12:30', '21:00'].filter(function (t) { return P.times.indexOf(t) < 0; })[0] || '18:00'); save(); fillTimes(); if (!cfg.notify) Link.tell('askNotify'); };
  $('bNotify').onclick = function () { Link.tell('askNotify'); };

  function fillVoices() {
    var sel = $('vSel'), all = Voice.voices();
    sel.textContent = '';
    (all.length ? all : [['', Link.phone ? '日本語の声が入っていません（スマホの「テキスト読み上げ」で足せます）' : '日本語の声がありません']]).forEach(function (v) { var o = el('option', '', v[1]); o.value = v[0]; sel.appendChild(o); });
    if (all.some(function (v) { return v[0] === P.tone; })) sel.value = P.tone;
    $('vLiltL').hidden = $('vLilt').hidden = sel.value !== 'ada';
  }
  [].forEach.call(document.querySelectorAll('.seg[data-k]'), function (g) {
    g.addEventListener('click', function (e) {
      var b = e.target.closest('button'), k = g.dataset.k; if (!b) return;
      P[k] = typeof P[k] === 'boolean' ? b.dataset.v === '1' : typeof P[k] === 'number' ? +b.dataset.v : b.dataset.v;
      if (k === 'voice' && !P.voice) Voice.hush();
      if (k === 'sfx') Voice.sfx('ok');
      if (k === 'fx') glitch(true);
      if (k === 'idle') silent = 0;
      fillSettings(); save();
    });
  });
  $('bVoice').onclick = function () { P.voice = !P.voice; if (P.voice) Voice.sfx('ok'); else Voice.hush(); fillSettings(); save(); };
  $('vSel').onchange = function () { P.tone = $('vSel').value; fillVoices(); save(); };
  [['vRate', 'rate'], ['vPitch', 'pitch'], ['vLilt', 'lilt']].forEach(function (r) { $(r[0]).oninput = function () { P[r[1]] = +$(r[0]).value; $(r[0] + 'V').textContent = P[r[1]].toFixed(2); save(); }; });
  $('vTest').onclick = function () { Voice.wake(); Voice.hush(); Voice.say('A.D.A、音声出力テスト。この設定で応答します。', true); };
  $('cs').onchange = function () { S.name = { x: $('cs').value.trim().slice(0, Core.MAX_NAME) || 'オペレーター', t: Date.now() }; $('cs').value = S.name.x; render(); changed(); };
  $('memo').onchange = function () { S.memo = { x: $('memo').value.trim().slice(0, Core.MAX_MEMO), t: Date.now(), upto: S.memo.upto }; changed(); fillMemo(); };
  $('bMemo').onclick = function () { sort(true); };
  $('bWipe').onclick = function () { $('bWipe2').hidden = !$('bWipe2').hidden; };
  $('bWipe2').onclick = function () {
    if (busy) return;
    Voice.hush(); Core.wipe(S, Date.now()); mark.un = []; shown = PAGE; $('bWipe2').hidden = true;
    render(); openDrawer(''); glitch(true); note('記憶領域を初期化しました。'); fillSettings(); hud(); changed();
  };
  $('bSet').onclick = function () { cfg = Link.config(); fillVoices(); fillSettings(); openDrawer('drawer'); if (!Link.phone) askPc(); };
  $('bFind').onclick = function () { openDrawer('finder'); find(); $('q').focus(); };
  [].forEach.call(document.querySelectorAll('[data-close]'), function (b) { b.onclick = function () { openDrawer(''); $('bWipe2').hidden = true; }; });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') back(); });

  function find() {
    var q = $('q').value, hit = Core.search(S.msgs, q, 60), box = $('found');
    box.textContent = '';
    if (q.trim() && !hit.length) box.appendChild(el('p', 'nt', '一致する記録はありません。'));
    hit.forEach(function (m) {
      var b = el('button'); b.appendChild(el('span', '', Mind.nowText(m.t) + '　' + (m.r === 'a' ? 'A.D.A' : S.name.x))); b.appendChild(document.createTextNode(m.x.length > 160 ? m.x.slice(0, 160) + '…' : m.x));
      b.onclick = function () {
        var at = S.msgs.indexOf(m); if (at < 0) return;
        shown = Math.max(shown, S.msgs.length - at + 4); render(); openDrawer('');
        var d = lines.querySelectorAll('.msg')[lines.querySelectorAll('.msg').length - (S.msgs.length - at)]; if (d) d.scrollIntoView({ block: 'center' });
      };
      box.appendChild(b);
    });
  }
  $('q').oninput = find;

  // ───────── つなぎ先 ─────────
  function fillLink() {
    var x;
    if (Link.phone) {
      x = cfg.pc && cfg.api ? 'PC につながります。つながらないときは API を使います。' : cfg.pc ? 'PC につながります。PC が起きていて、A.D.A が動いているあいだ使えます。' : cfg.api ? 'API キーで、どこからでも応答します。' : 'まだつながっていません。下のどちらかで、応答できるようになります。';
      $('bUnpair').hidden = !cfg.pc; $('bKeyDel').hidden = !cfg.api;
    } else {
      x = !claude ? '確かめています…' : !claude.found ? 'この PC に Claude Code が見つかりません。' : !claude.loggedIn ? 'Claude にログインしていません。' : 'この PC の Claude が応答します' + (claude.plan ? '（' + claude.plan + ' プラン）' : '') + '。' + (claude.billed ? 'プランではなく API の料金がかかるログインです。' : '');
      $('bLogin').hidden = !(claude && claude.found && !claude.loggedIn);
    }
    $('linkState').textContent = x;
  }
  function askPc() {
    Link.call('GET', 'claude?fresh=1').then(function (c) { claude = c; fillLink(); hud(); }, function () {});
    Link.call('GET', 'phone').then(showPhone, function () {});
  }
  function showPhone(v) {
    pressed($('phoneSeg'), v.on ? 1 : 0);
    $('phoneErr').hidden = !v.error; $('phoneErr').textContent = v.error || '';
    $('phoneBox').hidden = !v.qr;
    if (!v.qr) return;
    var q = $('qr'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    q.setAttribute('viewBox', '0 0 ' + v.qr.size + ' ' + v.qr.size); q.textContent = ''; p.setAttribute('d', v.qr.d); q.appendChild(p);
    $('pairHere').hidden = !/Android/.test(navigator.userAgent);
    $('pairHere').href = 'intent://pair?k=' + encodeURIComponent(v.key) + '&at=' + encodeURIComponent(v.at) + '#Intent;scheme=ada;package=io.github.ksan260307.ada;end';
  }
  $('phoneSeg').onclick = function (e) { var b = e.target.closest('button'); if (b) Link.call('POST', 'phone', { on: b.dataset.v === '1' }).then(showPhone, trouble); };
  $('bRenew').onclick = function () { Link.call('POST', 'phone', { renew: true }).then(showPhone, trouble); };
  $('bLogin').onclick = function () { Link.call('POST', 'claude/login', {}).then(function (r) { $('linkState').textContent = r.opened ? '開いた窓で Claude にログインしてから、この設定を開き直してください。' : 'PC で「claude auth login」を実行してください。'; }, trouble); };
  $('bUnpair').onclick = function () { Link.tell('unpair'); mark = Sync.empty(); mark.un = S.msgs.map(function (m) { return m.id; }); via = ''; cfg = Link.config(); save(); fillSettings(); hud(); };
  $('bKey').onclick = function () {
    var k = $('apiKey').value.trim(); if (!k) return;
    $('bKey').disabled = true; $('linkState').textContent = '確かめています…';
    Link.setKey(k).then(function () { $('apiKey').value = ''; cfg = Link.config(); down = ''; Voice.sfx('ok'); fillSettings(); hud(); hello(); }, function (e) { $('linkState').textContent = e.message; Voice.sfx('err'); }).then(function () { $('bKey').disabled = false; });
  };
  $('bKeyDel').onclick = function () { Link.setKey('').then(function () { via = ''; cfg = Link.config(); fillSettings(); hud(); }); };

  // ───────── Android からの知らせ ─────────
  var asked = null;                                                  // 起動の途中に届いた「つなぐ頼み」。起動が終わってからたずねる
  function askPair(v) {
    if (!booted) { asked = v; return; }
    openDrawer('');
    note('PC（' + v.at.split(',')[0].split(':')[0] + '）からつなぐ頼みが届きました。自分の PC の QR コードを読み取ったときだけ、つないでください。', false, 'この PC とつなぐ', function (d) {
      d.remove();
      if (!Link.tell('pair', v.k, v.at)) { note('つなげませんでした。QR コードを読み取り直してください。', true); return; }
      mark = Sync.empty(); mark.un = S.msgs.map(function (m) { return m.id; }); down = ''; via = ''; cfg = Link.config();
      sync().then(function () {
        if (down) note('PC が応答しません。同じ Wi-Fi につながっているか、PC で A.D.A が動いているかを確かめてください。', true);
        else { Voice.sfx('ok'); glitch(true); note('PC とのリンクを確立しました。'); hello(); }
        fillSettings(); hud(); save();
      });
    });
    bottom();
  }
  Link.on('pair', askPair);
  Link.on('shared', function (v) { if (v.text) { $('in').value = ($('in').value ? $('in').value + '\n' : '') + v.text; grow(); openDrawer(''); } });
  Link.on('config', function () { cfg = Link.config(); fillSettings(); hud(); });
  Link.on('device', hud);
  function resume() {
    if (!booted) return;
    if (Date.now() - acted > 3600000) poke();
    here = true; down = ''; cfg = Link.config(); snoozed(); inbox(); bells(); hud(); sync().then(function () { if (!down || cfg.api) hello(); });
  }
  /** 閉じているあいだに届いた定期通信を、会話に入れる */
  function inbox() {
    if (!Link.phone) return;
    var got = [];
    try { got = JSON.parse(Link.tell('inbox')); } catch (e) { /* なし */ }
    got.forEach(function (m) { add({ id: m.id, r: 'a', x: m.x, t: m.t, c: 1 }); });
    if (got.length) { if (typing) dirty = true; else { render(); bottom(); } changed(); }
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (saveTimer) flush(); if (turn) turn.stop('away'); } else resume(); });
  Link.on('resume', resume);

  function back() {
    if (turn) { turn.stop(); return true; }
    if (document.querySelector('aside.open')) { openDrawer(''); return true; }
    return false;
  }

  // ───────── 起動 ─────────
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, calm ? 0 : ms); }); };
  function bootLine(name, value, bad) {
    var d = el('div', '', ''), b = el('b', bad ? 'ng' : '', value);
    d.appendChild(el('span', '', name)); d.appendChild(b); $('bootlog').appendChild(d); Voice.sfx('line');
  }
  /** はじめてか、3 時間ぶりなら、A.D.A から一言。「A.D.A から話す」がオフなら、はじめてだけ */
  var greeted = 0;
  function hello() {
    var last = S.msgs[S.msgs.length - 1], first = !last && !S.memo.x, now = Date.now();
    if (busy || typing || turn || document.hidden || Voice.speaking() || $('in').value || document.querySelector('aside.open')) return;
    if (!first && (!P.idle || now - (last ? last.t : S.memo.t) < 3 * 3600000 || now - greeted < 600000)) return;
    greeted = now; open(Mind.greet(S, env()), first);
  }
  function boot() {
    var pace = Link.phone && S.msgs.length ? 70 : 230;              // スマホの 2 回目からは手短に
    $('start').hidden = true; Voice.wake(); Voice.sfx('boot'); snoozed(); Core.sweep(S, Date.now());
    var ready = Promise.all([sync(), Link.phone ? null : Link.call('GET', 'claude').then(function (c) { claude = c; }, function () {})]);
    if (!Link.phone) Link.call('GET', 'start').then(function (r) { cfg.version = r.version; }, function () {});
    wait(pace).then(function () { return Link.phone && S.msgs.length ? Promise.race([ready, wait(600)]) : ready; }).then(function () {
      var on = Link.phone ? cfg.pc || cfg.api : claude && claude.loggedIn;
      var steps = [['記憶領域', S.msgs.length + ' 件'], ['応答モジュール', on ? (Link.phone ? (cfg.pc ? 'PC' : 'API') : 'PC') : '未接続', !on], ['音声出力', P.voice ? 'オン' : 'オフ'], ['音声入力', cfg.mic ? '待機' : 'なし'], ['リンク', down || !on ? '単独で起動' : '確立']];
      return steps.reduce(function (p, s) { return p.then(function () { bootLine(s[0], s[1], s[2]); return wait(pace); }); }, Promise.resolve()).then(function () { return wait(pace); }).then(function () {
        booted = true; render(); fillVoices(); fillSettings(); grow(); bottom();
        $('boot').classList.add('gone'); setTimeout(function () { $('boot').hidden = true; }, 500);
        glitch(true); inbox(); bells(); hud(); poke();
        if (!on) note(Link.phone ? '応答モジュールが未接続です。PC か API キーのどちらかをつなぐと、応答を開始します。' : 'Claude につながっていません。', false, '接続を設定する', function () { $('bSet').click(); });
        else if (!down || cfg.api) hello();
        if (asked) askPair(asked);
        if (!Link.phone) $('in').focus();
        setInterval(tick, 3000); setInterval(function () { if (!document.hidden) sync(); }, Link.phone ? 20000 : 4000);
      });
    });
  }
  document.body.classList.toggle('phone', Link.phone);
  if (Link.phone) boot(); else { $('start').hidden = false; $('start').onclick = boot; $('start').focus(); }

  return { native: Link.native, back: back, voicesChanged: fillVoices };
})();
