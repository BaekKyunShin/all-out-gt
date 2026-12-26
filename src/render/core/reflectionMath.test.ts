import { describe, expect, it } from 'vitest';
import { carEntry, REFLECT_STEPS, acceptHit, contactFactor, coverageRoughness, edgeFade, marchT, streakKernel } from './reflectionMath';

describe('edgeFade (화면 가장자리 페이드)', () => {
  it('화면 가운데는 1, 테두리는 0', () => {
    expect(edgeFade(0.5, 0.5, 0.1)).toBe(1);
    expect(edgeFade(0, 0.5, 0.1)).toBe(0);
    expect(edgeFade(0.5, 1, 0.1)).toBe(0);
    expect(edgeFade(1, 0.3, 0.1)).toBe(0);
  });

  it('테두리에 가까울수록 단조롭게 줄어든다', () => {
    let prev = 1;
    for (let v = 0.5; v <= 1; v += 0.01) {
      const f = edgeFade(0.5, v, 0.1);
      expect(f).toBeLessThanOrEqual(prev + 1e-9);
      prev = f;
    }
  });

  it('페이드 폭 안쪽에서만 줄어든다', () => {
    expect(edgeFade(0.5, 0.85, 0.1)).toBe(1);
    expect(edgeFade(0.5, 0.95, 0.1)).toBeGreaterThan(0);
    expect(edgeFade(0.5, 0.95, 0.1)).toBeLessThan(1);
  });
});

describe('marchT (레이 마칭 표본 간격)', () => {
  it('0에서 시작해 1에서 끝나고 계속 늘어난다', () => {
    let prev = 0;
    for (let i = 0; i < REFLECT_STEPS; i++) {
      const t = marchT(i, REFLECT_STEPS, 0.5);
      expect(t).toBeGreaterThan(prev);
      expect(t).toBeLessThanOrEqual(1);
      prev = t;
    }
    expect(marchT(REFLECT_STEPS - 1, REFLECT_STEPS, 1)).toBeCloseTo(1, 6);
  });

  it('가까운 곳(접촉 반사)을 먼 곳보다 촘촘하게 본다', () => {
    const n = REFLECT_STEPS;
    const first = marchT(1, n, 0) - marchT(0, n, 0);
    const last = marchT(n - 1, n, 0) - marchT(n - 2, n, 0);
    expect(first).toBeLessThan(last / 4);
  });

  it('마지막 간격도 광선 길이의 8% 이하(가는 가로등 기둥을 건너뛰지 않게)', () => {
    const n = REFLECT_STEPS;
    expect(marchT(n - 1, n, 0) - marchT(n - 2, n, 0)).toBeLessThanOrEqual(0.08);
  });

  it('흔들기(jitter)는 한 칸 안에서만 움직인다', () => {
    const n = REFLECT_STEPS;
    for (let i = 0; i < n - 1; i++) expect(marchT(i, n, 0.999)).toBeLessThan(marchT(i + 1, n, 0));
  });
});

describe('acceptHit (광선이 표면을 지나쳤는가)', () => {
  it('광선이 표면 앞에 있으면 맞지 않는다', () => {
    expect(acceptHit(9.5, 10, 0.2)).toBe(false);
  });

  it('표면 바로 뒤(두께 안)면 맞는다', () => {
    expect(acceptHit(10.2, 10, 0.2)).toBe(true);
  });

  it('물체 훨씬 뒤로 지나간 광선(차 뒤 배경)은 맞은 것으로 치지 않는다', () => {
    expect(acceptHit(40, 10, 0.5)).toBe(false);
  });

  it('먼 곳은 두께를 넉넉히 본다(깊이 정밀도·큰 걸음)', () => {
    expect(acceptHit(206, 200, 1)).toBe(true);
    expect(acceptHit(10.6, 10, 0.05)).toBe(false);
  });
});

describe('coverageRoughness (물 덮임 → 반사 흐림)', () => {
  it('고인 물은 거울에 가깝고 축축한 노면은 거칠다', () => {
    expect(coverageRoughness(1)).toBeLessThan(0.08);
    expect(coverageRoughness(0.4)).toBeGreaterThan(0.25);
  });

  it('물이 많을수록 매끈해진다(단조 감소)', () => {
    let prev = Infinity;
    for (let w = 0; w <= 1; w += 0.05) {
      const r = coverageRoughness(w);
      expect(r).toBeLessThanOrEqual(prev + 1e-9);
      prev = r;
    }
  });
});

