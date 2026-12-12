import { describe, expect, it } from 'vitest';
import { gameAssets } from './plugin';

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
