import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { AccountState } from '../../../online/account';
import { MemStorage } from '../../../save/storageTestKit';
import type { MenuOnline, RecordsLoad } from '../types';
import { ME, mountRoom } from './roomScreenKit';
import { memberAccount, mount, press, raceAt, type Mounted } from './screenTestKit';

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
    // 시각 한 개 폭(킷 .k-skel--time — 1080p 124px, 좁은 창에서도 93px 아래로 줄지 않는다)
    expect(bar.width).toBeCloseTo(Math.max(93, (124 * w) / 1920), 0);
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

  it('조용히 다시 그려도 트랙 지도는 다 그린 꼴 그대로 — 그리기 연출이 다시 돌지 않는다', () => {
    const road = (): SVGElement => m.$('.mn-next .k-track__road')!;
    m.load = loading;
    m.menu.show('main');
    // 처음 그릴 때만 출발선에서 한 바퀴 그려진다
    expect(getComputedStyle(road()).animationName).toBe('k-track-draw');
    m.setLoad(undefined);
    expect(getComputedStyle(road()).animationName).toBe('none');
    expect(getComputedStyle(road()).strokeDashoffset).toBe('0px');
    for (const el of m.$$('.mn-next .k-track__map > :not(.k-track__road)')) expect(getComputedStyle(el).animationName).toBe('none');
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
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    expect(m.screen()).toBe('credits');
    expect(m.loadListeners.size).toBe(0);
    await press('{Escape}');
    expect(m.screen()).toBe('main');
    expect(m.loadListeners.size).toBe(1);
  });
});

describe('메인 「다음 레이스」 — 최고 랩은 트랙의 기록(B10a · C17c 검토)', () => {
  it.each([
    [1920, 1080],
    [1024, 768],
  ] as const)('%i×%i: 「최고 랩」은 트랙 머리 줄 오른쪽 끝에 서고, 차 줄에는 차만 있다(차 이름 옆이라 그 차 기록처럼 읽히지 않게)', async (w, h) => {
    await page.viewport(w, h);
    // 다른 차(911)로 낸 기록 — 고른 차는 기본(Aventador SVJ)
    m.race.add(raceAt(m.save.data.last.trackId, 61804, { carId: 'porsche-911-gt3-rs', timeOfDay: 'day', weather: 'clear' }));
    m.menu.show('main');
    await settle();
    const head = m.$('.mn-next__head')!;
    const cell = best()!;
    expect(head.contains(cell)).toBe(true);
    expect(head.querySelector('.k-track')).not.toBeNull();
    expect(cell.textContent).toBe('최고 랩1:01.804');
    expect(m.$('.mn-next__car')!.textContent).toBe('LamborghiniAventador SVJ');
    expect(m.$$('.mn-next .mn-next__best')).toHaveLength(1);
    // 트랙 머리와 한 줄: 세로로 트랙 머리 안, 가로로 카드 안쪽 오른쪽 끝(조건 칸 줄 오른쪽 끝과 같은 선)
    const t = head.querySelector('.k-track')!.getBoundingClientRect();
    const c = cell.getBoundingClientRect();
    expect(c.top).toBeGreaterThanOrEqual(t.top - 1);
    expect(c.bottom).toBeLessThanOrEqual(t.bottom + 1);
    expect(c.right).toBeCloseTo(m.$('.mn-next__cells')!.getBoundingClientRect().right, 0);
    expect(c.left).toBeGreaterThan(head.querySelector('.k-track__name')!.getBoundingClientRect().right);
  });
});

