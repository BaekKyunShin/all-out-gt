import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** 화면 CSS의 최소 크기는 px가 아니라 --px(tokens.css)로 적는다: 작은 창에서 글자와 칸이 함께 줄어야 겹치지 않는다. */
const ui = join(import.meta.dirname, '..');
const files = readdirSync(ui, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'));

/** 선 굵기(4px 이하)는 줄이지 않는다. */
const FLOOR = /(?:max|clamp)\(\s*([\d.]+)px\s*,/g;
const LEAST = /[\s;{]min-(?:width|height):\s*([\d.]+)px/g;

describe('작은 창에서 함께 주는 최소 크기', () => {
  it.each(files)('%s: 5px 이상의 바닥을 px로 박아 두지 않는다', (file) => {
    const css = readFileSync(join(ui, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const fixed = [...css.matchAll(FLOOR), ...css.matchAll(LEAST)].filter((x) => Number(x[1]) >= 5).map((x) => x[0].trim());
    expect(fixed).toEqual([]);
  });

  it('게임의 첫 로딩 화면(#boot)도 같은 단위로 로고를 놓는다(타이틀이 같은 자리에서 넘겨받는다)', () => {
    const value = (css: string, name: string): string => new RegExp(`${name}:\\s*([^;]+);`).exec(css)![1]!;
    const tokens = readFileSync(join(ui, 'kit/tokens.css'), 'utf8');
    const boot = /#boot \{[^}]*\}/.exec(readFileSync(join(ui, '../../index.html'), 'utf8'))![0];
    for (const name of ['--px', '--u']) expect(value(boot, name), name).toBe(value(tokens, name));
  });
});
