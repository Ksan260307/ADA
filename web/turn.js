/* 声での発言 1 回ぶん。少し黙っても打ち切らず、続きを聞いてから 1 つの文にまとめて渡す。
   聞き取りと時計は外から受け取るので、テストでもそのまま動く */
var Turn = (function () {
  'use strict';
  var GAP = 1500, OPEN = 3000, AGAIN = 1;                            // 続きを待つ間、聞ける状態になるのを待つ上限（ミリ秒）、何も聞こえないときに聞き直す回数

  function join(a, b) {
    if (!a || !b) return a || b;
    if (/[。、！？!?…\s]$/.test(a)) return a + b;
    return a + (/[a-z0-9]$/i.test(a) && /^[a-z0-9]/i.test(b) ? ' ' : '、') + b;
  }
  /** io は { listen(受け口), stop(), show(文, まもなく渡すか), level(大きさ), done(文), over(理由) }。done か over のどちらかが 1 回だけ呼ばれる */
  function start(io, clock) {
    var set = clock ? clock.set : function (f, ms) { return setTimeout(f, ms); }, clear = clock ? clock.clear : function (t) { clearTimeout(t); };
    var held = '', part = '', timer = 0, long = false, hot = false, open = false, left = AGAIN, ended = false;

    function rest() { if (timer) clear(timer); timer = 0; }
    /** もうすぐ渡す。聞き直しの用意ができるまでは、急かさずに待つ */
    function arm() { rest(); timer = set(function () { timer = 0; finish(); }, hot ? GAP : OPEN); io.show(join(held, part), hot); }
    function close() { ended = true; rest(); if (open) { open = false; io.stop(); } }
    function finish() { if (ended) return; var x = join(held, part); close(); io.done(x); }
    function give(why) { if (ended) return; close(); io.over(why); }
    function ear() {
      var mine = {};
      open = mine; part = ''; long = hot = false;
      var live = function () { return !ended && open === mine; };
      io.listen({
        text: function (x) { if (!live() || !x) return; rest(); part = x; io.show(join(held, part), false); },
        /** 聞ける状態になった。続きを待つ間は、ここから数える */
        ready: function () { if (live() && !hot) { hot = true; if (timer) arm(); } },
        /** 話しはじめたらしい。物音のこともあるので、待つのを 1 回だけ延ばす */
        talk: function () { if (live() && timer && !long) { long = hot = true; arm(); } },
        level: function (n) { if (live()) io.level(n); },
        heard: function (x) { if (live()) { held = join(held, x); part = ''; } },
        end: function (why) {
          if (!live()) return;
          open = false;
          if (!why && held) { ear(); if (!ended) arm(); return; }       // 続きがあるかもしれないので、聞きながら待つ
          if (held) { if (!timer) finish(); else if (!hot) { hot = true; arm(); } return; }
          if (why === 'quiet' && left > 0) { left--; ear(); return; }
          give(why || 'quiet');
        }
      });
    }
    io.show('', false);
    ear();
    return {
      /** 待たずに渡す */
      now: function () { if (join(held, part)) finish(); },
      /** 渡すのをやめて、ここまでの文を返す */
      take: function () { var x = join(held, part); if (!ended) give('stop'); return x; },
      stop: function (why) { give(why || 'stop'); }
    };
  }
  return { start: start, join: join, GAP: GAP };
})();
if (typeof module !== 'undefined') module.exports = Turn;
