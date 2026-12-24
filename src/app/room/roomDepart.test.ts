import { AdditiveBlending, BoxGeometry, BufferAttribute, Frustum, Group, Matrix4, Mesh, MeshBasicMaterial, MeshDepthMaterial, PerspectiveCamera, type Object3D } from 'three';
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
import { Rehearsal } from './roomDepart';
import { RoomScene } from './roomScene';

/** 대기실에서 판으로: 서 있던 차를 달릴 차에 넘기고 떠난다. */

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

/** 한 프레임 그린다: 보이는 메시마다 three가 하는 대로 알린다. 돌려주는 것 = 그린 재질의 이름. */
const drawn = (root: Object3D): string[] => {
  const seen: Mesh[] = [];
  root.traverseVisible((o) => void (((o as Mesh).material as MeshBasicMaterial | undefined)?.name && seen.push(o as Mesh)));
  return seen.map((m) => (m.onAfterRender(...([renderer] as unknown as Parameters<Mesh['onAfterRender']>)), (m.material as MeshBasicMaterial).name));
};
/** 재질마다 지어 둔 셰이더(없으면 아직 짓지 않았다). */
const programs = new Map<unknown, { id: number }>();
const renderer = { properties: { get: (m: unknown) => ({ currentProgram: programs.get(m) }) } };
/** 셰이더(id)를 지어 둔 것. */
const built = (name: string, id: number, to: (m: Mesh) => void = () => undefined): Mesh => {
  const m = part(name);
  programs.set(m.material, { id });
  to(m);
  return m;
};
const listening = (m: Mesh): number => (m.geometry as unknown as { _listeners?: Record<string, unknown[]> })._listeners?.['dispose']?.length ?? 0;
const part = (name: string): Mesh => new Mesh(new BoxGeometry(), Object.assign(new MeshBasicMaterial(), { name }));

/** 차마다 마지막으로 지운 만큼(0 = 온전하다). */
const melted = new Map<string, number>();
const fake = (name = 'mine'): SceneCar => {
  const root = new Group(), body = new Group();
  root.name = name;
  root.add(body);
  return { root, body, spec: {} as SceneCar['spec'], wheels: [], exhausts: [], updateWheels: () => undefined, setLights: () => undefined, setEnvironment: () => undefined, dispose: () => undefined, melt: (k) => void melted.set(name, k), dots: () => [part(`${name}:a`), part(`${name}:b`)] };
};

/** 내가 1번인 대기실이 다 밝아진 때. */
async function lobby(r: RoomView, { load = (id: string) => Promise.resolve(fake(id)), ready = (): boolean => true, rehearsed = (): boolean => true, after = 2, draw = true } = {}) {
  const stage = new MenuStage('main'), tagged = vi.fn<CarTags['update']>(), visible = vi.fn();
  stage.setRoom(openSide(0, 16, 16));
  stage.setCar(stageCar(CARS[0]!), true);
  const asked: string[] = [];
  const scene = new RoomScene({
    stage, spare: (s) => fake(`spare:${s.id}`), sit: () => undefined, ready, rehearsed, tags: { setVisible: visible, update: tagged },
    load: (s) => (asked.push(s.id), load(s.id)),
  });
  scene.cars.setPlace({ track, startS: def.startS });
  const mine = { model: fake(), spec: CARS[0]! };
  const run = async (seconds: number): Promise<void> => {
    for (let t = 0; t < seconds; t += 1 / 60) {
      scene.frame(1 / 60, mine);
      if (draw) drawn(scene.cars.root);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    }
  };
  scene.setRoom(r, 1);
  scene.show('room');
  await run(after);
  const standing = (): string[] => scene.cars.root.children.filter((c) => !c.name.startsWith('lamps')).map((c) => c.name);
  /** 떠나는 프레임. rising = 반투명한 차가 떠오르기 시작한 사람들. */
  const away = (k: number, rising: readonly number[] = []): void => scene.departFrame(1 / 60, mine, k, (id) => rising.includes(id));
  return { scene, run, standing, away, mine, tagged, visible, asked };
}

