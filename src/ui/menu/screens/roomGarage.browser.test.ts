import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { CARS } from '../../../data/cars';
import { CLOSE } from '../../../online/room/protocol';
import type { ClientMsg, RoomConfig, RoomView } from '../../../online/room/protocol';
import '../../styles/fonts';
import { CODE, ME, mountRoom, roomOf, seat, type RoomBench } from './roomScreenKit';
import { press, repeatKey } from './screenTestKit';

/** 대기실에서 다녀오는 차 고르기: 알림의 짝 · 돌아오는 길 · 방장이 정한 등급. 화면 자체의 일은 garage 시험이 본다. */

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

const SVJ = 'lamborghini-aventador-svj';
const idsOf = (carClass: string): string[] => CARS.filter((c) => c.carClass === carClass).map((c) => c.id);
/** 그 등급의 마지막 차. */
const lastOf = (carClass: string): string => idsOf(carClass).at(-1)!;
const roomWith = (classes: RoomConfig['classes'] = null, more: Partial<RoomView> = {}): RoomView =>
  roomOf([seat(3, '민수_02'), seat(ME.id, ME.nickname)], { config: { trackId: 'coast', laps: 2, timeOfDay: 'sunset', weather: 'clear', classes, bump: true }, ...more });
const say = (classes: RoomConfig['classes']): void => b.socket.say({ t: 'room', room: roomWith(classes) });

const seen = (el: Element): boolean => el.getClientRects().length > 0;
/** 그 차를 타고 방에 서서 「차 바꾸기」(등급에 걸리면 「차 고르기」)로 연다. */
const open = async (carId: string, room = roomWith()): Promise<void> => {
  m.menu.show('garage');
  if (m.save.data.last.carId !== carId) {
    const car = m.$(`[data-car="${carId}"]`)!;
    car.focus();
    car.click();
    await press('{Enter}');
  }
  expect(m.save.data.last.carId).toBe(carId);
  m.menu.show('main');
  b.room.enter(CODE);
  m.menu.go('room');
  await b.stand(room);
  b.later();
  await userEvent.click(m.$$('.k-btn').find((el) => /차 (바꾸기|고르기)/.test(el.textContent!) && seen(el))!);
  expect(m.screen()).toBe('garage');
};
/** 방에 알린 것: 자리 비움과 차. */
const told = (): string[] =>
  b.socket.said.flatMap((msg: ClientMsg) => {
    if (msg.t === 'away') return [msg.what === null ? '왔음' : `자리 비움 ${msg.what}`];
    return msg.t === 'car' ? [`차 ${msg.carId}`] : [];
  });
const viewed = (): string => m.$('.mn-strip__car.is-selected')!.getAttribute('aria-label')!;
const state = (): string => m.$('.mn-garage__state')!.textContent!;
/** 이름 아래 결정 버튼(보일 때만). */
const button = (): HTMLElement | null => m.$$('.mn-garage__action').find(seen) ?? null;
/** B · A · S 이름표의 아랫줄. 흐린 등급은 앞에 x를 붙인다. */
const tags = (): string[] => m.$$('.mn-strip__group').map((el) => (el.classList.contains('is-off') ? 'x ' : '') + el.querySelector('.mn-strip__sub')!.textContent!.trim());

