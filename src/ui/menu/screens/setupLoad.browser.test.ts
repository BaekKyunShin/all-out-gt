import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { AccountState } from '../../../online/account';
import type { GhostEntry } from '../../../save/ghostStore';
import { STILL_MOTION, testGhosts } from '../../../save/ghostTestKit';
import { MemStorage } from '../../../save/storageTestKit';
import { SIM_VERSION } from '../../../sim/version';
import { STORAGE_WARNING } from '../../copy';
import type { MenuOnline, RecordsLoad } from '../types';
import { memberAccount, mount, press, raceAt, type Mounted } from './screenTestKit';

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

/** 온라인 기록판이 있는 메뉴(계정 상태 account — 로그인 전이면 손님, 사본도 없다). */
function online(account: AccountState): void {
  m.online = {
    api: {} as MenuOnline['api'],
    account,
    loggedIn: () => {},
    accountDeleted: () => {},
    resultShown: () => false,
    onResult: () => () => {},
    challengeCourse: () => undefined,
    onUploaded: () => () => {},
    rival: { choose: () => {}, view: () => undefined, subscribe: () => () => {} },
  };
  m.guest = account.nickname === undefined;
}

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

  it('손님(로그인 전 — 기록이 남지 않는다): 최고 랩 칸이 없다(메인 카드처럼) — 「아직 없음 · 완주하면 여기에 남습니다」를 말하지 않는다', async () => {
    online(new AccountState(new MemStorage()));
    m.menu.show('setup');
    expect(shown(best())).toBe(false);
    expect(m.$('.mn-setup')!.textContent).not.toMatch(/아직 없음|완주하면/);
    // 트랙을 바꿔도
    await userEvent.click(m.$$('.mn-setup__tracks .k-seg__opt')[1]!);
    expect(shown(best())).toBe(false);
  });

  it('로그인했으면 사본 그대로(기록이 없으면 「아직 없음 · 완주하면 여기에 남습니다」)', () => {
    online(memberAccount());
    m.menu.show('setup');
    expect(shown(best())).toBe(true);
    expect(text('.mn-setup__best-v')).toBe('아직 없음');
    expect(text('.mn-setup__best-m')).toBe('완주하면 여기에 남습니다');
  });
});

/** 기록 도전 기록 한 칸(해안 코스 마른 노면, 911). */
const ghost = (over: Partial<GhostEntry> = {}): GhostEntry => ({
  format: 1,
  sim: SIM_VERSION,
  trackId: 'coast',
  surface: 'dry',
  carId: 'porsche-911-gt3-rs',
  paint: -1,
  timeOfDay: 'day',
  weather: 'clear',
  assists: 0,
  lapMs: 92410,
  date: '2026-12-05T00:00:00.000Z',
  motion: STILL_MOTION,
  inputs: 'AAAA',
  marks: '',
  ...over,
});

