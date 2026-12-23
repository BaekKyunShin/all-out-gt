import '../kit/kit.css';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finishRace, inAt } from './finishTestKit';
import { Hud } from './Hud';
import { resultBoard } from './roomResultsModel';
import type { RoomAiFinisher, RoomFinisher, RoomFinishState } from './types';

let host: HTMLDivElement;
let hud: Hud;

const board = (): HTMLElement => host.querySelector<HTMLElement>('.hud-results.is-room')!;
const q = (sel: string): HTMLElement => board().querySelector<HTMLElement>(sel)!;
const shown = (el: Element): boolean => el.getClientRects().length > 0;
const text = (el: Element | null): string => el?.textContent ?? '';
const nextFrame = (): Promise<unknown> => new Promise(requestAnimationFrame);
/** 화면에 보이는 차례(위에서부터)의 줄. */
const rows = (): HTMLElement[] => [...board().querySelectorAll<HTMLElement>('.hud-results__row')].sort((a, b) => a.offsetTop - b.offsetTop);
const cells = (): string[] => rows().map((r) => ['pos', 'driver', 'time'].map((k) => text(r.querySelector(`.hud-results__${k}`))).join('|'));
const rowOf = (name: string): HTMLElement => rows().find((r) => text(r.querySelector('.hud-results__driver')) === name)!;
/** 스크립트가 건 움직임(CSS의 등장 움직임은 뺀다). */
const moves = (el: Element, prop: string): Animation[] =>
  el.getAnimations().filter((a) => !(a instanceof CSSAnimation) && (a.effect as KeyframeEffect).getKeyframes().some((k) => prop in k));
const show = (over: readonly Partial<RoomFinisher>[], s: Partial<RoomFinishState> = {}): void => hud.setRoomResults(resultBoard(finishRace(over, { deadlineMs: 180_000, ...s })));

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  document.body.appendChild(host);
  hud = new Hud(host);
  hud.setCinema(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  hud.dispose();
  host.remove();
});

