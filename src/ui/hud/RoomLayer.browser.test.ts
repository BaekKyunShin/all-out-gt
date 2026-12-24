import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud, type RoomHudState, type RoomRacer } from './Hud';
import type { HudState, MinimapMarker } from './types';

const DT = 1 / 60;
const COLORS = ['#f4f5f1', '#e07b39', '#2fa8a0', '#c8b62a', '#d0508c', '#5b8def', '#7ac74f', '#b58cff'];

const state = (over: Partial<HudState> = {}): HudState => ({
  speedKmh: 180, gear: 4, rpm: 6000, idleRpm: 900, redlineRpm: 8000, electric: false, limiter: false, nitro: 0.5, nitroActive: false,
  gLong: 0, gLat: 0, drifting: false, driftAngleDeg: 0, lap: 1, totalLaps: 2, lapTimeMs: 0, ...over,
});

let host: HTMLDivElement;
let hud: Hud;
let room: RoomHudState & { racers: RoomRacer[]; order: number[] };
let markers: MinimapMarker[];

const q = <T extends Element = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const all = <T extends Element = HTMLElement>(sel: string): T[] => [...host.querySelectorAll<T>(sel)];
const text = (el: Element | null | undefined): string => el?.textContent ?? '';
/** 순위표의 줄들: 순위 · 이름 · 격차 칸. */
const tower = (): string[] => all('.hud-stand__row').map((r) => ['pos', 'name', 'gap'].map((k) => text(r.querySelector(`.hud-stand__${k}`))).join(' ').trim());
const myRow = (): HTMLElement => q('.hud-stand__row.is-player');
const flashes = (el: HTMLElement): Animation[] => el.getAnimations().filter((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'backgroundColor' in k || 'opacity' in k));
const tagsOn = (): string[] => all('.hud-tag.is-on').map((t) => text(t.querySelector('.hud-tag__name')));
const tagOf = (name: string): HTMLElement => all('.hud-tag').find((t) => text(t.querySelector('.hud-tag__name')) === name)!;
const nextFrame = (): Promise<unknown> => new Promise(requestAnimationFrame);

/** 한 프레임. 순위는 order대로 매긴다. */
function draw(dt = DT): void {
  room.order.forEach((i, k) => (room.racers[i]!.rank = k + 1));
  hud.update(state({ position: room.racers[room.me]!.rank, totalCars: room.racers.length }), markers, dt, room);
}

/** 이름표의 크기를 재고 붙일 때까지. */
async function settle(): Promise<void> {
  draw();
  await nextFrame();
  await nextFrame();
  draw();
}

/** 출발 자리 차례로 나 · 새벽질주 · 민수_02 … . 화면에는 서로 떨어져 선다. */
function racers(names: readonly string[]): RoomRacer[] {
  return names.map((name, i) => ({
    id: 100 + i, name, color: COLORS[i]!, rank: i + 1, gapMs: i === 0 ? undefined : 1000 * i, state: undefined,
    x: 10 * i, z: 0, yaw: 0, tagX: 200 + 250 * i, tagY: 300, distance: 10 * i + 5, forward: 10 * i,
  }));
}

beforeEach(() => {
  host = document.createElement('div');
  host.style.cssText = 'position:relative;width:1280px;height:720px';
  document.body.appendChild(host);
  hud = new Hud(host);
  hud.setTrack({ xs: [0, 100, 100, 0], zs: [0, 0, 100, 100] }, 0);
  markers = [{ x: 0, z: 0, yaw: 0, kind: 'player' }, { x: 5, z: 5, yaw: 0, kind: 'rival' }];
  room = { racers: racers(['나', '새벽질주', '민수_02', '달리는거북이']), me: 0, order: [1, 0, 2, 3], car: undefined, grid: false, offline: false };
});

afterEach(() => {
  hud.dispose();
  host.remove();
});

