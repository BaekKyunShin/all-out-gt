import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { DRIVERS } from '../../../data/drivers';
import { CLOSE } from '../../../online/room/protocol';
import type { RoomView, SeatView } from '../../../online/room/protocol';
import { worstContrast } from '../../kit/plateTestKit';
import { CODE, ME, mountRoom, roomOf, seat, type RoomBench } from './roomScreenKit';
import { press, repeatKey } from './screenTestKit';

/** 대기실 화면: 뷰모델이 정한 것을 제대로 그리고, 누른 것을 제대로 넘기나. 무엇을 보일지의 규칙은 roomModel · roomPress 시험의 일이다. */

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

const me = (more: Partial<SeatView> = {}): SeatView => seat(ME.id, ME.nickname, more);
const TURTLE = seat(3, '달리는거북이', { ready: true });
const MINSU = seat(4, '민수_02', { away: 'garage' });
/** 내가 방장인 방 · 손님인 방. */
const mine = (seats: SeatView[] = [me(), TURTLE, MINSU], more: Partial<RoomView> = {}): RoomView => roomOf(seats, { hostId: ME.id, ...more });
const theirs = (my: Partial<SeatView> = {}, more: Partial<RoomView> = {}): RoomView => roomOf([TURTLE, me(my), MINSU], more);

/** 방에 서서 대기실을 연다(막 선 방이 듣지 않는 0.5초는 지난 것으로 친다). */
const enter = async (room: RoomView): Promise<void> => {
  b.room.enter(CODE);
  m.menu.show('room');
  await b.stand(room);
  expect(m.screen()).toBe('room');
  b.later();
};
const say = (room: RoomView): void => b.socket.say({ t: 'room', room });
const talk = (text: string, from = TURTLE): void => b.socket.say({ t: 'chat', id: from.id, nick: from.nick, text });
/** 방에 보낸 것(방에 서며 방 연결이 저장된 차를 알리는 것은 빼고). */
const said = (): unknown[] => b.socket.said.filter((s) => (s as { t: string }).t !== 'car');

const rows = (): string[] => m.$$('.rm-seat').map((el) => [...el.querySelectorAll('.rm-seat__who, .rm-seat__state')].map((e) => e.textContent).filter(Boolean).join(' | '));
const row = (nick: string): HTMLElement => m.$$('.rm-seat').find((el) => el.querySelector('.rm-seat__nick')!.textContent === nick)!;
const visible = (el: Element): boolean => el.getClientRects().length > 0;
const btn = (name: string): HTMLElement => m.$$('.k-f').find((el) => visible(el) && el.textContent!.includes(name))!;
const seen = (selector: string): HTMLElement | null => m.$$(selector).find(visible) ?? null;
const go = (): HTMLElement => m.$('.rm-go')!;
const field = (): HTMLInputElement => m.$('.rm-chat__field')!;
const lines = (): string[] => m.$$('.rm-chat__log p').map((p) => p.textContent!).reverse();
const log = (): HTMLElement => m.$('.rm-chat__log')!;
/** 두 줄로 바뀌는 말. */
const LONG = '다들 세팅 끝났어요? 저는 레이싱 라인 켜고 달릴게요 이번 판은 진짜 이깁니다 두고 보세요 여러분 화이팅';
/** 채팅 목록의 위아래 끝에 걸쳐 잘린 글줄의 수. */
const cut = (): number => {
  const box = log().getBoundingClientRect(), range = document.createRange();
  const across = (r: DOMRect, y: number): boolean => r.top < y - 0.5 && r.bottom > y + 0.5;
  return m.$$('.rm-chat__log p').flatMap((p) => (range.selectNodeContents(p), [...range.getClientRects()])).filter((r) => across(r, box.top) || across(r, box.bottom)).length;
};
/** 휠이 다 굴러 목록이 설 때까지. */
const still = async (): Promise<void> => {
  for (let was = NaN; was !== log().scrollTop; await new Promise((r) => setTimeout(r, 250))) was = log().scrollTop;
};
/** 흰 판이 포커스한 것에서 벗어난 만큼. */
const plateOff = (): number => {
  for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  const a = m.$('.k-plate.is-on')!.getBoundingClientRect(), f = m.focused()!.getBoundingClientRect();
  return Math.max(Math.abs(a.left - f.left), Math.abs(a.top - f.top), Math.abs(a.width - f.width), Math.abs(a.height - f.height));
};