describe('streakKernel (세로로 길게 번지는 반사)', () => {
  const fov = Math.tan((60 * Math.PI) / 360);

  it('세로가 가로보다 훨씬 길다(스치는 각)', () => {
    const k = streakKernel(0.4, 0.1, 1, fov, 16 / 9);
    expect(k.above + k.below).toBeGreaterThan(6 * k.side);
  });

  it('카메라 쪽(화면 아래)으로 더 길게 번진다: 위쪽 원천을 더 멀리 모은다', () => {
    const k = streakKernel(0.4, 0.15, 1, fov, 16 / 9);
    expect(k.above).toBeGreaterThan(k.below);
  });

  it('거칠수록 길다', () => {
    const smooth = streakKernel(0.1, 0.15, 1, fov, 16 / 9);
    const rough = streakKernel(0.45, 0.15, 1, fov, 16 / 9);
    expect(rough.above).toBeGreaterThan(smooth.above * 4);
  });

  it('고인 물(거칠기 0.05)은 거의 번지지 않는다', () => {
    const k = streakKernel(0.05, 0.15, 1, fov, 16 / 9);
    expect(k.above + k.below).toBeLessThan(0.01);
  });

  it('반사된 물체가 가까우면(접촉) 또렷하다', () => {
    const far = streakKernel(0.4, 0.15, 1, fov, 16 / 9);
    const near = streakKernel(0.4, 0.15, 0.2, fov, 16 / 9);
    expect(near.above).toBeLessThan(far.above * 0.5);
  });

  it('화면의 큰 부분을 넘지 않는다', () => {
    const k = streakKernel(1, 0.02, 1, fov, 16 / 9);
    expect(k.above).toBeLessThanOrEqual(0.3);
    expect(k.side).toBeLessThanOrEqual(0.05);
  });
});

describe('contactFactor (접촉 반사 선명도)', () => {
  it('반사된 물체가 노면에 붙어 있을수록 작다', () => {
    expect(contactFactor(0.5, 10)).toBeLessThan(contactFactor(20, 10));
  });

  it('맞은 것이 없으면(아주 멂) 1', () => {
    expect(contactFactor(1e6, 10)).toBeCloseTo(1, 3);
  });

  it('최소값이 있어 접점에서도 완전히 거울이 되지 않는다', () => {
    expect(contactFactor(0, 10)).toBeGreaterThan(0.05);
  });
});

describe('carEntry (반사 광선이 차 밑이나 차체 아래쪽에 드는 곳)', () => {
  /** 폭 2m · 길이 4.5m인 차. 광선은 차 기준 자리(x 옆 · y 위 · z 앞)에서 앞으로 0.24 기울기로 오른다(게임 시점의 반사 광선). */
  const half = { width: 1, length: 2.25 };
  const n = Math.hypot(1, 0.24);
  const from = (x: number, z: number, dir: [number, number, number] = [0, 0.24 / n, 1 / n]): number => carEntry([x, 0.03, z], dir, half.width, half.length);

  it('범퍼 바로 뒤 노면에서 튄 광선은 얼마 가지 않아 밑바닥에 든다', () => {
    const t = from(0, -2.55);
    expect(t).toBeGreaterThan(0.2);
    expect(t).toBeLessThan(0.8);
  });

  it('차 밑의 노면에서 튄 광선도 든다', () => {
    expect(from(0, -1.5)).toBeGreaterThanOrEqual(0);
  });

  it('멀리서 튄 광선은 이미 높이 올라 차체의 보이는 면에 맞는다 → 여기서는 치지 않는다', () => {
    expect(from(0, -6.5)).toBe(-1);
  });

  it('차 옆 · 차 앞 · 차에서 멀어지는 광선은 들지 않는다', () => {
    expect(from(1.3, -2.55)).toBe(-1);
    expect(from(0, 2.6)).toBe(-1);
    expect(from(0, -2.55, [0, 0.24 / n, -1 / n])).toBe(-1);
  });

  it('차의 모서리는 둥글다: 네모의 귀퉁이에서는 들지 않는다', () => {
    expect(from(0.95, -2.4)).toBe(-1);
  });
});
