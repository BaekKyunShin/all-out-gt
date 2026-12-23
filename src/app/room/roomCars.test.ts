import { Group, Texture } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { carById } from '../../data/cars';
import { STOCK_PAINTS } from '../../data/stockPaints';
import { TRACKS } from '../../data/tracks';
import type { RoomView, SeatView } from '../../online/room/protocol';
import type { CarModel } from '../../render/car/buildCar';
import { headlampOf } from '../../render/car/headlamps';
import { CarLamps } from '../../render/fx/carLamps';
import { roomGrid } from '../../sim/race/roomGrid';
import { buildTrack } from '../../sim/track/track';
import type { CarSpec } from '../../sim/vehicle/types';
import { ROLL_TIME } from './parkMotion';
import { RoomCars, type SceneCar } from './roomCars';
import { ROAD_STAGE_UNIFORMS, paintGridBoxes } from '../../render/track/roadStage';
import { boxesOf } from './roomSpots';

const def = TRACKS.find((t) => t.id === 'coast')!, track = buildTrack(def.layout), place = { track, startS: def.startS };
const seat = (id: number, more: Partial<SeatView> = {}): SeatView =>
  ({ id, nick: `p${id}`, slot: id, carId: `car-${id}`, paint: null, carClass: 'S', wins: 0, ready: false, away: null, pct: null, lost: false, build: '2.1', ...more });
const room = (seats: SeatView[], more: Partial<RoomView> = {}): RoomView => ({
  code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null },
  seats, grid: seats.map((s) => s.id), ai: [], race: null, results: null, resultsUntil: null, ...more,
});
const CARS_OF = ['mclaren-720s', 'audi-r8-v10', 'bmw-m4-csl', 'mazda-rx7', 'porsche-911-gt3-rs', 'nissan-gtr-nismo', 'ford-mustang-gt500', 'ferrari-812-competizione'];
const people = (n: number, more: Partial<SeatView> = {}): SeatView[] => Array.from({ length: n }, (_, i) => seat(i + 1, { carId: CARS_OF[i]!, ...more }));

interface Fake extends SceneCar { lights: { headlights: number; brake: number; drl: number }; disposed: boolean; painted: number | null; env: [unknown, number] }
function fakeCar(id: string, paint: number | null): Fake {
  const root = new Group(), body = new Group();
  root.name = id;
  root.add(body);
  const car: Fake = {
    root, body, spec: {} as CarModel['spec'], wheels: [], exhausts: [], painted: paint, disposed: false, env: [null, 0], lights: { headlights: 0, brake: 0, drl: 0 },
    updateWheels: () => undefined, setLights: (l) => void (car.lights = l), setEnvironment: (map, level) => void (car.env = [map, level]), dispose: () => void (car.disposed = true), setPaint: (p) => void (car.painted = p),
  };
  return car;
}