describe('기록 도전 설정 — 목표(「내 기록」 받기)', () => {
  const goal = (): HTMLElement => m.$('.mn-setup__goal')!;
  /** 해안 코스 · 맑음(마른 노면 칸). */
  const openChallenge = (): void => {
    m.save.update((d) => {
      d.last.trackId = 'coast';
      d.last.weather = 'clear';
    });
    m.menu.show('challenge');
  };

  it('받는 중: 목표 자리에 빈 막대 — 「이번 주행이 첫 기록이 됩니다」라고 말하지 않는다', () => {
    m.load = loading;
    openChallenge();
    expect(seen()).toBe(true);
    expect(text('.mn-setup__goal-k')).toBe('목표');
    expect(m.$('.mn-setup__goal-body')!.getAttribute('aria-busy')).toBe('true');
    expect(goal().querySelector('.mn-setup__goal-v .k-skel')).not.toBeNull();
    expect(goal().textContent).toBe('목표');
  });

  /** 목표(이름표 · 시각)가 보이는가(못 받음이면 자리는 남기고 보이지 않게 둔다 — visibility). */
  const seen = (): boolean =>
    shown(goal()) && ['.mn-setup__goal-k', '.mn-setup__goal-v'].every((sel) => getComputedStyle(m.$(sel)!).visibility === 'visible');
  /** 목표 줄 위 헤어라인이 보이는가. */
  const ruled = (): boolean => getComputedStyle(goal()).borderTopColor !== 'rgba(0, 0, 0, 0)';

  it('못 받음(사본도 없음): 목표 칸을 감춘다(읽어 주지도 않는다)', () => {
    m.load = failed;
    openChallenge();
    expect(seen()).toBe(false);
    expect(m.$('.mn-setup__goal-body')!.hasAttribute('aria-busy')).toBe(false);
    expect(m.$('.mn-setup')!.textContent).not.toContain('첫 기록');
  });

  it('받는 중 → 못 받음: 목표 줄은 보이지 않게 되어도 자리는 그대로 — 위 칸이 내려앉지 않는다', async () => {
    m.load = loading;
    openChallenge();
    await settle();
    const before = goal().getBoundingClientRect();
    const weather = m.$$('.mn-setup__row')[1]!.getBoundingClientRect();
    m.setLoad(failed);
    await settle();
    expect(seen()).toBe(false);
    // 빈 줄에 선만 남지 않게 헤어라인도 보이지 않는다
    expect(ruled()).toBe(false);
    const after = goal().getBoundingClientRect();
    expect(after.height).toBeCloseTo(before.height, 1);
    expect(after.top).toBeCloseTo(before.top, 1);
    expect(m.$$('.mn-setup__row')[1]!.getBoundingClientRect().top).toBeCloseTo(weather.top, 1);
  });

  it('못 받음이어도 저장 경고는 보인다(저장할 수 없는 브라우저 — 받지 못한 사본도 있다) · 목표 글자만 보이지 않고 자리는 그대로', async () => {
    m.ghosts = testGhosts(null);
    m.load = loading;
    openChallenge();
    await settle();
    const before = m.$('.mn-setup__goal-v')!.getBoundingClientRect();
    m.setLoad(failed);
    await settle();
    expect(seen()).toBe(false);
    const warn = m.$('.mn-setup__warn')!;
    expect(warn.textContent).toBe(STORAGE_WARNING);
    expect(getComputedStyle(warn).visibility).toBe('visible');
    expect(ruled()).toBe(true);
    expect(m.$('.mn-setup__goal-v')!.getBoundingClientRect().top).toBeCloseTo(before.top, 1);
    // 처음부터 못 받음으로 열어도
    m.menu.show('main');
    openChallenge();
    expect(getComputedStyle(m.$('.mn-setup__warn')!).visibility).toBe('visible');
  });

  it('받는 중 → 답이 오면 목표만 조용히 채운다(화면 그대로 — 포커스 출발) · 못 받음이면 감추고 다시 받으면 보인다', () => {
    m.load = loading;
    openChallenge();
    const body = m.$('.mn-setup');
    m.ghosts.submit(ghost({ carId: 'mazda-rx7' }));
    m.setLoad(undefined);
    expect(m.$('.mn-setup')).toBe(body);
    expect(m.$('.mn-setup__goal-body')!.hasAttribute('aria-busy')).toBe(false);
    expect(text('.mn-setup__goal-v')).toBe('1:32.410');
    expect(m.texts('.mn-setup__goal-note')).toEqual(['Mazda RX-7 Spirit R로 세운 기록']);
    expect(m.focused()?.textContent).toBe('출발');
    m.setLoad(failed);
    expect(seen()).toBe(false);
    m.setLoad(undefined);
    expect(seen()).toBe(true);
    expect(text('.mn-setup__goal-v')).toBe('1:32.410');
  });

  it('받은 뒤 이 칸에 기록이 없으면 그때 첫 기록 한 줄', () => {
    m.load = loading;
    openChallenge();
    m.setLoad(undefined);
    expect(text('.mn-setup__goal-v')).toBe('이번 주행이 첫 기록이 됩니다');
  });

  it('사본을 보는 중 답이 합쳐져 이 칸 목표가 바뀌면 고친다', () => {
    m.ghosts.submit(ghost());
    openChallenge();
    expect(text('.mn-setup__goal-v')).toBe('1:32.410');
    m.ghosts.submit(ghost({ lapMs: 90001 }));
    m.setLoad(undefined);
    expect(text('.mn-setup__goal-v')).toBe('1:30.001');
  });

  it('사본을 보는 중 답이 합쳐져 목표의 맥락만 바뀌어도(같은 시각 · 다른 차) 고친다', () => {
    m.ghosts.submit(ghost());
    openChallenge();
    expect(m.texts('.mn-setup__goal-note')).toEqual([expect.stringContaining('Porsche')]);
    const merged = testGhosts(new MemStorage());
    merged.submit(ghost({ carId: 'mazda-rx7' }));
    m.ghosts = merged;
    m.setLoad(undefined);
    expect(text('.mn-setup__goal-v')).toBe('1:32.410');
    expect(m.texts('.mn-setup__goal-note')).toEqual(['Mazda RX-7 Spirit R로 세운 기록']);
  });

  it('날씨를 바꿔도 받는 중이면 빈 막대 그대로', async () => {
    m.load = loading;
    openChallenge();
    await userEvent.click(m.$$('.mn-setup__cond .k-seg__opt').find((o) => o.textContent === '비')!);
    expect(goal().querySelector('.mn-setup__goal-v .k-skel')).not.toBeNull();
    expect(goal().textContent).toBe('목표');
  });

  it('받는 중의 목표 줄은 목표 시각이 들어온 줄과 높이·자리가 같다', async () => {
    m.load = loading;
    openChallenge();
    await settle();
    const before = goal().getBoundingClientRect();
    m.ghosts.submit(ghost());
    m.setLoad(undefined);
    await settle();
    const after = goal().getBoundingClientRect();
    expect(after.height).toBeCloseTo(before.height, 1);
    expect(after.top).toBeCloseTo(before.top, 1);
  });
});

