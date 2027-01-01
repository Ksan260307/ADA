/* QR コードの # から後ろ（合言葉）は、サーバーにも記録にも送られない。アプリに渡すだけ */
(function () {
  var m = /^#k=([\w-]{20,64})$/.exec(location.hash), a = document.getElementById('open'), say = document.getElementById('say');
  history.replaceState(null, '', location.pathname);
  if (!m) { say.textContent = 'PC の A.D.A の設定に出る QR コードを、もう一度読み取ってください。'; return; }
  if (!/Android/.test(navigator.userAgent)) { say.textContent = 'A.D.A のアプリを入れた Android のスマホで開いてください。'; return; }
  a.href = 'intent://pair?k=' + m[1] + '&at=' + location.host + '#Intent;scheme=ada;package=io.github.ksan260307.ada;end';
  a.hidden = false;
})();
