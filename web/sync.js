/* つながった先（PC の A.D.A）と記録を合わせる段取り。通信そのものは Link がする。
   mark は { epoch, seen, un }。相手の記録を何番目まで受け取ったかと、まだ送っていない会話の番号 */
var Sync = (function () {
  'use strict';
  var C = typeof module !== 'undefined' ? require('./core.js') : Core;
  function empty() { return { epoch: '', seen: 0, un: [] }; }
  function clean(m) { return m && typeof m === 'object' ? { epoch: String(m.epoch || ''), seen: m.seen > 0 ? Math.floor(m.seen) : 0, un: Array.isArray(m.un) ? m.un.filter(function (i) { return typeof i === 'string'; }) : [] } : empty(); }

  function ask(s, mark) {
    var un = {};
    mark.un.forEach(function (id) { un[id] = 1; });
    return Object.assign({ do: 'sync', epoch: mark.epoch, seen: mark.seen, msgs: s.msgs.filter(function (m) { return un[m.id]; }) }, C.small(s));
  }
  /** 返事を取りこむ。more なら、もう一度送る（相手がはじめから並べ直していた時） */
  function take(s, mark, sent, reply) {
    var done = {}, before = s.msgs.length, wiped = s.wiped, changed = C.mergeSmall(s, reply), added = C.addMsgs(s, reply.msgs);
    sent.msgs.forEach(function (m) { done[m.id] = 1; });
    if (reply.again) {
      (reply.msgs || []).forEach(function (m) { done[m.id] = 1; });
      mark.un = s.msgs.map(function (m) { return m.id; }).filter(function (id) { return !done[id]; });
    } else mark.un = mark.un.filter(function (id) { return !done[id]; });
    mark.epoch = reply.epoch; mark.seen = reply.seen;
    return { added: added, changed: changed, erased: s.wiped > wiped && before > 0, more: !!reply.again && mark.un.length > 0 };
  }
  return { empty: empty, clean: clean, ask: ask, take: take };
})();
if (typeof module !== 'undefined') module.exports = Sync;
