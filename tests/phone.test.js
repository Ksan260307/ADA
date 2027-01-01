/* スマホの通信（Pc.java）を、PC の Java で動かして、本物のサーバーにつなぐ。JDK がある時だけ */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { serve, closeAll, msg, ASK } = require('./lib.js');

const tool = n => { const f = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', n) : n; try { execFileSync(f, ['-version'], { stdio: 'ignore' }); return f; } catch { return ''; } };
const javac = tool('javac');
if (!javac) return void test('スマホの通信', { skip: 'JDK（JAVA_HOME）が要ります' }, () => {});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ada-java-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
test.afterEach(closeAll);
test.before(() => {
  fs.writeFileSync(path.join(dir, 'Main.java'), `package io.github.ksan260307.ada;
    public class Main { public static void main(String[] a) throws Exception {
      final java.io.PrintStream out = new java.io.PrintStream(System.out, true, "UTF-8");
      if (a[0].equals("clean")) { for (int i = 1; i < a.length; i++) out.println("[" + Pc.clean(a[i]) + "]"); return; }
      String body = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(a[2])), "UTF-8");
      try { out.println("at " + Pc.ask(java.util.Arrays.asList(a[0].split(",")), a[1], body, new Pc.Sink() { public boolean line(String s) { out.println(s); return true; } })); } catch (Pc.Trouble t) { out.println("trouble " + t.kind); }
    } }`);
  execFileSync(javac, ['-encoding', 'UTF-8', '-d', dir, path.join(__dirname, '../android/app/src/io/github/ksan260307/ada/Pc.java'), path.join(dir, 'Main.java')]);
});
const java = (...a) => new Promise((ok, no) => execFile(javac.replace(/javac$/, 'java'), ['-XX:TieredStopAtLevel=1', '-cp', dir, 'io.github.ksan260307.ada.Main', ...a], { encoding: 'utf8' }, (e, out) => e ? no(e) : ok(out.trim().split(/\r?\n/))));
let n = 0;
const ask = (at, key, body) => { const f = path.join(dir, 'body' + ++n); fs.writeFileSync(f, JSON.stringify(body)); return java(at, key, f); };

test('暗号で話す。返事は少しずつ届き、会話も合言葉も、通り道からは読めない', async () => {
  const s = await serve({ addresses: async () => ['127.0.0.2'], replies: [['状況、', '良好。']] }), { key, at } = (await s.call('POST', '/api/phone', { on: true })).body;
  const heard = [], tap = net.createServer(c => { const to = net.connect(s.port, '127.0.0.2'); c.on('data', d => { heard.push(d); to.write(String(d).includes('Host:') ? Buffer.from(d.toString('latin1').replace(/Host: [^\r]+/, 'Host: ' + at), 'latin1') : d); }); to.on('data', d => { heard.push(d); c.write(d); }); c.on('close', () => to.destroy()); to.on('close', () => c.destroy()); c.on('error', () => {}); to.on('error', () => {}); });
  await new Promise(ok => tap.listen(0, '127.0.0.1', ok));
  const through = '127.0.0.1:' + tap.address().port, [talk, sync, wrong, none] = await Promise.all([
    ask('127.0.0.9:9,' + through, key, { do: 'think', ...ASK }), ask(through, key, { do: 'sync', msgs: [msg('p1', 'u', 'スマホの秘密', Date.now())] }), ask(at, 'x'.repeat(22), { do: 'sync' }), ask('127.0.0.9:9', key, {})]);
  tap.close();
  assert.deepEqual(talk, ['{"t":"状況、"}', '{"t":"良好。"}', '{"end":"状況、良好。"}', 'at ' + through]);
  assert.equal(JSON.parse(sync[0]).end.at, at); assert.equal(s.app.store.log[0].x, 'スマホの秘密');
  assert.deepEqual(wrong, ['trouble key']); assert.deepEqual(none, ['trouble away']);
  const all = Buffer.concat(heard).toString('utf8'); assert.ok(all.length > 500); for (const secret of [key, 'スマホの秘密', '状況', '良好']) assert.ok(!all.includes(secret), secret);
});
test('前に送ったものを、もう一度送りつけても断る', async () => {
  const { keyFor, wrap } = require('../server/seal.js'), s = await serve({ addresses: async () => ['127.0.0.2'] }), { key, at } = (await s.call('POST', '/api/phone', { on: true })).body;
  const { turn } = await (await fetch(`http://${at}/api/hello`)).json(), body = wrap(keyFor(key, 'app'), turn + '/ask', '{"do":"sync"}'), send = () => fetch(`http://${at}/api/app`, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Ada-Turn': turn }, body }).then(async r => { await r.text(); return r.status; });
  assert.equal(await send(), 200); assert.equal(await send(), 401);
});
test('つなぐ先は、家の中か Tailscale の番地だけ', async () => {
  const out = await java('clean', '192.168.0.5:5317', '10.1.2.3:80', '172.20.0.1:5317', '100.93.1.2:5317', '8.8.8.8:5317', '192.168.0.300:5317', '172.32.0.1:80', '192.168.0.1:99999', 'evil.example:80', '192.168.0.1:80/x', '127.0.0.1:5317');
  assert.deepEqual(out, ['[192.168.0.5:5317]', '[10.1.2.3:80]', '[172.20.0.1:5317]', '[100.93.1.2:5317]', '[]', '[]', '[]', '[]', '[]', '[]', '[]']);
});
