import { Group, PerspectiveCamera } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { TRACKS } from '../../data/tracks';
import type { RaceView, RoomView } from '../../online/room/protocol';
import { CarLamps } from '../../render/fx/carLamps';
import { UnderShade } from '../../render/fx/underShade';
import { ROAD_STAGE_UNIFORMS } from '../../render/track/roadStage';
import { buildTrack } from '../../sim/track/track';
import type { CarTags } from '../../ui/online/carTags';
import { MenuStage, openSide, stageCar } from '../menuStage';
import type { SceneCar } from './roomCars';
import { RoomScene } from './roomScene';

/** 대기실에서 판으로: 서 있던 차를 달릴 차에 한 대씩 넘기고 떠난다. */

const def = TRACKS.find((t) => t.id === 'coast')!, track = buildTrack(def.layout);
const room = (n: number, more: Partial<RoomView> = {}): RoomView => ({
  code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null },
  seats: Array.from({ length: n }, (_, i) => ({ id: i + 1, nick: `p${i + 1}`, slot: i + 1, carId: CARS[i]!.id, paint: null, carClass: 'S', wins: 0, ready: true, away: null, pct: null, lost: false, build: '2.1' })),
  grid: Array.from({ length: n }, (_, i) => i + 1), ai: [], race: null, results: null, ...more,
} as RoomView);
const raceOf = (r: RoomView, ids = r.grid): RaceView =>
  ({ goAt: 1e12, runners: ids.map((id) => ({ id, nick: `p${id}`, carId: CARS[id - 1]!.id, paint: null, laps: 0, ms: null, bestLapMs: null, out: false })), ai: r.ai.map((id) => ({ id })) }) as unknown as RaceView;
/** 출발한 방: 달리는 사람의 자리는 비고(준비가 풀린다), 판이 선다. */
const running = (r: RoomView): RoomView => ({ ...r, phase: 'race', race: raceOf(r), seats: r.seats.map((s) => ({ ...s, ready: false })) });

const fake = (name = 'mine'): SceneCar => {
  const root = new Group(), body = new Group();
  root.name = name;
  root.add(body);
  return { root, body, spec: {} as SceneCar['spec'], wheels: [], exhausts: [], updateWheels: () => undefined, setLights: () => undefined, setEnvironment: () => undefined, dispose: () => undefined };
};

/** 내가 1번인 대기실이 다 밝아진 때. */
async function lobby(r: RoomView, { load = (id: string) => Promise.resolve(fake(id)), ready = (): boolean => true } = {}) {
  const stage = new MenuStage('main'), tagged = vi.fn<CarTags['update']>(), visible = vi.fn();
  stage.setRoom(openSide(0, 16, 16));
  stage.setCar(stageCar(CARS[0]!), true);
  const asked: string[] = [];
  const scene = new RoomScene({
    stage, spare: (s) => fake(`spare:${s.id}`), sit: () => undefined, ready, tags: { setVisible: visible, update: tagged },
    load: (s) => (asked.push(s.id), load(s.id)),
  });
  scene.cars.setPlace({ track, startS: def.startS });
  const mine = { model: fake(), spec: CARS[0]! };
  const run = async (seconds: number): Promise<void> => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      scene.frame(1 / 60, mine);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    }
  };
  scene.setRoom(r, 1);
  scene.show('room');
  await run(2);
  const standing = (): string[] => scene.cars.root.children.filter((c) => !c.name.startsWith('lamps')).map((c) => c.name);
  /** 떠나는 프레임. covered = 반투명한 차가 다 덮은 사람들. */
  const away = (k: number, covered: readonly number[] = []): void => scene.departFrame(1 / 60, mine, k, (id) => covered.includes(id));
  return { scene, run, standing, away, mine, tagged, visible, asked };
}

afterEach(() => void vi.restoreAllMocks());

