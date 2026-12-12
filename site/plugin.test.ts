import { describe, expect, it } from 'vitest';
import { CARS } from '../src/data/cars';
import { gameAssets, renderCars } from './plugin';

describe('gameAssets', () => {
  it('게임 HTML에서 첫 화면이 받는 /assets/ 스크립트·미리 받는 모듈·스타일만 고른다', () => {
    const html = `
      <script type="module" crossorigin src="/assets/index-AbC12345.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/three-XyZ98765.js">
      <link rel="stylesheet" crossorigin href="/assets/index-Qq11Ww22.css">
      <link rel="icon" href="/favicon.svg">
      <script type="module" src="https://example.com/x.js"></script>`;
    expect(gameAssets(html)).toEqual(['/assets/index-AbC12345.js', '/assets/three-XyZ98765.js', '/assets/index-Qq11Ww22.css']);
  });
});

describe('renderCars', () => {
  const html = renderCars();
  it('게임의 차를 모두 그리고, 각각 그 차로 바로 시작하는 링크다', () => {
    const links = [...html.matchAll(/href="\/play\/\?car=([^"]+)"/g)].map((m) => decodeURIComponent(m[1]!));
    expect(links.sort()).toEqual(CARS.map((c) => c.id).sort());
  });
  it('S 클래스가 맨 앞에 온다', () => {
    const first = /data-class="([SAB])"/.exec(html)?.[1];
    expect(first).toBe('S');
  });
  it('보이는 글자와 다른 접근성 이름을 덧씌우지 않는다', () => {
    expect(html).not.toContain('aria-label');
  });
});
