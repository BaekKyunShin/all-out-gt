import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { RecordsLoad } from '../types';
import { mount, press, raceAt, type Mounted } from './screenTestKit';

let m: Mounted;
beforeEach(() => {
  m = mount();
});
afterEach(() => m.dispose());

const lap = { carId: 'porsche-911-gt3-rs', timeOfDay: 'sunset', weather: 'rain' } as const;
const loading: RecordsLoad = { state: 'loading', retry: () => {} };
const failed: RecordsLoad = { state: 'failed', retry: () => {} };

/** 진입 연출을 끝낸다(빈 막대의 빛 지나감은 끝이 없어 그대로 둔다). */
async function settle(): Promise<void> {
  await document.fonts.ready;
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
}

/** 「다음 레이스」 카드의 최고 랩 칸. */
const best = (): HTMLElement | null => m.$('.mn-next__best');

describe('메인 「다음 레이스」 — 「내 기록」 받기(이 PC에 사본이 없을 때)', () => {
  it('받는 중: 최고 랩 자리에 빈 막대 — 「아직 없음」도 숫자도 없다', () => {
    m.load = loading;
    m.menu.show('main');
    const cell = best()!;
    expect(cell).not.toBeNull();
    expect(cell.querySelector('.k-skel')).not.toBeNull();
    expect(cell.getAttribute('aria-busy')).toBe('true');
    expect(cell.textContent).toBe('최고 랩');
    expect(m.$('.mn-next')!.textContent).not.toContain('아직 없음');
  });

  it('못 받음(사본도 없음): 최고 랩 칸을 감춘다 — 모르는 것을 「아직 없음」이라 말하지 않는다', () => {
    m.load = failed;
    m.menu.show('main');
    expect(best()).toBeNull();
    expect(m.$('.mn-next')!.textContent).not.toContain('아직 없음');
  });

  it('사본이 있으면(받기 상태 없음) 사본 그대로 — 기록이 없으면 「아직 없음」', () => {
    m.menu.show('main');
    expect(best()!.textContent).toBe('최고 랩아직 없음');
    expect(best()!.querySelector('.k-skel')).toBeNull();
  });

  it.each([
    [1920, 1080],
    [1024, 768],
  ] as const)('%i×%i: 빈 막대는 랩 글자 줄 안에 서서 답이 와 시각이 들어와도 카드 높이·자리가 그대로', async (w, h) => {
    await page.viewport(w, h);
    m.load = loading;
    m.menu.show('main');
    await settle();
    const bar = m.$('.mn-next__best .k-skel')!.getBoundingClientRect();
    const line = m.$('.mn-next__best .k-skel')!.parentElement!.getBoundingClientRect();
    expect(bar.top).toBeGreaterThanOrEqual(line.top - 0.5);
    expect(bar.bottom).toBeLessThanOrEqual(line.bottom + 0.5);
    const before = m.$('.mn-next')!.getBoundingClientRect();
    m.race.add(raceAt(m.save.data.last.trackId, 83184, lap));
    m.setLoad(undefined);
    await settle();
    expect(best()!.textContent).toBe('최고 랩1:23.184');
    const after = m.$('.mn-next')!.getBoundingClientRect();
    expect(after.top).toBeCloseTo(before.top, 1);
    expect(after.height).toBeCloseTo(before.height, 1);
  });
});

describe('메인 「다음 레이스」 — 받기가 바뀌면 조용히 다시 그린다', () => {
  it('받는 중 → 답이 와 사본이 채워지면 최고 랩(진입 연출 없이, 포커스 자리 그대로)', async () => {
    m.load = loading;
    m.menu.show('main');
    await press('{ArrowDown}');
    await press('{ArrowDown}');
    const focused = m.focused()!.textContent;
    m.race.add(raceAt(m.save.data.last.trackId, 83184, lap));
    m.setLoad(undefined);
    expect(m.screen()).toBe('main');
    expect(best()!.textContent).toBe('최고 랩1:23.184');
    expect(m.$('.k-skel')).toBeNull();
    expect(m.$$('.mn-screen .k-enter')).toHaveLength(0);
    expect(m.focused()!.textContent).toBe(focused);
  });

  it('받는 중 → 못 받음이면 칸을 감추고, 다시 받는 중 → 받으면 채운다', () => {
    m.load = loading;
    m.menu.show('main');
    m.setLoad(failed);
    expect(best()).toBeNull();
    m.setLoad(loading);
    expect(best()!.querySelector('.k-skel')).not.toBeNull();
    m.setLoad(undefined);
    expect(best()!.textContent).toBe('최고 랩아직 없음');
  });

  it('사본을 보는 중: 답이 합쳐져 이 트랙 최고 랩이 바뀌면 고치고, 같으면 그대로(같은 카드)', () => {
    const trackId = m.save.data.last.trackId;
    m.race.add(raceAt(trackId, 83184, lap));
    m.menu.show('main');
    const card = m.$('.mn-next');
    m.setLoad(undefined);
    expect(m.$('.mn-next')).toBe(card);
    // 다른 트랙의 기록만 바뀌면 이 카드에 보이는 값이 같다
    m.race.add(raceAt(trackId === 'city' ? 'coast' : 'city', 60001, lap));
    m.setLoad(undefined);
    expect(m.$('.mn-next')).toBe(card);
    m.race.add(raceAt(trackId, 80002, lap));
    m.setLoad(undefined);
    expect(m.$('.mn-next')).not.toBe(card);
    expect(best()!.textContent).toBe('최고 랩1:20.002');
  });

  it('메인을 떠나면 듣지 않는다', async () => {
    m.menu.show('main');
    expect(m.loadListeners.size).toBe(1);
    await press('{ArrowDown}{ArrowDown}{Enter}');
    expect(m.screen()).toBe('garage');
    expect(m.loadListeners.size).toBe(0);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.loadListeners.size).toBe(1);
  });
});