/** 받기를 손으로 끝내는 시험대. */
function stage(me = 1) {
  const asked: { id: string; ok: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const made: Fake[] = [];
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };
  const cars = new RoomCars({
    load: (spec: CarSpec, paint) =>
      new Promise((resolve, reject) => {
        asked.push({
          id: spec.id,
          ok: () => { const c = fakeCar(spec.id, paint); made.push(c); resolve(c); return flush(); },
          fail: () => { reject(new Error('끊김')); return flush(); },
        });
      }),
    spare: (spec, paint) => { const c = fakeCar(`spare:${spec.id}`, paint); made.push(c); return c; },
  });
  cars.setPlace(place);
  const mine = { model: fakeCar('mine', null), spec: { dims: { wheelbase: 2.6, wheelRadius: 0.35 } } as CarSpec };
  const run = async (seconds: number, each: () => void = () => undefined): Promise<void> => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      cars.update(1 / 60, mine);
      each();
      await flush();
    }
  };
  const names = (): string[] => cars.root.children.filter((c) => c.visible && !c.name.startsWith('lamps')).map((c) => c.name);
  /** 자리(앞줄 기준 앞 · 왼쪽 m)에 선 차의 이름. */
  const find = (name: string) => cars.root.children.find((c) => c.name === name)!;
  return { cars, asked, made, mine, run, names, find, setRoom: (r: RoomView | null) => cars.setRoom(r, me) };
}
/** 받는 차례대로 모두 받아 준다. */
async function serve(s: ReturnType<typeof stage>, seconds = 1): Promise<void> {
  let done = 0;
  await s.run(seconds, () => {
    while (done < s.asked.length) void s.asked[done++]!.ok();
  });
}
const slotOf = (humans: number, i: number, ai = 0) => { const g = roomGrid(humans, ai, def.startS, track.length); return [...g.humans, ...g.ai][i]!; };
const worldOf = (s: { s: number; lateral: number }) => {
  const i = Math.round(s.s / track.spacing) % track.count, h = Math.hypot(track.tx[i]!, track.tz[i]!);
  return { x: track.px[i]! + (track.tz[i]! / h) * s.lateral, z: track.pz[i]! - (track.tx[i]! / h) * s.lateral };
};
const distance = (o: { position: { x: number; z: number } }, s: { s: number; lateral: number }): number => { const w = worldOf(s); return Math.hypot(o.position.x - w.x, o.position.z - w.z); };

