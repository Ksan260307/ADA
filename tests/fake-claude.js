/* 試験用の、にせの Claude Code。設定ファイルに書いた返事を、本物と同じ形（stream-json）で返す */
'use strict';
const fs = require('node:fs');
const [file, ...args] = process.argv.slice(2), set = JSON.parse(fs.readFileSync(file, 'utf8'));
if (args[0] === 'auth') { console.log(JSON.stringify(set.auth || { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro', email: 'secret@example.com' })); process.exit(0); }
let input = '';
process.stdin.setEncoding('utf8').on('data', d => { input += d; }).on('end', async () => {
  const reply = set.reply, out = o => process.stdout.write(JSON.stringify(o) + '\n');
  fs.writeFileSync(file + '.asked', JSON.stringify({ args, input, system: fs.readFileSync(args[args.indexOf('--system-prompt-file') + 1], 'utf8'), env: Object.keys(process.env).filter(k => /^(ANTHROPIC_|CLAUDE)/i.test(k) && k !== 'CLAUDE_CONFIG_DIR') }));
  out({ type: 'system', subtype: 'init' });
  if (reply.hang) return setInterval(() => {}, 1000);
  if (reply.limit) out({ type: 'rate_limit_event', rate_limit_info: { resetsAt: reply.limit } });
  if (reply.result) return out({ type: 'result', ...reply.result });
  if (reply.error) { process.stderr.write(reply.error); process.exitCode = 1; return; }
  out({ type: 'stream_event', event: { type: 'message_start' } });
  for (const t of reply.parts) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } });
  out({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', result: reply.parts.join('') });
});
