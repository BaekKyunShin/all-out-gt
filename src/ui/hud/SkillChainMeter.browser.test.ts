import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud } from './Hud';
import type { ChainHudState, HudState } from './types';

const DT = 1 / 60;

function state(over: Partial<HudState> = {}): HudState {
  return {
    speedKmh: 180,
    gear: 5,
    rpm: 6000,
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

function chain(over: Partial<ChainHudState> = {}): ChainHudState {
  return { total: 0, multiplier: 1, grace: 0, holding: false, ...over };
}

let host: HTMLDivElement;
let hud: Hud;
const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const text = (sel: string): string => q(sel).textContent ?? '';
const has = (sel: string, cls: string): boolean => q(sel).classList.contains(cls);
/** n프레임 동안 같은 상태로 갱신한다(숫자 굴림이 끝나게). */
const frames = (s: HudState, n = 90): void => {
  for (let i = 0; i < n; i++) hud.update(s, [], DT);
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

describe('스킬 체인 계기', () => {
  it('체인이 없으면 보이지 않는다', () => {
    hud.update(state(), [], DT);
    expect(has('.hud-sc', 'is-live')).toBe(false);
    hud.update(state({ chain: chain() }), [], DT);
    expect(has('.hud-sc', 'is-live')).toBe(false);
  });

  it('체인 중에는 배수·총점(굴러 올라감)·남은 여유를 드리프트 계기와 같은 색 단계로 보여 준다', () => {
    const s = state({ chain: chain({ total: 8760, multiplier: 3, grace: 0.5 }) });
    hud.update(s, [], DT);
    expect(has('.hud-sc', 'is-live')).toBe(true);
    expect(q('.hud-sc').dataset.mult).toBe('3');
    expect(text('.hud-sc__x')).toBe('×3');
    expect(text('.hud-sc__tag')).toBe('SKILL CHAIN');
    // 숫자는 한 번에 바뀌지 않고 굴러 올라간다.
    expect(Number(text('.hud-sc__score').replace(/,/g, ''))).toBeLessThan(8760);
    frames(s);
    expect(text('.hud-sc__score')).toBe('8,760');
    expect(q('.hud-sc__grace-fill').style.transform).toBe('scaleX(0.5)');
  });

  it('여유가 얼마 안 남으면 서두르라는 표시, 이어지는 기술 중에는 멈춤 표시', () => {
    hud.update(state({ chain: chain({ total: 600, grace: 0.9 }) }), [], DT);
    expect(has('.hud-sc', 'is-hurry')).toBe(false);
    hud.update(state({ chain: chain({ total: 600, grace: 0.2 }) }), [], DT);
    expect(has('.hud-sc', 'is-hurry')).toBe(true);
    hud.update(state({ chain: chain({ total: 600, grace: 0.2, holding: true }) }), [], DT);
    expect(has('.hud-sc', 'is-holding')).toBe(true);
    expect(has('.hud-sc', 'is-hurry')).toBe(false);
  });

  it('기술을 이을 때마다 이름과 +점수 줄이 맨 위에 붙고, 최근 3줄만 남긴다', () => {
    hud.update(state({ chain: chain({ total: 620, grace: 1 }) }), [], DT);
    hud.chainLink({ label: 'NEAR MISS', points: 620 });
    hud.chainLink({ label: 'OVERTAKE', points: 800 });
    hud.chainLink({ label: 'SLIPSTREAM PASS', points: 1500 });
    hud.chainLink({ label: 'DRIFT', points: 2400 });
    const lines = [...host.querySelectorAll('.hud-sc__line')];
    expect(lines).toHaveLength(3);
    expect(lines.map((l) => l.querySelector('.hud-sc__label')!.textContent)).toEqual(['DRIFT', 'SLIPSTREAM PASS', 'OVERTAKE']);
    expect(lines[0]!.querySelector('.hud-sc__pts')!.textContent).toBe('+2,400');
  });

  it('×2 이상으로 확정되면 큰 +총점이 니트로 게이지로 날아가고, 도착하면 게이지가 번쩍인다', async () => {
    hud.update(state({ chain: chain({ total: 8760, multiplier: 3, grace: 0.02 }) }), [], DT);
    hud.chainLink({ label: 'NEAR MISS', points: 620 });
    hud.chainEvent({ kind: 'banked', points: 8760, multiplier: 3 });
    hud.update(state({ chain: chain() }), [], DT);
    expect(has('.hud-sc', 'is-live')).toBe(false);
    expect(q('.hud-sc__pop').hidden).toBe(false);
    expect(text('.hud-sc__gain')).toBe('+8,760');
    expect(text('.hud-sc__grade')).toBe('SKILL CHAIN ×3');
    const [fly] = q('.hud-sc__pop').getAnimations();
    const frames = (fly!.effect as KeyframeEffect).getKeyframes();
    const end = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(String(frames.at(-1)!.transform))!;
    expect(Number(end[2])).toBeGreaterThan(100);
    for (const a of q('.hud-sc__pop').getAnimations({ subtree: true })) a.finish();
    // 애니메이션 종료 알림은 비동기라, 고정 시간 대신 도착 처리가 끝날 때까지 기다린다(부하가 크면 30ms로는 모자람).
    await vi.waitFor(() => expect(q('.hud-sc__pop').hidden).toBe(true));
    expect(q('.hud-nitro').getAnimations().length).toBeGreaterThan(0);
    // 체인이 끝나면 기술 줄도 비운다.
    expect(host.querySelectorAll('.hud-sc__line')).toHaveLength(0);
  });

  it('×1(기술 하나)로 확정되면 니트로 보너스가 없으니 제자리에서 사라진다', () => {
    hud.update(state({ chain: chain({ total: 620, grace: 0.02 }) }), [], DT);
    hud.chainEvent({ kind: 'banked', points: 620, multiplier: 1 });
    expect(text('.hud-sc__gain')).toBe('+620');
    const [fly] = q('.hud-sc__pop').getAnimations();
    const last = String((fly!.effect as KeyframeEffect).getKeyframes().at(-1)!.transform);
    const end = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(last)!;
    expect(Math.abs(Number(end[1]))).toBeLessThan(1);
    expect(Math.abs(Number(end[2]))).toBeLessThan(40);
  });

  it('확정되는 순간 총점 판은 바로 비켜난다: 같은 자리에서 튀어나오는 +총점과 겹쳐 보이지 않는다', () => {
    frames(state({ chain: chain({ total: 620, grace: 0.9 }) }));
    for (const a of document.getAnimations()) a.finish();
    expect(getComputedStyle(q('.hud-sc__body')).opacity).toBe('1');
    hud.chainEvent({ kind: 'banked', points: 620, multiplier: 1 });
    hud.update(state({ chain: chain() }), [], DT);
    expect(getComputedStyle(q('.hud-sc__body')).opacity).toBe('0');
  });

  it('새 체인이 시작되면 앞 체인의 +총점은 바로 끝난다: 점수 두 개가 포개지지 않는다', () => {
    hud.update(state({ chain: chain({ total: 600, grace: 0.02 }) }), [], DT);
    hud.chainEvent({ kind: 'banked', points: 600, multiplier: 1 });
    hud.update(state({ chain: chain() }), [], DT);
    expect(q('.hud-sc__pop').hidden).toBe(false);
    hud.chainLink({ label: 'SLIPSTREAM PASS', points: 1500 });
    hud.update(state({ chain: chain({ total: 1500, grace: 1 }) }), [], DT);
    expect(q('.hud-sc__pop').hidden).toBe(true);
    expect(q('.hud-sc__pop').getAnimations({ subtree: true })).toHaveLength(0);
    expect(has('.hud-sc', 'is-live')).toBe(true);
    expect([...host.querySelectorAll('.hud-sc__label')].map((l) => l.textContent)).toEqual(['SLIPSTREAM PASS']);
  });

  it('게이지로 날아가던 보너스는 새 체인이 시작되어도 닿은 것으로 친다(게이지가 번쩍인다)', () => {
    hud.update(state({ chain: chain({ total: 8760, multiplier: 3, grace: 0.02 }) }), [], DT);
    hud.chainEvent({ kind: 'banked', points: 8760, multiplier: 3 });
    hud.update(state({ chain: chain() }), [], DT);
    expect(q('.hud-nitro').getAnimations()).toHaveLength(0);
    hud.chainLink({ label: 'NEAR MISS', points: 620 });
    expect(q('.hud-nitro').getAnimations().length).toBeGreaterThan(0);
  });

  it('크게 부딪혀 끊기면 빨간 CHAIN BROKEN과 잃은 점수를 잠깐 띄운다', () => {
    hud.update(state({ chain: chain({ total: 3200, multiplier: 2, grace: 0.6 }) }), [], DT);
    hud.chainEvent({ kind: 'broken', points: 3200, multiplier: 2 });
    hud.update(state({ chain: chain() }), [], DT);
    expect(has('.hud-sc', 'is-live')).toBe(true);
    expect(has('.hud-sc', 'is-broken')).toBe(true);
    expect(text('.hud-sc__tag')).toBe('CHAIN BROKEN');
    expect(text('.hud-sc__score')).toBe('3,200');
    frames(state({ chain: chain() }), 120);
    expect(has('.hud-sc', 'is-live')).toBe(false);
    expect(has('.hud-sc', 'is-broken')).toBe(false);
  });

  it('값이 그대로면 프레임마다 DOM을 건드리지 않는다', () => {
    const s = state({ chain: chain({ total: 4200, multiplier: 2, grace: 0.7 }) });
    frames(s);
    const observer = new MutationObserver(() => {});
    observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
    hud.update(s, [], DT);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });
});