describe('순위표', () => {
  it('사람만 닉네임으로, 나와의 시간 차를 부호 없이 쓴다', () => {
    draw();
    expect(tower()).toEqual(['1 새벽질주 1.0', '2 나', '3 민수_02 2.0', '4 달리는거북이 3.0']);
    expect(text(myRow())).toBe('2나');
    expect(q('.hud-stand__team').style.background).toBe('rgb(224, 123, 57)');
    expect(myRow().querySelector<HTMLElement>('.hud-stand__team')!.hidden).toBe(true);
  });

  it('시간 차는 0.25초마다 고친다. 순위가 바뀌면 기다리지 않는다', () => {
    draw();
    room.racers[1]!.gapMs = 1400;
    for (let i = 0; i < 10; i++) draw();
    expect(tower()[0]).toBe('1 새벽질주 1.0');
    for (let i = 0; i < 6; i++) draw();
    expect(tower()[0]).toBe('1 새벽질주 1.4');
    room.order = [0, 1, 2, 3];
    draw();
    expect(tower().slice(0, 2)).toEqual(['1 나', '2 새벽질주 1.4']);
  });

  it('완주 · 끊김 · 나감은 차이 대신 말로, 끊기고 나간 줄은 흐리게', () => {
    Object.assign(room.racers[1]!, { state: 'done' });
    Object.assign(room.racers[2]!, { state: 'lost' });
    Object.assign(room.racers[3]!, { state: 'left' });
    draw();
    expect(tower()).toEqual(['1 새벽질주 완주', '2 나', '3 민수_02 끊김', '4 달리는거북이 나감']);
    expect(all('.hud-stand__row').map((r) => r.classList.contains('is-away'))).toEqual([false, false, true, true]);
  });
});

describe('내 판이 끝나면', () => {
  const clock = (): string => text(q('.hud-lap__time'));
  /** 랩 시계가 그 값인 한 프레임. 결승선을 지나면 시계는 0으로 돌아가고 방금 랩은 lastLapMs로 간다. */
  const tick = (lapTimeMs: number, lastLapMs?: number): void => hud.update(state({ lapTimeMs, ...(lastLapMs === undefined ? {} : { lastLapMs }) }), markers, DT, room);
  const mine = (st: RoomRacer['state']): void => void (room.racers[0]!.state = st);

  it('결승하면 큰 시계가 마지막 랩에 멈춘다', () => {
    tick(74_640, 76_000);
    expect(clock()).toBe('1:14.640');
    mine('done');
    tick(2, 74_655);
    expect(clock()).toBe('1:14.655');
    tick(500, 74_655);
    expect(clock()).toBe('1:14.655');
  });

  it('완주하지 못하면 그 자리에 멈춘다', () => {
    tick(25_772, 76_000);
    mine('left');
    tick(25_780, 76_000);
    tick(26_772, 76_000);
    expect(clock()).toBe('0:25.780');
  });

  it('들어왔는데 방이 받지 않아도 마지막 랩에서 움직이지 않는다', () => {
    mine('done');
    tick(2, 74_655);
    mine('left');
    tick(2, 74_655);
    expect(clock()).toBe('1:14.655');
  });

  it('끊긴 줄로 알려져도 달리는 동안은 계속 간다. 다음 판은 다시 센다', () => {
    mine('lost');
    tick(1000);
    tick(2000);
    expect(clock()).toBe('0:02.000');
    mine('left');
    tick(2500);
    tick(3000);
    room = { ...room, racers: racers(['나', '새벽질주']), order: [0, 1] };
    tick(100);
    expect(clock()).toBe('0:00.100');
    mine('left');
    tick(700);
    tick(900);
    expect(clock()).toBe('0:00.700');
  });

  it('완주하지 못한 내 줄은 순위만 비고, 닉네임은 흰 판 위에 먹색으로 보인다', () => {
    draw();
    const ink = getComputedStyle(myRow()).color;
    mine('left');
    room.order = [1, 2, 3, 0];
    draw();
    expect(tower()[3]).toBe('나');
    expect(getComputedStyle(myRow().querySelector('.hud-stand__name')!).color).toBe(ink);
    expect(ink).not.toBe(getComputedStyle(all('.hud-stand__row')[0]!).color);
  });
});

