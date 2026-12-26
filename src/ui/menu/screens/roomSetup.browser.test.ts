import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CLOSE } from '../../../online/room/protocol';
import type { RoomConfig, RoomView } from '../../../online/room/protocol';
import '../../styles/fonts';
import { CODE, ME, mountRoom, roomOf, seat, type RoomBench } from './roomScreenKit';
import { press, repeatKey } from './screenTestKit';

/** 방장의 「레이스 설정」과, 방의 설정을 따라가는 배경. 언제 무엇을 방에 보내는지의 규칙은 setupDesk 시험의 일이다. */

let b: RoomBench;
let m: RoomBench['m'];
beforeEach(async () => {
  await page.viewport(1280, 720);
  b = mountRoom();
  m = b.m;
  b.account.set(ME);
});
afterEach(() => {
  m.dispose();
  vi.restoreAllMocks();
});

const MINSU = seat(3, '민수_02', { ready: true });
const BASE: RoomConfig = { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes: null, bump: true };
const roomWith = (config: Partial<RoomConfig> = {}, more: Partial<RoomView> = {}): RoomView =>
  roomOf([seat(ME.id, ME.nickname), MINSU], { hostId: ME.id, config: { ...BASE, ...config }, ...more });
const say = (config: Partial<RoomConfig> = {}, more: Partial<RoomView> = {}): void => b.socket.say({ t: 'room', room: roomWith(config, more) });
/** 방에 보낸 설정. */
const sent = (): RoomConfig[] => b.socket.said.flatMap((msg) => (msg.t === 'config' ? [msg.config] : []));
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 메인에서 친구 방의 대기실로. */
const enter = async (room = roomWith()): Promise<void> => {
  m.menu.show('main');
  b.room.enter(CODE);
  m.menu.go('room');
  await b.stand(room);
  expect(m.screen()).toBe('room');
  b.later();
};
/** 대기실의 「레이스 설정」으로 연다. */
const open = async (room?: RoomView): Promise<void> => {
  await enter(room);
  await userEvent.click(m.$$('.rm-actions .k-btn').find((el) => el.textContent === '레이스 설정')!);
  expect(m.screen()).toBe('setup');
};

/** 그 줄에서 고른 값. */
const chosen = (label: string): string => {
  const on = m.$(`[aria-label="${label}"] .is-selected`);
  return on?.getAttribute('aria-label') ?? on?.textContent ?? '';
};
const opt = (label: string, name: string): HTMLElement => m.$$(`[aria-label="${label}"] .k-f`).find((el) => (el.getAttribute('aria-label') ?? el.textContent) === name)!;
const go = (): HTMLElement => m.$('.mn-setup .k-btn')!;