describe('결과표', () => {
  it('방에서 처음 뜰 때 만든다(혼자 하는 레이스에는 결과표가 하나뿐이다). 주행 화면을 걷은 동안에도 보인다', () => {
    hud.setRoomResults(undefined);
    hud.hideResults();
    expect(host.querySelectorAll('.hud-results')).toHaveLength(1);
    show([inAt(151_204), {}, {}, inAt(151_124)]);
    expect(shown(board())).toBe(true);
    board().getAnimations().forEach((a) => a.finish());
    expect(getComputedStyle(board()).opacity).toBe('1');
    expect(cells()).toEqual(['1|달리는거북이|2:31.124', '2|나|+0.080', '|새벽질주|1,000m 남음', '|민수_02|1,000m 남음']);
    expect(text(q('.hud-results__place'))).toBe('2위/4');
    expect(text(q('.hud-results__titles'))).toBe('달리는거북이 우승4명 중 2명 완주');
    expect(rowOf('나').classList.contains('is-player')).toBe(true);
    // 혼자 하는 레이스의 결과표는 따로다
    expect(shown(host.querySelector('.hud-results:not(.is-room)')!)).toBe(false);
  });

  it('줄을 다시 그리지 않고 바뀐 칸만 고친다', async () => {
    show([inAt(151_204), { leftM: 200 }, {}, inAt(151_124)]);
    const before = rows();
    let changed: MutationRecord[] = [];
    const seen = new MutationObserver((list) => (changed = [...changed, ...list]));
    seen.observe(board(), { subtree: true, childList: true, characterData: true, attributes: true });
    show([inAt(151_204), { leftM: 199 }, {}, inAt(151_124)]);
    await nextFrame();
    expect(changed).toHaveLength(0);
    show([inAt(151_204), { leftM: 190 }, {}, inAt(151_124)]);
    await nextFrame();
    expect(changed.map((m) => m.type)).toEqual(['characterData']);
    expect(rows()).toEqual(before);
    seen.disconnect();
  });

  it('들어온 줄은 기록으로 바뀌며 잠깐 밝아진다', () => {
    show([inAt(151_204), {}, {}, inAt(151_124)]);
    expect(rowOf('새벽질주').classList.contains('is-running')).toBe(true);
    show([inAt(151_204), inAt(153_918), {}, inAt(151_124)]);
    const row = rowOf('새벽질주');
    expect(cells()[2]).toBe('3|새벽질주|+2.794');
    expect(row.classList.contains('is-running')).toBe(false);
    expect(row.querySelector('.hud-results__time')!.classList.contains('is-word')).toBe(false);
    expect(moves(row, 'backgroundColor')).toHaveLength(1);
    expect(moves(rowOf('나'), 'backgroundColor')).toHaveLength(0);
  });

  it('가장 빠른 랩만 보라색이고, 더 빠른 랩이 나오면 옮겨 간다', () => {
    const probe = host.appendChild(document.createElement('i'));
    const bests = ['--best', '--best-ink'].map((token) => ((probe.style.color = `var(${token})`), getComputedStyle(probe).color));
    const purple = (): string[] => rows().filter((r) => bests.includes(getComputedStyle(r.querySelector('.hud-results__best')!).color)).map((r) => text(r.querySelector('.hud-results__driver')));
    show([{ ...inAt(151_204), bestLapMs: 74_900 }, { ...inAt(151_124), bestLapMs: 74_800 }, { bestLapMs: 75_000 }]);
    expect(purple()).toEqual(['새벽질주']);
    show([{ ...inAt(151_204), bestLapMs: 74_900 }, { ...inAt(151_124), bestLapMs: 74_800 }, { bestLapMs: 74_700 }]);
    expect(purple()).toEqual(['민수_02']);
    show([{ ...inAt(151_204), bestLapMs: 74_600 }, { ...inAt(151_124), bestLapMs: 74_800 }, { bestLapMs: 74_700 }]);
    expect(purple()).toEqual(['나']);
  });

  it('완주 못 한 줄은 밝아지지 않는다', () => {
    show([inAt(151_204), {}]);
    show([inAt(151_204), { state: 'out' }]);
    const row = rowOf('새벽질주');
    expect([row.classList.contains('is-running'), row.classList.contains('is-out')]).toEqual([false, true]);
    expect(moves(row, 'backgroundColor')).toHaveLength(0);
  });

  it('늦게 닿은 기록이 끼어들면 있던 자리에서 미끄러진다', () => {
    const lost: Partial<RoomFinisher> = { state: 'lost', heardMs: 90_000 };
    show([inAt(151_204), lost, {}, inAt(151_124)]);
    const [first, mine, late] = [rowOf('달리는거북이'), rowOf('나'), rowOf('새벽질주')];
    const top = (el: Element): number => el.getBoundingClientRect().top;
    const was = [top(mine), top(late)];
    show([inAt(151_204), inAt(151_166), {}, inAt(151_124)]);
    expect(cells()).toEqual(['1|달리는거북이|2:31.124', '2|새벽질주|+0.042', '3|나|+0.080', '|민수_02|1,000m 남음']);
    expect(rows().slice(0, 3)).toEqual([first, late, mine]);
    // 움직임의 첫 순간에는 아직 옛 자리에 있다
    for (const el of [mine, late]) moves(el, 'transform').forEach((a) => (a.currentTime = 0));
    expect(top(mine)).toBeCloseTo(was[0]!, 0);
    expect(top(late)).toBeCloseTo(was[1]!, 0);
    expect(moves(first, 'transform')).toHaveLength(0);
  });

  it('미끄러지는 중에 다시 바뀌면 보이던 자리에서 이어 간다', () => {
    show([inAt(151_204), {}, {}, inAt(151_124)]);
    show([inAt(151_204), inAt(151_166), {}, inAt(151_124)]);
    const late = rowOf('새벽질주');
    moves(late, 'transform')[0]!.currentTime = 100;
    const was = late.getBoundingClientRect().top;
    show([inAt(151_204), inAt(151_100), {}, inAt(151_124)]);
    const now = moves(late, 'transform');
    expect(now).toHaveLength(1);
    now[0]!.currentTime = 0;
    expect(late.getBoundingClientRect().top).toBeCloseTo(was, 0);
  });

  it('줄이 바뀌어도 등장 움직임이 다시 시작하지 않는다', () => {
    show([inAt(151_204), {}, {}, inAt(151_124)]);
    const late = rowOf('새벽질주');
    const enter = late.getAnimations().find((a) => a instanceof CSSAnimation)!;
    enter.finish();
    show([inAt(151_204), inAt(151_166), {}, inAt(151_124)]);
    expect(late.getAnimations().filter((a) => a instanceof CSSAnimation && a.playState === 'running')).toHaveLength(0);
  });

  it('움직임 줄이기면 미끄러지지도 밝아지지도 않는다', () => {
    show([inAt(151_204), {}, {}, inAt(151_124)]);
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    show([inAt(151_204), inAt(151_166), {}, inAt(151_124)]);
    expect(cells()[1]).toBe('2|새벽질주|+0.042');
    expect(rows().flatMap((r) => [...moves(r, 'transform'), ...moves(r, 'backgroundColor')])).toHaveLength(0);
  });

  it('순위가 정해지기 전에는 큰 순위가 없다. 정해져도 표는 움직이지 않는다', () => {
    show([inAt(151_204), { state: 'lost', heardMs: 90_000 }, {}, inAt(151_124)]);
    expect(shown(q('.hud-results__place'))).toBe(false);
    const { offsetTop } = q('.hud-results__table'), { offsetHeight } = board();
    show([inAt(151_204), inAt(151_166), {}, inAt(151_124)]);
    expect(text(q('.hud-results__place'))).toBe('3위/4');
    expect(board().classList.contains('is-gold')).toBe(false);
    expect([q('.hud-results__table').offsetTop, board().offsetHeight]).toEqual([offsetTop, offsetHeight]);
    show([inAt(151_000), inAt(151_166), {}, inAt(151_124)]);
    expect(board().classList.contains('is-gold')).toBe(true);
  });

  it('발: 종료 시계 → 대기실까지 몇 초와 Enter. 높이는 같다', () => {
    const foot = (): HTMLElement => q('.hud-results__foot');
    const says = (): string => [...foot().children].filter(shown).map(text).join(' / ');
    show([inAt(151_204), {}], { nowMs: 153_000 });
    expect(says()).toBe('종료까지 0:27');
    const { offsetHeight } = foot();
    show([inAt(151_204), {}], { nowMs: 172_000 });
    expect(foot().querySelector('.is-late')).not.toBeNull();
    show([inAt(151_204), {}], { nowMs: 180_100, backMs: 7_900 });
    expect(says()).toBe('8초 뒤 대기실로 돌아갑니다. / Enter지금 돌아가기');
    expect(foot().offsetHeight).toBe(offsetHeight);
    show([inAt(151_204), {}], { deadlineMs: null });
    expect(says()).toBe('');
    expect(foot().offsetHeight).toBe(offsetHeight);
    // 끊겼으면 판이 닫히기 전에도 나갈 수 있다. 안내는 늘 같은 자리(오른쪽 끝)다
    const right = (): number => q('.hud-results__go').getBoundingClientRect().right;
    show([inAt(151_204), {}], { nowMs: 153_000, offline: true });
    expect(says()).toBe('종료까지 0:27 / Enter지금 돌아가기');
    const at = right();
    show([inAt(151_204), {}], { deadlineMs: null, offline: true });
    expect(says()).toBe('Enter지금 돌아가기');
    expect(right()).toBeCloseTo(at, 0);
    expect(foot().offsetHeight).toBe(offsetHeight);
  });

  it('AI는 이름 앞에 칩을 달고 흐리다. 어두운 팀 색의 띠는 밝힌다', () => {
    const ai: RoomAiFinisher[] = [{ id: 1, name: '김 실바', car: '720S', color: '#0b3d91', ms: 151_180, leftM: 0 }];
    show([inAt(151_204), inAt(151_124)], { ai });
    expect(cells()).toEqual(['1|새벽질주|2:31.124', '|AI김 실바|+0.056', '2|나|+0.080']);
    const [human, bot, mine] = rows();
    expect(bot!.classList.contains('is-ai')).toBe(true);
    expect(text(bot!.querySelector('.rm-ai'))).toBe('AI');
    expect(human!.querySelector('.rm-ai')).toBeNull();
    const band = (r: HTMLElement): string => r.querySelector<HTMLElement>('.hud-results__team')!.style.background;
    expect(band(human!)).toBe('rgb(35, 102, 196)');
    expect(band(bot!)).not.toBe('rgb(11, 61, 145)');
    expect(band(mine!)).toBe('');
  });

  it('아직 달리는 AI의 남은 거리도 AI 줄답게 흐리다. 사람의 것은 밝다', () => {
    show([inAt(151_204), {}], { ai: [{ id: 1, name: '김 실바', car: '720S', color: '#0b3d91', ms: null, leftM: 280 }] });
    expect(cells().slice(1)).toEqual(['|AI김 실바|280m 남음', '|새벽질주|1,000m 남음']);
    const [, bot, human] = rows(), color = (r: HTMLElement, k: string): string => getComputedStyle(r.querySelector(`.hud-results__${k}`)!).color;
    expect(color(bot!, 'time')).toBe(color(bot!, 'driver'));
    expect(color(human!, 'time')).not.toBe(color(bot!, 'time'));
  });

  it('닉네임은 글자로만 넣는다', () => {
    show([inAt(151_204), { name: '<b>x</b>', ...inAt(151_124) }]);
    expect(board().querySelector('b:not(.hud-num)')).toBeNull();
    expect(text(q('.hud-results__title'))).toBe('<b>x</b> 우승');
  });

  it('걷으면 비우고, 다음 판은 새 줄로 시작한다', () => {
    show([inAt(151_204), {}, {}, inAt(151_124)]);
    const old = rows();
    hud.hideResults();
    expect(shown(board())).toBe(false);
    show([inAt(140_000), inAt(141_000)]);
    expect(cells()).toEqual(['1|나|2:20.000', '2|새벽질주|+1.000']);
    expect(old).not.toContain(rows()[0]);
    hud.setRoomResults(undefined);
    expect(shown(board())).toBe(false);
  });
});