describe('순위 배지', () => {
  const seen = (sel: string): boolean => q(sel).getClientRects().length > 0;

  it('내가 완주하지 못하면 감춘다. 떠 있던 추월 알림도 함께 걷힌다', () => {
    draw();
    hud.overtake('민수_02', false);
    expect([seen('.hud-pos'), seen('.hud-ot')]).toEqual([true, true]);
    room.racers[0]!.state = 'left';
    draw();
    expect([seen('.hud-pos'), seen('.hud-ot')]).toEqual([false, false]);
  });

  it('완주했거나 끊긴 줄로 알려진 동안에는 그대로다. 다음 판에는 다시 보인다', () => {
    for (const st of ['done', 'lost'] as const) {
      room.racers[0]!.state = st;
      draw();
      expect(text(q('.hud-pos__value'))).toBe('2');
      expect(seen('.hud-pos')).toBe(true);
    }
    room.racers[0]!.state = 'left';
    draw();
    room = { ...room, racers: racers(['나', '새벽질주']), order: [0, 1] };
    draw();
    expect(seen('.hud-pos')).toBe(true);
    expect(q('.hud-pos__value').getAnimations()).toHaveLength(0);
  });

  it('친구가 나가도 내 배지는 남는다', () => {
    room.racers[1]!.state = 'left';
    draw();
    expect(seen('.hud-pos')).toBe(true);
  });
});

describe('내 순위가 바뀌면', () => {
  it('앞지르면 배지와 내 줄이 번쩍인다', () => {
    draw();
    room.order = [0, 1, 2, 3];
    draw();
    expect(q('.hud-pos').dataset.trend).toBe('up');
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(1);
    expect(flashes(myRow())).toHaveLength(1);
  });

  it('순위 차례를 같은 배열에서 고쳐 써도 알아본다(RoomOrder가 그렇게 한다)', () => {
    draw();
    room.order.splice(0, 2, 0, 1);
    draw();
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(1);
    expect(tower().slice(0, 2)).toEqual(['1 나', '2 새벽질주 1.0']);
  });

  it('내 인터넷이 끊긴 동안과, 다시 이어져 밀린 순위가 한꺼번에 닿을 때는 번쩍이지 않는다', () => {
    draw();
    room.offline = true;
    room.order = [0, 1, 2, 3];
    draw();
    draw();
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(0);
    room.offline = false;
    draw();
    room.order = [1, 2, 0, 3];
    draw();
    expect(text(q('.hud-pos__value'))).toBe('3');
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(0);
    expect(flashes(myRow())).toHaveLength(0);
    // 따라잡은 뒤의 추월은 다시 알린다
    for (let i = 0; i < 200; i++) draw();
    room.order = [1, 0, 2, 3];
    draw();
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(1);
  });

  it('끊겼던 친구가 앞에서 돌아오면 숫자만 바뀐다: 이름표도 배지도 번쩍이지 않는다', async () => {
    room.order = [0, 1, 2, 3];
    room.racers[1]!.state = 'lost';
    await settle();
    hud.overtake('민수_02', false);
    room.racers[1]!.state = undefined;
    draw();
    room.order = [1, 0, 2, 3];
    draw();
    expect(text(q('.hud-pos__value'))).toBe('2');
    expect(q('.hud-ot').hidden).toBe(false);
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(0);
    expect(flashes(tagOf('새벽질주').querySelector<HTMLElement>('.hud-tag__plate')!).filter((a) => !(a instanceof CSSAnimation))).toHaveLength(0);
  });

  it('친구가 나가서 올랐으면 숫자만 바뀌고 번쩍이지 않는다', () => {
    draw();
    room.racers[1]!.state = 'left';
    room.order = [0, 1, 2, 3];
    draw();
    expect(text(q('.hud-pos__value'))).toBe('1');
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(0);
    expect(flashes(myRow())).toHaveLength(0);
  });

  it('새 판의 첫 순위는 지난 판과 견주지 않는다', () => {
    draw();
    room = { ...room, racers: racers(['나', '새벽질주', '민수_02', '달리는거북이']), order: [0, 1, 2, 3] };
    draw();
    expect(flashes(q('.hud-pos__flash'))).toHaveLength(0);
    expect(flashes(myRow())).toHaveLength(0);
  });

  it('추월당하면 초록 판이 바로 꺼지고, 앞지른 사람의 이름표가 붙는 순간 번쩍인다', async () => {
    room.order = [0, 1, 2, 3];
    room.racers[1]!.distance = Infinity; // 내 옆이라 아직 화면에 없다
    await settle();
    hud.overtake('민수_02', false);
    room.order = [1, 0, 2, 3];
    draw();
    expect(q('.hud-ot').hidden).toBe(true);
    const plate = tagOf('새벽질주').querySelector<HTMLElement>('.hud-tag__plate')!;
    expect(flashes(plate).filter((a) => !(a instanceof CSSAnimation))).toHaveLength(0);
    room.racers[1]!.distance = 6;
    draw();
    expect(flashes(plate).filter((a) => !(a instanceof CSSAnimation))).toHaveLength(1);
  });

  it('1초 안에 화면에 나타나지 않으면 번쩍이지 않는다', async () => {
    room.order = [0, 1, 2, 3];
    room.racers[1]!.distance = Infinity;
    await settle();
    room.order = [1, 0, 2, 3];
    for (let i = 0; i < 70; i++) draw();
    room.racers[1]!.distance = 6;
    draw();
    expect(flashes(tagOf('새벽질주').querySelector<HTMLElement>('.hud-tag__plate')!).filter((a) => !(a instanceof CSSAnimation))).toHaveLength(0);
  });
});

