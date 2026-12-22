import { Group, PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { TRACKS } from '../../data/tracks';
import type { RoomView } from '../../online/room/protocol';
import { roomGrid, type GridSlot } from '../../sim/race/roomGrid';
import { buildTrack } from '../../sim/track/track';
import { MenuStage, openSide, stageCar } from '../menuStage';
import type { SceneCar } from './roomCars';
import { RoomScene, viewOf } from './roomScene';

const def = TRACKS.find((t) => t.id === 'coast')!, track = buildTrack(def.layout);
const room = (n: number, more: Partial<RoomView> = {}): RoomView => ({
  code: '482913', hostId: 1, phase: 'lobby', raceNo: 0, config: { trackId: 'coast', laps: 2, timeOfDay: 'day', weather: 'clear', classes: null },
  seats: Array.from({ length: n }, (_, i) => ({ id: i + 1, nick: `p${i + 1}`, slot: i + 1, carId: CARS[i]!.id, paint: null, carClass: 'S', wins: 0, ready: false, away: null, pct: null, lost: false, build: '2.1' })),
  grid: Array.from({ length: n }, (_, i) => i + 1), ai: [], race: null, results: null, ...more,
});
const fake = (): SceneCar => {
  const root = new Group(), body = new Group();
  root.add(body);
  return { root, body, spec: {} as SceneCar['spec'], wheels: [], exhausts: [], updateWheels: () => undefined, setLights: () => undefined, setEnvironment: () => undefined, dispose: () => undefined };
};

function bench() {
  const stage = new MenuStage('main'), sat: GridSlot[] = [], draws = vi.fn();
  stage.setRoom(openSide(0, 16, 16));
  stage.setCar(stageCar(CARS[0]!), true);
  stage.update(0, 16 / 9);
  const scene = new RoomScene({ stage, load: () => Promise.resolve(fake()), spare: fake, sit: (slot) => void sat.push(slot), tags: { setVisible: draws, update: () => undefined } });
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
  return { stage, scene, sat, run, draws };
}
const slot = (n: number, i: number): GridSlot => roomGrid(n, 0, def.startS, track.length).humans[i]!;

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