describe('그리기', () => {
  it('제목 · 설정 한 줄 · 사람 · 더하는 줄 · 버튼 · 채팅', async () => {
    await enter(mine([me({ wins: 2 }), TURTLE, MINSU], { ai: [0] }));
    talk('눈길 ㄱ?');
    expect(m.texts('h1')).toEqual(['친구와 레이스']);
    expect(m.$('.rm-setup')!.textContent).toBe('크레센트 베이 서킷·2랩·노을·맑음');
    expect(rows().slice(0, 3)).toEqual(['Kyun우승2번 | 방장', '달리는거북이 | 준비 완료', '민수_02 | 차 고르는 중']);
    expect(rows()[3]).toMatch(/^AI\S/);
    expect(m.texts('.rm-add__btn')).toEqual(['초대 링크 복사', 'AI 차 추가']);
    expect(seen('.rm-code')!.textContent).toBe('초대 코드482 913');
    expect(m.texts('.rm-actions .k-f')).toEqual(['출발1명 기다리는 중', '차 바꾸기', '레이스 설정']);
    expect(lines()).toEqual(['달리는거북이:눈길 ㄱ?']);
    expect(m.focused()).toBe(go());
  });

  it('줄의 모습: 내 줄 · 흐린 줄 · 왕관과 ✓ · 채팅과 같은 자리 색 · 차 그림', async () => {
    await enter(mine());
    const cls = (nick: string): string[] => [...row(nick).classList].filter((c) => c.startsWith('is-'));
    expect([cls('Kyun'), cls('달리는거북이'), cls('민수_02')]).toEqual([['is-me'], [], ['is-dim']]);
    expect(row('Kyun').querySelector('.rm-crown')).not.toBeNull();
    expect(row('달리는거북이').querySelector('.rm-check')).not.toBeNull();
    expect(row('민수_02').querySelector('.rm-check, .rm-crown')).toBeNull();
    talk('ㅎㅎ');
    expect(getComputedStyle(row('달리는거북이').querySelector('.rm-seat__who')!, '::before').backgroundColor).toBe(getComputedStyle(m.$('.rm-chat__nick')!).color);
    expect(row('민수_02').querySelector('[role=img].rm-seat__car')!.getAttribute('aria-label')).toBe('GT-R');
  });

  it('차 그림은 그 사람이 고른 색이다. 색이나 차를 바꾸면 같은 그림이 그 자리에서 바뀐다. AI는 기본 색', async () => {
    const pic = (key: string): HTMLElement => m.$$('.rm-seat').find((r) => r.textContent!.includes(key))!.querySelector<HTMLElement>('.rm-seat__car')!;
    const seats = (paint: number | null, carId = MINSU.carId): SeatView[] => [me(), TURTLE, { ...MINSU, carId, paint }];
    await enter(theirs({}, { seats: seats(0xf2c000), ai: [0] }));
    await expect.poll(() => pic('민수_02').dataset.shown).toBe(`${MINSU.carId}:f2c000`);
    const kept = pic('민수_02');
    say(theirs({}, { seats: seats(0x2366c4), ai: [0] }));
    await expect.poll(() => kept.dataset.shown).toBe(`${MINSU.carId}:2366c4`);
    say(theirs({}, { seats: seats(null, 'mazda-rx7'), ai: [0] }));
    await expect.poll(() => kept.dataset.shown).toBe('mazda-rx7');
    expect(pic('민수_02')).toBe(kept);
    expect(kept.getAttribute('aria-label')).toBe('RX-7');
    const ai = m.$('.rm-seat.is-ai .rm-seat__car')!;
    await expect.poll(() => ai.dataset.shown).toMatch(/^[a-z0-9-]+$/);
  });

  it('왕관은 옆의 말이 「방장」이 아니어도 있고, 그때는 화면 읽기 도구에 방장이라고 말한다', async () => {
    const crown = (): (string | null)[] => ['aria-hidden', 'aria-label'].map((k) => row('달리는거북이').querySelector('.rm-crown')!.getAttribute(k));
    const host = (more: Partial<SeatView>): RoomView => roomOf([{ ...TURTLE, ...more }, me(), MINSU]);
    await enter(host({}));
    expect([rows()[0], crown()]).toEqual(['달리는거북이 | 방장', ['true', null]]);
    say(host({ build: '2.0' }));
    expect([rows()[0], crown()]).toEqual(['달리는거북이 | 새로 고침 필요', [null, '방장']]);
    say(host({ lost: true, build: '' }));
    expect([rows()[0], crown()]).toEqual(['달리는거북이 | 연결 끊김', [null, '방장']]);
  });

  it('혼자면 초대가 주 행동이고 코드가 그 아래에 있다. 둘째 사람이 오면 채팅과 더하는 줄이 생긴다', async () => {
    await enter(mine([me()]));
    expect(go().textContent).toBe('초대 링크 복사');
    expect(seen('.rm-invite')!.textContent).toContain('초대 코드482 913');
    expect([seen('.rm-chat'), seen('.rm-add'), seen('.rm-waiting')]).toEqual([null, null, null]);
    expect(m.$('.rm-seats')!.classList).toContain('is-alone');
    say(mine([me(), TURTLE]));
    expect(go().textContent).toBe('출발');
    expect(seen('.rm-invite')).toBeNull();
    expect(seen('.rm-chat')).not.toBeNull();
    expect(plateOff()).toBeLessThan(1.5);
  });

  it('불러오는 중이면 버튼 바닥의 막대가 그만큼 찬다', async () => {
    await enter(theirs({ away: 'loading', pct: 62 }));
    expect(go().textContent).toBe('불러오는 중 62%');
    expect(plateOff()).toBeLessThan(1.5); // 떠오르기를 마친 자리에서 잰다
    expect(m.$('.rm-go__fill')!.getBoundingClientRect().width / go().getBoundingClientRect().width).toBeCloseTo(0.62, 2);
  });

  it('방장이 바꾼 낱말만 밝다', async () => {
    const room = theirs({ ready: true });
    await enter(room);
    expect(m.$('.rm-setup__new')).toBeNull();
    say({ ...room, config: { ...room.config, laps: 3 } });
    expect(m.texts('.rm-setup__new')).toEqual(['3랩']);
  });

  it('「친구 차 통과」를 되돌리면 「친구 차 부딪힘」이 잠깐 보였다 사라진다', async () => {
    const room = theirs({ ready: true });
    await enter({ ...room, config: { ...room.config, bump: false } });
    expect(m.$('.rm-setup')!.textContent).toMatch(/·친구 차 통과$/);
    say(room);
    expect(m.texts('.rm-setup__new')).toEqual(['친구 차 부딪힘']);
    await expect.poll(() => m.$('.rm-setup')!.textContent, { timeout: 4000 }).toBe('크레센트 베이 서킷·2랩·노을·맑음');
  });
});

