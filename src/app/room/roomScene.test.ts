import { Group, PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { TRACKS } from '../../data/tracks';
import type { RoomView } from '../../online/room/protocol';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import { buildTrack } from '../../sim/track/track';
import type { CarTags } from '../../ui/online/carTags';
import { MenuStage, openSide, stageCar } from '../menuStage';
import type { SceneCar } from './roomCars';
import { RoomScene, viewOf } from './roomScene';

const def = TRACKS.find((t) => t.id === 'coast')!, track = buildTrack(def.layout);
const room = (n: number, more: Partial<RoomView> = {}): RoomView => ({
  code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null },
  seats: Array.from({ length: n }, (_, i) => ({ id: i + 1, nick: `p${i + 1}`, slot: i + 1, carId: CARS[i]!.id, paint: null, carClass: 'S', wins: 0, ready: false, away: null, pct: null, lost: false, build: '2.1' })),
  grid: Array.from({ length: n }, (_, i) => i + 1), ai: [], race: null, results: null, resultsUntil: null, ...more,
});
const fake = (): SceneCar => {
  const root = new Group(), body = new Group();
  root.add(body);
  return { root, body, spec: {} as SceneCar['spec'], wheels: [], exhausts: [], updateWheels: () => undefined, setLights: () => undefined, setEnvironment: () => undefined, dispose: () => undefined };
};

function bench(ready?: () => boolean, load: () => Promise<SceneCar> = () => Promise.resolve(fake())) {
  const stage = new MenuStage('main'), sat: GridSlot[] = [], draws = vi.fn(), tagged = vi.fn<CarTags['update']>();
  stage.setRoom(openSide(0, 16, 16));
  stage.setCar(stageCar(CARS[0]!), true);
  stage.update(0, 16 / 9);
  const scene = new RoomScene({ stage, load, spare: fake, sit: (slot) => void sat.push(slot), tags: { setVisible: draws, update: tagged }, ...(ready && { ready }) });
  scene.cars.setPlace({ track, startS: def.startS });
  const mine = { model: fake(), spec: CARS[0]! };
  const run = async (seconds: number, each: () => void = () => undefined): Promise<void> => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      scene.frame(1 / 60, mine);
      stage.update(1 / 60, 16 / 9);
      each();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    }
  };
  return { stage, scene, sat, run, draws, tagged };
}
const slot = (n: number, i: number, startS = def.startS): GridSlot => roomGrid(n, 0, startS, track.length).humans[i]!;
/** 그 사람이 나간 방. */
const without = (r: RoomView, id: number): RoomView => {
  const seats = r.seats.filter((s) => s.id !== id);
  return { ...r, seats, hostId: seats[0]!.id, grid: r.grid.filter((g) => g !== id) };
};

describe('화면마다 방의 장면', () => {
  it('대기실과 방의 레이스 설정은 모두 함께, 차고는 내 차만, 구도가 없는 화면은 그대로', () => {
    expect(['room', 'setup', 'garage', 'main', 'quality', 'results'].map(viewOf)).toEqual(['together', 'together', 'alone', 'alone', null, null]);
  });
});