describe('이름표', () => {
  it('가까운 셋에만, 시간 차는 바로 앞사람에게만', async () => {
    room = { ...room, racers: racers(['나', '새벽질주', '민수_02', '달리는거북이', '밤부엉이']), order: [2, 1, 0, 3, 4] };
    room.racers[1]!.gapMs = 240;
    await settle();
    expect(tagsOn()).toEqual(['새벽질주', '민수_02', '달리는거북이']);
    expect(all('.hud-tag').map((t) => text(t.querySelector('.hud-tag__gap')))).toEqual(['', '0.2초', '', '', '']);
    expect(all('.hud-tag.is-ahead')).toEqual([tagOf('새벽질주')]);
  });

  it('꼬리 끝이 받은 자리에 서고, 판은 그 위 가운데에', async () => {
    await settle();
    const { left, top } = host.getBoundingClientRect();
    const tag = tagOf('새벽질주');
    const stem = tag.querySelector('.hud-tag__stem')!.getBoundingClientRect(), plate = tag.querySelector('.hud-tag__plate')!.getBoundingClientRect();
    expect(stem.bottom - top).toBeCloseTo(300, 0);
    expect((plate.left + plate.right) / 2 - left).toBeCloseTo(450, 0);
    expect(plate.bottom).toBeCloseTo(stem.top, 0);
    expect(stem.height).toBeGreaterThan(8);
  });

  it('꼬리 길이는 화면 크기(--u)를 따르고, 크기가 바뀌면 다시 잰다', async () => {
    const stem = (): number => tagOf('달리는거북이').querySelector('.hud-tag__stem')!.getBoundingClientRect().height;
    for (const u of [2, 0.75]) {
      Object.assign(host.style, { width: `${1920 * u}px`, height: `${1080 * u}px` });
      host.style.setProperty('--u', `${u}px`);
      await settle();
      expect(stem(), `${u}px`).toBeCloseTo(14 * u, 0);
    }
  });

  it('새 판이면 지난 판의 이름표를, 버리면 모두를 그만 잰다', async () => {
    const drop = vi.spyOn(ResizeObserver.prototype, 'unobserve'), stop = vi.spyOn(ResizeObserver.prototype, 'disconnect');
    await settle();
    const plates = all('.hud-tag__plate');
    room = { ...room, racers: racers(['나', '새벽질주']), order: [1, 0] };
    draw();
    expect(drop.mock.calls.map(([el]) => el)).toEqual(plates);
    const before = stop.mock.calls.length;
    hud.dispose();
    expect(stop.mock.calls.length).toBeGreaterThan(before);
    drop.mockRestore();
    stop.mockRestore();
    hud = new Hud(host);
  });

  it('겹친 이름표는 실제 크기로 재어 위로 쌓는다', async () => {
    Object.assign(room.racers[2]!, { tagX: 470, tagY: 295 });
    await settle();
    const [near, far] = ['새벽질주', '민수_02'].map((n) => tagOf(n).querySelector('.hud-tag__plate')!.getBoundingClientRect());
    expect(far!.bottom).toBeLessThan(near!.top);
  });

  it('바로 앞사람과 0.0초면 이름만. 크기는 그대로라 0.1초를 오갈 때 커졌다 작아졌다 하지 않는다', async () => {
    room.racers[1]!.gapMs = 20;
    await settle();
    const tag = tagOf('새벽질주'), name = tag.querySelector('.hud-tag__name')!.getBoundingClientRect(), plate = tag.querySelector('.hud-tag__plate')!.getBoundingClientRect();
    expect(text(tag.querySelector('.hud-tag__gap'))).toBe('');
    expect(tag.classList.contains('is-ahead')).toBe(true);
    expect(plate.right - name.right).toBeLessThan(name.left - plate.left + 1); // 빈 칸이 자리를 차지하지 않는다
    expect(tower()[0]).toBe('1 새벽질주 0.0');
  });

  it('순위표를 덮지 않는다: 닿으면 옆으로 비키고, 순위표 자리의 차에는 붙이지 않는다', async () => {
    const box = q('.hud-tower');
    draw();
    const { right, bottom } = box.getBoundingClientRect(), { left, top } = host.getBoundingClientRect();
    Object.assign(room.racers[1]!, { tagX: right - left + 24, tagY: bottom - top - 20 });
    Object.assign(room.racers[2]!, { tagX: right - left - 100, tagY: bottom - top - 20 });
    await settle();
    expect(tagsOn()).toEqual(['새벽질주', '달리는거북이']);
    const tag = tagOf('새벽질주'), plate = tag.querySelector('.hud-tag__plate')!.getBoundingClientRect(), stem = tag.querySelector('.hud-tag__stem')!.getBoundingClientRect();
    expect(plate.left).toBeGreaterThan(right);
    expect((stem.left + stem.right) / 2).toBeCloseTo(right + 24, 0);
    expect(plate.left).toBeLessThan(stem.left);
    // 줄이 늘어 판이 길어지면 다시 잰다
    Object.assign(room.racers[1]!, { tagX: 100, tagY: bottom - top + 100 });
    draw();
    expect(tagsOn()).toContain('새벽질주');
    box.style.height = `${bottom - top + 120}px`;
    await settle();
    expect(tagsOn()).toEqual(['달리는거북이']);
  });

  it('속도계를 덮지 않는다: 옆 차가 그 뒤로 들어가면 램프 위로 올린다. 화면 끝에서도 잘리지 않는다', async () => {
    const { left, top } = host.getBoundingClientRect(), gauge = q('.hud-cluster').getBoundingClientRect();
    Object.assign(room.racers[1]!, { tagX: gauge.left - left + 100, tagY: gauge.top - top + 30 });
    Object.assign(room.racers[2]!, { tagX: 1258, tagY: 200 });
    await settle();
    expect(tagsOn()).toEqual(['새벽질주', '민수_02', '달리는거북이']);
    const [low, side] = ['새벽질주', '민수_02'].map((n) => tagOf(n).querySelector('.hud-tag__plate')!.getBoundingClientRect());
    expect(low!.bottom).toBeLessThan(Math.min(...all('.hud-leds i').map((i) => i.getBoundingClientRect().top)));
    expect(side!.right).toBeLessThan(left + 1280);
  });

  it('제쳐서 내 뒤로 간 사람의 이름표는 뗀다', async () => {
    room.racers[1]!.forward = -5;
    await settle();
    expect(tagsOn()).toEqual(['민수_02', '달리는거북이']);
  });

  it('카운트다운에는 모두에게', async () => {
    room = { ...room, racers: racers(COLORS.map((_, i) => `친구${i}`)), order: COLORS.map((_, i) => i), grid: true };
    room.racers.forEach((r, i) => (r.tagX = 330 + 110 * i));
    await settle();
    expect(tagsOn()).toHaveLength(7);
    room.grid = false;
    draw();
    expect(tagsOn()).toHaveLength(3);
  });

  it('끊긴 사람은 「끊김」, 나간 사람은 뗀다. 내 인터넷이 끊기면 모두 뗀다', async () => {
    room.racers[1]!.state = 'lost';
    room.racers[2]!.state = 'left';
    await settle();
    expect(tagsOn()).toEqual(['새벽질주', '달리는거북이']);
    expect(text(tagOf('새벽질주').querySelector('.hud-tag__gap'))).toBe('끊김');
    expect(tagOf('새벽질주').className).toBe('hud-tag is-lost is-on');
    room.offline = true;
    draw();
    expect(tagsOn()).toEqual([]);
    expect(q('.hud').classList.contains('is-offline')).toBe(true);
  });
});