describe('레이스 설정 · 기록 도전 설정 — 받기 알림 듣기', () => {
  it.each(['setup', 'challenge'] as const)('%s: 떠나면 듣지 않는다(돌아오면 다시 듣는다)', async (screen) => {
    // 듣지 않는 화면(설정)에서 연다 — 메인도 「다음 레이스」 카드 때문에 듣는다
    m.menu.show('settings');
    m.menu.go(screen);
    expect(m.loadListeners.size).toBe(1);
    await press('{Escape}');
    expect(m.screen()).toBe('settings');
    expect(m.loadListeners.size).toBe(0);
    m.menu.go(screen);
    expect(m.loadListeners.size).toBe(1);
  });
});

describe('레이스 설정 · 기록 도전 설정 — 로그인 상태가 바뀌면(다른 탭)', () => {
  /** 해안 코스 · 맑음(마른 노면 칸). */
  const openAt = (screen: 'setup' | 'challenge'): void => {
    m.save.update((d) => {
      d.last.trackId = 'coast';
      d.last.weather = 'clear';
    });
    m.menu.show(screen);
  };

  it('레이스 설정: 로그아웃하면 앞 계정의 최고 랩이 남지 않고(그 칸만 — 화면 그대로), 다시 로그인하면 그 계정 사본으로', () => {
    const account = memberAccount();
    online(account);
    m.race.add(raceAt('coast', 83184, lap));
    openAt('setup');
    const body = m.$('.mn-setup');
    expect(text('.mn-setup__best-v')).toBe('1:23.184');
    account.clear();
    m.guest = true;
    expect(m.$('.mn-setup')).toBe(body);
    expect(shown(m.$('.mn-setup__best'))).toBe(false);
    m.guest = false;
    account.set({ id: 1, nickname: '달리는거북이' });
    expect(text('.mn-setup__best-v')).toBe('1:23.184');
    expect(m.focused()?.textContent).toBe('출발');
  });

  it('기록 도전 설정: 로그아웃하면 앞 계정의 목표가 남지 않는다', () => {
    const account = memberAccount();
    online(account);
    m.ghosts.submit(ghost());
    openAt('challenge');
    expect(text('.mn-setup__goal-v')).toBe('1:32.410');
    account.clear();
    m.guest = true;
    expect(getComputedStyle(m.$('.mn-setup__goal-v')!).visibility).toBe('hidden');
    expect(m.$('.mn-setup')!.textContent).not.toContain('1:32.410');
  });

  it.each(['setup', 'challenge'] as const)('%s: 떠나면 로그인 상태를 듣지 않는다(돌아오면 다시 듣는다)', async (screen) => {
    const account = memberAccount();
    let live = 0;
    const subscribe = account.subscribe.bind(account);
    account.subscribe = (fn) => {
      live++;
      const off = subscribe(fn);
      return () => {
        live--;
        off();
      };
    };
    online(account);
    // 듣지 않는 화면(차고)에서 연다
    m.menu.show('garage');
    m.menu.go(screen);
    expect(live).toBe(1);
    await press('{Escape}');
    expect(m.screen()).toBe('garage');
    expect(live).toBe(0);
    m.menu.go(screen);
    expect(live).toBe(1);
  });
});
