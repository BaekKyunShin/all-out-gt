import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { digest, physicsParts } from './fingerprint';
import { SIM_VERSION } from './version';
import { regenRefusal, staleBaseline } from './versionGuard';

/**
 * 물리 입력 지문: 저장된 조작 기록이 같은 주행을 내는 데 쓰는 데이터 전부를 해시해 simFingerprint.json에 SIM_VERSION과 함께 둔다.
 * 부분(차 12종 보정값 car:<id> · 노면 접지 · 보조 묶음 · 트랙 표본·시작 자리 track:<id> · 물리 상수)은 fingerprint.ts의 physicsInputs.
 * 기준값 시험(race/soloGolden.test.ts)은 911 한 대·마른 노면의 끝 상태만 보므로 다른 차의 스펙·젖은/눈 접지·잔디 마찰이 바뀌어도
 * 깨지지 않는다 — 여기가 그 구멍을 막는다(물리 공식, 곧 코드가 바뀐 것은 기준값이 본다).
 * 해시는 숫자를 float64 비트 그대로(반올림 없이), 객체는 키 순서로 읽는다(fingerprint.ts의 digest): 같은 코드면 실행마다 같다.
 * 다른 엔진(WebKit·파이어폭스)에서도 같은지는 엔진 간 결정론 시험(determinism.engines.test.ts)이 같은 부분으로 본다.
 */
const UPDATE = process.env.UPDATE_SIM_FINGERPRINT === '1';
/** 지문만 다시 만드는 명령(처음 만들 때). SIM_VERSION을 올렸으면 versionGuard의 REGEN_BASELINES로 기준 파일을 모두. */
const REGEN = 'UPDATE_SIM_FINGERPRINT=1 npx vitest run --project unit src/sim/simFingerprint.test.ts';
const FILE = fileURLToPath(new URL('./simFingerprint.json', import.meta.url));

interface Fingerprint {
  /** 만든 때의 SIM_VERSION. */
  sim: number;
  /** parts 전체의 해시. */
  hash: string;
  /** 부분마다의 해시(무엇이 바뀌었는지 알리려고). */
  parts: Record<string, string>;
}

function fingerprint(): Fingerprint {
  const parts = physicsParts();
  return { sim: SIM_VERSION, hash: digest(parts), parts };
}

/** 저장된 지문과 달라진 부분(새로 생기거나 없어진 것 포함). */
function changedParts(saved: Fingerprint | undefined, now: Fingerprint): string[] {
  if (!saved) return Object.keys(now.parts);
  const names = new Set([...Object.keys(saved.parts), ...Object.keys(now.parts)]);
  return [...names].filter((k) => saved.parts[k] !== now.parts[k]).sort();
}

const saved: Fingerprint | undefined = existsSync(FILE) ? (JSON.parse(readFileSync(FILE, 'utf8')) as Fingerprint) : undefined;

describe('물리 입력 지문(차 12종 보정값 · 노면 접지 · 보조 묶음 · 트랙 표본·시작 자리 · 물리 상수)', () => {
  if (UPDATE) {
    it('simFingerprint.json을 다시 쓴다 — 물리 입력이 바뀌었는데 SIM_VERSION이 그대로면 거절한다', () => {
      const now = fingerprint();
      const refusal = regenRefusal({ savedSim: saved?.sim, sim: SIM_VERSION, changed: saved && saved.hash === now.hash ? [] : changedParts(saved, now) });
      if (refusal) throw new Error(refusal);
      writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
    });
    return;
  }

  it('저장된 지문과 같고, 같은 SIM_VERSION으로 만든 것이다(물리 입력이 바뀌면 SIM_VERSION을 올리고 다시 만든다)', () => {
    expect(saved, `src/sim/simFingerprint.json이 없다 — 만든다: ${REGEN}`).toBeDefined();
    const now = fingerprint();
    const changed = saved!.hash === now.hash ? [] : changedParts(saved, now);
    const problem = staleBaseline({ savedSim: saved!.sim, sim: SIM_VERSION, changed });
    if (problem) throw new Error(problem);
  });
});