describe('방장의 레이스 설정', () => {
  it('트랙 · 시간대 · 날씨 · 랩 수 · 차 등급 · 친구 차. 값은 저장된 것이 아니라 방의 것이고, 상대 차와 내 차는 없다', async () => {
    await open(roomWith({ trackId: 'city', laps: 4, timeOfDay: 'night', weather: 'rain', classes: ['A', 'B'], bump: false }));
    expect(m.$('.mn-head')!.textContent).toBe('레이스 설정');
    expect(m.texts('.mn-setup__k')).toEqual(['시간대', '날씨', '랩 수', '차 등급', '친구 차']); // 서킷 이름 줄은 이름표 없이 카드 위에 선다
    expect(['트랙', '시간대', '날씨', '랩 수', '차 등급', '친구 차'].map(chosen)).toEqual(['네오 시티 서킷', '밤', '비', '4랩', 'A 이하', '통과']);
    expect(m.$$('[aria-label="랩 수"] .k-f')).toHaveLength(5);
    expect(m.$('.k-track__map')!.getAttribute('aria-label')).toBe('네오 시티 서킷 지도');
    expect(m.$('.mn-setup__effect')!.textContent).toContain('젖은 노면');
    expect(m.$('.mn-setup__car')).toBeNull();
    expect(m.$$('.mn-setup .k-btn').map((el) => el.textContent)).toEqual(['대기실로']);
  });

  it('바꾸러 온 것이라 포커스는 맨 윗줄. 조작 안내는 값을 고르는 자리에서만 「값 바꾸기」', async () => {
    await open();
    expect(m.focused()).toBe(opt('트랙', '크레센트 베이 서킷'));
    expect(m.prompts()).toBe('↑↓항목←→값 바꾸기EnterEsc대기실로');
    await press('{ArrowUp}');
    expect(m.focused()).toBe(go());
    expect(m.prompts()).toBe('↑↓항목EnterEsc대기실로');
  });

  it('고르는 대로 화면과 배경이 바뀌고, 방에는 멈춘 뒤에 한 번 간다', async () => {
    await open();
    m.calls.tracks.length = m.calls.conditions.length = 0;
    await press('{ArrowRight}');
    expect([chosen('트랙'), m.calls.tracks]).toEqual(['레드 캐니언 서킷', ['canyon']]);
    await press('{ArrowDown}{ArrowRight}');
    expect(m.calls.conditions.at(-1)).toEqual({ timeOfDay: 'night', weather: 'clear' });
    expect(m.root().dataset.tod).toBe('night'); // 가림막도 그 장면의 것
    await press('{ArrowDown}{ArrowDown}{ArrowRight}');
    expect(m.$('.mn-setup__aside')!.textContent).toBe('총11.4 km'); // 레드 캐니언 3.8 km × 3랩(크레센트 베이면 다르다)
    expect(sent()).toEqual([]);
    await expect.poll(sent, { timeout: 2000 }).toEqual([{ ...BASE, trackId: 'canyon', timeOfDay: 'night', laps: 3 }]);
    expect(m.screen()).toBe('setup');
  });

  it('차 등급은 고른 것의 결과를 말한다', async () => {
    await open();
    const says = (): string => m.$('.mn-setup__class + .mn-setup__surface')!.textContent!;
    expect([chosen('차 등급'), says()]).toEqual(['제한 없음', '차는 S, A, B 순으로 빠릅니다.']);
    await userEvent.click(opt('차 등급', 'A 이하'));
    expect(says()).toBe('가장 빠른 S 등급 차는 고를 수 없습니다.');
    await userEvent.click(opt('차 등급', 'B만'));
    expect(says()).toBe('모두 B 등급 차로 달립니다.');
    await press('{Enter}');
    expect(sent().map((c) => c.classes)).toEqual([['B']]);
  });

  it('친구 차: 부딪힘(처음 값)과 통과. 설명 줄은 없다', async () => {
    await open();
    expect([chosen('친구 차'), m.$$('[aria-label="친구 차"] .k-f').map((el) => el.textContent)]).toEqual(['부딪힘', ['부딪힘', '통과']]);
    expect(m.$$('.mn-setup__row').at(-1)!.querySelector('.mn-setup__surface')).toBeNull();
    await press('{ArrowUp}{ArrowUp}{ArrowRight}');
    expect([chosen('친구 차'), m.focused()]).toEqual(['통과', opt('친구 차', '통과')]);
    await press('{Enter}');
    expect(sent()).toEqual([{ ...BASE, bump: false }]);
    say({ bump: false });
    expect(m.$('.rm-setup')!.textContent).toMatch(/·친구 차 통과$/);
  });

  it.each([['Enter', '{Enter}'], ['Esc', '{Escape}'], ['Space', ' ']])('%s는 어느 줄에서든 대기실로. 고른 것은 그 순간 한 번 가고, 포커스는 누른 자리로', async (_, key) => {
    await open();
    await press('{ArrowDown}{ArrowDown}{ArrowRight}');
    await press(key);
    expect(m.screen()).toBe('room');
    expect(m.focused()!.textContent).toBe('레이스 설정');
    expect(sent()).toEqual([{ ...BASE, weather: 'rain' }]);
    await pause(800);
    expect(sent()).toHaveLength(1);
  });

  it('「대기실로」 버튼과 안내 줄을 눌러도 간다. 바꾼 것이 없으면 보내지 않고, 꾹 누른 Enter는 듣지 않는다', async () => {
    await open();
    repeatKey('Enter');
    expect(m.screen()).toBe('setup');
    await userEvent.click(go());
    expect(m.screen()).toBe('room');
    await press('{Enter}');
    await userEvent.click(m.$$('.mn-bar .k-prompt').at(-1)!);
    expect(m.screen()).toBe('room');
    expect(sent()).toEqual([]);
  });

  it('저장된 마지막 설정은 그대로다: 방에서 고른 것이 혼자 하는 레이스에 남지 않는다', async () => {
    await open();
    const was = structuredClone(m.save.data.last);
    await press('{ArrowRight}{ArrowDown}{ArrowRight}{ArrowDown}{ArrowRight}{ArrowDown}{ArrowRight}{ArrowDown}{ArrowRight}{Enter}');
    expect(m.save.data.last).toEqual(was);
    b.later();
    await press('{Escape}');
    b.later();
    await press('{Escape}{Escape}');
    expect(m.screen()).toBe('main');
    m.menu.go('setup');
    expect(m.texts('.mn-setup__k')).toEqual(['시간대', '날씨', '랩 수', '상대 차']);
    expect(chosen('랩 수')).toBe(`${was.laps}랩`);
  });
});