describe('대기실에 선 친구들의 차', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => void vi.restoreAllMocks());

  it('들어가면 어두운 사이에 모두 이미 서 있다. 받는 차례는 사람, AI — 내 차는 받지 않는다', async () => {
    const s = stage();
    s.setRoom(room(people(3), { ai: [0, 1] }));
    s.cars.open();
    await serve(s, 0.5);
    expect(s.asked.slice(0, 2).map((a) => a.id)).toEqual(['audi-r8-v10', 'bmw-m4-csl']);
    expect(s.asked).toHaveLength(4);
    await s.run(1);
    expect(s.cars.shade).toBe(0);
    expect(distance(s.find('audi-r8-v10'), slotOf(3, 1))).toBeLessThan(0.05);
    expect(distance(s.find('bmw-m4-csl'), slotOf(3, 2))).toBeLessThan(0.05);
    expect(s.cars.party).toHaveLength(5);
    expect(s.cars.seat).toEqual(slotOf(3, 0));
  });

  it('한 대씩만 받는다', async () => {
    const s = stage();
    s.setRoom(room(people(4)));
    s.cars.open();
    await s.run(0.3);
    expect(s.asked).toHaveLength(1);
    await s.asked[0]!.ok();
    await s.run(0.1);
    expect(s.asked).toHaveLength(2);
  });

  it('뒤늦게 받은 차와 새로 들어온 친구는 뒤에서 굴러와 선다. 그동안 브레이크등이 켜지고 구도는 굴러올 때 넓어진다', async () => {
    const s = stage();
    s.setRoom(room(people(1)));
    s.cars.open();
    await serve(s, 1.5);
    expect(s.cars.party).toHaveLength(1);
    s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, ready: true }]));
    await s.run(0.2);
    expect(s.cars.party, '받기 전에는 빈자리를 비추지 않는다').toHaveLength(1);
    expect(s.cars.shade).toBe(0);
    await s.asked.at(-1)!.ok();
    await s.run(0.1);
    const car = s.find('audi-r8-v10'), slot = slotOf(2, 1);
    expect(distance(car, slot)).toBeGreaterThan(50);
    expect(s.cars.party).toHaveLength(2);
    let braked = 0, last = Infinity, signed = Infinity;
    expect(s.made[0]!.lights.headlights, '불빛은 서서히 떠오른다').toBeLessThan(0.5);
    await s.run(ROLL_TIME + 0.2, () => {
      braked = Math.max(braked, s.made[0]!.lights.brake);
      expect(distance(car, slot)).toBeLessThanOrEqual(last + 1e-6);
      last = distance(car, slot);
      const { arrived, changedAt } = s.cars.cars[1]!;
      if (arrived && signed === Infinity) {
        signed = last;
        expect(s.cars.now - changedAt, '이름이 나오는 때부터 센다').toBeLessThan(0.05);
      }
    });
    expect(signed, '서기 1초 전부터 이름을 단다').toBeGreaterThan(2.2);
    expect(signed).toBeLessThan(3.2);
    expect(last).toBeLessThan(0.05);
    expect(braked).toBe(1);
    expect(s.cars.shade, '굴러오는 동안 장면은 어두워지지 않는다').toBe(0);
  });

  it('AI를 데려오면 뒤에서 굴러와 선다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await serve(s, 1.5);
    s.setRoom(room(people(2), { ai: [0] }));
    await serve(s, 0.2);
    expect(s.cars.party.filter((c) => c.ai)).toHaveLength(1);
    expect(s.cars.shade).toBe(0);
  });

  it('누가 나가 자리가 당겨지면 어두운 사이에 옮긴다: 밝은 동안에는 아무 차도 건너뛰지 않는다', async () => {
    const s = stage(3);
    s.setRoom(room(people(3)));
    s.cars.open();
    await serve(s, 1.5);
    const [first] = s.made, at = first!.root.position.clone();
    s.setRoom(room(people(3).slice(1), { hostId: 2 }));
    let seat = s.cars.seat;
    await s.run(1.2, () => {
      if (s.cars.shade < 1) expect([s.cars.seat === seat, s.cars.seat?.lateral]).toEqual(s.cars.seat === seat ? [true, seat!.lateral] : [false, slotOf(2, 1).lateral]);
      if (s.cars.seat !== seat && s.cars.shade === 1) seat = s.cars.seat;
    });
    expect(first!.disposed).toBe(true);
    expect(first!.root.position).toEqual(at);
    expect(s.cars.seat).toEqual(slotOf(2, 1));
    expect(s.cars.party).toHaveLength(2);
    expect(s.cars.shade).toBe(0);
  });

  it('준비하면 전조등이 서서히 켜지고, 풀면 꺼진다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await serve(s, 1.5);
    const car = s.made[0]!;
    expect(car.lights.headlights).toBe(0);
    expect(s.cars.myLight, '방장은 늘 켜져 있다').toBe(1);
    s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, ready: true }]));
    await s.run(0.1);
    expect(car.lights.headlights).toBeGreaterThan(0);
    expect(car.lights.headlights).toBeLessThan(1);
    await s.run(0.6);
    expect(car.lights.headlights).toBe(1);
    s.setRoom(room(people(2)));
    await s.run(0.6);
    expect(car.lights.headlights).toBe(0);
    expect(s.cars.shade).toBe(0);
  });

  it('차를 바꾸면 새 차가 준비될 때까지 지금 차가 서 있다가 그 자리에서 바뀐다. 색만 바꾸면 다시 받지 않는다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await serve(s, 1.5);
    const swap = (more: Partial<SeatView>) => s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, ...more }]));
    swap({ paint: 0x2366c4 });
    await s.run(0.1);
    expect(s.asked).toHaveLength(1);
    expect(s.made[0]!.painted).toBe(0x2366c4);
    swap({ carId: 'nissan-gtr-nismo', paint: 0xff0000 });
    await s.run(0.3);
    expect(s.names()).toEqual(['audi-r8-v10']);
    await s.asked.at(-1)!.ok();
    await s.run(0.1);
    expect(s.names()).toEqual(['nissan-gtr-nismo']);
    expect(s.made[0]!.disposed).toBe(true);
    expect(distance(s.find('nissan-gtr-nismo'), slotOf(2, 1))).toBeLessThan(0.05);
    expect(s.cars.shade).toBe(0);
  });

  it('받는 사이에 또 바꾼 차는 버리고 마지막에 고른 차만 세운다. 받는 사이에 나간 사람의 차도 버린다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await s.run(0.1);
    s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, carId: 'nissan-gtr-nismo' }]));
    await s.asked[0]!.ok();
    await s.run(0.1);
    expect(s.names()).toEqual([]);
    expect(s.made[0]!.disposed).toBe(true);
    expect(s.asked.map((a) => a.id)).toEqual(['audi-r8-v10', 'nissan-gtr-nismo']);
    s.setRoom(room(people(1)));
    await s.asked[1]!.ok();
    await s.run(1);
    expect(s.names()).toEqual([]);
    expect(s.made[1]!.disposed).toBe(true);
  });

  it('못 받으면 사이를 두고 다시 받는다. 두 번 못 받으면 직접 만든 차체를 세워 두고 계속 다시 받아 그 자리에서 바꾼다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await s.run(0.1);
    await s.asked[0]!.fail();
    await s.run(1.5);
    expect(s.asked).toHaveLength(1);
    await s.run(1);
    expect(s.asked).toHaveLength(2);
    await s.asked[1]!.fail();
    await s.run(ROLL_TIME + 0.3);
    expect(s.names()).toEqual(['spare:audi-r8-v10']);
    await s.run(4);
    expect(s.asked).toHaveLength(3);
    await s.asked[2]!.ok();
    await s.run(0.1);
    expect(s.names()).toEqual(['audi-r8-v10']);
    expect(distance(s.find('audi-r8-v10'), slotOf(2, 1))).toBeLessThan(0.05);
  });

  it('한 대를 못 받는 동안에도 다음 차를 받는다', async () => {
    const s = stage();
    s.setRoom(room(people(3)));
    s.cars.open();
    await s.run(0.1);
    await s.asked[0]!.fail();
    await s.run(0.1);
    expect(s.asked.map((a) => a.id)).toEqual(['audi-r8-v10', 'bmw-m4-csl']);
  });

  it('달리는 중인 사람의 차는 자리에 없다가 돌아오면 굴러와 선다(다시 받지 않는다)', async () => {
    const s = stage(3);
    const runners = [1, 2].map((id) => ({ id, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false }));
    const race = { goAt: 0, seed: 1, poseHz: 10, runners, ai: [], aiClass: 'S', deadlineMs: null };
    s.setRoom(room(people(3), { phase: 'race', race }));
    s.cars.open();
    await serve(s, 1.5);
    expect(s.names()).toEqual([]);
    expect(s.cars.party).toHaveLength(1);
    s.setRoom(room(people(3)));
    await s.run(0.3);
    const asked = s.asked.length;
    expect(s.names().length).toBeGreaterThan(0);
    await s.run(ROLL_TIME + 1.5);
    expect(s.asked).toHaveLength(asked);
    expect(s.names().sort()).toEqual(['audi-r8-v10', 'mclaren-720s']);
  });

  it('닫혀 있는 동안에는 차를 받기만 하고 그리지 않는다. 다시 열면 모두 제자리다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    await serve(s, 0.5);
    expect(s.cars.root.visible).toBe(false);
    expect(s.asked).toHaveLength(1);
    s.setRoom(room([people(2)[1]!, people(1)[0]!]));
    s.cars.open();
    await s.run(1);
    expect(s.cars.root.visible).toBe(true);
    expect(distance(s.find('audi-r8-v10'), slotOf(2, 0))).toBeLessThan(0.05);
    let closed = 0;
    s.cars.close(() => closed++);
    expect(s.cars.root.visible).toBe(true);
    await s.run(1);
    expect(closed).toBe(1);
    expect(s.cars.root.visible).toBe(false);
    expect(s.cars.shade).toBe(0);
  });

  it('방을 나가면 모두 치운다. 받던 차가 늦게 와도 세우지 않는다', async () => {
    const s = stage();
    s.setRoom(room(people(3)));
    s.cars.open();
    await s.run(0.1);
    await s.asked[0]!.ok();
    await s.run(0.5);
    s.setRoom(null);
    await s.asked[1]!.ok();
    await s.run(0.5);
    expect(s.made.every((c) => c.disposed)).toBe(true);
    expect(s.names()).toEqual([]);
    expect(s.cars.party).toEqual([]);
    expect(s.cars.seat).toBeNull();
  });

  it('움직임 줄이기: 굴러오지 않고 어두운 사이에 서 있다', async () => {
    const s = stage();
    s.cars.setReducedMotion(true);
    s.setRoom(room(people(1)));
    s.cars.open();
    await s.run(1);
    s.setRoom(room(people(2)));
    await s.run(0.1);
    await s.asked[0]!.ok();
    let shade = 0;
    await s.run(1, () => {
      shade = Math.max(shade, s.cars.shade);
      if (s.names().length > 0) expect(distance(s.find('audi-r8-v10'), slotOf(2, 1))).toBeLessThan(0.05);
    });
    expect(shade).toBe(1);
    expect(s.names()).toEqual(['audi-r8-v10']);
  });

  it('바꾼 차를 두 번 못 받으면 옛 차를 치우고 그 차의 직접 만든 차체를 세운다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await serve(s, 1.5);
    s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, carId: 'nissan-gtr-nismo' }]));
    await s.run(0.1);
    await s.asked[1]!.fail();
    await s.run(2.1);
    expect(s.names(), '한 번은 기다려 본다').toEqual(['audi-r8-v10']);
    await s.asked[2]!.fail();
    await s.run(4.1);
    expect(s.names()).toEqual(['spare:nissan-gtr-nismo']);
    await s.asked[3]!.fail();
    s.setRoom(room(people(2)));
    await s.run(0.1);
    expect(s.asked.at(-1)!.id, '옛 차로 되돌리면 그 차를 다시 받는다').toBe('audi-r8-v10');
    await s.asked.at(-1)!.ok();
    await s.run(0.1);
    expect(s.names()).toEqual(['audi-r8-v10']);
  });

  it('직접 만든 차체는 못 받을 때마다 다시 짓지 않고, 받으면 바꾼다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await serve(s, 1.5);
    s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, carId: 'nissan-gtr-nismo' }]));
    for (const wait of [2.1, 4.1, 8.1]) {
      await s.run(0.1);
      await s.asked.at(-1)!.fail();
      await s.run(wait);
    }
    expect(s.made.map((c) => c.root.name), '못 받을 때마다 다시 짓지 않는다').toEqual(['audi-r8-v10', 'spare:nissan-gtr-nismo']);
    await s.asked[4]!.ok();
    await s.run(0.1);
    expect(s.names()).toEqual(['nissan-gtr-nismo']);
    expect(s.made.map((c) => c.disposed)).toEqual([true, true, false]);
  });

  it('바꾼 차를 받는 동안 옛 차는 제 색과 제 불빛 그대로 서 있다. 그 차로 되돌리면 그때의 색을 칠한다', async () => {
    const lit = vi.spyOn(CarLamps.prototype, 'set');
    const s = stage(), [me, friend] = people(2, { paint: 0x111111 }) as [SeatView, SeatView];
    s.setRoom(room([me, friend]));
    s.cars.open();
    await serve(s, 1.5);
    const lampOf = () => lit.mock.calls.filter(([i]) => i === 1).at(-1)![2];
    expect(lampOf()).toEqual(headlampOf(carById('audi-r8-v10')!));
    s.setRoom(room([me, { ...friend, carId: 'nissan-gtr-nismo', paint: 0xff0000 }]));
    await s.run(0.2);
    expect(s.made[0]!.painted).toBe(0x111111);
    expect(lampOf()).toEqual(headlampOf(carById('audi-r8-v10')!));
    s.setRoom(room([me, { ...friend, paint: 0xff0000 }]));
    await s.run(0.1);
    expect(s.made[0]!.painted).toBe(0xff0000);
    s.setRoom(room([me, { ...friend, carId: 'nissan-gtr-nismo', paint: 0xff0000 }]));
    await s.asked[1]!.ok();
    await serve(s, 0.3);
    expect(s.names()).toEqual(['nissan-gtr-nismo']);
    expect(lampOf()).toEqual(headlampOf(carById('nissan-gtr-nismo')!));
  });

  it('받는 사이에 바뀐 색은 받은 차에 칠한다. 직접 만든 차체는 그 색으로 다시 짓는다', async () => {
    const s = stage(), paint = (p: number) => s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, paint: p }]));
    paint(0x111111);
    s.cars.open();
    await s.run(0.1);
    paint(0x222222);
    await s.asked[0]!.fail();
    await s.run(2.1);
    await s.asked[1]!.fail();
    await s.run(0.1);
    expect(s.made.map((c) => c.painted)).toEqual([0x222222]);
    delete s.made[0]!.setPaint;
    paint(0x333333);
    await s.run(ROLL_TIME);
    expect(s.names()).toEqual(['spare:audi-r8-v10']);
    expect(s.made.map((c) => [c.painted, c.disposed])).toEqual([[0x222222, true], [0x333333, false]]);
    expect(s.asked, '두 번째 다시 받기').toHaveLength(3);
    paint(0x444444);
    await s.asked[2]!.ok();
    await s.run(0.1);
    expect(s.made.at(-1)!.painted).toBe(0x444444);
    expect(s.names()).toEqual(['audi-r8-v10']);
  });

  it('차를 바꾸면 기다리던 다시 받기를 처음부터 센다: 새 차는 바로 받는다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await s.run(0.1);
    await s.asked[0]!.fail();
    await s.run(0.5);
    expect(s.asked).toHaveLength(1);
    s.setRoom(room([people(1)[0]!, { ...people(2)[1]!, carId: 'nissan-gtr-nismo' }]));
    await s.run(0.1);
    expect(s.asked.map((a) => a.id)).toEqual(['audi-r8-v10', 'nissan-gtr-nismo']);
    await s.asked[1]!.fail();
    await s.run(0.1);
    expect(s.names(), '이 차는 이제 한 번 못 받았다').toEqual([]);
  });

  it('굴러오는 길 앞으로 다른 차가 옮겨 앉으면, 어두운 사이에 굴러오던 차도 자리에 세운다', async () => {
    const s = stage(), four = people(4), five = people(5);
    s.setRoom(room(four.slice(0, 3), { ai: [0] }));
    s.cars.open();
    await serve(s, 1.5);
    s.setRoom(room(four, { ai: [0] }));
    await serve(s, 0.8);
    const rolling = s.find(CARS_OF[3]!), slot = slotOf(4, 3, 1);
    expect(distance(rolling, slot)).toBeGreaterThan(20);
    s.setRoom(room(five, { ai: [0] })); // 사람의 줄이 늘어 AI가 뒤로 물러난다
    let shade = 0;
    await s.run(1, () => {
      if (shade === 1) expect(distance(rolling, slot)).toBeLessThan(0.05);
      shade = Math.max(shade, s.cars.shade);
    });
    expect(shade).toBe(1);
  });

  it('길이 막힌 차를 어두운 사이에 세울 때도 굴러오던 차를 자리에 세운다', async () => {
    const s = stage(), six = people(6);
    const racing = (...ids: number[]) => room(six, { phase: 'race', race: { goAt: 0, seed: 1, poseHz: 10, runners: ids.map((id) => ({ id, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false })), ai: [], aiClass: 'S', deadlineMs: null } });
    s.setRoom(racing(2, 4));
    s.cars.open();
    await serve(s, 1.5);
    s.setRoom(racing(2));
    await s.run(1);
    const rolling = s.find(CARS_OF[3]!), slot = slotOf(6, 3);
    expect(distance(rolling, slot)).toBeGreaterThan(20);
    s.setRoom(room(six)); // 뒤에 여섯째가 서 있어 둘째는 굴러올 길이 없다
    let shade = 0;
    await s.run(1, () => {
      if (shade === 1) for (const i of [1, 3]) expect(distance(s.find(CARS_OF[i]!), slotOf(6, i))).toBeLessThan(0.05);
      shade = Math.max(shade, s.cars.shade);
    });
    expect(shade).toBe(1);
  });

  it('더 뒤에 설 차가 굴러오는 중이면 그 차가 선 뒤에 들어온다: 같은 길에서 뚫고 앞지르지 않는다', async () => {
    const s = stage();
    s.setRoom(room(people(1), { ai: [0] }));
    s.cars.open();
    await serve(s, 1.5);
    s.setRoom(room(people(1), { ai: [0, 1] }));
    await serve(s, 1);
    const ai = () => s.cars.cars.at(-1)!, friend = () => s.cars.cars.find((c) => c.spot.key === 'p2')!;
    expect(ai().shown && !ai().arrived).toBe(true);
    s.setRoom(room(people(2), { ai: [0, 1] }));
    let done = s.asked.length;
    const until = async (ok: () => boolean): Promise<void> => { for (let i = 0; i < 400 && !ok(); i++) { await s.run(0.01); while (done < s.asked.length) await s.asked[done++]!.ok(); } };
    await until(() => friend().shown);
    expect(ai().arrived).toBe(true);
    expect(s.cars.shade, '길이 막힌 것은 아니다').toBe(0);
    await s.run(ROLL_TIME + 0.1);
    expect(friend().arrived).toBe(true);
  });

  it('나간 자리와 달리는 중인 자리의 불빛은 끈다', async () => {
    const lit = vi.spyOn(CarLamps.prototype, 'set'), off = vi.spyOn(CarLamps.prototype, 'clear');
    const s = stage(), ready = people(3, { ready: true });
    s.setRoom(room(ready));
    s.cars.open();
    await serve(s, 1.5);
    const frame = async (): Promise<{ on: number[]; off: number[] }> => {
      lit.mockClear();
      off.mockClear();
      await s.run(0.01);
      return { on: lit.mock.calls.map(([i]) => i).sort(), off: [...new Set(off.mock.calls.map(([i]) => i))].sort() };
    };
    expect((await frame()).on).toEqual([0, 1, 2]);
    off.mockClear();
    s.setRoom(room(ready.slice(0, 2)));
    await s.run(1);
    expect(off.mock.calls.map(([i]) => i)).toContain(2);
    expect((await frame()).on).toEqual([0, 1]);
    const runners = [{ id: 2, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false }];
    s.setRoom(room([ready[0]!, { ...ready[1]!, ready: false }], { phase: 'race', race: { goAt: 0, seed: 1, poseHz: 10, runners, ai: [], aiClass: 'S', deadlineMs: null } }));
    await s.run(1);
    expect(await frame()).toEqual({ on: [0], off: [1] });
  });

  it('반사맵이 바뀌면 서 있는 차에 바로, 나중에 서는 차에는 설 때 입힌다', async () => {
    const s = stage(), [a, b] = [new Texture(), new Texture()];
    s.cars.setEnvironment(a, 0.5);
    s.setRoom(room(people(2)));
    s.cars.open();
    await serve(s, 1.5);
    expect(s.made[0]!.env).toEqual([a, 0.5]);
    s.cars.close();
    await s.run(1);
    s.cars.setEnvironment(b, 0.8);
    s.cars.open();
    await s.run(1);
    expect(s.made[0]!.env).toEqual([b, 0.8]);
    s.setRoom(room(people(3)));
    await serve(s, 0.2);
    expect(s.made.at(-1)!.env).toEqual([b, 0.8]);
  });

  it('내 차에 비칠 차: 서 있는 친구와 AI의 자리 · 크기 · 색. 닫으면 없다', async () => {
    const { cars, run, asked } = stage(1);
    cars.setRoom(room([seat(1), seat(2, { carId: 'mazda-rx7', paint: 0x336699 }), seat(3, { carId: 'bmw-m4-csl' })]), 1);
    cars.open();
    await run(0.2);
    await asked[0]!.ok();
    await run(0.2);
    const seen = [...cars.reflected];
    expect(seen).toHaveLength(1);
    const { dims } = carById('mazda-rx7')!;
    expect([seen[0]!.length, seen[0]!.width, seen[0]!.color.getHex()]).toEqual([dims.length, dims.width, 0x336699]);
    expect(seen[0]!.matrixWorld).toBe(cars.cars.find((c) => c.spot.id === 2)!.model!.root.matrixWorld);
    await run(1);
    await asked[1]!.ok();
    await run(6);
    expect(cars.reflected[1]!.color.getHex(), '기본 색').toBe(STOCK_PAINTS['bmw-m4-csl']);
    cars.close();
    await run(1);
    expect(cars.reflected).toEqual([]);
  });

  it('busy: 받거나 어두워지거나 굴러오는 동안 참이고, 모두 서면 거짓이다', async () => {
    const s = stage();
    expect(s.cars.busy).toBe(false);
    s.setRoom(room(people(2)));
    s.cars.open();
    expect(s.cars.busy).toBe(true);
    await s.run(2.5);
    expect(s.cars.shade).toBe(0);
    expect(s.cars.busy, '아직 받는 중').toBe(true);
    await s.asked[0]!.ok();
    await s.run(1);
    expect(s.cars.busy, '굴러오는 중').toBe(true);
    await s.run(ROLL_TIME + 2);
    expect(s.cars.busy).toBe(false);
    s.cars.close();
    expect(s.cars.busy).toBe(true);
    await s.run(1);
    expect(s.cars.busy).toBe(false);
  });

  it('열자마자 닫으면 친구들의 차를 기다리지 않고 바로 밝아진다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    s.cars.open();
    await s.run(0.3); // 어두운 채로 기다리는 중
    expect(s.cars.shade).toBe(1);
    s.cars.close();
    await s.run(0.6);
    expect(s.cars.shade).toBe(0);
    expect(s.cars.root.visible).toBe(false);
  });
});