describe('바뀐 곳만 고친다', () => {
  it('그대로인 줄 · 버튼 · 지난 말은 같은 요소로 남는다', async () => {
    await enter(mine());
    talk('하나');
    const kept = (): unknown[] => [row('Kyun'), row('달리는거북이'), row('민수_02').querySelector('img'), go(), field(), m.$$('.rm-chat__log p').at(-1)];
    const was = kept();
    const names = (): string[] => rows().map((r) => r.split(' | ')[0]!.replace(/^AI.*/, 'AI'));
    say(mine([me(), TURTLE, { ...MINSU, away: null, ready: true }, seat(5, '새벽질주')], { ai: [1] }));
    talk('둘');
    kept().forEach((el, i) => expect(el).toBe(was[i]));
    expect(names()).toEqual(['Kyun', '달리는거북이', '민수_02', '새벽질주', 'AI']);
    expect(lines()).toEqual(['달리는거북이:하나', '달리는거북이:둘']);
    say(mine([me(), { ...MINSU, away: null, ready: true }], { ai: [1] }));
    expect(names()).toEqual(['Kyun', '민수_02', 'AI']);
  });

  it('새로 온 사람은 AI 위에 선다', async () => {
    await enter(mine([me(), TURTLE], { ai: [0, 1] }));
    say(mine([me(), TURTLE, MINSU], { ai: [0, 1] }));
    expect(m.$$('.rm-seat').map((el) => (el.querySelector('.rm-ai') ? 'AI' : el.querySelector('.rm-seat__nick')!.textContent))).toEqual(['Kyun', '달리는거북이', '민수_02', 'AI', 'AI']);
  });

  it('내가 방장이 되면 남의 줄을 누를 수 있고, 아니게 되면 못 누른다', async () => {
    await enter(theirs());
    expect(row('민수_02').tagName).toBe('DIV');
    say(mine());
    await press('{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(m.focused()).toBe(row('민수_02'));
    say(theirs());
    expect(row('민수_02').tagName).toBe('DIV');
  });

  it('등급 칩은 섞였을 때만. 달리는 사람은 랩이 보이고, 모르는 차는 그림이 없다', async () => {
    const chips = (): string[] => m.texts('.rm-seat .rm-cls');
    await enter(theirs());
    expect(chips()).toEqual([]);
    const seats = [me({ carClass: 'S' }), TURTLE, { ...MINSU, away: null, carId: 'future-car' }];
    say(theirs({}, { seats }));
    expect(chips()).toEqual(['S', 'A', 'A']);
    expect([row('민수_02').querySelector('.rm-seat__car'), row('Kyun').querySelector('.rm-seat__car') === null]).toEqual([null, false]);
    const runner = { id: MINSU.id, laps: 1, out: false };
    say(theirs({}, { seats, phase: 'race', race: { goAt: 0, seed: 1, runners: [runner], ai: [], aiClass: 'S', deadlineMs: null } as unknown as RoomView['race'] }));
    expect(row('민수_02').querySelector('.rm-seat__state')!.textContent).toBe('2/2랩');
  });

  it('들어올 때의 떠오르기는 나중에 생긴 것에 되풀이되지 않는다', async () => {
    await enter(mine([me()]));
    expect(row('Kyun').closest('.k-enter')).not.toBeNull();
    say(mine([me(), TURTLE]));
    for (const el of [row('달리는거북이'), seen('.rm-chat')!, seen('.rm-add')!]) expect(el.closest('.k-enter'), el.className).toBeNull();
  });

  it('판이 끝나 1등의 우승이 늘면 그 숫자만 한 번 올라간다. 첫 우승이면 말이 통째로 떠오른다', async () => {
    const wins = (nick: string): HTMLElement | null => row(nick).querySelector('.rm-seat__wins');
    const moving = (nick: string): number => (wins(nick)?.getAnimations({ subtree: true }) ?? []).length;
    await enter(mine([me(), { ...TURTLE, wins: 1 }, { ...MINSU, wins: 1 }]));
    expect(['달리는거북이', '민수_02'].map(moving)).toEqual([0, 0]);
    say(mine([me({ wins: 1 }), { ...TURTLE, wins: 2 }, { ...MINSU, wins: 1 }]));
    expect([ME.nickname, '달리는거북이', '민수_02'].map((n) => moving(n) > 0)).toEqual([true, true, false]);
    expect(row('달리는거북이').querySelector<HTMLElement>('.rm-seat__was')!.dataset.wins).toBe('1');
    expect(wins('달리는거북이')!.textContent).toBe('우승2번');
    await expect.poll(() => m.$$('.rm-seat__was').length).toBe(0);
    expect([ME.nickname, '달리는거북이', '민수_02'].map((n) => wins(n)!.textContent)).toEqual(['우승1번', '우승2번', '우승1번']);
    await userEvent.click(btn('차 바꾸기'));
    await press('{Escape}');
    expect(m.screen()).toBe('room');
    expect([ME.nickname, '달리는거북이'].map(moving), '다녀와도 되풀이하지 않는다').toEqual([0, 0]);
  });

  it('대기실이 뜨기 전에 늘었으면(레이스에서 돌아왔다) 줄이 다 떠오른 뒤에 올라간다', async () => {
    await enter(mine([me(), TURTLE]));
    m.menu.hide();
    say(mine([me(), { ...TURTLE, wins: 1 }]));
    m.menu.show('room');
    const [roll] = row('달리는거북이').querySelector('.rm-seat__wins')!.getAnimations();
    expect(roll!.effect!.getTiming().delay).toBeGreaterThanOrEqual(500);
  });

  it('위에 줄이 끼어들면 흰 판도 따라온다', async () => {
    const room = theirs({ ready: true });
    await enter(room);
    expect(plateOff()).toBeLessThan(1.5);
    const was = go().getBoundingClientRect().top;
    say({ ...room, seats: [...room.seats.map((s) => ({ ...s, ready: false })), seat(5, '새벽질주')], config: { ...room.config, laps: 3 } });
    expect(seen('.rm-note')!.textContent).toBe('방장이 설정을 바꿨습니다. 다시 준비해 주세요.');
    expect(go().getBoundingClientRect().top).toBeGreaterThan(was + 20);
    expect(plateOff()).toBeLessThan(1.5);
  });

  it('고른 사람이 나가면 바로 윗줄로, 방장이 아니게 되면 주 버튼으로 간다', async () => {
    await enter(mine());
    await press('{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(m.focused()).toBe(row('민수_02'));
    say(mine([me(), TURTLE]));
    expect(m.focused()).toBe(row('달리는거북이'));
    expect(document.activeElement).toBe(row('달리는거북이'));
    say(roomOf([me(), TURTLE], { hostId: TURTLE.id }));
    expect(m.focused()).toBe(go());
    expect(document.activeElement).toBe(go());
  });
});

describe('누르기', () => {
  it('막 선 방은 앞 화면에서 누르던 Enter를 듣지 않는다', async () => {
    b.room.enter(CODE);
    m.menu.show('room');
    await b.stand(theirs());
    await press('{Enter}');
    expect(said()).toEqual([]);
    b.later();
    await press('{Enter}');
    expect(said()).toEqual([{ t: 'ready', on: true }]);
  });

  it('준비는 방이 받아야 바뀐다. 바뀐 직후의 연타는 준비를 풀지 않는다', async () => {
    await enter(theirs());
    await press('{Enter}');
    expect(said()).toEqual([{ t: 'ready', on: true }]);
    expect(go().textContent).toBe('준비');
    say(theirs({ ready: true }));
    expect(go().textContent).toBe('준비 취소');
    expect(go().classList).toContain('is-quiet');
    await press('{Enter}');
    expect(said()).toHaveLength(1);
    b.later();
    await press('{Enter}');
    expect(said().at(-1)).toEqual({ t: 'ready', on: false });
  });

  it('누른 채로 되풀이되는 키는 듣지 않는다', async () => {
    await enter(theirs());
    repeatKey('Enter');
    repeatKey('Escape');
    b.later();
    repeatKey('Escape');
    expect(said()).toEqual([]);
    expect(m.prompts()).toContain('나가기');
    expect(m.screen()).toBe('room');
  });

  it('내보내기: 줄을 고르면 할 일이 뜨고, 두 번 눌러야 한다. 다른 데로 옮기면 풀린다', async () => {
    await enter(mine());
    await press('{ArrowUp}{ArrowUp}{ArrowUp}');
    const chip = (): string => m.focused()!.querySelector('.rm-seat__act')!.textContent!;
    expect(chip()).toBe('Enter내보내기');
    expect(m.focused()!.getAttribute('aria-label')).toBe('민수_02, GT-R, 차 고르는 중, 내보내기');
    await press('{Enter}');
    expect(chip()).toBe('다시 못 들어옵니다.한 번 더 누르면 내보냅니다.');
    expect(m.focused()!.getAttribute('aria-label')).toBe('민수_02 다시 못 들어옵니다. 한 번 더 누르면 내보냅니다.');
    await press('{ArrowUp}{ArrowDown}');
    expect(chip()).toBe('Enter내보내기');
    await press('{Enter}');
    b.later();
    await press('{Enter}');
    expect(said()).toEqual([{ t: 'kick', id: MINSU.id }]);
  });

  it('한 번 누른 확인은 3초 뒤에 저절로 풀린다', async () => {
    await enter(mine());
    await press('{Enter}');
    expect(go().textContent).toBe('민수_02빼고 출발');
    await expect.poll(() => go().textContent, { timeout: 4000 }).toBe('출발1명 기다리는 중');
  });

  it('마우스로도 같다: 누른 것이 포커스를 받고 그 일을 한다', async () => {
    await enter(mine());
    await userEvent.click(btn('AI 차 추가'));
    expect(said()).toEqual([{ t: 'ai', add: true }]);
    expect(m.focused()).toBe(btn('AI 차 추가'));
    await expect.poll(() => getComputedStyle(m.$('.rm-add__hint')!).opacity).toBe('1');
    expect(m.texts('.rm-add__hint span')).toEqual(['컴퓨터가 운전하는 차입니다.']);
    const pass = mine();
    say({ ...pass, config: { ...pass.config, bump: false } });
    expect(m.texts('.rm-add__hint span')).toEqual(['컴퓨터가 운전하는 차입니다.', '친구 차는 통과하지만 AI 차는 부딪힙니다.']);
  });

  it('둘뿐인데 상대가 준비 전이면 그 줄이 잠깐 밝아졌다 돌아온다', async () => {
    await enter(mine([me(), MINSU]));
    await press('{Enter}');
    expect(said()).toEqual([]);
    expect(row('민수_02').classList).toContain('is-called');
    await expect.poll(() => row('민수_02').classList.contains('is-called'), { timeout: 3000 }).toBe(false);
  });

  it('내 게임이 옛 버전이면 「새로 고침」이 페이지를 다시 열어 달라고 한다(방에서 나오지 않는다)', async () => {
    await enter(theirs());
    say(roomOf([{ ...TURTLE, build: '2.2' }, me(), MINSU]));
    expect(go().textContent).toBe('새로 고침');
    b.later();
    await press('{Enter}');
    expect([m.calls.reload, b.why()]).toEqual([1, 'on']);
  });

  it('「차 바꾸기」와 「레이스 설정」은 그 화면을 연다. 돌아오면 누른 자리에 있고, 다녀온 사이 바뀐 방이 보인다', async () => {
    await enter(mine());
    await userEvent.click(btn('레이스 설정'));
    expect(m.screen()).toBe('setup');
    await press('{Escape}');
    expect(m.focused()!.textContent).toBe('레이스 설정');
    await userEvent.click(btn('차 바꾸기'));
    expect(m.screen()).toBe('garage');
    say(mine([me(), TURTLE]));
    await press('{Escape}');
    expect(rows()).toHaveLength(2);
    expect(m.focused()!.textContent).toBe('차 바꾸기');
  });
});

it.each([[1280, 720], [1920, 1080], [960, 640]])('AI의 이름은 누가 나와도 잘리지 않는다(%i×%i)', async (w, h) => {
  await page.viewport(w, h);
  await enter(mine([me()], { ai: [0, 1, 2, 3, 4, 5, 6] }));
  const met = new Set<string>(), cutOff = new Set<string>();
  for (let n = 0; n < 40; n++) {
    say(mine([me()], { code: String(n * 16_661 + 7).padStart(6, '0'), ai: [0, 1, 2, 3, 4, 5, 6] }));
    for (const el of m.$$('.rm-seat__nick').slice(1)) {
      met.add(el.textContent!);
      if (el.scrollWidth > el.clientWidth) cutOff.add(el.textContent!);
    }
  }
  expect([...met].sort()).toEqual(DRIVERS.map((d) => d.name).sort());
  expect([...cutOff]).toEqual([]);
});

describe('방향키', () => {
  it('줄에서 줄로 옮길 때 글자색이 흰 판과 같은 프레임에 바뀐다(흰 판 위의 흰 글자가 되지 않게)', async () => {
    await enter(mine());
    row('민수_02').focus();
    expect(await worstContrast(row('민수_02'), row('달리는거북이'), () => row('달리는거북이').focus())).toBeGreaterThan(7);
  });

  const eight = (): SeatView[] => [me(), TURTLE, ...Array.from({ length: 6 }, (_, k) => seat(20 + k, `손님${k}`, { ready: true }))];

  it.each([
    ['여덟 명이 다 찬 내 방', () => mine(eight())],
    ['AI로 다 채운 내 방', () => mine([me(), TURTLE, MINSU], { ai: [0, 1, 2, 3, 4] })],
    ['AI가 있고 자리가 남은 내 방', () => mine([me(), TURTLE], { ai: [0, 1] })],
    ['자리가 남은 친구 방', () => theirs()],
    ['여덟 명이 다 찬 친구 방', () => roomOf(eight(), { hostId: TURTLE.id })],
  ])('%s: 어느 버튼에서 올라갔든 버튼 줄로 돌아오면 언제나 주 버튼이다', async (_, room) => {
    await enter(room());
    for (const from of [go(), btn('차 바꾸기')]) {
      from.focus();
      await press('{ArrowUp}');
      expect(m.focused()!.closest('.rm-actions')).toBeNull();
      await press('{ArrowDown}');
      expect(m.focused()).toBe(go());
    }
  });
});

describe('화면을 떠난 뒤', () => {
  it('늦은 타이머가 다음 화면의 포커스와 안내 줄을 건드리지 않는다', async () => {
    await enter(mine([me(), MINSU]));
    await press('{Enter}'); // 민수_02 줄이 0.9초 동안 밝다
    m.menu.go('garage');
    const was = [m.focused(), m.prompts()];
    await new Promise((r) => setTimeout(r, 1100));
    expect([m.focused(), m.prompts()]).toEqual(was);
  });
});

describe('나가기와 끊김', () => {
  it('Esc는 두 번 눌러야 나간다. 안내 줄이 묻고, 안내 줄을 눌러도 같다. ⌫는 아무 일도 없다', async () => {
    await enter(mine());
    await press('{Backspace}{Backspace}');
    expect(m.prompts()).toBe('↑↓항목←→이동Enter선택Esc나가기');
    const weight = (): string => getComputedStyle(m.$('.mn-bar .k-prompt')!).fontWeight;
    const calm = weight();
    await press('{Escape}');
    expect(m.prompts()).toBe('Esc한 번 더 누르면 방에서 나갑니다.');
    expect(weight()).not.toBe(calm);
    await press('{ArrowRight}');
    expect(m.prompts()).toContain('나가기');
    expect(weight()).toBe(calm);
    await userEvent.click(m.$('.mn-bar button')!);
    b.later();
    await userEvent.click(m.$('.mn-bar button')!);
    expect(m.screen()).toBe('friends');
    expect(b.room.view()).toBeNull();
    expect(b.socket.closed).toBe(true);
  });

  it('차고에 다녀온 뒤 나가도 차고가 아니라 들어가기 화면이고, 거기서 Esc면 메인이다', async () => {
    m.menu.show('main');
    m.menu.go('friends');
    await press(CODE);
    await b.stand(mine());
    b.later();
    await userEvent.click(btn('차 바꾸기'));
    await press('{Escape}{Escape}');
    expect(m.prompts(), '차고를 닫던 연타는 나가기를 묻지 않는다').toContain('나가기');
    for (let k = 0; k < 2; k++) {
      b.later();
      await press('{Escape}');
    }
    expect(m.screen()).toBe('friends');
    await press('{Escape}');
    expect(m.screen()).toBe('main');
  });

  it('끊기면 채팅과 바꾸는 일이 걷히고, 그치면 「다시 연결」로 다시 잇는다', async () => {
    await enter(theirs());
    b.socket.shut();
    expect(m.$('.mn-screen')!.classList).toContain('is-offline');
    expect([go().textContent, go().classList.contains('is-busy'), go().getAttribute('aria-busy')]).toEqual(['다시 연결하는 중', true, 'true']);
    expect(seen('.rm-note')!.textContent).toBe('연결이 끊겼습니다.');
    expect([seen('.rm-chat'), seen('.rm-add'), btn('차 바꾸기')]).toEqual([null, null, undefined]);
    expect(m.prompts()).toBe('Esc나가기');
    while (b.why() === 'again') {
      await b.clock.pass(30_000);
      if (b.socket.readyState === 0) b.socket.shut();
    }
    expect([go().textContent, go().classList.contains('is-busy')]).toEqual(['다시 연결', false]);
    b.later();
    await press('{Enter}');
    expect(b.why()).toBe('again');
  });
});

describe('초대 링크', () => {
  const LINK = `${location.origin}/?room=${CODE}`;

  it('복사했으면 그 자리에서 알린다', async () => {
    const wrote = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await enter(mine([me()]));
    await press('{Enter}');
    expect(wrote).toHaveBeenCalledWith(LINK);
    await expect.poll(() => go().textContent).toBe('복사했습니다');
    expect(go().querySelector('.rm-check')).not.toBeNull();
    expect(seen('.rm-waiting')!.textContent).toBe('친구를 기다리는 중');
  });

  it('목록 끝의 초대 줄에서 복사해도 그 줄이 알린다', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await enter(mine());
    await userEvent.click(btn('초대 링크 복사'));
    await expect.poll(() => m.$('.rm-add__btn')!.textContent).toBe('복사했습니다');
    expect(m.focused()).toBe(m.$('.rm-add__btn'));
  });

  it('복사가 막히면 링크를 보이고 선택해 둔다. 다시 해도 또 선택하고, 되면 걷는다', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('막힘'));
    await enter(mine([me()]));
    for (let k = 0; k < 2; k++) {
      await press('{Enter}');
      await expect.poll(() => getSelection()!.toString()).toBe(LINK);
      expect(seen('.rm-link')!.textContent).toBe(LINK);
      expect(m.focused()).toBe(go());
      // 그사이 방에 일이 있어도 골라 둔 것이 풀리지 않는다(바로 이어 「⌘C」를 누른다)
      say(mine([me({ wins: k + 1 })], { config: { ...mine().config, laps: 3 + k } }));
      expect(rows()).toEqual([`Kyun우승${k + 1}번`]);
      expect(getSelection()!.toString()).toBe(LINK);
      getSelection()!.removeAllRanges();
    }
    write.mockResolvedValue();
    await press('{Enter}');
    await expect.poll(() => go().textContent).toBe('복사했습니다');
    expect(seen('.rm-link')).toBeNull();
  });
});

