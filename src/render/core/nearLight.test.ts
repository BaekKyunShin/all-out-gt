import { MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { headlightReach, isHeadlightSoft, NEAR_LIGHT, softenHeadlight } from './nearLight';

/** 게임 전조등의 거리 감쇠(Game.ts의 decay 1.6). */
const glare = (d: number): number => headlightReach(d) ** -1.6;

describe('전조등이 가까운 차를 비추는 거리', () => {
  it('먼 차는 실제 거리 그대로 비춘다', () => {
    for (const d of [NEAR_LIGHT.from, 40, 100]) expect(headlightReach(d)).toBe(d);
  });

  it('경계에서 밝기가 튀지 않는다', () => {
    expect(headlightReach(NEAR_LIGHT.from - 1e-6)).toBeCloseTo(NEAR_LIGHT.from, 4);
  });

  it('가까울수록 더 밝다(비춘다는 느낌은 남는다)', () => {
    const at = [0.3, 1, 2, 4, 8, 16, 25].map(glare);
    for (let i = 1; i < at.length; i++) expect(at[i]!).toBeLessThan(at[i - 1]!);
  });

  it('코앞(0.3m)이라도 먼 차의 열 배보다 밝지 않다(그대로 두면 천 배)', () => {
    expect(glare(0.3) / glare(NEAR_LIGHT.from)).toBeLessThan(10);
    expect((0.3 / NEAR_LIGHT.from) ** -1.6).toBeGreaterThan(1000);
  });

  it('전조등 바로 앞(0m)에서도 유한하다', () => {
    expect(Number.isFinite(glare(0))).toBe(true);
  });
});

describe('차 재질 표시', () => {
  it('빛을 받는 재질에 표시를 남기고 그 재질을 돌려준다(원래 정의는 지킨다)', () => {
    const m = new MeshPhysicalMaterial();
    m.defines = { ...m.defines, KEEP: '' };
    expect(isHeadlightSoft(m)).toBe(false);
    expect(softenHeadlight(m)).toBe(m);
    expect(isHeadlightSoft(m)).toBe(true);
    expect(m.defines).toMatchObject({ KEEP: '', PHYSICAL: '' });
  });

  it('빛을 받지 않는 재질은 건드리지 않는다', () => {
    const m = softenHeadlight(new MeshBasicMaterial());
    expect(isHeadlightSoft(m)).toBe(false);
  });

  it('three의 전조등 셰이더 조각에 한 번만 넣는다', () => {
    softenHeadlight(new MeshStandardMaterial());
    softenHeadlight(new MeshStandardMaterial());
    expect(ShaderChunk.lights_pars_begin.split('#ifdef APEX_NEAR_LIGHT').length).toBe(2);
  });
});
