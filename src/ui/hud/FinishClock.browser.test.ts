import '../kit/kit.css';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CinemaOverlay } from './Cinema';
import { Hud } from './Hud';
import { finishRace, inAt } from './finishTestKit';
import { finishCard } from './roomFinishModel';
import type { HudState, RoomFinishState, RoomHudState } from './types';

let host: HTMLDivElement;
const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const shown = (sel: string): boolean => q(sel).getClientRects().length > 0;
const nextFrame = (): Promise<unknown> => new Promise(requestAnimationFrame);
const pieces = (): number => host.querySelectorAll('.cine-confetti__piece').length;

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  document.body.appendChild(host);
});

afterEach(() => {
  host.remove();
});

describe('종료 시계', () => {
  let hud: Hud;
  beforeEach(() => (hud = new Hud(host)));
  afterEach(() => hud.dispose());

  /** 달리는거북이가 120초에 들어와 150초에 끝난다. */
  const at = (nowMs: number, over: Partial<RoomFinishState> = {}): RoomFinishState => finishRace([{}, {}, {}, inAt(120_000)], { nowMs, deadlineMs: 150_000, ...over });

  it('마감이 정해지면 뜨고, 없으면 걷는다', () => {
    expect(shown('.hud-clock')).toBe(false);
    hud.setFinishClock(at(120_000, { deadlineMs: null }));
    expect(shown('.hud-clock')).toBe(false);
    hud.setFinishClock(at(120_000));
    expect(shown('.hud-clock')).toBe(true);
    expect(q('.hud-clock').textContent).toBe('종료까지0:30');
    hud.setFinishClock(undefined);
    expect(shown('.hud-clock')).toBe(false);
    expect(shown('.hud-clock-who')).toBe(false);
  });

  it('10초부터 노랗고, 마감이 지나면 0:00에 선다', () => {
    const late = (): boolean => q('.hud-clock').classList.contains('is-late');
    hud.setFinishClock(at(139_999));
    expect([q('.hud-clock__n').textContent, late()]).toEqual(['0:11', false]);
    hud.setFinishClock(at(140_000));
    expect([q('.hud-clock__n').textContent, late()]).toEqual(['0:10', true]);
    hud.setFinishClock(at(151_000));
    expect(q('.hud-clock__n').textContent).toBe('0:00');
  });

  it('누가 들어왔는지는 처음 4초만. 다음 판에서는 다시 알린다', () => {
    hud.setFinishClock(at(120_100));
    expect(q('.hud-clock-who').textContent).toBe('달리는거북이 완주');
    expect(q('.hud-clock-who i').style.background).toBe('rgb(35, 102, 196)');
    hud.setFinishClock(at(124_099));
    expect(shown('.hud-clock-who')).toBe(true);
    hud.setFinishClock(at(124_100));
    expect(shown('.hud-clock-who')).toBe(false);
    hud.setFinishClock(undefined);
    hud.setFinishClock(at(130_000));
    expect(shown('.hud-clock-who')).toBe(true);
  });

  it('같은 초 동안에는 DOM을 건드리지 않는다', async () => {
    hud.setFinishClock(at(125_100));
    let n = 0;
    const seen = new MutationObserver((list) => (n += list.length));
    seen.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
    for (let ms = 125_110; ms < 126_000; ms += 16) hud.setFinishClock(at(ms));
    await nextFrame();
    expect(n).toBe(0);
    seen.disconnect();
  });
});