describe('복사하는 사이', () => {
  it('화면을 떠났으면 막혔어도 돌아온 대기실에 링크를 띄우지 않는다', async () => {
    let fail = (): void => {};
    vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(new Promise((_, no) => (fail = () => no(new Error('막힘')))));
    await enter(mine([me()]));
    await press('{Enter}');
    m.menu.go('garage');
    fail();
    await new Promise((r) => setTimeout(r, 20));
    await press('{Escape}');
    expect([m.screen(), seen('.rm-link')]).toEqual(['room', null]);
  });
});

describe('채팅', () => {
  it('T로 들어가면 그 글자는 칸에 남지 않는다. 꾹 눌러도 그렇고, T를 떼기 전에 이어 친 글자는 남는다', async () => {
    await enter(theirs());
    await press('t');
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('');
    expect(m.prompts()).toBe('Enter보내기Esc닫기');
    await press('{Escape}{t>5/}');
    expect(field().value).toBe('');
    await press('at');
    expect(field().value).toBe('at');
    await press('{Escape}{t>}');
    expect(field().readOnly).toBe(true);
    await press('h{/t}i');
    expect(field().value).toContain('hi');
  });

  it('혼자면 T는 아무 일도 없고, 누른 채로 되풀이되는 T도 칸을 열지 않는다', async () => {
    await enter(mine([me()]));
    await press('t');
    expect(m.focused()).toBe(go());
    say(mine());
    repeatKey('KeyT');
    expect(m.focused()).toBe(go());
  });

  it('T를 누른 채 칸을 떠났다가 와도 바로 칠 수 있다', async () => {
    await enter(theirs());
    await press('{t>}');
    go().focus();
    await press('{/t}');
    await userEvent.click(m.$('.rm-chat__input')!);
    await press('tt');
    expect(field().value).toBe('tt');
  });

  it('Enter로 보내면 칸이 비고 계속 칠 수 있다. 빈 말은 보내지 않는다. 글자 키는 메뉴의 일이 아니다', async () => {
    await enter(theirs());
    await press('t');
    await press('wasd f');
    expect(document.activeElement).toBe(field());
    await press('{Enter}');
    expect(said()).toEqual([{ t: 'chat', text: 'wasd f' }]);
    expect([field().value, document.activeElement]).toEqual(['', field()]);
    talk('ㅇㅇ'); // 다시 그려도 보낸 글이 칸에 돌아오지 않는다
    expect(field().value).toBe('');
    await press('{Enter} {Enter}');
    expect(said()).toHaveLength(1);
  });

  it('끊긴 순간이라 보내지 못했으면 글을 남긴다', async () => {
    await enter(theirs());
    await press('t');
    await press('hi');
    vi.spyOn(b.room, 'send').mockReturnValue(false);
    await press('{Enter}');
    expect(field().value).toBe('hi');
  });

  it('누른 채로 되풀이되는 Enter는 치던 글을 보내지 않는다', async () => {
    await enter(theirs());
    await press('t');
    await press('hi');
    repeatKey('Enter');
    expect([said(), field().value]).toEqual([[], 'hi']);
  });

  it('한글을 조합하는 중의 Enter는 보내지 않고 Esc는 칸을 닫지 않는다', async () => {
    await enter(theirs());
    await press('t');
    await userEvent.fill(field(), '설정 바꿨어');
    for (const code of ['Enter', 'Escape', 'ArrowUp']) {
      const e = new KeyboardEvent('keydown', { code, isComposing: true, bubbles: true, cancelable: true });
      field().dispatchEvent(e);
      expect(e.defaultPrevented, code).toBe(false);
    }
    expect(said()).toEqual([]);
    expect(m.focused()).toBe(field());
    await press('{Enter}');
    expect(said()).toEqual([{ t: 'chat', text: '설정 바꿨어' }]);
  });

  it('Esc는 칸만 닫고 ↑는 언제나 주 버튼으로 간다. 치다 만 글은 남아 보인다', async () => {
    await enter(mine());
    await press('t');
    await press('gg');
    await press('{Escape}');
    expect(m.focused()).toBe(go());
    expect(m.prompts()).toContain('나가기');
    expect(seen('.rm-chat__draft')!.textContent).toBe('gg');
    await press('{ArrowRight}{ArrowDown}');
    expect([m.focused(), field().value]).toEqual([field(), 'gg']);
    await press('{ArrowUp}');
    expect(m.focused()).toBe(go());
  });

  it('60자까지만 친다', async () => {
    await enter(theirs());
    await press('t');
    await press('a'.repeat(70));
    expect(field().value).toHaveLength(60);
    await userEvent.fill(field(), '🔥'.repeat(70)); // 방이 세는 것과 같은 글자 수
    expect(field().value).toBe('🔥'.repeat(60));
    // 가운데에 더 치면 넘친 새 글자만 들어가지 않는다
    field().setSelectionRange(2, 2);
    await press('X');
    expect([field().value, field().selectionStart]).toEqual(['🔥'.repeat(60), 2]);
  });

  it('한글을 조합하는 동안에는 자르지 않고, 그 글자가 끝나면 자른다', async () => {
    await enter(theirs());
    await press('t');
    field().value = '가'.repeat(61);
    field().dispatchEvent(new InputEvent('input', { isComposing: true }));
    talk('ㅇㅇ');
    expect(field().value).toHaveLength(61);
    field().dispatchEvent(new CompositionEvent('compositionend'));
    expect(field().value).toHaveLength(60);
    talk('ㅇㅇ');
    expect(field().value).toHaveLength(60);
  });

  it('마우스는 지나가는 것만으로 칸에 들어가지 않고, 누르면 들어간다', async () => {
    await enter(theirs());
    await userEvent.hover(m.$('.rm-chat__input')!);
    expect(m.focused()).toBe(go());
    await userEvent.click(m.$('.rm-chat__input')!);
    expect(document.activeElement).toBe(field());
  });

  it('치는 동안 방이 바뀌고 말이 와도 칸과 글이 그대로다. 끊겼다 이어지면 치던 글과 함께 돌아온다', async () => {
    const room = theirs();
    await enter(room);
    await press('t');
    await press('hello');
    field().setSelectionRange(2, 2);
    say(theirs({}, { config: { ...room.config, laps: 5 } }));
    talk('ㄱㄱ');
    await press('X');
    expect(field().value).toBe('heXllo');
    b.socket.shut();
    expect(m.focused()).toBe(go());
    await b.clock.pass(1200);
    await b.stand(room);
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe('heXllo');
  });

  it('차고에 다녀와도 지난 말과 치던 글이 있다', async () => {
    await enter(theirs());
    talk('하나');
    await press('t');
    await press('hi');
    m.menu.go('garage');
    talk('둘');
    await press('{Escape}');
    expect(lines()).toEqual(['달리는거북이:하나', '달리는거북이:둘']);
    expect(field().value).toBe('hi');
  });

  it('새 말은 화면 읽기 도구가 조용히 읽는다', async () => {
    await enter(theirs());
    expect(['role', 'aria-live'].map((k) => log().getAttribute(k))).toEqual(['log', 'polite']);
    expect(field().getAttribute('aria-label')).toBe('채팅');
  });

  describe('지난 말 올려 보기', () => {
    const top = (text: string): number => m.$$('.rm-chat__log p').find((p) => p.textContent!.endsWith(text))!.getBoundingClientRect().top;
    const fresh = (): HTMLElement | null => seen('.rm-chat__new');
    const fill = async (): Promise<void> => {
      await enter(theirs());
      for (let k = 0; k < 30; k++) talk(`말 ${k}.`);
      expect(log().scrollTop).toBe(0);
      expect(plateOff()).toBeLessThan(1.5);
    };
    const scroll = async (to: number): Promise<void> => {
      log().scrollTop = to;
      await expect.poll(() => log().classList.contains('has-newer')).toBe(to < 0);
    };

    it('바닥에서는 새 말이 늘 보이고, 올려 둔 동안에는 보던 자리를 지키며 「새 메시지」가 뜬다. 누르면 바닥으로', async () => {
      await fill();
      expect(log().classList).toContain('has-older');
      expect(fresh()).toBeNull();
      await scroll(-100);
      const was = top('말 20.');
      expect(fresh()).toBeNull();
      talk('긴 말 '.repeat(20));
      talk('새 말.');
      expect(Math.abs(top('말 20.') - was)).toBeLessThan(1.5);
      expect(fresh()!.textContent).toBe('새 메시지 ↓');
      await userEvent.click(fresh()!);
      await expect.poll(() => log().scrollTop).toBe(0);
      await expect.poll(fresh).toBeNull();
      expect(m.focused()).toBe(go());
    });

    it('휠을 얼마나 굴리든 글줄이 끝에 걸친 채로 서지 않는다', async () => {
      await enter(theirs());
      for (let k = 0; k < 30; k++) talk(k % 3 === 1 ? LONG : `말 ${k}.`);
      expect(plateOff()).toBeLessThan(1.5);
      for (const y of [-40, -70, -100, -130, 50, -10]) {
        await userEvent.wheel(log(), { delta: { y } });
        await still();
        expect([cut(), log().scrollTop < 0], `휠 ${y}`).toEqual([0, true]);
      }
      talk(LONG); // 올려 보는 동안 새 말이 와도
      await still();
      expect(cut()).toBe(0);
    });

    it('남겨 두는 말이 다 차서 맨 위 말이 빠져도 보던 자리를 지킨다', async () => {
      await enter(theirs());
      for (let k = 0; k < 100; k++) talk(`말 ${k}.`);
      expect(plateOff()).toBeLessThan(1.5);
      await scroll(-100);
      const was = top('말 90.');
      talk('새 말.');
      expect(m.$$('.rm-chat__log p')).toHaveLength(100);
      expect(Math.abs(top('말 90.') - was)).toBeLessThan(1.5);
    });

    it('내가 말을 보내면 바닥으로 온다', async () => {
      await fill();
      await scroll(-100);
      await press('t');
      await press('hi{Enter}');
      await expect.poll(() => log().scrollTop).toBe(0);
    });

    it('PageUp · PageDown으로도 넘긴다(치는 중에도)', async () => {
      await fill();
      await press('{PageUp}');
      await expect.poll(() => log().scrollTop).toBeLessThan(-20);
      await press('t');
      await press('{PageDown}{PageDown}');
      await expect.poll(() => log().scrollTop).toBe(0);
    });

    it('PageUp을 천천히 눌러도 연달아 눌러도 줄에 맞춰 서고, 보던 한 줄은 남긴다', async () => {
      await enter(theirs());
      for (let k = 0; k < 40; k++) talk(k % 3 === 1 ? LONG : `말 ${k}.`);
      expect(plateOff()).toBeLessThan(1.5);
      log().style.scrollSnapType = 'none'; // 사파리는 코드로 굴린 자리를 줄에 맞춰 주지 않는다
      const line = parseFloat(getComputedStyle(log().querySelector('p')!).lineHeight), pageBy = log().clientHeight - line;
      for (const [keys, to] of [['{PageUp}', -pageBy], ['{PageUp}', -2 * pageBy], ['{PageDown}', -pageBy]] as const) {
        await press(keys);
        await still();
        expect([log().scrollTop, cut()]).toEqual([to, 0]);
      }
      for (let k = 0; k < 3; k++) {
        await press('{PageUp}');
        await new Promise((r) => setTimeout(r, 60)); // 아직 굴러가는 중
      }
      await still();
      expect([Math.abs(log().scrollTop % line), cut()]).toEqual([0, 0]);
    });

    it('올려 두고 차고에 다녀오면 바닥에서 시작한다', async () => {
      await fill();
      await scroll(-100);
      m.menu.go('garage');
      talk('새 말.');
      await press('{Escape}');
      expect(log().scrollTop).toBe(0);
      expect(fresh()).toBeNull();
    });
  });
});

