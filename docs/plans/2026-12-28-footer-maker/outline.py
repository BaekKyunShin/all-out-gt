#!/usr/bin/env python3
"""랜딩 바닥글의 이름 그림(site/index.html `.foot__by svg`)을 다시 뽑는다. 저장소 뿌리에서:

    python3 docs/plans/2026-12-28-footer-maker/outline.py      (fontTools · brotli 필요)

글꼴은 Zalando Sans SemiExpanded(OFL — 게임 UI의 차 이름과 같은 글꼴)의 윤곽이고, k · K · y만 새로 그린다:
k와 K의 꺾인 획을 기둥에서 조금 떼어 곧은 화살(45도)로, y는 꼬리의 갈고리를 없애 한 획으로 곧게.
그림의 폭 140이 로고의 폭이다. 「A game by」는 로고 윗줄(ALL)의 밑줄에, 이름은 아랫줄(OUT)의 밑줄에 선다.
"""
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

FONT = 'node_modules/@fontsource-variable/zalando-sans-semiexpanded/files/zalando-sans-semiexpanded-latin-wght-normal.woff2'
LOGO = 140  # 로고 폭 = 이름 폭
BOTTOM = LOGO * 250 / 799  # OUT의 밑줄(로고 그림의 아래 10은 그림자 자리)
ALL = LOGO * 0.148  # ALL의 밑줄
WEIGHT, SMALL_WEIGHT, SMALL = 420, 400, 0.66  # 이름 굵기 · 앞줄 굵기 · 앞줄 크기(이름의 배수)
GAP = 1.15  # 화살과 기둥 사이(px)


def load(weight):
    return instantiateVariableFont(TTFont(FONT), {'wght': weight})


def bounds(font, glyph):
    pen = BoundsPen(font.getGlyphSet())
    font.getGlyphSet()[glyph].draw(pen)
    return pen.bounds


def straight_y(x_height, left, right, slope=0.432, drop=190, start=466):
    """두 획이 같은 기울기로 만나는 y. 긴 획이 그대로 꼬리가 된다."""
    inner, outer = (start - 12 - left) / (2 * slope), (start - 12) / (2 * slope)
    return [[(12, x_height), (12 + left, x_height), (12 + left + slope * inner, x_height - inner), (start, x_height), (start + right, x_height),
             (start + right - slope * (x_height + drop), -drop), (start - slope * (x_height + drop), -drop), (12 + slope * outer, x_height - outer)]]


def arrows(font, px):
    """기둥 하나 + 45도 화살 하나로 그린 k · K."""
    left, _, right, _ = bounds(font, 'l')
    stem, gap, x_height = right - left, GAP * 1000 / px, font['OS/2'].sxHeight
    thick = stem * 0.93
    wide = thick * 2 ** 0.5

    def letter(x, tall, height):
        a, s = height * 0.5214, x + stem + gap
        return [[(x, 0), (x, tall), (x + stem, tall), (x + stem, 0)],
                [(s, a), (s + height - a, height), (s + height - a + wide, height), (s + wide, a), (s + wide + a, 0), (s + a, 0)]]
    return {'k': letter(67, 714, x_height), 'K': letter(80, 714, 714), 'y': straight_y(x_height, 99, 91)}


def kern(font, a, b):
    table = font['GPOS'].table
    lookups = sorted({i for f in table.FeatureList.FeatureRecord if f.FeatureTag == 'kern' for i in f.Feature.LookupListIndex})
    for i in lookups:
        for st in table.LookupList.Lookup[i].SubTable:
            st = st.ExtSubTable if st.LookupType == 9 else st
            if st.LookupType != 2 or a not in st.Coverage.glyphs:
                continue
            if st.Format == 1:
                hit = [r for r in st.PairSet[st.Coverage.glyphs.index(a)].PairValueRecord if r.SecondGlyph == b]
                if hit:
                    return getattr(hit[0].Value1, 'XAdvance', 0) or 0
            else:
                value = st.Class1Record[st.ClassDef1.classDefs.get(a, 0)].Class2Record[st.ClassDef2.classDefs.get(b, 0)].Value1
                if value and getattr(value, 'XAdvance', 0):
                    return value.XAdvance
    return 0


def num(v):
    s = f'{v:.2f}'.rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def line(font, text, px, base, custom, track, spaces={}, pairs={}):
    """한 줄의 윤곽과 폭(px). 첫 글자의 왼쪽 끝이 0이다."""
    glyphs, cmap, k, d = font.getGlyphSet(), font.getBestCmap(), px / 1000, []
    names = [cmap[ord(c)] for c in text]
    x, end = -bounds(font, names[0])[0] * k, 0
    for i, (c, name) in enumerate(zip(text, names)):
        at = lambda p: f'{num(x + p[0] * k)} {num(base - p[1] * k)}'
        if c in custom:
            for shape in custom[c]:
                d.append('M' + 'L'.join(at(p) for p in shape) + 'Z')
            end = x + max(p[0] for shape in custom[c] for p in shape) * k
        else:
            pen = DecomposingRecordingPen(glyphs)
            glyphs[name].draw(pen)
            for op, args in pen.value:
                if op in ('moveTo', 'lineTo'):
                    d.append(('M' if op == 'moveTo' else 'L') + at(args[0]))
                elif op == 'qCurveTo':
                    for n in range(len(args) - 1):
                        last = n == len(args) - 2
                        to = args[n + 1] if last else ((args[n][0] + args[n + 1][0]) / 2, (args[n][1] + args[n + 1][1]) / 2)
                        d.append('Q' + at(args[n]) + ' ' + at(to))
                elif op == 'closePath':
                    d.append('Z')
            box = bounds(font, name)
            end = x + box[2] * k if box else end
        x += ((spaces.get(i, glyphs[name].width) if c == ' ' else glyphs[name].width) + track + pairs.get(i, 0)) * k
        if i + 1 < len(names):
            x += kern(font, name, names[i + 1]) * k
    return ''.join(d), end


def main():
    name, small = load(WEIGHT), load(SMALL_WEIGHT)
    draw = lambda px: line(name, 'Baek Kyun Shin', px, BOTTOM, arrows(name, px), 4, {4: 238, 9: 246}, {1: -7, 5: -2})
    low, high = 8, 60
    for _ in range(40):
        px = (low + high) / 2
        low, high = (px, high) if draw(px)[1] < LOGO else (low, px)
    first, _ = line(small, 'A game by', px * SMALL, ALL, {'y': straight_y(514, 102, 93)}, 5)
    print(f'<svg viewBox="0 0 {LOGO} {num(BOTTOM)}" aria-hidden="true"><path class="foot__by-small" d="{first}" /><path d="{draw(px)[0]}" /></svg>')


if __name__ == '__main__':
    main()