describe('메인 「다음 레이스」 — 조작 안내 줄과의 자리', () => {
  /** 배치가 자리 잡을 때까지(글꼴 · 진입 연출 · 크기 관찰). */
  async function laid(): Promise<void> {
    await settle();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  /** 조작 안내 줄의 마지막 칸 오른쪽 끝과 줄의 위. */
  function bar(): { end: number; top: number } {
    const items = m.$$('.mn-bar .k-prompt').map((p) => p.getBoundingClientRect());
    return { end: Math.max(...items.map((r) => r.right)), top: Math.min(...items.map((r) => r.top)) };
  }

  it('1024×768: 카드 왼쪽 끝이 안내 줄 끝(F 전체 화면)에 붙는 창에서만 카드를 안내 줄 위로 올린다', async () => {
    await page.viewport(1024, 768);
    m.fullscreen = true;
    m.menu.show('main');
    await laid();
    const card = m.$('.mn-next')!;
    const r = card.getBoundingClientRect();
    expect(m.prompts()).toContain('전체 화면');
    // 가로로는 여전히 안내 줄 끝 가까이 있지만(올려도 가로 자리는 그대로) 세로로 안내 줄 위에 있다
    expect(r.left - bar().end).toBeLessThan(24);
    expect(card.classList.contains('is-lifted')).toBe(true);
    expect(r.bottom).toBeLessThan(bar().top - 8);
  });

  it.each([
    [1280, 800],
    [1920, 1080],
  ] as const)('%i×%i: 안내 줄과 넉넉히 떨어져 있으면 그대로(오른쪽 아래 — 안내 줄과 같은 바닥)', async (w, h) => {
    await page.viewport(w, h);
    m.fullscreen = true;
    m.menu.show('main');
    await laid();
    const card = m.$('.mn-next')!;
    expect(card.classList.contains('is-lifted')).toBe(false);
    const r = card.getBoundingClientRect();
    expect(r.left - bar().end).toBeGreaterThan(100);
    const barBox = m.$('.mn-bar')!.getBoundingClientRect();
    expect(r.bottom).toBeCloseTo(barBox.bottom, 0);
  });

  it('글꼴이 늦게 와 안내 줄이 넓어지면(창 크기는 그대로 — 화면을 그린 뒤 시작한 글꼴 받기도) 다시 잰다 · 메인을 떠나면 듣지 않는다', async () => {
    await page.viewport(1280, 800);
    m.fullscreen = true;
    m.menu.show('main');
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const card = m.$('.mn-next')!;
    expect(card.classList.contains('is-lifted')).toBe(false);
    // 늦게 온 글꼴로 안내 줄 글자가 넓어진 것처럼(화면 크기는 그대로라 크기 관찰은 부르지 않는다)
    m.$('.mn-bar')!.style.letterSpacing = '40px';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(card.classList.contains('is-lifted')).toBe(false);
    document.fonts.dispatchEvent(new Event('loadingdone'));
    expect(card.classList.contains('is-lifted')).toBe(true);
    // 떠나면 끊는다: 떨어진 카드(자리 0 — 다시 재면 올린다)를 더 고치지 않는다
    m.$('.mn-bar')!.style.letterSpacing = '';
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    expect(m.screen()).toBe('credits');
    card.classList.remove('is-lifted');
    document.fonts.dispatchEvent(new Event('loadingdone'));
    expect(card.classList.contains('is-lifted')).toBe(false);
  });

  it('창 크기가 바뀌면 다시 잰다(1280 → 1024 → 1280)', async () => {
    await page.viewport(1280, 800);
    m.fullscreen = true;
    m.menu.show('main');
    await laid();
    const card = m.$('.mn-next')!;
    expect(card.classList.contains('is-lifted')).toBe(false);
    await page.viewport(1024, 768);
    await laid();
    expect(card.classList.contains('is-lifted')).toBe(true);
    await page.viewport(1280, 800);
    await laid();
    expect(card.classList.contains('is-lifted')).toBe(false);
  });
});

describe('메인 — 로그인한 계정(오른쪽 위 한 줄)', () => {
  /** 온라인 기록판이 있는 메뉴(계정 상태 account). 로그인했으면 사본도 있다. */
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
  const who = (): HTMLElement | null => m.$('.mn-who');

  it.each([
    [1920, 1080],
    [1280, 800],
    [1024, 768],
  ] as const)('%i×%i: 이름표 「계정」 + 닉네임 — 로고 · 「다음 레이스」 카드 · 조작 안내 줄과 겹치지 않고 카드와 같은 오른쪽 선에 선다', async (w, h) => {
    await page.viewport(w, h);
    online(memberAccount());
    m.fullscreen = true;
    m.menu.show('main');
    await settle();
    const el = who()!;
    expect(el.textContent).toBe('계정달리는거북이');
    expect(el.querySelector('.k-label')!.textContent).toBe('계정');
    // 눌러서 가는 곳이 없다(로그아웃은 설정에서)
    expect(el.querySelector('button, a, .k-f')).toBeNull();
    const r = el.getBoundingClientRect();
    expect(r.top).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeCloseTo(m.$('.mn-next')!.getBoundingClientRect().right, 0);
    const overlaps = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    for (const sel of ['.mn-brand', '.mn-next', '.mn-main__nav', '.mn-bar']) expect(overlaps(r, m.$(sel)!.getBoundingClientRect()), sel).toBe(false);
    // 로고와 같은 높이 띠(로고의 세로 가운데 안에)
    const logo = m.$('.mn-brand')!.getBoundingClientRect();
    const mid = (r.top + r.bottom) / 2;
    expect(mid).toBeGreaterThan(logo.top);
    expect(mid).toBeLessThan(logo.bottom);
  });

  it('손님이면 아무것도 없다 · 온라인 기록판이 없으면(옛 경로) 없다', () => {
    online(new AccountState(new MemStorage()));
    m.menu.show('main');
    expect(who()).toBeNull();
    m.online = undefined;
    m.guest = false;
    m.menu.show('main');
    expect(who()).toBeNull();
  });

  it('로그인 상태가 바뀌면(다른 탭 로그인 · 로그아웃 · 다른 계정으로 바로잡기) 메인을 조용히 다시 그린다 — 카드의 손님 꼴도 함께', async () => {
    const account = new AccountState(new MemStorage());
    online(account);
    m.menu.show('main');
    await press('{ArrowDown}');
    const focused = m.focused()!.textContent;
    expect(who()).toBeNull();
    expect(best()).toBeNull();
    account.set({ id: 1, nickname: '달리는거북이' });
    m.guest = false;
    expect(who()!.textContent).toBe('계정달리는거북이');
    expect(best()).not.toBeNull();
    expect(m.$$('.mn-screen .k-enter')).toHaveLength(0);
    expect(getComputedStyle(m.$('.mn-next .k-track__road')!).animationName).toBe('none');
    expect(m.focused()!.textContent).toBe(focused);
    // 한 번 바뀌면 한 번만 다시 그린다: 다시 그린 메인이 새로 든 구독도 같은 알림을 받는다(구독 목록은 도는 중에 더한 것도 돈다) —
    // 보이는 계정이 이미 그 계정이라 그대로(이 확인이 없으면 알림 하나에 끝없이 다시 그린다)
    const drawn = new MutationObserver(() => {});
    drawn.observe(m.root(), { childList: true });
    account.set({ id: 2, nickname: '바다거북' });
    const screens = drawn.takeRecords().flatMap((r) => [...r.addedNodes].filter((n) => n instanceof HTMLElement && n.classList.contains('mn-screen')));
    drawn.disconnect();
    expect(screens).toHaveLength(1);
    expect(who()!.textContent).toBe('계정바다거북');
    account.clear();
    m.guest = true;
    expect(who()).toBeNull();
    expect(best()).toBeNull();
  });

  it('메인을 떠나면 로그인 바뀜을 듣지 않는다', async () => {
    const account = memberAccount();
    online(account);
    m.menu.show('main');
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    expect(m.screen()).toBe('credits');
    const away = m.$('.mn-screen');
    account.clear();
    expect(m.$('.mn-screen')).toBe(away);
  });
});

describe('메인 — 옆 한 줄', () => {
  const { innerWidth, innerHeight } = window;
  afterAll(() => page.viewport(innerWidth, innerHeight));

  it.each([
    [1920, 1080, 20],
    [1280, 720, 16],
  ] as const)('%i×%i: 고른 메뉴의 한 줄은 %ipx — 이름(40u) 옆에서 읽히는 크기이고, 고르지 않은 메뉴에는 없다', async (w, h, px) => {
    await page.viewport(w, h);
    m.menu.show('main');
    const hints = m.$$('.mn-main__nav .k-item__hint');
    for (const a of document.getAnimations()) a.finish();
    expect(parseFloat(getComputedStyle(hints[0]!).fontSize)).toBeCloseTo(px, 0);
    expect(hints.map((el) => getComputedStyle(el).opacity)).toEqual(['1', '0', '0', '0', '0', '0']);
  });
});

describe('메인 — 친구와 레이스', () => {
  const { innerWidth, innerHeight } = window;
  afterAll(() => page.viewport(innerWidth, innerHeight));
  const names = (): (string | null | undefined)[] => m.$$('.mn-main__nav button').map((el) => el.firstChild?.textContent);

  it('방 연결이 있을 때만 셋째 항목이다', async () => {
    m.menu.show('main');
    expect(names()).not.toContain('친구와 레이스');
    m.dispose();
    const b = mountRoom();
    m = b.m;
    b.account.set(ME);
    m.menu.show('main');
    expect(names()).toEqual(['싱글 레이스', '기록 도전', '친구와 레이스', '내 기록', '설정', '크레딧', '게임 종료']);
    await press('{ArrowDown}{ArrowDown}');
    expect(m.focused()!.querySelector('.k-item__hint')!.textContent).toBe('초대 링크로 모여 함께 달리기');
    await press('{Enter}');
    expect(m.screen()).toBe('friends');
    await press('{Escape}');
    expect(m.focused()!.textContent).toContain('친구와 레이스');
  });

  it.each([
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 일곱 항목이 로고 · 「다음 레이스」 카드 · 조작 안내 줄과 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.dispose();
    const b = mountRoom();
    m = b.m;
    m.fullscreen = true;
    b.account.set(ME);
    m.menu.show('main');
    await press('{ArrowDown}{ArrowDown}');
    await settle();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = (el: Element): DOMRect => el.getBoundingClientRect();
    const list = box(m.$('.mn-main__nav .k-list')!), card = box(m.$('.mn-next')!);
    expect(list.top).toBeGreaterThan(box(m.$('.mn-brand')!).bottom);
    expect(list.bottom).toBeLessThan(box(m.$('.mn-bar')!).top);
    // 고른 항목의 설명은 목록 밖으로 나온다
    for (const el of m.$$('.mn-main__nav button, .mn-main__nav .is-focus .k-item__hint')) {
      const r = box(el);
      expect(r.right <= card.left || r.bottom <= card.top, el.textContent!).toBe(true);
    }
  });
});

describe('메인 — 게임 종료', () => {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  it('맨 끝 항목이다. ↑ 한 번에 닿고, 어디로 가는지 옆에 한 줄이 뜬다', async () => {
    m.menu.show('main');
    await press('{ArrowUp}');
    expect(m.focused()!.firstChild!.textContent).toBe('게임 종료');
    expect(m.focused()!.querySelector('.k-item__hint')!.textContent).toBe('홈페이지로 돌아가기');
    expect(m.$$('.mn-main__nav button').at(-1)).toBe(m.focused());
  });

  const last = (): HTMLElement => m.$$('.mn-main__nav button').at(-1)!;
  const hint = (): string => last().querySelector('.k-item__hint')!.textContent!;

  it('첫 번은 그 자리에서 되묻고(설정이 있던 자리라 ↑ Enter가 손에 익었다), 한 번 더 누르면 종료한다', async () => {
    m.menu.show('main');
    await press('{ArrowUp}{Enter}');
    expect(m.calls.leave).toBe(0);
    expect(hint()).toBe('한 번 더 누르면 게임을 종료합니다.');
    expect(last().classList.contains('is-armed')).toBe(true);
    await press('{Enter}');
    expect(m.calls.leave).toBe(1);
  });

  it('다른 항목으로 옮기면 물은 것이 풀린다', async () => {
    m.menu.show('main');
    await press('{ArrowUp}{Enter}{ArrowUp}{ArrowDown}');
    expect(m.focused()).toBe(last());
    expect(hint()).toBe('홈페이지로 돌아가기');
    await press('{Enter}');
    expect(m.calls.leave).toBe(0);
  });

  it('마우스로도 두 번 눌러야 종료한다. 화면 낭독기에는 물은 것을 읽어 준다', () => {
    m.menu.show('main');
    last().click();
    expect(m.calls.leave).toBe(0);
    expect(m.$('.mn-main__status')!.getAttribute('role')).toBe('status');
    expect(m.$('.mn-main__status')!.textContent).toBe('한 번 더 누르면 게임을 종료합니다.');
    last().click();
    expect(m.calls.leave).toBe(1);
  });

  it.each([
    [1920, 1080],
    [1280, 720],
    [1024, 768],
  ] as const)('%i×%i: 되묻는 글도 「다음 레이스」 카드 · 조작 안내 줄과 겹치지 않는다', async (w, h) => {
    await page.viewport(w, h);
    m.menu.show('main');
    await press('{ArrowUp}{Enter}');
    await settle();
    const ask = last().querySelector('.k-item__hint')!.getBoundingClientRect(), card = m.$('.mn-next')!.getBoundingClientRect();
    expect(ask.right <= card.left || ask.bottom <= card.top).toBe(true);
    expect(ask.bottom).toBeLessThan(m.$('.mn-bar')!.getBoundingClientRect().top);
    await page.viewport(initial.width, initial.height);
  });
});