describe('대기실에서 카메라가 돌며 떠날 수 있나', () => {
  it('모두 이번 판의 출발 자리에 서 있으면 그렇다', async () => {
    const r = room(4, { ai: [0, 1] }), { scene } = await lobby(r);
    expect(scene.departure(raceOf(r))).toEqual({ shown: true, settled: true, seated: true });
  });

  it('아직 받지 못한 차가 있으면 아니다: 카메라가 도는 앞에서 없던 차가 떠오르고, 옅은 차가 뒤의 차를 오려 낸다', async () => {
    const r = room(3), late = CARS[2]!.id;
    const { scene, run } = await lobby(room(2), { load: (id) => (id === late ? new Promise(() => undefined) : Promise.resolve(fake(id))) });
    scene.setRoom(r, 1);
    await run(3);
    expect(scene.departure(raceOf(r))).toEqual({ shown: true, settled: true, seated: false });
  });

  it('카메라가 비켜 갈 차들: 내 차에서 본 다른 모두의 자리', async () => {
    const { scene } = await lobby(room(3, { ai: [0] })), spots = scene.cars.cars.map((c) => c.spot), me = spots.find((s) => s.mine)!;
    expect(scene.cars.around.map((c) => [c.ahead, c.left, c.ai])).toEqual(
      spots.filter((s) => !s.mine).map((s) => [s.ahead - me.ahead, s.slot.lateral - me.slot.lateral, !s.human]),
    );
  });

  it('누군가를 빼고 출발하면 자리가 당겨진다', async () => {
    const r = room(4), { scene } = await lobby(r);
    expect(scene.departure(raceOf(r, [1, 2, 4])).seated).toBe(false);
    // 맨 뒷사람을 빼도 네 명과 세 명은 서는 자리가 다르다
    expect(scene.departure(raceOf(r, [1, 2, 3])).seated).toBe(false);
  });

  it('차고에 있거나, 어두워지는 중이거나, 배경을 바꾸는 중이거나, 굴러오는 차가 있으면 아니다', async () => {
    const r = room(2), { scene, run } = await lobby(r);
    scene.setRoom(room(3), 1);
    await run(0.5);
    expect(scene.departure(raceOf(room(3))).settled, '3번이 굴러오는 중').toBe(false);
    await run(8);
    expect(scene.departure(raceOf(room(3)))).toEqual({ shown: true, settled: true, seated: true });
    scene.setRoom(r, 1);
    await run(0.1);
    expect(scene.departure(raceOf(r)).settled, '자리를 옮기느라 어두워지는 중').toBe(false);
    await run(2);
    scene.show('garage');
    await run(1);
    expect(scene.departure(raceOf(r)).shown).toBe(false);
    let ready = true;
    const other = await lobby(r, { ready: () => ready });
    ready = false;
    expect(other.scene.departure(raceOf(r)).settled).toBe(false);
  });
});

