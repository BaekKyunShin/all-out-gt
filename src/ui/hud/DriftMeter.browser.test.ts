import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud } from './Hud';
import type { DriftHudState, HudState } from './types';

const DT = 1 / 60;

function state(over: Partial<HudState> = {}): HudState {
  return {
    speedKmh: 120,
    gear: 3,
    rpm: 5000,
    idleRpm: 900,
    redlineRpm: 8000,
    electric: false,
    limiter: false,
    nitro: 0.5,
    nitroActive: false,
    gLong: 0,
    gLat: 0,
    drifting: false,
    driftAngleDeg: 0,
    lap: 1,
    totalLaps: 3,
    lapTimeMs: 0,
    ...over,
  };
}

function drift(over: Partial<DriftHudState> = {}): DriftHudState {
  return { points: 0, combo: 1, comboProgress: 0, grace: 0, sliding: false, ...over };
}

let host: HTMLDivElement;
let hud: Hud;
const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const text = (sel: string): string => q(sel).textContent ?? '';
const has = (sel: string, cls: string): boolean => q(sel).classList.contains(cls);
const finishAll = (sel: string): void => {
  for (const a of q(sel).getAnimations({ subtree: true })) a.finish();
};

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  document.body.appendChild(host);
  hud = new Hud(host);
});

afterEach(() => {
  hud.dispose();
  host.remove();
});

