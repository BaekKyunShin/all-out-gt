/**
 * `SIM_VERSION` 알림(시험 도우미): 물리 기준 파일 — 물리 입력 지문(`src/sim/simFingerprint.json`)·
 * 기록 도전 기준값(`src/sim/race/soloGolden.json`)·키보드 한 바퀴 조작 고정본(`src/sim/race/lapFixture.json`)·
 * 엔진 간 결정론 기준(`src/sim/determinism.golden.json`) — 은 만든 때의 `SIM_VERSION`을 함께 적는다.
 * 물리(데이터나 코드)가 바뀌었는데 버전이 그대로면 시험이 실패하고, 다시 만들기도 거절한다 → 저장된 조작 기록이 다른 물리로
 * 검증되는 일(1-b 온라인 기록판)을 막는다. 버전을 올리면 기준 파일을 모두 다시 만든다(아래 REGEN_BASELINES 하나).
 * 트랙을 하나 더하는 것은 이미 있는 기록의 물리를 바꾸지 않는다 → 추가로 따로 세고(diffParts), 버전을 그대로 둔 채 기준 파일만 다시 만든다
 * (버전을 올리면 온라인 순위표가 빈다).
 */

/** 키보드 한 바퀴 조작 고정본만 다시 만드는 명령(slow 프로젝트 — 운전자가 결승선까지 다시 돈다). */
export const REGEN_LAP_FIXTURE = 'UPDATE_LAP_FIXTURE=1 npx vitest run --project slow src/sim/race/lapFixture.slow.test.ts';

/**
 * 엔진 간 결정론 기준만 Node에서 다시 만드는 명령(unit 프로젝트 — 브라우저 셋은 이 파일과 견주기만 한다).
 * 고정본을 다시 달린 결과를 담으므로 고정본 다음에 만든다.
 */
export const REGEN_ENGINE_GOLDEN = 'UPDATE_ENGINE_GOLDEN=1 npx vitest run --project unit src/sim/determinism.engines.test.ts';

/**
 * 기준 파일을 모두 다시 만드는 명령(버전을 올린 뒤): 지문·기록 도전 기준값 → 키보드 한 바퀴 고정본 → 엔진 간 기준.
 * `&&`로 이어 앞 단계가 실패(거절)하면 멈춘다.
 */
const REGEN_PRINTS = 'UPDATE_SIM_FINGERPRINT=1 UPDATE_SOLO_GOLDEN=1 npx vitest run --project unit src/sim/simFingerprint.test.ts src/sim/race/soloGolden.test.ts';
export const REGEN_BASELINES = [REGEN_PRINTS, REGEN_LAP_FIXTURE, REGEN_ENGINE_GOLDEN].join(' && ');

/** 트랙만 더했을 때(버전 그대로): 트랙마다 항목이 있는 기준 파일만. 키보드 한 바퀴 고정본은 해안 한 판이라 그대로 둔다. */
export const REGEN_ADDED_TRACK = [REGEN_PRINTS, REGEN_ENGINE_GOLDEN].join(' && ');

/** 기준 파일의 부분(이름 → 해시)과 지금 값의 차이. */
export interface PartsDiff {
  /** 값이 바뀌거나, 없어지거나, 새로 생긴 부분(새 트랙은 빼고). */
  changed: string[];
  /** 기준 파일에 없던 트랙(`track:<id>`). */
  added: string[];
}

export function diffParts(saved: Readonly<Record<string, string>> | undefined, now: Readonly<Record<string, string>>): PartsDiff {
  if (!saved) return { changed: Object.keys(now), added: [] };
  const names = [...new Set([...Object.keys(saved), ...Object.keys(now)])].filter((k) => saved[k] !== now[k]).sort();
  const isAdded = (k: string): boolean => !(k in saved) && k.startsWith('track:');
  return { changed: names.filter((k) => !isAdded(k)), added: names.filter(isAdded) };
}

export interface BaselineCheck {
  /** 기준 파일에 적힌 SIM_VERSION(없으면 처음 만드는 중 — 다시 만들기만). */
  savedSim: number | undefined;
  /** 지금 SIM_VERSION. */
  sim: number;
  /** 기준 파일과 달라진 것의 이름(지문의 부분·기준값의 경우). 비면 물리가 그대로다. */
  changed: readonly string[];
  /** 기준 파일에 없던 트랙(diffParts). 이것만 있으면 버전을 올리지 않는다. */
  added?: readonly string[];
}

const bumpThen = (sim: number): string => `src/sim/version.ts의 SIM_VERSION을 하나 올린 뒤(${sim} → ${sim + 1})`;

/** 기준 파일이 지금 물리·버전과 맞으면 undefined, 아니면 할 일을 담은 실패 문장. */
export function staleBaseline(c: BaselineCheck & { savedSim: number }): string | undefined {
  if (c.savedSim !== c.sim) return `SIM_VERSION이 기준 파일과 다르다(${c.savedSim} → ${c.sim}) — 기준 파일을 모두 다시 만든다: ${REGEN_BASELINES}`;
  if (c.changed.length === 0) {
    if (!c.added?.length) return undefined;
    return `기준 파일에 없는 트랙이 더해졌다(${c.added.join(', ')}) — 이미 있는 기록의 물리는 그대로다. SIM_VERSION은 그대로 두고 기준 파일만 다시 만든다: ${REGEN_ADDED_TRACK}`;
  }
  return `물리가 바뀌었다(바뀐 것: ${c.changed.join(', ')}) — 저장된 조작 기록이 같은 주행을 내지 못한다. ${bumpThen(c.sim)} 기준 파일을 모두 다시 만든다: ${REGEN_BASELINES}`;
}

/** 기준 파일을 다시 써도 되면 undefined, 아니면 거절 이유(쓰지 않는다). 트랙이 더해지기만 한 것(added)은 거절하지 않는다. */
export function regenRefusal(c: BaselineCheck): string | undefined {
  if (c.savedSim === undefined) return undefined;
  if (c.sim < c.savedSim) return `SIM_VERSION(${c.sim})이 기준 파일(${c.savedSim})보다 낮다 — 버전은 내릴 수 없다`;
  if (c.sim === c.savedSim && c.changed.length > 0) {
    return `물리가 바뀌었는데(바뀐 것: ${c.changed.join(', ')}) SIM_VERSION이 그대로라 다시 만들지 않는다 — ${bumpThen(c.sim)} 다시 만든다`;
  }
  return undefined;
}