describe('방의 장면', () => {
  it('대기실이 열리면 어두워진 사이에 자리와 구도를 함께 바꾼다', async () => {
    const { scene, stage, sat, run } = bench();
    scene.setRoom(room(3), 2);
    expect(scene.show('room')).toBe(true);
    expect(stage.screen).toBe('main');
    let shade = 0;
    await run(1.5, () => {
      if (stage.screen === 'main') expect(scene.shade).toBeLessThan(1);
      shade = Math.max(shade, scene.shade);
    });
    expect(shade).toBe(1);
    expect(scene.shade).toBe(0);
    expect(stage.screen).toBe('room');
    expect(stage.moving).toBe(false);
    expect(sat).toEqual([slot(3, 1)]);
  });

  it('방에 들어서도 대기실이 어두워질 때까지 내 차는 혼자 하는 자리에 그대로 있다', async () => {
    const { scene, sat, run } = bench();
    expect(scene.joined).toBe(false);
    scene.setRoom(room(3), 2);
    expect(scene.joined).toBe(true);
    await run(0.5);
    expect([sat, scene.myLight]).toEqual([[], null]);
    scene.show('room');
    let seen = 0;
    await run(1.5, () => {
      if (sat.length > seen) expect(scene.shade).toBe(1);
      seen = sat.length;
    });
    expect(sat).toEqual([slot(3, 1)]);
  });

  it('배경이 방의 트랙과 시간대로 바뀔 때까지 어두운 채로 기다린다. 끝내 바뀌지 않아도 밝아진다', async () => {
    let ready = false;
    const { scene, run } = bench(() => ready);
    scene.setRoom(room(1), 1);
    scene.show('room');
    await run(0.8);
    expect(scene.shade).toBe(1);
    ready = true;
    await run(0.6);
    expect(scene.shade).toBe(0);
    scene.show('garage');
    await run(1);
    ready = false;
    scene.show('room');
    await run(2.5);
    expect(scene.shade).toBe(0);
  });

  it('내 차의 전조등은 대기실이 보이는 동안만 준비했는지를 말한다. 차고에서는 시간대를 따른다', async () => {
    const { scene, run } = bench();
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1.5);
    expect(scene.myLight).toBe(1);
    scene.setRoom({ ...room(2), hostId: 2 }, 1);
    await run(1);
    expect(scene.myLight).toBe(0);
    scene.show('garage');
    await run(1);
    expect(scene.myLight).toBeNull();
  });

  it('차고로 가면 친구 차를 치우고 내 차만 비춘다. 돌아오면 다시 모두 함께다', async () => {
    const { scene, stage, run } = bench();
    scene.setRoom(room(3), 1);
    scene.show('room');
    await run(1.5);
    scene.show('garage');
    await run(0.8);
    expect(stage.screen).toBe('garage');
    expect(scene.cars.root.visible).toBe(false);
    scene.show('room');
    await run(1);
    expect(stage.screen).toBe('room');
    expect(scene.cars.root.visible).toBe(true);
    // 방의 레이스 설정 · 품질 안내로 가도 장면은 그대로다
    scene.show('setup');
    scene.show('quality');
    await run(0.3);
    expect(scene.shade).toBe(0);
    expect(stage.screen).toBe('room');
  });

  it('밝은 동안에는 내 자리를 옮기지 않는다', async () => {
    const { scene, sat, run } = bench();
    scene.setRoom(room(3), 3);
    scene.show('room');
    await run(1.5);
    const r = room(3);
    scene.setRoom({ ...r, hostId: 2, seats: r.seats.slice(1), grid: [2, 3] }, 3);
    let seen = sat.length;
    await run(1, () => {
      if (sat.length > seen) expect(scene.shade).toBe(1);
      seen = sat.length;
    });
    expect(sat.at(-1)).toEqual(slot(2, 1));
  });

  it('차고에 있는 동안 사람이 드나들어 내 자리가 바뀌어도 앉은 자리 그대로다. 대기실로 돌아오는 어두운 사이에 옮긴다', async () => {
    const { scene, stage, sat, run } = bench();
    scene.setRoom(room(5), 5);
    scene.show('room');
    await run(1.5);
    scene.show('garage');
    // 어두워지기 전에 바뀌어도, 다 바뀐 뒤에 바뀌어도
    scene.setRoom(without(room(5), 4), 5);
    await run(1);
    const less = without(without(room(5), 4), 1);
    scene.setRoom(less, 5);
    await run(0.5);
    expect(sat).toEqual([slot(5, 4)]);
    // 차를 바꾸면 그 자리에 다시 앉는다
    scene.resit();
    await run(0.1);
    expect(sat).toEqual([slot(5, 4), slot(5, 4)]);
    expect([stage.screen, scene.shade]).toEqual(['garage', 0]);
    scene.show('room');
    let seen = sat.length;
    await run(1.5, () => {
      if (sat.length > seen) expect(scene.shade).toBe(1);
      seen = sat.length;
    });
    expect(sat.slice(2)).toEqual([slot(3, 2)]);
    expect(stage.screen).toBe('room');
  });

  it('차고에 있는 동안 트랙이 바뀌거나 판이 시작되면 옛 자리를 잊는다', async () => {
    const { scene, sat, run } = bench();
    scene.setRoom(room(3), 3);
    scene.show('room');
    await run(1.5);
    scene.show('garage');
    await run(1);
    scene.setRoom(without(room(3), 1), 3);
    scene.setPlace({ track, startS: def.startS + 100 });
    await run(0.1);
    expect(sat.at(-1), '새 트랙의 지금 자리').toEqual(slot(2, 1, def.startS + 100));
    scene.leaveNow();
    const before = sat.length;
    scene.setRoom(room(3), 3);
    scene.show('room');
    await run(1.5);
    expect(sat.slice(before)).toEqual([slot(3, 2, def.startS + 100)]);
  });

  it('차고에서 방을 나갔다가 다른 방의 차고에 가도 옛 자리로 끌려가지 않는다', async () => {
    const { scene, sat, run } = bench();
    scene.setRoom(room(5), 5);
    scene.show('room');
    await run(1.5);
    scene.show('garage');
    await run(1);
    scene.setRoom(null, 0);
    scene.show('main');
    await run(1);
    const before = sat.length;
    scene.setRoom(room(2), 1);
    scene.show('garage');
    await run(1);
    scene.resit();
    await run(0.1);
    expect(sat.slice(before), '대기실을 보기 전에는 혼자 하는 자리다').toEqual([]);
    scene.show('room');
    await run(1.5);
    expect(sat.slice(before)).toEqual([slot(2, 0)]);
  });

  it('판 도중에 방에서 빠졌으면 다음 방의 대기실은 처음처럼 서서히 어두워진다', async () => {
    const { scene, run } = bench();
    scene.setRoom(room(3), 1);
    scene.show('room');
    await run(1.5);
    scene.leaveNow();
    scene.setRoom(null, 0);
    scene.show('friends');
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1 / 60, () => expect(scene.shade).toBeLessThan(0.1));
  });

  it('resit: 차를 바꿔 자리를 벗어난 내 차를 어둡게 하지 않고 다시 앉힌다', async () => {
    const { scene, sat, stage, run } = bench();
    scene.setRoom(room(3), 2);
    scene.show('room');
    await run(1.5);
    scene.resit();
    await run(0.1);
    expect(sat).toEqual([slot(3, 1), slot(3, 1)]);
    expect(scene.shade).toBe(0);
    expect(stage.moving).toBe(false);
  });

  it('방이 아니면 아무것도 하지 않는다: 화면은 Game이 하던 대로 바꾼다', async () => {
    const { scene, stage, sat, run } = bench();
    for (const s of ['main', 'garage', 'setup', 'friends']) expect(scene.show(s)).toBe(false);
    await run(0.2);
    expect(sat).toEqual([]);
    expect(stage.screen).toBe('main');
    expect(scene.shade).toBe(0);
  });

  it('방에서 나가면 어두워진 사이에 치우고 그 화면의 구도로 돌아간다', async () => {
    const { scene, stage, run } = bench();
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1.5);
    let left = 0;
    scene.setRoom(null, 0, () => left++);
    expect(scene.show('friends')).toBe(true);
    expect(left).toBe(0);
    await run(1);
    expect(left).toBe(1);
    expect(stage.screen).toBe('main');
    expect(scene.cars.party).toEqual([]);
    expect(scene.show('main')).toBe(false);
  });

  it('나간 직후 어두워지는 사이에 다시 들어가면 새 방을 그대로 둔다', async () => {
    const { scene, stage, run } = bench();
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1.5);
    let left = 0;
    scene.setRoom(null, 0, () => left++);
    scene.show('friends');
    await run(0.05);
    scene.setRoom(room(3), 1);
    scene.show('room');
    await run(1.5);
    expect(scene.cars.party).toHaveLength(3);
    expect(scene.cars.root.visible).toBe(true);
    expect(stage.screen).toBe('room');
    expect(left, '혼자 하는 그리드로 되돌리지 않는다').toBe(0);
  });

  it('어두워지는 사이에 화면이 또 바뀌면 마지막 화면의 구도가 된다(방을 나가며 · 방 안에서)', async () => {
    const { scene, stage, run } = bench();
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1.5);
    scene.show('main');
    await run(0.05);
    expect(scene.show('garage')).toBe(true);
    expect(stage.screen, '밝은 동안에는 그대로다').toBe('room');
    await run(1);
    expect(stage.screen).toBe('garage');
    scene.show('room');
    await run(1.5);
    scene.setRoom(null, 0);
    scene.show('friends');
    await run(0.05);
    expect(scene.active, '아직 친구들의 차가 서 있다').toBe(true);
    expect(scene.show('garage')).toBe(true);
    expect(stage.screen).toBe('room');
    await run(1);
    expect(stage.screen).toBe('garage');
    expect(scene.active).toBe(false);
    expect(scene.show('main')).toBe(false);
  });

  it('active: 방의 장면을 맡은 동안만 참이다', async () => {
    const { scene, run } = bench();
    expect(scene.active).toBe(false);
    scene.setRoom(room(2), 1);
    expect(scene.active, '아직 방의 화면이 아니다').toBe(false);
    scene.show('room');
    expect(scene.active).toBe(true);
    await run(1.5);
    scene.show('garage');
    await run(1);
    expect(scene.active, '차고에서도 혼자 하는 메뉴의 상대 차를 세우지 않는다').toBe(true);
  });

  it('leaveNow: 판이 시작되면 어둡게 하지 않고 그 자리에서 치운다. 돌아오면 내 차를 다시 앉힌다', async () => {
    const { scene, stage, sat, run, draws } = bench();
    scene.setRoom(room(3), 2);
    scene.show('room');
    await run(1.5);
    scene.leaveNow();
    expect(scene.shade).toBe(0);
    expect(scene.active).toBe(false);
    expect(scene.cars.root.visible).toBe(false);
    expect(draws).toHaveBeenLastCalledWith(false);
    const before = sat.length;
    expect(scene.show('room')).toBe(true);
    // 달리던 장면에서 돌아오는 길이다: 혼자 하는 자리가 비치지 않게 처음부터 어둡다
    await run(1 / 60, () => expect(scene.shade).toBe(1));
    await run(1.5);
    expect(sat.slice(before)).toEqual([slot(3, 1)]);
    expect(stage.screen).toBe('room');
    expect(scene.cars.root.visible).toBe(true);
    // 어두워지는 도중에 시작돼도 남는 일이 없다
    scene.show('garage');
    await run(0.05);
    scene.leaveNow();
    await run(0.5, () => expect(scene.shade).toBe(0));
    expect(scene.cars.root.visible).toBe(false);
  });

  it('판에서 한 번 돌아온 뒤에는 차고를 다녀와도 처음부터 어둡지 않다: 서서히 어두워진다', async () => {
    const { scene, run } = bench();
    scene.setRoom(room(3), 1);
    scene.show('room');
    await run(1.5);
    scene.leaveNow();
    scene.show('room');
    await run(1.5);
    scene.show('garage');
    await run(1);
    scene.show('room');
    await run(1 / 60, () => expect(scene.shade).toBeLessThan(0.1));
  });

  it('판이 시작되면 내 차의 자리를 놓는다: 대기실이 다시 어두워질 때까지 앉히지도 구도를 바꾸지도 않는다', async () => {
    const { scene, stage, sat, run } = bench(), framed = vi.spyOn(stage, 'setParty');
    scene.setRoom(room(3), 3);
    scene.show('room');
    await run(1.5);
    scene.leaveNow();
    const before = sat.length;
    framed.mockClear();
    // 판이 도는 사이 한 사람이 나가 내 자리가 바뀌었다. 포기하고 온 곳이 차고다(대기실을 거치지 않는다)
    scene.setRoom(without(room(3), 1), 3);
    scene.show('garage');
    await run(1);
    expect(sat.slice(before)).toEqual([]);
    expect(framed).not.toHaveBeenCalled();
    scene.show('room');
    await run(1.5);
    expect(sat.slice(before)).toEqual([slot(2, 1)]);
  });

  it('카메라가 돌지 않고 짧게 어두워지며 떠날 때(친구 차를 아직 받는 중): 다 어두워지기 전에는 구도를 바꾸지 않는다', async () => {
    const { scene, stage, run } = bench(undefined, () => new Promise(() => undefined));
    const runners = [1, 2].map((id) => ({ id, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false }));
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(6);
    expect([scene.shade, scene.cars.party.length]).toEqual([0, 2]);
    const framed = vi.spyOn(stage, 'setParty');
    scene.leaveSoon();
    scene.setRoom(room(2, { phase: 'race', race: { goAt: 0, seed: 1, poseHz: 10, runners, ai: [], aiClass: 'S', deadlineMs: null } }), 1);
    await run(0.15);
    expect(framed).not.toHaveBeenCalled();
    scene.leaveNow();
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(6);
    expect(framed.mock.lastCall![0], '돌아오면 다시 맞춘다').toHaveLength(2);
  });

  it('장면이 아직 가려져 있으면(초대 링크로 막 온 첫 화면) 처음부터 어둡다: 혼자 하는 배경이 비쳤다가 다시 어두워지지 않는다', async () => {
    const { scene, stage, run } = bench();
    scene.setRoom(room(2), 2);
    scene.show('room', true);
    await run(1 / 60, () => expect(scene.shade).toBe(1));
    await run(1.5);
    expect([stage.screen, scene.shade]).toEqual(['room', 0]);
  });

  it('달리는 중이라 비어 있는 자리에는 이름표를 달지 않는다', async () => {
    const { scene, run, tagged } = bench(), camera = new PerspectiveCamera();
    const names = (): string[] => { scene.label(camera, 1920, 1080, mine); return tagged.mock.lastCall![0].cars.map((c) => c.name); }, mine = { model: fake(), spec: CARS[0]! };
    scene.setRoom(room(3), 1);
    scene.show('room');
    await run(1.5);
    expect(names()).toEqual(['p1', 'p2', 'p3']);
    const runners = [{ id: 2, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false }];
    scene.setRoom(room(3, { phase: 'race', race: { goAt: 0, seed: 1, poseHz: 10, runners, ai: [], aiClass: 'S', deadlineMs: null } }), 1);
    await run(1);
    expect(names()).toEqual(['p1', 'p3']);
  });

  it('판에 이름이 남은 채 먼저 대기실로 나온 나: 내 차 한 대의 구도로 서고 이름표가 붙는다', async () => {
    const { scene, stage, run, tagged } = bench(), camera = new PerspectiveCamera(), framed = vi.spyOn(stage, 'setParty');
    const runners = [1, 2].map((id) => ({ id, nick: '', carId: '', paint: null, laps: 0, ms: null, bestLapMs: null, out: false }));
    scene.setRoom(room(2, { phase: 'race', race: { goAt: 0, seed: 1, poseHz: 10, runners, ai: [], aiClass: 'S', deadlineMs: null } }), 1);
    scene.show('room');
    await run(1.5);
    scene.label(camera, 1920, 1080, { model: fake(), spec: CARS[0]! });
    expect(tagged.mock.lastCall![0].cars.map((c) => c.name)).toEqual(['p1']);
    expect(framed.mock.lastCall![0]).toHaveLength(1);
  });

  it('첫 화면의 가림막이 장면을 가린 만큼 이름표도 옅다', async () => {
    const { scene, run, tagged } = bench(), camera = new PerspectiveCamera(), mine = { model: fake(), spec: CARS[0]! };
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1.5);
    const shades = [0.6, undefined].map((veil) => {
      scene.label(camera, 1920, 1080, mine, veil);
      return tagged.mock.lastCall![0].shade;
    });
    expect(shades).toEqual([0.6, 0]);
  });

  it('이름표는 대기실이 보일 때만 둔다', async () => {
    const { scene, run, draws } = bench();
    const camera = new PerspectiveCamera();
    scene.setRoom(room(2), 1);
    scene.show('room');
    await run(1);
    scene.label(camera, 1920, 1080);
    expect(draws).toHaveBeenLastCalledWith(true);
    scene.show('setup');
    scene.label(camera, 1920, 1080);
    expect(draws).toHaveBeenLastCalledWith(false);
  });
});
