import { MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, ShaderChunk } from 'three';
import { describe, expect, it } from 'vitest';
import { SURFACE_GRIP } from '../../data/challenge';
import { keyboardDriver } from '../../sim/ai/keyboardDriver';
import { soloStart, startSoloRun } from '../../sim/race/soloStart';
import { SIM_STEP } from '../../sim/step';
import { emptyInput } from '../../sim/vehicle/types';
import { headlightReach, isHeadlightSoft, NEAR_LIGHT, softenHeadlight, wallDim } from './nearLight';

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

describe('벽을 보고 섰을 때 전조등의 세기', () => {
  /** +Z로 뻗은 길. 벽은 왼쪽(+X) 10m · 오른쪽 8m. */
  const road = { lx: 1, lz: 0, wallLeft: 10, wallRight: 8 };
  const DEG = Math.PI / 180;
  /** 벽에서 gap(m) 떨어진 차가 벽과 deg도를 이룬다(90 = 정면). */
  const facing = (gap: number, deg: number, side: 1 | -1 = 1): number => wallDim({ ...road, lateral: side > 0 ? road.wallLeft - gap : gap - road.wallRight }, side * deg * DEG);
  /** 그때 벽이 받는 빛(전조등 세기 1): 램프는 차 가운데에서 2m 앞, 거리 감쇠는 게임의 1.6제곱. */
  const onWall = (gap: number, deg: number, dim: number): number => (dim * Math.sin(deg * DEG)) / Math.max(0.2, gap / Math.sin(deg * DEG) - 2) ** 1.6;
  const limit = 1 / 12 ** 1.6;

  it('길을 따라 달리면 벽을 스쳐도 그대로다', () => {
    for (const lateral of [-6.8, -3, 0, 5, 8.8]) for (const deg of [-5, -2, 0, 2, 5]) expect(wallDim({ ...road, lateral }, deg * DEG)).toBe(1);
    // 거꾸로 달려도 같다
    expect(wallDim({ ...road, lateral: 5 }, Math.PI)).toBe(1);
  });

  it('벽이 받는 빛은 어디서 어떻게 보고 서도 12m 앞의 벽보다 밝지 않고, 그보다 멀면 낮추지 않는다', () => {
    for (const side of [1, -1] as const) for (let gap = 2.2; gap < 17; gap += 0.4) for (const deg of [10, 20, 35, 60, 90]) {
      const dim = facing(gap, deg, side), d = gap / Math.sin(deg * DEG) - 2;
      expect(onWall(gap, deg, dim), `${gap}m ${deg}도`).toBeLessThanOrEqual(limit * 1.0001);
      if (d >= 12) expect(dim).toBe(1);
    }
    // 그대로 두면 범퍼가 닿은 벽은 12m 앞의 벽보다 수백 배 밝다
    expect(onWall(2.2, 90, 1) / limit).toBeGreaterThan(400);
  });

  it('코앞에서도 꺼지지는 않는다: 벽에 불빛 자국이 남는다', () => {
    expect(onWall(2.3, 90, facing(2.3, 90)) / limit).toBeGreaterThan(0.15);
  });

  it('차가 돌거나 다가가는 동안 튀지 않는다', () => {
    for (let gap = 2.2; gap < 14; gap += 1.3) for (let deg = 1; deg < 90; deg++) expect(Math.abs(facing(gap, deg) - facing(gap, deg + 1))).toBeLessThan(0.2);
    for (const deg of [30, 90]) for (let gap = 2.2; gap < 16; gap += 0.1) expect(Math.abs(facing(gap, deg) - facing(gap + 0.1, deg))).toBeLessThan(0.05);
  });

  it('벽에 걸쳐 있거나 벽 너머에 있어도 0과 1 사이다', () => {
    for (const lateral of [10, 10.4, -8, -9]) for (const yaw of [0, 1, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const dim = wallDim({ ...road, lateral }, yaw);
      expect(dim).toBeGreaterThan(0);
      expect(dim).toBeLessThanOrEqual(1);
    }
  });

  it.each(['coast', 'alpine', 'canyon', 'city'])('평소처럼 한 바퀴를 달리는 동안(%s)에는 전조등이 그대로다', (trackId) => {
    const from = soloStart({ trackId, carId: 'mazda-rx7', surface: 'dry', assists: 0 }), run = startSoloRun(from), input = emptyInput();
    const drive = keyboardDriver(from.env.track, run.vehicle, SURFACE_GRIP.dry);
    let dimmed = 0, seen = 0;
    for (let k = 0; k < 240 / SIM_STEP && !run.finished; k++) {
      drive(k, input);
      run.tick(input);
      seen++;
      if (wallDim(run.vehicle.q, run.vehicle.yaw) < 0.98) dimmed++;
    }
    expect(run.finished).toBe(true);
    expect(dimmed / seen).toBeLessThan(0.001);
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
