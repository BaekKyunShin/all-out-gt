import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { RecordsLoad } from '../types';
import { mount, raceAt, type Mounted } from './screenTestKit';

/*
 * 레이스 설정 · 기록 도전 설정 — 「내 기록」 받기(이 PC에 그 계정의 사본이 없을 때만 받는 중 · 못 받음, 계정 기록 설계 4절).
 * 기록 화면 · 메인 카드와 같은 규칙: 받는 중이면 값 자리에 빈 막대, 못 받았는데 사본도 없으면 그 칸을 감추고(모르는 것을 「없음」이라 하지 않는다),
 * 받기 상태나 사본 값이 바뀌면 조용히 고친다.
 */

let m: Mounted;
beforeEach(async () => {
  await page.viewport(1280, 720);
  m = mount();
});
afterEach(() => m.dispose());

const lap = { carId: 'porsche-911-gt3-rs', timeOfDay: 'night', weather: 'rain' } as const;
const loading: RecordsLoad = { state: 'loading', retry: () => {} };
const failed: RecordsLoad = { state: 'failed', retry: () => {} };

/** 진입 연출을 끝낸다(빈 막대의 빛 지나감은 끝이 없어 그대로 둔다). */
async function settle(): Promise<void> {
  await document.fonts.ready;
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
}

const shown = (el: Element | null): boolean => !!el && (el as HTMLElement).offsetParent !== null;
const text = (sel: string): string => m.$(sel)?.textContent ?? '';

describe('레이스 설정 — 최고 랩(「내 기록」 받기)', () => {
  const best = (): HTMLElement => m.$('.mn-setup__best')!;

  it('받는 중: 시각 · 차 자리에 빈 막대 — 「아직 없음」 · 「완주하면 여기에 남습니다」를 말하지 않는다', () => {
    m.load = loading;
    m.menu.show('setup');
    expect(shown(best())).toBe(true);
    expect(best().getAttribute('aria-busy')).toBe('true');
    expect(text('.mn-setup__best-k')).toBe('최고 랩');
    expect(best().querySelectorAll('.k-skel')).toHaveLength(2);
    expect(best().textContent).toBe('최고 랩');
  });

  it('못 받음(사본도 없음): 최고 랩 칸을 감춘다', () => {
    m.load = failed;
    m.menu.show('setup');
    expect(shown(best())).toBe(false);
    expect(m.$('.mn-setup')!.textContent).not.toContain('아직 없음');
  });

  it('받는 중 → 답이 오면 그 자리만 조용히 채운다(화면은 그대로 — 포커스 출발)', () => {
    m.load = loading;
    m.menu.show('setup');
    const body = m.$('.mn-setup');
    m.race.add(raceAt(m.save.data.last.trackId, 83184, lap));
    m.setLoad(undefined);
    expect(m.$('.mn-setup')).toBe(body);
    expect(best().hasAttribute('aria-busy')).toBe(false);
    expect(text('.mn-setup__best-k')).toBe('최고 랩 · 밤 · 비');
    expect(text('.mn-setup__best-v')).toBe('1:23.184');
    expect(text('.mn-setup__best-m')).toBe('911 GT3 RS');
    expect(m.focused()?.textContent).toBe('출발');
    // 못 받음 → 감춤, 다시 받는 중 → 빈 막대
    m.setLoad(failed);
    expect(shown(best())).toBe(false);
    m.setLoad(loading);
    expect(shown(best())).toBe(true);
    expect(best().querySelectorAll('.k-skel')).toHaveLength(2);
  });

  it('사본을 보는 중 답이 합쳐져 이 트랙 최고 랩이 바뀌면 고친다', () => {
    m.race.add(raceAt(m.save.data.last.trackId, 83184, lap));
    m.menu.show('setup');
    m.race.add(raceAt(m.save.data.last.trackId, 80002, lap));
    m.setLoad(undefined);
    expect(text('.mn-setup__best-v')).toBe('1:20.002');
  });

  it('받는 중의 최고 랩 칸은 기록이 들어온 칸과 높이가 같다(빈 막대가 글자 줄 안에 선다)', async () => {
    m.load = loading;
    m.menu.show('setup');
    await settle();
    const before = best().getBoundingClientRect();
    m.race.add(raceAt(m.save.data.last.trackId, 83184, lap));
    m.setLoad(undefined);
    await settle();
    const after = best().getBoundingClientRect();
    expect(after.height).toBeCloseTo(before.height, 1);
    expect(after.bottom).toBeCloseTo(before.bottom, 1);
  });

  it('트랙을 바꿔도 받는 중이면 빈 막대 그대로', async () => {
    m.load = loading;
    m.menu.show('setup');
    await userEvent.click(m.$$('.mn-setup__tracks .k-seg__opt')[1]!);
    expect(best().querySelectorAll('.k-skel')).toHaveLength(2);
  });
});