describe('잇단 추월', () => {
  it('떠 있는 판에 모으고 이름은 마지막 사람만', () => {
    draw();
    hud.overtake('민수_02', false);
    expect(text(q('.hud-ot__tag'))).toBe('OVERTAKE');
    hud.overtake('새벽질주', false);
    hud.overtake('달리는거북이', true);
    expect(text(q('.hud-ot__tag'))).toBe('OVERTAKE×3');
    expect(text(q('.hud-ot__name'))).toBe('달리는거북이');
    expect(q('.hud-ot').classList.contains('is-slip')).toBe(false);
    // 다시 미끄러져 들어오지 않는다
    expect(getComputedStyle(q('.hud-ot')).opacity).toBe('1');
  });

  it('추월당하면 다시 1부터 센다', () => {
    room.order = [0, 1, 2, 3];
    draw();
    hud.overtake('민수_02', false);
    room.order = [1, 0, 2, 3];
    draw();
    hud.overtake('새벽질주', false);
    expect(text(q('.hud-ot__tag'))).toBe('OVERTAKE');
  });

  it('혼자 하는 레이스에서는 모으지 않는다', () => {
    hud.update(state({ position: 3, totalCars: 8 }), markers, DT);
    hud.overtake('GT-R NISMO', false);
    hud.overtake('Taycan Turbo GT', true);
    expect(text(q('.hud-ot__tag'))).toBe('SLIPSTREAM PASS');
  });
});