afterEach(() => (melted.clear(), void vi.restoreAllMocks()));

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

  it('떠나며 처음 그릴 것을 다 그려 두기 전이면 아니다: 도는 첫머리가 멈칫한다. 마지막 차가 선 순간 출발하면 짧은 어둠이 가린다', async () => {
    const r = room(3), { scene } = await lobby(r, { draw: false }), settled = (): boolean => scene.departure(raceOf(r)).settled;
    const seen: boolean[] = [settled()];
    for (let i = 0; i < 4; i++) (drawn(scene.cars.root), seen.push(settled()));
    expect(seen).toEqual([false, false, false, false, true]);
  });

  it('달릴 때의 반투명한 차를 다 그려 두기 전에도 아니다. 다만 대기실을 밝히는 것은 그것을 기다리지 않는다', async () => {
    let rehearsed = false;
    const r = room(3), { scene } = await lobby(r, { rehearsed: () => rehearsed });
    expect(scene.departure(raceOf(r))).toEqual({ shown: true, settled: false, seated: true });
    expect(scene.shade).toBe(0);
    rehearsed = true;
    expect(scene.departure(raceOf(r)).settled).toBe(true);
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

describe('떠나며 처음 그릴 것을 미리 그려 두기', () => {
  it('한 프레임에 하나씩, 저마다 한 번만 그린다. 가려 두면 다시 보일 때까지 기다린다', () => {
    const r = new Rehearsal(), stage = new Group();
    stage.add(r.root);
    r.add([part('a'), part('b')]);
    const sizes = (): boolean => (r.root.children[0] as Mesh).geometry.boundingBox !== null;
    expect([sizes(), drawn(stage), sizes(), drawn(stage)], '모션 블러가 재는 크기도 함께').toEqual([true, ['a'], true, ['b']]);
    expect(drawn(stage)).toEqual([]);
    stage.visible = false;
    r.add([part('c')]);
    expect(drawn(stage)).toEqual([]);
    r.add([part('d')]);
    stage.visible = true;
    expect([drawn(stage), drawn(stage), drawn(stage)]).toEqual([['c'], ['d'], []]);
  });

  it('그리기 전에 버려진 것은 그리지 않는다: 그리면 그래픽 카드에 다시 올라가 남는다', () => {
    const r = new Rehearsal(), [a, b, c, d] = ['a', 'b', 'c', 'd'].map(part) as [Mesh, Mesh, Mesh, Mesh];
    r.add([a, b, c, d]);
    a.geometry.dispose(); // 차를 바꿨다(그릴 차례에)
    (c.material as MeshBasicMaterial).dispose(); // 나갔다(기다리던 것)
    expect([drawn(r.root), drawn(r.root), drawn(r.root)]).toEqual([['b'], ['d'], []]);
    // 그린 뒤에는 귀를 남기지 않는다: 원본을 나눠 쓰는 모양은 방을 나가도 남는다
    const heard = vi.spyOn(r.root, 'add');
    for (const m of [a, b, c, d]) (m.geometry.dispose(), (m.material as MeshBasicMaterial).dispose());
    expect(heard).not.toHaveBeenCalled();
    expect([a, b, c, d].map(listening)).toEqual([0, 0, 0, 0]);
  });

  it('모양이 이미 나와 있으면 그래픽 카드가 따로 짓는 것(셰이더 × 정점 구성 × 섞는 법 × 그림자)마다 한 번만: 여덟 명 방에서 줄이 절반으로 준다', () => {
    const r = new Rehearsal(), all = (): string[] => Array.from({ length: 9 }, () => drawn(r.root)).flat();
    const same = built('같다', 1);
    r.add([
      built('a', 1), same, built('다른 셰이더', 2), built('그림자', 1, (m) => (m.castShadow = true)),
      built('섞는 법', 1, (m) => ((m.material as MeshBasicMaterial).blending = AdditiveBlending)),
      built('정점 칸 수', 1, (m) => m.geometry.setAttribute('uv', new BufferAttribute(new Float32Array(72), 3))),
      built('정점 숫자', 1, (m) => m.geometry.setAttribute('uv', new BufferAttribute(new Int16Array(48), 2, true))),
      part('짓지 않은 것'), part('이것도'),
    ], true);
    expect(all()).toEqual(['a', '다른 셰이더', '그림자', '섞는 법', '정점 칸 수', '정점 숫자', '짓지 않은 것', '이것도']);
    expect(listening(same)).toBe(0);
    // 나중에 온 차도. 처음 나오는 모양은 올려야 하니 거르지 않는다
    r.add([built('뒤에 온 같은 것', 2), built('뒤에 온 새것', 3)], true);
    expect(all()).toEqual(['뒤에 온 새것']);
    const fresh = built('처음 나오는 모양', 1);
    r.add([fresh, built('그 모양을 다른 재질로', 1, (m) => (m.geometry = fresh.geometry)), built('셰이더도 다르다', 4, (m) => (m.geometry = fresh.geometry))]);
    expect(all()).toEqual(['처음 나오는 모양', '셰이더도 다르다']);
  });

  it('카메라가 어디를 보든 화면에 나오지 않지만 걸러지지는 않는다', () => {
    const r = new Rehearsal(), cam = new PerspectiveCamera(75, 16 / 9, 0.1, 5000);
    r.add([part('a'), Object.assign(part('b'), { castShadow: true, customDepthMaterial: new MeshDepthMaterial() })]);
    const box = r.root.children[0] as Mesh;
    r.root.updateMatrixWorld(true);
    expect([box.frustumCulled, box.castShadow]).toEqual([false, false]);
    for (const [x, y, z] of [[1, 0, 0], [0, -1, 0.01], [0, 1, 0.01], [-1, -1, 1]] as const) {
      cam.position.set(300, 12, -900);
      cam.lookAt(300 + x, 12 + y, -900 + z);
      cam.updateMatrixWorld();
      expect(new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)).intersectsObject(box)).toBe(false);
    }
    drawn(r.root);
    const next = r.root.children[0] as Mesh;
    expect([next.castShadow, next.customDepthMaterial], '그림자를 드리우는 것은 그림자도').toEqual([true, expect.any(MeshDepthMaterial)]);
  });

  it('대기실에 선 친구와 AI의 차마다 한 번씩: 둘 다 달리다 지워진다. 굴러오는 차가 있는 동안은 기다린다', async () => {
    const { scene, run } = await lobby(room(2, { ai: [0] }), { draw: false }), root = scene.cars.root, two = CARS[1]!.id, three = CARS[2]!.id;
    const ai = scene.cars.cars.find((c) => !c.spot.human)!.spot.spec.id;
    const all = (): string[] => Array.from({ length: 8 }, () => drawn(root)).flat();
    expect(all()).toEqual([two, ai].flatMap((id) => [`${id}:a`, `${id}:b`]));
    scene.setRoom(room(3, { ai: [0] }), 1);
    await run(0.5);
    expect(all()).toEqual([]);
    await run(8);
    expect(all()).toEqual([`${three}:a`, `${three}:b`]);
    await run(1);
    expect(all()).toEqual([]);
  });

  it('부딪히는 방의 친구 차는 지우지 않는다: 그 차의 것은 달릴 차가 그린다. 통과하는 방으로 바꾸면 그때 그린다', async () => {
    const bump = (on: boolean) => ({ config: { ...room(2).config, bump: on } }), { scene, run } = await lobby(room(2, bump(true)), { draw: false });
    const all = (): string[] => Array.from({ length: 4 }, () => drawn(scene.cars.root)).flat();
    expect(all()).toEqual([]);
    scene.setRoom(room(2, bump(false)), 1);
    await run(0.1);
    expect(all()).toEqual([`${CARS[1]!.id}:a`, `${CARS[1]!.id}:b`]);
  });

  it('달릴 단단한 차: 가벼운 버전의 온전한 모습과 지우는 모습, 가까운 버전도 쓰면 그것까지. 차는 그대로 남는다', () => {
    const racer = (near: boolean) => {
      const root = new Group(), parts = { 가까운: part('가까운'), 가벼운: part('가벼운') };
      root.add(parts.가까운, parts.가벼운);
      root.visible = false;
      const car = {
        root, near: !near,
        setNear: (on: boolean) => void Object.assign(car, { near: (parts.가까운.visible = on) }, void (parts.가벼운.visible = !on)),
        dots: () => [part(`${car.near ? '가까운' : '가벼운'} 지우기`)],
      };
      car.setNear(near);
      return car;
    };
    for (const near of [true, false]) {
      const r = new Rehearsal(), car = racer(near);
      r.addRacer(car as never);
      expect(Array.from({ length: 6 }, () => drawn(r.root)).flat()).toEqual(['가벼운', '가벼운 지우기', ...(near ? ['가까운', '가까운 지우기'] : [])]);
      expect([car.near, car.root.visible]).toEqual([near, false]);
    }
  });

  it('서 있는 차의 모양은 이미 나와 있다: 앞 친구의 차와 셰이더가 같으면 다시 그리지 않는다', async () => {
    const load = (id: string): Promise<SceneCar> => Promise.resolve({ ...fake(id), dots: () => [built(`${id}:도장`, 91), built(`${id}:바퀴`, id === CARS[1]!.id ? 92 : 93)] });
    const { scene } = await lobby(room(3), { load, draw: false }), all = Array.from({ length: 5 }, () => drawn(scene.cars.root)).flat();
    expect(all).toEqual([`${CARS[1]!.id}:도장`, `${CARS[1]!.id}:바퀴`, `${CARS[2]!.id}:바퀴`]);
  });

  it('방에 들어와 아직 어두울 때부터: 밝아지자마자 출발해도 남은 것이 없다', async () => {
    let lit = false;
    const { scene, run } = await lobby(room(3), { ready: () => lit, after: 0.4, draw: false }), names: string[] = [];
    for (let i = 0; i < 6; i++) (await run(1 / 60), names.push(...drawn(scene.cars.root)));
    expect([scene.shade, names]).toEqual([1, [CARS[1]!.id, CARS[2]!.id].flatMap((id) => [`${id}:a`, `${id}:b`])]);
    lit = true;
    await run(2);
    expect([scene.shade, drawn(scene.cars.root)]).toEqual([0, []]);
  });
});

