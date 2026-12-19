// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { medal } from './medal';

describe('medal', () => {
  it('끈 두 갈래 + 원판 + 별을 그린 SVG 메달, 이름은 화면 읽기 프로그램에', () => {
    const el = medal(document.body, 2);
    expect(el.dataset.place).toBe('2');
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('은메달');
    expect(el.querySelectorAll('.ol-medal__strap')).toHaveLength(2);
    expect(el.querySelector('circle.ol-medal__disc')).not.toBeNull();
    expect(el.querySelector('polygon.ol-medal__star')).not.toBeNull();
    // 메달 안에 순위 숫자를 넣지 않는다 — 숫자는 옆에 따로(사용자 결정 2026-12-13).
    expect(el.textContent).toBe('');
  });

  it('원판 그라데이션 id는 메달마다 달라 한 화면의 여러 메달이 서로의 그라데이션을 가리키지 않는다', () => {
    document.body.replaceChildren();
    const fills = [1, 2, 3, 1].map((p) => medal(document.body, p as 1 | 2 | 3).querySelector('.ol-medal__disc')!.getAttribute('fill'));
    const ids = [...document.querySelectorAll('linearGradient')].map((g) => g.id);
    expect(new Set(ids).size).toBe(4);
    expect(fills).toEqual(ids.map((id) => `url(#${id})`));
  });
});
