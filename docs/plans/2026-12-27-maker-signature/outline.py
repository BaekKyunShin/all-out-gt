"""
크레딧의 서명 「Baek Kyun Shin」을 그림으로 뽑는다: Oooh Baby(OFL) 글자의 윤곽을 낱말 사이 없이 붙이고, 첫 글자를 키우고, 살짝 기울인다.
게임에는 이 윤곽만 넣고 글꼴 파일은 넣지 않는다(src/ui/menu/screens/makerSignature.ts — 이름이나 모양을 바꿀 때 다시 뽑아 붙인다).

실행: pip install fonttools
      python3 docs/plans/2026-12-27-maker-signature/outline.py <OoohBaby-Regular.ttf>
글꼴: https://fonts.google.com/specimen/Oooh+Baby (버전 1.011로 뽑았다)
"""
import math
import sys

from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

# (글자, 크기 배율, 앞 글자와의 틈) — 틈은 기본 글자 크기에 대한 비율이고, 빼면 앞 글자에 붙는다.
RUNS = [('B', 1.36, 0.0), ('aek', 1.0, -0.02), ('K', 1.26, 0.01), ('yun', 1.0, -0.03), ('S', 1.36, 0.01), ('hin', 1.0, -0.03)]
WIDTH = 2460  # 서명의 폭(진행 폭). 화면에서는 246u라 1이 0.1u다
TILT = 2.5  # 오른쪽이 올라간 각도(°)

font = TTFont(sys.argv[1])
glyphs, cmap, metrics, upm = font.getGlyphSet(), font.getBestCmap(), font['hmtx'], font['head'].unitsPerEm

# 1) 기본 글자 크기를 1로 놓고 글자마다 자리와 크기를 정한다
placed, x = [], 0.0
for text, size, gap in RUNS:
    x += gap
    for ch in text:
        name = cmap[ord(ch)]
        placed.append((name, x, size))
        x += metrics[name][0] / upm * size
k = WIDTH / x  # 기본 글자 크기

# 2) 밑줄(기준선)의 가운데를 축으로 기울인 화면 좌표(y는 아래로)
cos, sin = math.cos(math.radians(TILT)), math.sin(math.radians(TILT))


def place(p, at, size):
    px, py = (at + p[0] / upm * size) * k - WIDTH / 2, -p[1] / upm * size * k
    return px * cos + py * sin, -px * sin + py * cos


contours = []
for name, at, size in placed:
    pen = DecomposingRecordingPen(glyphs)
    glyphs[name].draw(pen)
    for op, pts in pen.value:
        pts = [place(p, at, size) for p in pts]
        if op == 'moveTo':
            contours.append([('M', pts)])
        elif op == 'lineTo':
            contours[-1].append(('L', pts))
        elif op == 'qCurveTo':
            contours[-1] += [('Q', list(seg)) for seg in decomposeQuadraticSegment(pts)]
        elif op != 'closePath':
            raise SystemExit(f'모르는 획: {op}')

# 3) 칠한 자리의 끝(곡선 위의 점으로 잰다)
ink = []
for c in contours:
    at = c[0][1][0]
    ink.append(at)
    for op, pts in c[1:]:
        if op == 'Q':
            for t in (i / 16 for i in range(1, 17)):
                ink.append(tuple((1 - t) ** 2 * at[i] + 2 * t * (1 - t) * pts[0][i] + t * t * pts[1][i] for i in (0, 1)))
        else:
            ink.append(pts[0])
        at = pts[-1]
left, right = min(p[0] for p in ink), max(p[0] for p in ink)
top, bottom = min(p[1] for p in ink), max(p[1] for p in ink)

# 4) 왼쪽 끝을 0으로 옮겨 정수의 상대 좌표로 적는다(반올림이 쌓이지 않게 절대 좌표를 반올림한 뒤 뺀다)
out = []
for c in contours:
    cur, last = None, ''
    for op, pts in c:
        q = [(round(p[0] - left), round(p[1])) for p in pts]
        if op == 'M':
            out.append(f'M{q[0][0]} {q[0][1]}')
        else:
            if q[-1] == cur and op == 'L':
                continue
            nums = [v - cur[i % 2] for i, v in enumerate(sum(q, ()))]
            body = ''.join(('' if (i == 0 or n < 0) else ' ') + str(n) for i, n in enumerate(nums))
            out.append((op.lower() if op != last else ('' if body[0] == '-' else ' ')) + body)
        cur, last = q[-1], op
    out.append('z')
print(f'w={round(right - left)} up={math.ceil(-top)} down={math.ceil(bottom)} (진행 폭 {WIDTH}, 기본 글자 {k:.1f})', file=sys.stderr)
print(''.join(out))