describe('미니맵', () => {
  const dots = (): (string | null)[] => all<SVGGElement>('.hud-map__marker.is-friend').filter((g) => !g.hasAttribute('hidden')).map((g) => g.getAttribute('fill'));

  it('친구는 고른 색의 점, AI는 더 작은 검은 점', () => {
    draw();
    expect(dots()).toEqual(COLORS.slice(1, 4));
    const size = (kind: string): number => q<SVGCircleElement>(`.is-${kind} circle`).getBBox().width;
    expect(size('rival')).toBeLessThan(size('friend'));
    expect(getComputedStyle(q('.is-friend circle')).fill).toBe('rgb(224, 123, 57)');
  });

  it('끊긴 사람 · 나간 사람은 점이 없고, 내 인터넷이 끊기면 모두 없다', () => {
    room.racers[1]!.state = 'lost';
    room.racers[2]!.state = 'left';
    draw();
    expect(dots()).toEqual([COLORS[3]]);
    room.offline = true;
    draw();
    expect(dots()).toEqual([]);
  });
});

describe('매 프레임', () => {
  it('바뀐 것이 없으면 DOM을 건드리지 않는다', async () => {
    await settle();
    const observer = new MutationObserver(() => {});
    observer.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
    for (let i = 0; i < 30; i++) draw();
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });

  it('달리는 동안 레이아웃을 읽지 않는다', async () => {
    await settle();
    const reads = [
      ...(['offsetWidth', 'offsetHeight', 'offsetTop'] as const).map((k) => vi.spyOn(HTMLElement.prototype, k, 'get')),
      vi.spyOn(Element.prototype, 'getBoundingClientRect'),
      vi.spyOn(window, 'getComputedStyle'),
    ];
    for (let i = 0; i < 60; i++) {
      for (const r of room.racers) Object.assign(r, { tagX: r.tagX + 3, distance: r.distance + 0.1, gapMs: 1000 + 90 * i, x: r.x + 1 });
      if (i === 20) room.order = [0, 1, 2, 3];
      if (i === 40) room.order = [1, 0, 2, 3];
      draw();
    }
    for (const spy of reads) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

it('방 레이스가 끝나면 모두 걷고 혼자 하는 레이스의 모습으로 돌아간다', async () => {
  await settle();
  hud.update(state({ position: 2, totalCars: 8 }), markers, DT);
  hud.setStandings([{ id: 'a', position: 1, name: 'Car a', gapMs: 0, isPlayer: false }, { id: 'player', position: 2, name: '911 GT3 RS', gapMs: 1400, isPlayer: true }], [null, null, null]);
  expect(all('.hud-tag')).toHaveLength(0);
  expect(all('.hud-map__marker.is-friend:not([hidden])')).toHaveLength(0);
  expect(q('.hud').className).toBe('hud');
  expect(tower()).toEqual(['1 Car a 선두', '2 911 GT3 RS +1.4']);
});