describe('드리프트 계기', () => {
  it('점수가 쌓이기 전에는 보이지 않는다', () => {
    hud.update(state(), [], DT);
    expect(has('.hud-dm', 'is-live')).toBe(false);
    hud.update(state({ drift: drift(), drifting: true, driftAngleDeg: 20 }), [], DT);
    expect(has('.hud-dm', 'is-live')).toBe(false);
  });

  it('드리프트 중에는 점수·배수·각도와 다음 배수까지의 진행을 보여 준다', () => {
    hud.update(state({ drift: drift({ points: 12345.6, combo: 3, comboProgress: 0.5, grace: 1, sliding: true }), driftAngleDeg: -33.6 }), [], DT);
    expect(has('.hud-dm', 'is-live')).toBe(true);
    expect(text('.hud-dm__score')).toBe('12,346');
    expect(text('.hud-dm__x')).toBe('×3');
    expect(text('.hud-dm__angle')).toBe('34°');
    expect(q('.hud-dm__ring').getAttribute('stroke-dasharray')).toBe('50 100');
    expect(q('.hud-dm').dataset.combo).toBe('3');
  });

  it('미끄럼이 멈추면 확정까지 남은 여유 막대가 줄어든다', () => {
    hud.update(state({ drift: drift({ points: 500, grace: 1, sliding: true }) }), [], DT);
    expect(q('.hud-dm__grace-fill').style.transform).toBe('scaleX(1)');
    expect(has('.hud-dm', 'is-draining')).toBe(false);
    hud.update(state({ drift: drift({ points: 500, grace: 0.4, sliding: false }) }), [], DT);
    expect(q('.hud-dm__grace-fill').style.transform).toBe('scaleX(0.4)');
    expect(has('.hud-dm', 'is-draining')).toBe(true);
  });

  it.each(['banked', 'failed'] as const)('차끼리 부딪혀 잠깐 미끄러진 것(50점 아래)은 알리지 않는다: %s', (kind) => {
    hud.driftEvent({ kind, points: 49, combo: 1 });
    hud.update(state({ drift: drift() }), [], DT);
    expect([q('.hud-dm__pop').hidden, has('.hud-dm', 'is-live')]).toEqual([true, false]);
    hud.driftEvent({ kind, points: 50, combo: 1 });
    hud.update(state({ drift: drift() }), [], DT);
    expect([q('.hud-dm__pop').hidden, has('.hud-dm', 'is-live')]).toEqual(kind === 'banked' ? [false, false] : [true, true]);
  });

  it('확정되면 큰 +점수와 등급이 튀어나와 니트로 게이지로 날아가고, 도착하면 게이지가 번쩍인다', async () => {
    hud.update(state({ drift: drift({ points: 2400, combo: 3, grace: 0.05 }) }), [], DT);
    hud.driftEvent({ kind: 'banked', points: 2400, combo: 3 });
    hud.update(state({ drift: drift() }), [], DT);
    expect(has('.hud-dm', 'is-live')).toBe(false);
    expect(q('.hud-dm__pop').hidden).toBe(false);
    expect(text('.hud-dm__gain')).toBe('+2,400');
    expect(text('.hud-dm__grade')).toBe('INSANE DRIFT');
    // 마지막 키프레임은 게이지 쪽(오른쪽 아래)이다.
    const [fly] = q('.hud-dm__pop').getAnimations();
    const frames = (fly!.effect as KeyframeEffect).getKeyframes();
    const end = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(String(frames.at(-1)!.transform))!;
    expect(Number(end[1])).toBeGreaterThan(100);
    expect(Number(end[2])).toBeGreaterThan(100);
    finishAll('.hud-dm__pop');
    // 애니메이션 종료 알림은 비동기라, 고정 시간 대신 도착 처리가 끝날 때까지 기다린다(부하가 크면 30ms로는 모자람).
    await vi.waitFor(() => expect(q('.hud-dm__pop').hidden).toBe(true));
    expect(q('.hud-nitro').getAnimations().length).toBeGreaterThan(0);
  });

  it('벽에 부딪혀 잃으면 잃은 점수와 함께 빨간 DRIFT FAILED를 잠깐 띄운다', () => {
    hud.update(state({ drift: drift({ points: 1500, combo: 2, grace: 1, sliding: true }) }), [], DT);
    hud.driftEvent({ kind: 'failed', points: 1500, combo: 2 });
    hud.update(state({ drift: drift() }), [], DT);
    expect(has('.hud-dm', 'is-live')).toBe(true);
    expect(has('.hud-dm', 'is-failed')).toBe(true);
    expect(text('.hud-dm__tag')).toBe('DRIFT FAILED');
    expect(text('.hud-dm__score')).toBe('1,500');
    for (let i = 0; i < 120; i++) hud.update(state({ drift: drift() }), [], DT);
    expect(has('.hud-dm', 'is-live')).toBe(false);
    expect(has('.hud-dm', 'is-failed')).toBe(false);
  });

  it('실패 표시 중에 새 드리프트가 시작되면 바로 새 점수를 보여 준다', () => {
    hud.driftEvent({ kind: 'failed', points: 900, combo: 1 });
    hud.update(state({ drift: drift() }), [], DT);
    hud.update(state({ drift: drift({ points: 40, grace: 1, sliding: true }) }), [], DT);
    expect(has('.hud-dm', 'is-failed')).toBe(false);
    expect(text('.hud-dm__tag')).toBe('DRIFT');
    expect(text('.hud-dm__score')).toBe('40');
  });

  it('계기가 떠 있으면 속도계 옆 작은 DRIFT 태그는 겹치지 않게 숨긴다', () => {
    hud.update(state({ drifting: true, driftAngleDeg: 25, drift: drift() }), [], DT);
    expect(has('.hud-drift', 'is-on')).toBe(true);
    hud.update(state({ drifting: true, driftAngleDeg: 25, drift: drift({ points: 300, grace: 1, sliding: true }) }), [], DT);
    expect(has('.hud-drift', 'is-on')).toBe(false);
  });

  it('값이 그대로면 프레임마다 DOM을 건드리지 않는다', () => {
    const s = state({ drift: drift({ points: 777, combo: 2, comboProgress: 0.3, grace: 1, sliding: true }), driftAngleDeg: 28 });
    hud.update(s, [], DT);
    const observer = new MutationObserver(() => {});
    observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
    hud.update(s, [], DT);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });
});
