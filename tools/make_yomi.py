"""読みの辞書 web/voice/yomi.bin を作る。

もとは Open JTalk 用の NAIST Japanese Dictionary（BSD 3 条項）。できあがった 103 MB の辞書から、
声を作るのに要る「書き方・読み・アクセント・つながり方・出やすさ」だけを取り出し、画面（web/voice/yomi.js）が読める形に詰める。

    python -I tools/make_yomi.py open_jtalk_dic_utf_8-1.11.tar.gz
"""
import gzip
import json
import struct
import sys
import tarfile
from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parent.parent / 'web' / 'voice' / 'yomi.bin'
COST, LOW = 6, 180                                    # 出やすさは 64 きざみ。つながりやすさの下限


def words(raw):
    """MeCab の辞書から (書き方, 何番目から, いくつ) と、ことば 1 つずつの中身を取り出す"""
    size = struct.unpack('<10I', raw[:40])
    trie, toks, text = size[6:9]
    at = 72
    da = np.frombuffer(raw, [('b', '<i4'), ('c', '<u4')], trie // 8, at)
    tok = np.frombuffer(raw, [('l', '<u2'), ('r', '<u2'), ('p', '<u2'), ('c', '<i2'), ('f', '<u4'), ('x', '<u4')], toks // 16, at + trie)
    feat = raw[at + trie + toks:at + trie + toks + text]
    n, base = len(da), da['b'].tolist()
    order = np.argsort(da['c'], kind='stable')
    first = np.searchsorted(da['c'][order], np.arange(n + 1)).tolist()
    order = order.tolist()
    found, level = [], [(0, b'')]
    while level:
        deeper = []
        for i, s in level:
            b = base[i]
            if not 0 < b < n:
                continue
            for q in order[first[b]:first[b + 1]]:
                if q == b and q and base[q] < 0:
                    found.append((s, (-base[q] - 1) >> 8, (-base[q] - 1) & 255))
                elif 0 < q - b <= 256:
                    deeper.append((q, s + bytes([q - b - 1])))
        level = deeper

    def info(i):
        f = int(tok['f'][i])
        return int(tok['l'][i]), int(tok['c'][i]), feat[f:feat.index(b'\0', f)].decode('utf-8').split(',')
    return [(s.decode('utf-8'), *info(i)) for s, at, k in found for i in range(at, at + k)]


def accent(text):
    """「2/4」は 4 拍の 2 拍め。「0/4:0/2」のように分かれているものは 1 つにまとめる"""
    acc = mora = 0
    for part in text.split(':'):
        a, m = (int(x) if x.isdigit() else 0 for x in part.split('/'))
        if a and not acc:
            acc = mora + a
        mora += m
    return min(acc, 255)


def front(strings):
    """前のことばと同じ出だしを省く"""
    same, more, rest, prev = bytearray(), bytearray(), [], ''
    for s in strings:
        k = 0
        while k < len(s) and k < len(prev) and s[k] == prev[k]:
            k += 1
        same.append(k)
        more.append(len(s) - k)
        rest.append(s[k:])
        prev = s
    return bytes(same), bytes(more), ''.join(rest)


def main(source):
    with tarfile.open(source) as t:
        part = {m.name.split('/')[-1]: t.extractfile(m).read() for m in t if m.isfile()}
    kinds = [line.split(' ', 1)[1].split(',')[:7] for line in part['left-id.def'].decode('utf-8').strip().split('\n')]
    rows = {}
    for s, kind, cost, f in words(part['sys.dic']):
        say = f[8].replace(':', '')
        if not s or len(s) > 60 or not say or say == '*' or max(s) > '\uffff':      # 2 文字ぶんの番号を使う珍しい漢字は、数がずれるので入れない
            continue
        if (s, kind) not in rows or cost < rows[s, kind][0]:
            rows[s, kind] = (cost, say, accent(f[9]), f[10])
    keys = sorted(rows, key=lambda k: (k[0].encode('utf-16-be'), rows[k][0]))
    surf, count = [], bytearray()
    for s, _ in keys:
        if surf and surf[-1] == s:
            count[-1] += 1
        else:
            surf.append(s)
            count.append(1)
    got = [rows[k] for k in keys]
    rules = sorted({r[3] for r in got})
    kana = sorted({c for r in got for c in r[1]})
    assert len(rules) < 256 and len(kana) < 256
    code = {c: i for i, c in enumerate(kana)}
    wide = lambda text: (lambda u: [(u >> 8).astype('u1').tobytes(), (u & 255).astype('u1').tobytes()])(np.frombuffer(text.encode('utf-16-le'), '<u2'))
    a, b, c = front(surf)
    d, e, g = front([r[1] for r in got])
    kind = np.array([k[1] for k in keys], '<u2')
    n = struct.unpack('<H', part['matrix.bin'][:2])[0]
    join = np.frombuffer(part['matrix.bin'], '<i2', offset=4).reshape(n, n).astype(int)     # [次のことばの左][前のことばの右]
    join = np.clip((join + 32) >> COST, -LOW, 255 - LOW) + LOW
    join = np.diff(join, axis=0, prepend=0).astype('u1')
    parts = [a, b, *wide(c), bytes(count), d, e, bytes(code[x] for x in g), (kind >> 8).astype('u1').tobytes(), (kind & 255).astype('u1').tobytes(),
             np.clip((np.array([r[0] for r in got]) + 32 >> COST) - 60, -128, 127).astype('i1').tobytes(),
             bytes(r[2] for r in got), bytes(rules.index(r[3]) for r in got), join.tobytes()]
    unknown = {}
    for s, k, cost, f in words(part['unk.dic']):
        if s not in unknown or cost < unknown[s][1]:
            unknown[s] = [k, cost >> COST]
    head = json.dumps({'kinds': kinds, 'rules': rules, 'kana': ''.join(kana), 'unknown': unknown, 'low': LOW, 'parts': [len(p) for p in parts]}, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    body = struct.pack('<I', len(head)) + head + b''.join(parts)
    OUT.write_bytes(gzip.compress(body, 9, mtime=0))
    print(f'{len(surf)} 語 {len(keys)} 件、{OUT.stat().st_size / 1e6:.1f} MB（広げると {len(body) / 1e6:.1f} MB）')


if __name__ == '__main__':
    main(sys.argv[1])