describe('설정하는 동안 방이 달라지면', () => {
  it('방장이 다른 사람이 되면 대기실로 돌아가고, 아직 안 보낸 것은 없던 일이다', async () => {
    await open();
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}');
    say({}, { hostId: MINSU.id });
    expect(m.screen()).toBe('room');
    expect(m.$('.rm-setup')!.textContent).toContain('2랩');
    expect(m.focused()).toBe(m.$('.rm-go'));
    await press('{Enter}'); // 레이스 설정에서 누르던 Enter가 「준비」를 누르지 않는다
    await pause(800);
    expect(b.socket.said.filter((msg) => msg.t !== 'car')).toEqual([]);
  });

  it('방이 끝나면 까닭 화면으로. 뒤로는 메인이다', async () => {
    await open();
    b.socket.shut(CLOSE.idle);
    expect(m.screen()).toBe('friends');
    b.later();
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('잠깐 끊기면 그대로 고르고, 이어지면 간다', async () => {
    await open();
    b.socket.shut();
    await press('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}');
    expect([m.screen(), chosen('랩 수')]).toEqual(['setup', '3랩']);
    await b.clock.pass(1200);
    await b.stand(roomWith());
    expect([m.screen(), chosen('랩 수')]).toEqual(['setup', '3랩']);
    await expect.poll(sent, { timeout: 2000 }).toEqual([{ ...BASE, laps: 3 }]);
  });
});

describe('배경은 방의 설정을 따른다', () => {
  it('방에 서면 그 방의 트랙과 조건, 방장이 바꾸면 따라 바뀌고, 나오면 저장된 마지막 것으로 돌아온다', async () => {
    const last = m.save.data.last;
    await enter(roomWith({ trackId: 'city', timeOfDay: 'night' }, { hostId: MINSU.id }));
    expect([m.calls.tracks.at(-1), m.calls.conditions.at(-1), m.root().dataset.tod]).toEqual(['city', { timeOfDay: 'night', weather: 'clear' }, 'night']);
    say({ trackId: 'city', timeOfDay: 'night', weather: 'snow' }, { hostId: MINSU.id });
    expect([m.calls.conditions.at(-1)?.weather, m.root().dataset.weather]).toEqual(['snow', 'snow']);
    await press('{Escape}');
    b.later();
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    expect([m.calls.tracks.at(-1), m.calls.conditions.at(-1)]).toEqual([last.trackId, { timeOfDay: last.timeOfDay, weather: last.weather }]);
    expect([m.root().dataset.tod, m.root().dataset.weather]).toEqual([last.timeOfDay, last.weather]);
  });

  it('차고에 가 있어도 따라간다. 장면과 상관없는 일(준비 · 랩 수)에는 다시 시키지 않는다', async () => {
    await enter(roomWith({}, { hostId: MINSU.id }));
    await press('{ArrowRight}{Enter}');
    expect(m.screen()).toBe('garage');
    m.calls.tracks.length = m.calls.conditions.length = 0;
    say({ laps: 5 }, { hostId: MINSU.id });
    expect([m.calls.tracks, m.calls.conditions]).toEqual([[], []]);
    say({ laps: 5, weather: 'fog' }, { hostId: MINSU.id });
    expect(m.calls.conditions).toEqual([{ timeOfDay: 'sunset', weather: 'fog' }]);
  });

  it('방장이 대기실로 나온 뒤 방의 답이 늦어도 배경이 옛 설정으로 돌아갔다 오지 않는다', async () => {
    await open();
    await press('{ArrowDown}{ArrowRight}{Enter}');
    m.calls.conditions.length = 0;
    say({}, { ai: [0] });
    say({ timeOfDay: 'night' }, { ai: [0] });
    expect(m.calls.conditions).toEqual([]);
    expect(m.root().dataset.tod).toBe('night');
  });

  it('방에 간 적이 없으면 장면을 건드리지 않는다', () => {
    for (const screen of ['main', 'garage', 'friends'] as const) m.menu.show(screen);
    expect([m.calls.tracks, m.calls.conditions]).toEqual([[], []]);
  });
});

describe('배치', () => {
  it.each([[1920, 1080], [1280, 720], [1280, 640], [1024, 768]])('%i×%i: 줄이 서로 겹치지 않고 버튼이 조작 안내 줄 위에서 끝난다', async (w, h) => {
    await page.viewport(w, h);
    await open(roomWith({ weather: 'snow', classes: ['A', 'B'], bump: true }));
    await document.fonts.ready;
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish(); // 떠오르는 연출이 끝난 자리
    const box = (el: Element): DOMRect => el.getBoundingClientRect();
    expect(box(go()).bottom).toBeLessThan(box(m.$('.mn-bar')!).top);
    const rows = [m.$('[aria-label="트랙"]')!, m.$('.mn-setup__track')!, ...m.$$('.mn-setup__row')].map(box);
    rows.slice(1).forEach((r, i) => expect(r.top).toBeGreaterThanOrEqual(rows[i]!.bottom));
    // 다섯 칸짜리 랩 줄도 네 칸짜리 줄과 양 끝이 맞는다
    const [lap, weather] = [box(m.$('[aria-label="랩 수"]')!), box(m.$('[aria-label="날씨"]')!)];
    expect(Math.abs(lap.right - weather.right)).toBeLessThan(1);
    for (const el of m.$$('.mn-setup .k-seg__opt')) expect(el.scrollWidth, el.textContent!).toBeLessThanOrEqual(el.clientWidth);
  });
});