describe('떠나는 동안', () => {
  it('AI의 차는 바로 넘기고, 친구의 차는 그대로 서 있다. 그사이의 방 소식에는 아무 차도 움직이지 않는다', async () => {
    const r = room(3, { ai: [0] }), { scene, standing, away } = await lobby(r);
    expect(standing()).toHaveLength(3);
    expect(scene.depart()).toEqual(new Set([2, 3]));
    away(0);
    expect(standing()).toEqual([CARS[1]!.id, CARS[2]!.id]);
    scene.setRoom(running(r), 1);
    for (let k = 0; k < 30; k++) away(k / 60);
    expect(standing()).toEqual([CARS[1]!.id, CARS[2]!.id]);
    expect([...melted.values()].every((k) => k === 0)).toBe(true);
    expect(scene.shade).toBe(0);
    scene.leaveNow();
    expect(scene.cars.root.visible).toBe(false);
    expect(scene.cars.cars.slice(0, 3).map((c) => c.spot.away), '달리러 나간 친구들의 자리').toEqual([false, true, true]);
  });

  it('달릴 차가 떠오르기 시작한 친구의 차부터 0.45초 동안 지워 치운다. 늦게 받은 친구의 차는 그때까지 온전하다', async () => {
    const { scene, standing, away } = await lobby(room(3)), [two, three] = [CARS[1]!.id, CARS[2]!.id];
    scene.depart();
    const seen: number[] = [];
    for (let k = 0; k < 26; k++) {
      away(0.2, [2]);
      seen.push(melted.get(two)!);
    }
    expect(seen[0]).toBeLessThan(0.02);
    expect(seen[13]).toBeGreaterThan(0.4);
    expect(seen[13]).toBeLessThan(0.6);
    seen.reduce((was, now) => (expect(now).toBeGreaterThan(was), expect(now - was).toBeLessThan(0.08), now));
    expect([standing(), melted.get(three) ?? 0]).toEqual([[two, three], 0]);
    for (let k = 0; k < 4; k++) away(0.3, [2]);
    expect(standing()).toEqual([three]);
    for (let k = 0; k < 30; k++) away(0.6, [2, 3]);
    expect(standing()).toEqual([]);
  });

  it('부딪히는 방에서는 지우지 않는다: 달릴 차가 선 그 프레임에 바꾸고, 그때까지는 그대로 서 있다', async () => {
    const r = room(3, { ai: [0], config: { ...room(3).config, bump: true } }), { scene, standing, away } = await lobby(r), [two, three] = [CARS[1]!.id, CARS[2]!.id];
    expect(scene.depart()).toEqual(new Set([2, 3]));
    expect(standing()).toEqual([two, three]);
    away(0, [2]);
    expect(standing()).toEqual([three]);
    away(0.1, [2, 3]);
    expect(standing()).toEqual([]);
    expect([...melted.values()].every((k) => k === 0)).toBe(true);
    scene.leaveNow();
    expect(standing(), '돌아오면 다시 서 있다').toHaveLength(3);
  });

  it('아직 오지 않은 친구의 차는 넘길 것이 없고, 그동안 받지도 들이지도 않는다', async () => {
    const r = room(3), { scene, standing, away, asked } = await lobby(r, { load: (id) => (id === CARS[2]!.id ? new Promise(() => undefined) : Promise.resolve(fake(id))) });
    expect(scene.depart()).toEqual(new Set([2]));
    const before = asked.length;
    for (let k = 0; k < 30; k++) away(k / 30);
    expect(standing()).toEqual([CARS[1]!.id]);
    expect(asked).toHaveLength(before);
  });

  it('내 차와 AI의 불빛 · 밑그늘 · 젖은 노면은 떠난 만큼 달릴 때의 것이 되고, 친구의 불빛과 밑그늘은 차와 함께 꺼진다', async () => {
    const { scene, away } = await lobby(room(2, { ai: [0] }));
    const lamp = vi.spyOn(CarLamps.prototype, 'set'), shade = vi.spyOn(UnderShade.prototype, 'set');
    scene.depart();
    /** 자리 차례: 나, 친구, AI. */
    const at = (k: number) => {
      lamp.mockClear();
      shade.mockClear();
      away(k, [2]);
      return { lamps: lamp.mock.calls.map((c) => c[3]), shades: shade.mock.calls.map((c) => c[3]), streak: ROAD_STAGE_UNIFORMS.uLampStreak.value };
    };
    const first = at(0);
    for (const got of [first.lamps, first.shades]) expect(got).toEqual([1, expect.closeTo(1, 1), 1]);
    for (let k = 1; k < 14; k++) at(0.1);
    const early = at(0.1), left = 1 - melted.get(CARS[1]!.id)!;
    expect(left).toBeGreaterThan(0.3);
    expect(left).toBeLessThan(0.7);
    for (const got of [early.lamps, early.shades]) expect(got).toEqual([0.9, expect.closeTo(0.9 * left, 5), 0.9]);
    for (let k = 0; k < 20; k++) at(0.3);
    const half = at(0.5), last = at(1);
    expect(half.lamps).toEqual([0.5, 0, 0.5]);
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
    for (let k = 0; k < 30; k++) away(0.5, [2]);
    for (let k = 0; k < 10; k++) away(0.6, [2, 3]);
    expect(standing()).toEqual([CARS[2]!.id]);
    scene.leaveNow();
    expect([melted.get(CARS[1]!.id), melted.get(CARS[2]!.id)], '지우던 차도 다시 온전하다').toEqual([0, 0]);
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