describe('시계 아래 알림', () => {
  let hud: Hud;
  beforeEach(() => (hud = new Hud(host)));
  afterEach(() => hud.dispose());

  const state: HudState = {
    speedKmh: 180, gear: 4, rpm: 6000, idleRpm: 900, redlineRpm: 8000, electric: false, limiter: false, nitro: 0.5, nitroActive: false,
    gLong: 0, gLat: 0, drifting: false, driftAngleDeg: 0, lap: 1, totalLaps: 2, lapTimeMs: 0,
  };
  const room = (over: Partial<RoomHudState>): RoomHudState => ({ racers: [], me: 0, order: [], car: undefined, grid: false, offline: false, ...over });

  it('내 인터넷이 끊기면 계속 달리라고 한다. 출발 전과 방이 아닌 레이스에는 없다', () => {
    const draw = (r?: RoomHudState): boolean => {
      hud.update(state, [], 1 / 60, r);
      return shown('.hud-note.is-offline');
    };
    expect(draw(room({}))).toBe(false);
    expect(draw(room({ offline: true }))).toBe(true);
    expect(q('.hud-note.is-offline').textContent).toBe('계속 달리세요다시 연결하는 중입니다.');
    expect(draw(room({ offline: true, grid: true }))).toBe(false);
    expect(draw(room({ offline: true }))).toBe(true);
    expect(draw()).toBe(false);
  });

  it('포기를 되묻는 줄은 남은 시간만큼 줄이 짧아진다', () => {
    hud.setQuitNote(1);
    expect(q('.hud-note.is-quit').textContent).toBe('Esc한 번 더 누르면 포기하고 대기실로 갑니다.');
    hud.setQuitNote(0.25);
    expect(q('.hud-note__left').style.transform).toBe('scaleX(0.25)');
    hud.setQuitNote(undefined);
    expect(shown('.hud-note.is-quit')).toBe(false);
  });
});