describe('채팅의 자리', () => {
  const people = (n: number): SeatView[] => Array.from({ length: n }, (_, k) => (k === 0 ? me() : seat(10 + k, `손님${k}`, { ready: true })));
  const fill = async (n: number): Promise<void> => {
    await enter(mine(people(n)));
    for (let k = 0; k < 6; k++) for (const text of [LONG, 'ㅋㅋ']) talk(text, seat(11, '손님1'));
    await document.fonts.ready;
    expect(plateOff()).toBeLessThan(1.5);
  };

  it.each([[1920, 1080, 2, 6], [1920, 1080, 8, 6], [1536, 730, 8, 5], [1366, 650, 8, 4], [1280, 720, 4, 6], [1280, 720, 8, 5], [1280, 640, 8, 3], [1024, 768, 8, 6]])(
    '%i×%i에 %i명: 온전한 줄만 %i줄 보인다', async (w, height, n, lines) => {
      await page.viewport(w, height);
      await fill(n);
      expect(log().clientHeight / parseFloat(getComputedStyle(log().querySelector('p')!).lineHeight)).toBe(lines);
      // 맨 위에 긴 말의 첫 줄 · 둘째 줄 · 짧은 말이 차례로 걸린다
      for (let k = 0; k < 3; k++) {
        expect(cut()).toBe(0);
        talk('ㅇㅇ', seat(11, '손님1'));
      }
    });

  // 맨 왼쪽 차는 사람이 몇이든, AI가 있든 화면 폭의 45.6~46.2%에서 시작한다(실제 장면에서 잰 값)
  it.each([[1440, 789], [1366, 768], [1366, 650], [1280, 720], [1280, 640]])('낮은 창(%i×%i)에서는 맨 왼쪽 차 앞에서 끝난다', async (w, height) => {
    await page.viewport(w, height);
    await fill(4);
    expect(m.$('.rm-chat')!.getBoundingClientRect().right / w).toBeLessThanOrEqual(0.4401);
  });

  it('1920×1080에서는 차 아래 빈 노면까지 넓다', async () => {
    await page.viewport(1920, 1080);
    await fill(4);
    expect(m.$('.rm-chat')!.getBoundingClientRect().right).toBeCloseTo(956, 0);
  });
});

