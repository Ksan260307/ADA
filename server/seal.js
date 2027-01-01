/* スマホのアプリとの暗号。合言葉から、行きと帰りで別の鍵を作り、中身を AES-256-GCM で包む。
   turn（1 回かぎりの整理券）と順番を一緒に封じるので、書きかえ・差しかえ・使い回しは開けるときに分かる */
'use strict';
const { createCipheriv, createDecipheriv, createHmac, randomBytes } = require('node:crypto');

const keyFor = (word, way) => createHmac('sha256', word).update('ada/' + way).digest();

function wrap(key, mark, text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(mark));
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
/** 開けられなければ null */
function open(key, mark, sealed) {
  try {
    const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(mark));
    d.setAuthTag(b.subarray(b.length - 16));
    return Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString('utf8');
  } catch { return null; }
}
module.exports = { keyFor, wrap, open };
