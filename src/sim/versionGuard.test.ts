import { describe, expect, it } from 'vitest';
import { REGEN_BASELINES, REGEN_ENGINE_GOLDEN, REGEN_LAP_FIXTURE, regenRefusal, staleBaseline } from './versionGuard';

describe('staleBaseline(기준 파일이 지금 물리·SIM_VERSION과 맞는지)', () => {
  it('바뀐 것도 없고 버전도 같으면 문제없다', () => {
    expect(staleBaseline({ savedSim: 3, sim: 3, changed: [] })).toBeUndefined();
  });

  it('물리가 바뀌었는데 버전이 그대로면: 바뀐 것, SIM_VERSION 올리기, 다시 만드는 명령을 말한다', () => {
    const msg = staleBaseline({ savedSim: 3, sim: 3, changed: ['car:mazda-rx7', 'surfaceGrip'] })!;
    expect(msg).toContain('car:mazda-rx7, surfaceGrip');
    expect(msg).toContain('src/sim/version.ts');
    expect(msg).toContain('SIM_VERSION을 하나 올린 뒤(3 → 4)');
    expect(msg).toContain(REGEN_BASELINES);
  });

  it('버전을 올렸으면(바뀐 것이 있든 없든) 다시 만들라고만 한다', () => {
    for (const changed of [[], ['track:coast']]) {
      const msg = staleBaseline({ savedSim: 3, sim: 4, changed })!;
      expect(msg).toContain('3 → 4');
      expect(msg).toContain(REGEN_BASELINES);
      expect(msg).not.toContain('올린 뒤');
    }
  });
});

describe('regenRefusal(기준 파일을 다시 써도 되는지)', () => {
  it('처음 만들 때(저장된 버전 없음)는 쓴다', () => {
    expect(regenRefusal({ savedSim: undefined, sim: 1, changed: ['x'] })).toBeUndefined();
  });

  it('물리가 그대로면(같은 버전) 쓴다 — 각본·경우만 바꾼 경우', () => {
    expect(regenRefusal({ savedSim: 2, sim: 2, changed: [] })).toBeUndefined();
  });

  it('버전을 올렸으면 쓴다', () => {
    expect(regenRefusal({ savedSim: 2, sim: 3, changed: ['car:mazda-rx7'] })).toBeUndefined();
  });

  it('물리가 바뀌었는데 버전이 그대로면 쓰지 않는다(바뀐 것과 할 일을 말한다)', () => {
    const msg = regenRefusal({ savedSim: 2, sim: 2, changed: ['coast'] })!;
    expect(msg).toContain('coast');
    expect(msg).toContain('SIM_VERSION을 하나 올린 뒤(2 → 3)');
  });

  it('버전을 내렸으면 쓰지 않는다', () => {
    expect(regenRefusal({ savedSim: 3, sim: 2, changed: [] })).toContain('내릴 수 없다');
  });
});

describe('REGEN_BASELINES(버전을 올린 뒤 한 번에 다시 만드는 명령)', () => {
  it('지문·기록 도전 기준값 → 키보드 한 바퀴 고정본 → 엔진 간 기준(고정본을 다시 달린다) 순서로 만든다(앞 명령이 실패하면 멈춘다)', () => {
    const steps = REGEN_BASELINES.split(' && ');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1');
    expect(steps[0]).toContain('src/sim/simFingerprint.test.ts src/sim/race/soloGolden.test.ts');
    expect(steps[1]).toBe(REGEN_LAP_FIXTURE);
    expect(REGEN_LAP_FIXTURE).toBe('UPDATE_LAP_FIXTURE=1 npx vitest run --project slow src/sim/race/lapFixture.slow.test.ts');
    expect(steps[2]).toBe(REGEN_ENGINE_GOLDEN);
    expect(REGEN_ENGINE_GOLDEN).toBe('UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/determinism.engines.test.ts');
  });
});