describe('떠나는 동안', () => {
  it('AI의 차는 바로 넘기고, 친구의 차는 다 덮일 때까지 서 있다가 한 대씩 치운다. 그사이의 방 소식에는 아무 차도 움직이지 않는다', async () => {
    const r = room(3, { ai: [0] }), { scene, standing, away } = await lobby(r);
    expect(standing()).toHaveLength(3);
    expect(scene.depart()).toEqual(new Set([2, 3]));
    away(0);
    expect(standing()).toEqual([CARS[1]!.id, CARS[2]!.id]);
    scene.setRoom(running(r), 1);
    for (let k = 0; k < 30; k++) away(k / 60);
    expect(standing()).toEqual([CARS[1]!.id, CARS[2]!.id]);
    expect(scene.shade).toBe(0);
    away(0.5, [2]);
    expect(standing()).toEqual([CARS[2]!.id]);
    away(0.6, [2, 3]);
    expect(standing()).toEqual([]);
    scene.leaveNow();
    expect(scene.cars.root.visible).toBe(false);
    expect(scene.cars.cars.slice(0, 3).map((c) => c.spot.away), '달리러 나간 친구들의 자리').toEqual([false, true, true]);
  });

  it('아직 오지 않은 친구의 차는 넘길 것이 없고, 그동안 받지도 들이지도 않는다', async () => {
    const r = room(3), { scene, standing, away, asked } = await lobby(r, { load: (id) => (id === CARS[2]!.id ? new Promise(() => undefined) : Promise.resolve(fake(id))) });
    expect(scene.depart()).toEqual(new Set([2]));
    const before = asked.length;
    for (let k = 0; k < 30; k++) away(k / 30);
    expect(standing()).toEqual([CARS[1]!.id]);
    expect(asked).toHaveLength(before);
  });

  it('불빛 · 밑그늘 · 젖은 노면은 서서히 달릴 때의 것이 된다', async () => {
    const r = room(2, { ai: [0] }), { scene, away } = await lobby(r);
    const lamp = vi.spyOn(CarLamps.prototype, 'set'), shade = vi.spyOn(UnderShade.prototype, 'set');
    scene.depart();
    const at = (k: number) => {
      lamp.mockClear();
      shade.mockClear();
      away(k);
      return { lamps: lamp.mock.calls.map((c) => c[3]), shades: shade.mock.calls.map((c) => c[3]), streak: ROAD_STAGE_UNIFORMS.uLampStreak.value };
    };
    const first = at(0), half = at(0.5), last = at(1);
    expect(first.lamps).toEqual([1, 1, 1]);
    expect(first.shades).toEqual([1, 1, 1]);
    expect(half.lamps.every((v) => v > 0.3 && v < 0.7)).toBe(true);
    expect([...last.lamps, ...last.shades]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(half.streak).toBeGreaterThan(first.streak);
    expect(last.streak).toBe(1);
  });

  it('이름표는 차를 따라가며 옅어지고 사라진다', async () => {
    const { scene, away, mine, tagged, visible } = await lobby(room(2)), cam = new PerspectiveCamera();
    scene.depart();
    away(0);
    scene.label(cam, 1280, 720, mine, 0.5);
    expect(tagged.mock.lastCall![0].shade).toBe(0.5);
    scene.leaveNow();
    expect(visible).toHaveBeenLastCalledWith(false);
  });

  it('떠나는 사이에 방이 없어지면 떠난 뒤 모두 치워져 있다', async () => {
    const { scene, standing, away } = await lobby(room(3)), left = vi.fn();
    scene.depart();
    away(0.3);
    scene.setRoom(null, 0, left);
    expect(left).toHaveBeenCalledOnce();
    away(0.4);
    expect(standing()).toHaveLength(2);
    scene.leaveNow();
    expect([scene.active, scene.joined, scene.cars.cars.length]).toEqual([false, false, 0]);
  });

  it('넘겨 준 차는 떠난 뒤 제자리에 되돌아와 있다: 먼저 포기하고 돌아오면 달리는 친구의 자리만 비어 있다', async () => {
    const r = room(3, { ai: [0] }), { scene, standing, away, run } = await lobby(r);
    scene.depart();
    away(0.5, [2, 3]);
    expect(standing()).toEqual([]);
    scene.leaveNow();
    const race = raceOf(r);
    race.runners[1]!.out = true; // 2번도 포기했다
    scene.setRoom({ ...running(r), race }, 1);
    scene.show('room');
    await run(1);
    expect(standing()).toHaveLength(2);
    expect(standing()).toContain(CARS[1]!.id);
  });

  it('돌아오면 어두운 채로 시작해 떠나는 사이에 바뀐 방의 모습이다', async () => {
    const r = room(3), { scene, standing, away, run } = await lobby(r);
    scene.depart();
    away(0.3);
    const less = room(2);
    scene.setRoom(running(less), 1);
    away(0.6);
    expect(standing()).toHaveLength(2);
    scene.leaveNow();
    scene.setRoom(less, 1);
    scene.show('room');
    await run(1 / 60);
    expect(scene.shade).toBe(1);
    await run(2);
    expect(standing()).toEqual([CARS[1]!.id]);
  });
});