describe('결승 순간', () => {
  let c: CinemaOverlay;
  beforeEach(() => (c = new CinemaOverlay(host)));

  const on = (): boolean => q('.cine-cap').classList.contains('is-on');
  /** 달리는거북이가 먼저, 나는 0.08초 뒤. 민수_02는 끊겼다가 돌아오기도 한다. */
  const waiting = finishRace([inAt(151_204), {}, { state: 'lost', heardMs: 90_000 }, inAt(151_124)], { nowMs: 151_210 });
  const sure = finishRace([inAt(151_204), {}, {}, inAt(151_124)], { nowMs: 151_210 });

  it('순위가 정해지기 전에는 낱말 · 기록 · 까닭만. 색종이도 없다', async () => {
    c.showRoomFinish(finishCard(waiting)!);
    await nextFrame();
    expect(on()).toBe(true);
    expect(q('.cine-cap').textContent).toBe('FINISH2:31.204민수_02의 기록을 기다리는 중');
    expect(pieces()).toBe(0);
  });

  it('정해지면 그 자리에서 순위로 바뀐다. 문장이 새로 생겨도 기록은 움직이지 않는다', async () => {
    c.showRoomFinish({ ...finishCard(waiting)!, line: undefined });
    await nextFrame();
    const time = q('.cine-cap__time b'), top = time.getBoundingClientRect().top;
    c.showRoomFinish(finishCard(sure)!);
    expect(on()).toBe(true);
    expect(q('.cine-cap').textContent).toBe('FINISH2위/42ND PLACE2:31.204최고 랩 1:15.000달리는거북이보다 0.08초 늦었습니다.');
    expect(q('.cine-cap').classList.contains('is-silver')).toBe(true);
    expect(q('.cine-cap__time b').getBoundingClientRect().top).toBeCloseTo(top, 1);
    expect(pieces()).toBeGreaterThan(0);
  });

  it('방에서만 글자가 0.2초 늦게 떠오른다: 주행 화면이 옅어지는 동안 겹치지 않는다', async () => {
    const delays = async (): Promise<number[]> => {
      await nextFrame();
      await nextFrame();
      return [...q('.cine-cap').children].map((el) => Math.min(...el.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => Number(a.effect!.getTiming().delay))));
    };
    c.showRoomFinish(finishCard(sure)!);
    expect(await delays()).toEqual([200, 260, 320]);
    c.clear();
    c.showFinish(1, 8, '4:32.118');
    expect((await delays())[0]).toBe(0);
  });

  it('떠오르기 전에 순위가 정해져도 먼저 비치지 않는다', async () => {
    c.showRoomFinish(finishCard(waiting)!);
    await nextFrame();
    await nextFrame();
    c.showRoomFinish(finishCard(sure)!);
    let seen = 1;
    for (let el: Element | null = q('.cine-cap__place'); el && el !== host; el = el.parentElement) {
      for (const a of el.getAnimations()) if (!(a instanceof CSSTransition)) a.currentTime = 140;
      seen *= Number(getComputedStyle(el).opacity);
    }
    expect(seen).toBeLessThan(0.05);
  });

  it('매 프레임 불러도 같은 카드면 그대로고, 색종이는 한 번만 뿌린다', async () => {
    c.showRoomFinish(finishCard(sure)!);
    await nextFrame();
    const n = pieces(), place = q('.cine-cap__place');
    c.showRoomFinish(finishCard(sure)!);
    // 뒤에 한 사람이 더 들어와 문장만 바뀐다
    c.showRoomFinish({ ...finishCard(sure)!, line: '새벽질주보다 0.21초 빨랐습니다.' });
    expect(pieces()).toBe(n);
    expect(q('.cine-cap__place')).toBe(place);
    expect(q('.cine-cap__line').textContent).toBe('새벽질주보다 0.21초 빨랐습니다.');
    // 방이 내 기록을 고쳐 줬다
    c.showRoomFinish({ ...finishCard(sure)!, ms: 151_300 });
    expect(q('.cine-cap__time b').textContent).toBe('2:31.300');
    expect(pieces()).toBe(n);
  });

  it('들어오지 못하면 TIME UP과 한 문장. 기록 자리는 비지 않고 사라진다', async () => {
    c.showRoomFinish(finishCard(finishRace([{ state: 'out' }, inAt(120_000)]))!);
    await nextFrame();
    expect(q('.cine-cap').textContent).toBe('TIME UP완주하지 못했습니다.');
    expect(shown('.cine-cap__time')).toBe(false);
  });

  it('닉네임은 글자로만 넣는다', () => {
    c.showRoomFinish({ word: 'FINISH', total: 2, ms: 1000, line: '<b>x</b>의 기록을 기다리는 중' });
    expect(q('.cine-cap__line').children).toHaveLength(0);
  });

  it('색종이는 자막과 결과표 뒤로 떨어져, 결과표가 떠도 끊기지 않는다. 검은 화면은 글자까지 덮는다', () => {
    c.clear();
    host.replaceChildren();
    const hud = new Hud(host);
    c = new CinemaOverlay(host);
    c.showRoomFinish(finishCard(sure)!);
    const n = pieces();
    expect(n).toBeGreaterThan(0);
    // 같은 자리의 층은 뒤에 붙은 것이 위다
    expect([...host.children].map((el) => el.classList[0])).toEqual(['cine-confetti', 'hud', 'cine']);
    expect(getComputedStyle(q('.cine-confetti')).zIndex).toBe('auto');
    expect(getComputedStyle(q('.cine-confetti')).pointerEvents).toBe('none');
    expect(Number(getComputedStyle(q('.cine__fade')).zIndex)).toBeGreaterThan(Number(getComputedStyle(q('.cine-cap')).zIndex));
    c.hideFinish();
    expect(pieces()).toBe(n);
    expect(getComputedStyle(q('.cine-confetti')).opacity).toBe('1');
    c.clear();
    expect(pieces()).toBe(0);
    hud.dispose();
  });

  it('다음 판은 처음부터 다시 그리고, 혼자 하는 레이스의 자막에는 아무것도 남지 않는다', async () => {
    c.showRoomFinish(finishCard(sure)!);
    c.clear();
    await nextFrame();
    expect(on()).toBe(false);
    c.showRoomFinish(finishCard(sure)!);
    await nextFrame();
    expect(on()).toBe(true);
    expect(pieces()).toBeGreaterThan(0);
    c.showFinish(1, 8, '4:32.118');
    expect(q('.cine-cap').className).not.toContain('is-room');
    expect(q('.cine-cap').textContent).toBe('FINISH1위/8WINNER4:32.118');
  });
});