describe('방의 노면', () => {
  beforeEach(() => paintGridBoxes(null));
  const boxes = () => ROAD_STAGE_UNIFORMS.uGridBox.value.map((v) => [v.x, v.y]).filter(([back]) => back! > 0);
  const streak = () => ROAD_STAGE_UNIFORMS.uLampStreak.value;
  const SOLO = boxes(), of = (h: number) => boxesOf(h).map((b) => [b.back, b.lateral]);

  it('출발 칸은 방에 들어서는 어두운 사이에 방의 자리로 옮기고, 판이 시작돼도 그대로 두었다가 방을 나가면 되돌린다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    await s.run(0.1);
    expect(boxes(), '아직 메인이 보인다').toEqual(SOLO);
    s.cars.open();
    let seen = SOLO;
    await s.run(1.5, () => {
      const now = boxes();
      if (now[0]![0] !== seen[0]![0]) expect(s.cars.shade).toBe(1);
      seen = now;
    });
    expect(boxes()).toEqual(of(2));
    s.cars.closeNow();
    expect(boxes(), '레이스').toEqual(of(2));
    s.setRoom(null);
    expect(boxes()).toEqual(SOLO);
  });

  it('대기실을 거치지 않고 시작한 판에도 방의 칸을 그린다', () => {
    const s = stage();
    s.setRoom(room(people(5)));
    s.cars.closeNow();
    expect(boxes()).toEqual(of(5));
    s.setRoom(null);
  });

  it('가로등 빛줄기는 대기실이 보이는 동안만 약하다: 차고 · 레이스 · 방 밖에서는 1배다', async () => {
    const s = stage();
    s.setRoom(room(people(2)));
    expect(streak()).toBe(1);
    s.cars.open();
    await serve(s, 1.5);
    expect(streak()).toBe(0.2);
    s.cars.close();
    await s.run(1);
    expect(streak()).toBe(1);
    s.cars.open();
    await s.run(1.5);
    s.cars.closeNow();
    expect(streak()).toBe(1);
    s.cars.open();
    await s.run(1.5);
    s.cars.dispose();
    expect(streak()).toBe(1);
    expect(boxes()).toEqual(SOLO);
  });
});