describe('다녀오기', () => {
  it('차고에 있는 동안 자리 비움을 알리고, 차를 바꾼 것은 돌아올 때 한 번 알린다', async () => {
    await open(SVJ);
    const before = told().length;
    expect(told().at(-1)).toBe('자리 비움 garage');
    await press('{ArrowLeft}{Enter}{Escape}{ArrowLeft}');
    expect(m.prompts()).toBe('←→차Enter이 차로 바꾸기QE등급Esc대기실로');
    await press('{Enter}');
    expect(told()).toHaveLength(before);
    expect(m.prompts()).toBe('←→색상Enter대기실로Esc차 다시 고르기');
    expect(m.$('.mn-garage__done')!.textContent).toBe('Enter대기실로');
    await press('{Enter}');
    expect(m.screen()).toBe('room');
    expect(new Set(told().slice(before))).toEqual(new Set([`차 ${m.save.data.last.carId}`, '왔음']));
    expect(told()).toHaveLength(before + 2);
  });

  it('다 고르고 오면 주 버튼(준비)에 서고, 고르던 Enter가 준비까지 누르지 않는다', async () => {
    await open(SVJ);
    await press('{Enter}{Enter}{Enter}');
    expect(m.screen()).toBe('room');
    expect(m.focused()!.dataset.key).toBe('go');
    const ready = (): ClientMsg[] => b.socket.said.filter((msg) => msg.t === 'ready');
    expect(ready()).toEqual([]);
    b.later();
    await press('{Enter}');
    expect(ready()).toEqual([{ t: 'ready', on: true }]);
  });

  it('Esc로 돌아오면 「차 바꾸기」에 있다', async () => {
    await open(SVJ);
    await press('{Escape}');
    expect(m.focused()!.textContent).toBe('차 바꾸기');
  });

  it('Esc도 대기실로. 바꾸지 않았으면 차를 다시 알리지 않는다', async () => {
    await open(SVJ);
    const before = told().length;
    await press('{ArrowLeft}{Escape}');
    expect(m.screen()).toBe('room');
    expect(told().slice(before)).toEqual(['왔음']);
    expect(m.save.data.last.carId).toBe(SVJ);
  });

  it('다녀온 차고는 뒤로 가는 길에 남지 않는다', async () => {
    await open(SVJ);
    await press('{Enter}{Enter}');
    expect(m.screen()).toBe('room');
    b.later();
    await press('{Escape}');
    b.later();
    await press('{Escape}');
    expect(m.screen()).toBe('friends');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('대기실로 돌아온 뒤 방장이 등급을 바꿔도 떠난 차고가 안내 줄을 고치지 않는다', async () => {
    await open(SVJ);
    await press('{Escape}');
    expect(m.screen()).toBe('room');
    say(['A', 'B']);
    expect(m.prompts()).toMatch(/Esc나가기$/);
    expect(m.prompts()).not.toContain('등급');
  });

  it('차고에 있는 동안 방이 끝나면 까닭 화면으로 가고, 자리 비움은 다음 방에 남지 않는다', async () => {
    await open(SVJ);
    b.socket.shut(CLOSE.idle);
    expect(m.screen()).toBe('friends');
    b.room.enter(CODE);
    await b.stand(roomWith());
    expect(told()).not.toContain('자리 비움 garage');
  });

  it('다른 탭에서 로그아웃해도 차고에 남지 않는다', async () => {
    await open(SVJ);
    b.otherTab(null);
    expect(m.screen()).not.toBe('garage');
  });

  it('잠깐 끊긴 동안에는 차고에 있고, 다시 이어지면 자리 비움을 다시 알린다', async () => {
    await open(SVJ);
    b.socket.shut();
    expect(m.screen()).toBe('garage');
    await b.clock.pass(1200);
    await b.stand(roomWith());
    expect(m.screen()).toBe('garage');
    expect(told()).toContain('자리 비움 garage');
  });

  it('방 밖에서 열면 그대로 레이스 설정으로 간다', async () => {
    m.menu.show('main');
    m.menu.go('garage');
    expect(m.prompts()).toBe('←→차Enter색상 고르기QE등급Esc뒤로');
    expect(tags()).toEqual(['등급', '등급', '등급']);
    await press('{Enter}');
    expect(m.prompts()).toBe('←→색상Enter완료Esc차 다시 고르기');
    await press('{Enter}');
    expect(m.screen()).toBe('setup');
  });
});

describe('방장이 정한 등급', () => {
  it('고를 수 없는 차로 왔으면 고를 수 있는 가장 높은 등급의 차가 먼저 뜬다. Enter 한 번이면 바뀌어 색상으로, 한 번 더면 대기실', async () => {
    await open(SVJ, roomWith(['A', 'B']));
    expect(tags()).toEqual(['등급', '등급', 'x 고를 수 없음']);
    expect(m.calls.cars.at(-1)).toBe(lastOf('A'));
    expect(m.focused()).toBe(m.$('.mn-strip__car.is-selected'));
    expect(state()).toBe('둘러보는 중');
    expect(button()!.textContent).toContain('이 차로 바꾸기');
    await press('{Enter}');
    expect([m.save.data.last.carId, m.screen()]).toEqual([lastOf('A'), 'garage']);
    await press('{Enter}');
    expect(m.screen()).toBe('room');
  });

  it('고를 수 없는 차도 둘러보지만 까닭 한 줄이 서고 Enter · Space · 색상이 쉰다', async () => {
    await open(lastOf('A'), roomWith(['A', 'B']));
    await press('{ArrowRight}');
    expect(viewed()).toMatch(/S 등급, 고를 수 없음$/);
    expect(state()).toBe('이 방에서는 A 등급 이하 차만 고를 수 있습니다.');
    expect(button()).toBeNull();
    expect(m.prompts()).toBe('←→차QE등급Esc대기실로');
    expect(m.$('.mn-garage__paint')!.textContent!.trim()).toBe('');
    // 눌러도 되는 견본(둘러보는 차)보다 더 가라앉는다
    await expect.poll(() => getComputedStyle(m.$('.mn-garage__swatches')!).opacity).toBe('0.32');
    expect(m.$$('.mn-garage__swatches [role="radio"]').every((el) => (el as HTMLButtonElement).disabled)).toBe(true);
    const at = m.focused();
    await press('{Enter}');
    await press(' ');
    await press('{ArrowUp}');
    repeatKey('Enter');
    expect([m.screen(), m.save.data.last.carId]).toEqual(['garage', lastOf('A')]);
    expect(m.focused()).toBe(at);
    await press('{ArrowLeft}');
    expect(state()).toBe('지금 타는 차');
    expect(m.prompts()).toBe('←→차Enter색상 고르기QE등급Esc대기실로');
  });

  it('Q/E는 고를 수 없는 등급도 지나간다', async () => {
    await open(lastOf('B'), roomWith(['B']));
    await press('e');
    expect(viewed()).toMatch(/A 등급, 고를 수 없음$/);
    expect(state()).toBe('이 방에서는 B 등급 차만 고를 수 있습니다.');
    await press('e');
    expect(viewed()).toMatch(/S 등급, 고를 수 없음$/);
  });

  it('차고에 있는 동안 방장이 바꾸면 보던 차 그대로 따라간다', async () => {
    await open(SVJ);
    await press('{Enter}');
    expect(m.$('.mn-garage__swatches')!.contains(m.focused())).toBe(true);
    m.calls.cars.length = 0;
    say(['A', 'B']);
    expect(tags().at(-1)).toBe('x 고를 수 없음');
    expect(viewed()).toMatch(/지금 타는 차, 고를 수 없음$/);
    expect(state()).toBe('이 방에서는 A 등급 이하 차만 고를 수 있습니다.');
    expect(m.focused()).toBe(m.$('.mn-strip__car.is-selected')); // 꺼진 색상 줄에 남지 않는다
    expect(m.prompts()).toBe('←→차QE등급Esc대기실로');
    expect(m.calls.cars).toEqual([]); // 보던 차가 저절로 바뀌지 않는다
    say(null);
    expect(state()).toBe('지금 타는 차');
    expect(m.prompts()).toBe('←→차Enter색상 고르기QE등급Esc대기실로');
    expect(m.save.data.last.carId).toBe(SVJ);
  });
});

describe('배치', () => {
  it.each([[1920, 1080], [1280, 720], [1200, 720], [1093, 490], [1024, 768]] as const)('%i×%i: 「대기실로」는 「완료」보다 길어도 단 안에 서고, 어느 색의 고리도 옆 견본이나 단추에 닿지 않는다', async (w, h) => {
    await page.viewport(w, h);
    await open(SVJ);
    await press('{Enter}');
    await document.fonts.ready;
    const box = (el: Element): DOMRect => el.getBoundingClientRect();
    const settle = (): void => document.getAnimations().forEach((a) => a.effect?.getComputedTiming().endTime !== Infinity && a.finish());
    settle(); // 떠오르는 중이면 자리가 어긋나 있다
    const done = box(m.$('.mn-garage__done')!);
    expect(done.right).toBeLessThanOrEqual(box(m.$('.mn-garage')!).right + 0.5);
    for (let i = 0; i < 9; i++) {
      settle();
      const ring = box(m.$('.k-plate.is-on')!), next = m.$$('.k-swatch')[i + 1];
      if (next) expect(box(next).left, `${i}`).toBeGreaterThanOrEqual(ring.right - 0.5);
      expect(Math.max(done.left - ring.right, ring.top - done.bottom), `${i} 단추`).toBeGreaterThan(0);
      await press('{ArrowRight}');
    }
  });

  const SIZES = [[1920, 1080], [1280, 720], [1280, 640], [1024, 768]] as const;

  it.each(SIZES)('%i×%i: 보는 동안 방장이 등급을 걸거나 풀어도 띠의 차들과 흰 판이 제자리다', async (w, h) => {
    await page.viewport(w, h);
    await open(SVJ);
    await document.fonts.ready;
    const left = (el: Element): number => Math.round(el.getBoundingClientRect().left);
    /** 띠와 흰 판이 미끄러지기를 마친 뒤의 자리: 차마다, 그리고 흰 판이 보고 있는 차에서 벗어난 만큼. */
    const spots = (): { cars: number[]; off: number } => {
      for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
      return { cars: m.$$('.mn-strip__car').map(left), off: Math.abs(left(m.$('.k-plate.is-on')!) - left(m.$('.mn-strip__car.is-selected')!)) };
    };
    const was = spots();
    expect(was.off).toBeLessThanOrEqual(1);
    for (const classes of [['A', 'B'], ['B'], null] satisfies RoomConfig['classes'][]) {
      say(classes);
      expect(tags().filter((t) => t.startsWith('x'))).toHaveLength(classes === null ? 0 : 3 - classes.length);
      expect(spots()).toEqual(was);
    }
  });

  it.each(SIZES)('%i×%i: 까닭 한 줄이 화면 안에 한 줄로 들고, 「고를 수 없음」이 이름표 안에 든다', async (w, h) => {
    await page.viewport(w, h);
    await open(lastOf('B'), roomWith(['A', 'B']));
    await press('ee');
    await document.fonts.ready;
    const line = m.$('.mn-garage__state')!, box = line.getBoundingClientRect();
    expect(state()).toContain('A 등급 이하');
    expect(box.height).toBeLessThan(parseFloat(getComputedStyle(line).fontSize) * 2);
    expect(box.right).toBeLessThanOrEqual(w);
    const sub = m.$('.mn-strip__group.is-off .mn-strip__sub')!, tag = sub.closest('.mn-strip__tag')!.getBoundingClientRect();
    expect(sub.getBoundingClientRect().right).toBeLessThanOrEqual(tag.right + 0.5);
  });
});