describe('낮은 창에 여덟 명', () => {
  it.each([[1280, 720, 4], [1280, 640, 2], [1024, 768, 4]])('%i×%i: 본문과 채팅이 조작 안내 줄 위에서 끝나고 채팅이 %i줄은 보인다', async (w, height, least) => {
    await page.viewport(w, height);
    const eight = Array.from({ length: 8 }, (_, k) => (k === 0 ? me({ carClass: 'S' }) : seat(10 + k, '한밤중고속도로드리프트왕', { ready: true, wins: 9 })));
    await enter(mine(eight, { config: { ...mine().config, classes: ['A', 'B'] } }));
    for (let k = 0; k < 12; k++) talk('저번 판은 마지막 코너에서 벽만 안 박았어도 이기는 거였는데 너무 아깝네요 이번엔 진짜 천천히 돌겠습니다', eight[1]!);
    await document.fonts.ready;
    expect(plateOff()).toBeLessThan(1.5);
    const bar = m.$('.mn-bar')!.getBoundingClientRect(), box = m.$('.rm-chat__input')!.getBoundingClientRect();
    expect(seen('.rm-note')).not.toBeNull();
    expect(box.bottom).toBeLessThanOrEqual(bar.top);
    expect(log().clientHeight / parseFloat(getComputedStyle(log().querySelector('p')!).lineHeight)).toBeGreaterThanOrEqual(least);
    expect(go().getBoundingClientRect().bottom).toBeLessThan(log().getBoundingClientRect().top);
    for (const el of m.$$('.rm-seat')) expect(el.scrollWidth, el.textContent!).toBeLessThanOrEqual(el.clientWidth);
  });

  it.each([[1920, 1080], [1280, 720], [1280, 640], [1024, 768]])('%i×%i: 옛 버전인 방장의 왕관과 말이 차를 덮지 않고, 까닭이 두 줄이어도 채팅 칸이 조작 안내 줄 위에서 끝난다', async (w, height) => {
    await page.viewport(w, height);
    const OLD = { build: '2.0', wins: 9 }, long = (id: number, more: Partial<SeatView>): SeatView => seat(id, '한밤중고속도로드리프트왕', more);
    await enter(roomOf([long(10, OLD), me(OLD), ...[11, 12, 13, 14, 15, 16].map((id) => long(id, { ready: true, wins: 9 }))]));
    talk('안녕', long(11, {}));
    await document.fonts.ready;
    expect(plateOff()).toBeLessThan(1.5);
    const note = seen('.rm-note')!;
    const side = (el: Element, part: string): DOMRect => el.querySelector(part)!.getBoundingClientRect();
    expect(note.innerText.split('\n')).toEqual(['게임이 새 버전으로 바뀌었습니다.', '새로 고침하면 이 방으로 바로 돌아옵니다.']);
    expect(note.getBoundingClientRect().height).toBeLessThan(parseFloat(getComputedStyle(note).fontSize) * 3.2);
    for (const el of m.$$('.rm-seat')) {
      expect(side(el, '.rm-seat__state').left - side(el, '.rm-seat__ride').right, el.textContent!).toBeGreaterThan(8);
      expect(side(el, '.rm-seat__ride').right, el.textContent!).toBeCloseTo(side(m.$('.rm-seat')!, '.rm-seat__ride').right, 0);
    }
    expect(m.$('.rm-chat__input')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(m.$('.mn-bar')!.getBoundingClientRect().top);
    expect(m.$('.rm-chat__log')!.clientHeight).toBeGreaterThanOrEqual(parseFloat(getComputedStyle(m.$('.rm-chat__log p')!).lineHeight));
  });
});

describe('방이 끝나거나 품질을 권할 때', () => {
  it('방이 끝나면 까닭 화면으로 간다. 다시 들어온 방에는 지난 방의 것이 없다', async () => {
    await enter(theirs());
    await press('t');
    await press('hi');
    b.socket.shut(CLOSE.replaced);
    expect(m.screen()).toBe('friends');
    b.later();
    await press('{Enter}');
    await b.stand(theirs());
    expect(m.screen()).toBe('room');
    expect([field().value, m.focused()]).toEqual(['', go()]);
  });

  it('느린 PC면 방에 처음 섰을 때 한 번 묻고, 답하지 않고 돌아와도 이 방에서는 다시 묻지 않는다', async () => {
    m.advice = { current: 'high', advice: 'low' };
    await enterSlow(theirs());
    await expect.poll(() => m.screen()).toBe('quality');
    expect(m.texts('.mn-quality .k-btn')).toEqual(['낮음으로 바꾸기', '그대로 두기']);
    expect(m.prompts()).toBe('←→이동Enter선택Esc대기실로'); // 「뒤로」면 방에서 나가는 키로 보인다
    await press('{Escape}');
    expect(m.screen()).toBe('room');
    say(theirs({ ready: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(m.screen()).toBe('room');
    expect(b.why()).toBe('on');
  });

  it('「그대로 두기」는 답한 것으로 적고 대기실로 돌아온다. 「낮음으로 바꾸기」는 게임에 맡긴다. 출발하지 않는다', async () => {
    m.advice = { current: 'high', advice: 'low' };
    await enterSlow(theirs());
    await expect.poll(() => m.screen()).toBe('quality');
    b.later();
    await press('{Enter}');
    expect([m.calls.applyQuality, m.calls.applyKind]).toEqual([['low'], ['room']]);
    await press('{ArrowRight}{Enter}');
    expect(m.screen()).toBe('room');
    expect(m.save.data.settings.qualityCheck).toBe('answered');
    expect([m.calls.start, m.calls.startChallenge]).toEqual([0, 0]);
  });

  it('저절로 뜬 안내라 앞 화면에서 누르던 Enter와 클릭은 듣지 않는다', async () => {
    m.advice = { current: 'high', advice: 'low' };
    await enterSlow(theirs());
    await expect.poll(() => m.screen()).toBe('quality');
    await press('{Enter}');
    m.$$('.mn-quality .k-btn').forEach((el) => el.click());
    expect([m.calls.applyQuality, m.screen(), m.save.data.settings.qualityCheck]).toEqual([[], 'quality', 'pending']);
    b.later();
    await press('{Enter}');
    expect(m.calls.applyQuality).toEqual(['low']);
  });

  it('느린지가 늦게 드러나도 묻는다: 준비했거나 채팅을 치는 동안은 기다린다', async () => {
    await enter(theirs({ ready: true }));
    m.advice = { current: 'high', advice: 'low' };
    await pause(1300);
    expect(m.screen()).toBe('room');
    await press('t');
    say(theirs());
    await pause(1300);
    expect([m.screen(), document.activeElement === field()]).toEqual(['room', true]);
    await press('{Escape}');
    await expect.poll(() => m.screen(), { timeout: 2000 }).toBe('quality');
  });

  it('대기실을 떠나면 느린지 보던 타이머도 멈춘다', async () => {
    const set = vi.spyOn(window, 'setInterval'), clear = vi.spyOn(window, 'clearInterval');
    await enter(theirs());
    m.menu.go('garage');
    const ids = set.mock.results.map((r) => r.value as unknown);
    expect(ids).not.toEqual([]);
    expect(clear.mock.calls.map(([id]) => id as unknown)).toEqual(expect.arrayContaining(ids));
  });

  it('차고에 있는 동안 드러났으면 대기실로 돌아왔을 때 묻는다', async () => {
    await enter(theirs());
    await userEvent.click(btn('차 바꾸기'));
    m.advice = { current: 'high', advice: 'low' };
    await pause(1300);
    expect(m.screen()).toBe('garage');
    await press('{Escape}');
    await expect.poll(() => m.screen(), { timeout: 500 }).toBe('quality');
  });

  it('다른 방에 들어가면 다시 묻는다(답하지 않았을 때)', async () => {
    m.advice = { current: 'high', advice: 'low' };
    await enterSlow(theirs());
    await expect.poll(() => m.screen()).toBe('quality');
    await press('{Escape}');
    b.room.leave();
    await enterSlow(theirs());
    await expect.poll(() => m.screen()).toBe('quality');
  });

  const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  /** 대기실이 곧바로 품질 안내로 넘어가는 길. */
  async function enterSlow(room: RoomView): Promise<void> {
    b.room.enter(CODE);
    m.menu.show('room');
    await b.stand(room);
  }
});
