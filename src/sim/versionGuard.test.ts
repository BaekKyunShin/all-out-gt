import { describe, expect, it } from 'vitest';
import { REGEN_ADDED_TRACK, REGEN_BASELINES, REGEN_ENGINE_GOLDEN, REGEN_LAP_FIXTURE, diffParts, regenRefusal, staleBaseline } from './versionGuard';

describe('diffParts(기준 파일과 달라진 부분 가르기)', () => {
  const saved = { 'car:a': '1', 'track:coast': '2', constants: '3' };

  it('저장본에 없던 트랙은 추가로 따로 센다(다른 기록의 물리는 그대로다)', () => {
    expect(diffParts(saved, { ...saved, 'track:alpine': '9' })).toEqual({ changed: [], added: ['track:alpine'] });
  });

  it('값이 바뀌거나 없어진 것, 트랙이 아닌 새 부분은 변경이다', () => {
    expect(diffParts(saved, { 'car:a': 'X', constants: '3', 'car:b': '4' })).toEqual({ changed: ['car:a', 'car:b', 'track:coast'], added: [] });
  });

  it('같으면 둘 다 비고, 저장본이 없으면 모두 변경이다', () => {
    expect(diffParts(saved, { ...saved })).toEqual({ changed: [], added: [] });
    expect(diffParts(undefined, { 'track:coast': '2' })).toEqual({ changed: ['track:coast'], added: [] });
  });
});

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

describe('트랙만 더해졌을 때(온라인 순위표를 지킨다)', () => {
  it('버전은 그대로 두고 기준 파일만 다시 만들라고 한다', () => {
    const msg = staleBaseline({ savedSim: 2, sim: 2, changed: [], added: ['track:alpine'] })!;
    expect(msg).toContain('track:alpine');
    expect(msg).toContain('SIM_VERSION은 그대로');
    expect(msg).toContain(REGEN_ADDED_TRACK);
    expect(msg).not.toContain('올린 뒤');
  });

  it('같은 버전으로 다시 써도 된다', () => {
    expect(regenRefusal({ savedSim: 2, sim: 2, changed: [], added: ['track:alpine'] })).toBeUndefined();
  });

  it('다른 변경이 섞이면 지금처럼 버전을 올리라 하고 다시 쓰기도 거절한다', () => {
    const c = { savedSim: 2, sim: 2, changed: ['car:a'], added: ['track:alpine'] };
    expect(staleBaseline(c)).toContain('SIM_VERSION을 하나 올린 뒤(2 → 3)');
    expect(regenRefusal(c)).toContain('car:a');
  });

  it('다시 만드는 명령은 지문·기록 도전 기준값 → 엔진 간 기준(키보드 고정본은 그대로 둔다)', () => {
    expect(REGEN_ADDED_TRACK.split(' && ')).toEqual([REGEN_BASELINES.split(' && ')[0], REGEN_ENGINE_GOLDEN]);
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
