import { Group, type InstancedBufferGeometry, type Mesh, Scene, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { type Conditions, resolveConditions } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
import { calibrate } from '../../sim/vehicle/calibrate';
import { Vehicle } from '../../sim/vehicle/vehicle';
import type { CarModel } from '../car/buildCar';
import { CarFx } from './carFx';

/** 배기구 뒤로 d, 위로 y(배기구 기준 m), 차 옆으로 x에 떠 있는 불길 한 점. len = 차의 앞뒤로 그려지는 길이, size = 폭, a = 진하기, blue = 파란 빛의 세기. */
interface Puff { d: number; y: number; x: number; len: number; size: number; a: number; blue: number }
interface Setup { speed: number; look?: Conditions; slope?: number; pitch?: number; pipes?: Vector3[]; pops?: number[]; nitro?: boolean; seconds?: number; fps?: number }
const PIPE = new Vector3(0.6, 0.3, -2);

beforeEach(() => {
  let s = 7;
  vi.spyOn(Math, 'random').mockImplementation(() => (s = (s * 16807) % 2147483647) / 2147483647);
});
afterEach(() => void vi.restoreAllMocks());

/** 부스트를 켠 채(pops면 끄고 팡팡만) 달린다. 프레임마다 떠 있는 불길을 차 기준으로 돌려준다(처음 0.3초는 뺀다). */
function run({ speed, look, slope = 0, pitch = 0, pipes = [PIPE, PIPE.clone().setX(-0.6)], pops, nitro = !pops, seconds = 0.8, fps = 60 }: Setup): Puff[][] {
  const scene = new Scene(), fx = new CarFx(scene, 1200), v = new Vehicle(calibrate(CARS[0]!)), dt = 1 / fps;
  const root = new Group(), body = new Group(), tilt = Math.atan(slope), frames: Puff[][] = [];
  if (look) fx.apply(look);
  root.add(body);
  root.rotation.x = -tilt;
  body.rotation.x = -pitch;
  const model = { root, body, wheels: Array.from({ length: 4 }, () => ({ x: 0, y: 0, z: 0, radius: 0.34, width: 0.3 })), exhausts: pipes } as unknown as CarModel;
  Object.assign(v.q, { nx: 0, ny: Math.cos(tilt), nz: -Math.sin(tilt) });
  v.speed = speed;
  v.vz = speed * Math.cos(tilt);
  v.vy = speed * Math.sin(tilt);
  v.nitroActive = nitro;
  const back = new Vector3(0, 0, -1).applyQuaternion(root.quaternion);
  const { glow } = (fx as unknown as { renderer: { glow: Mesh<InstancedBufferGeometry> } }).renderer;
  for (let k = 1; k <= seconds * fps; k++) {
    v.z = v.vz * dt * k;
    v.y = v.vy * dt * k;
    root.position.set(0, v.y, v.z);
    fx.update(dt, v, model, null, v.y, pops);
    if (k * dt < 0.3 && !pops) continue;
    const { geometry: g } = glow, [pos, col, vel] = ['iPos', 'iCol', 'iVel'].map((n) => g.getAttribute(n).array as Float32Array) as [Float32Array, Float32Array, Float32Array];
    root.updateMatrixWorld(true);
    frames.push(Array.from({ length: g.instanceCount }, (_, i) => {
      const at = root.worldToLocal(new Vector3(pos[i * 4]!, pos[i * 4 + 1]!, pos[i * 4 + 2]!));
      const size = pos[i * 4 + 3]!, along = new Vector3(vel[i * 3]!, vel[i * 3 + 1]!, vel[i * 3 + 2]!), fast = along.length();
      // 셰이더(particleRenderer)의 모양: iVel 쪽으로 speed × 0.035만큼 길다. 비스듬하면 차의 앞뒤로는 그만큼 짧다.
      const len = size + (fast > 0.5 ? fast * 0.035 * Math.abs(along.normalize().dot(back)) : 0);
      return { d: PIPE.z - at.z, y: at.y - PIPE.y, x: at.x, len, size, a: col[i * 4 + 3]!, blue: col[i * 4 + 2]! };
    }));
  }
  return frames;
}
/** 그 자리의 밝기: 셰이더의 둥근 빛을 길이 방향으로 더한 값. */
const glowAt = (puffs: Puff[], d: number): number => puffs.reduce((sum, p) => sum + p.a * Math.max(0, 1 - (2 * Math.abs(d - p.d)) / p.len) ** 1.6, 0);
const left = (f: Puff[]): Puff[] => f.filter((p) => p.x > 0), right = (f: Puff[]): Puff[] => f.filter((p) => p.x < 0);
const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;

describe('부스트 불길', () => {
  it.each([2, 9, 25, 60, 90])('시속 %d×3.6km에서 배기구 끝에서 시작한다: 차 속에서 나오거나 떨어져 나오지 않는다', (speed) => {
    for (const f of run({ speed })) for (const jet of [left(f), right(f)]) {
      const from = Math.min(...jet.map((p) => p.d));
      expect(from).toBeGreaterThan(-0.05);
      expect(from).toBeLessThan(0.3);
    }
  });

  it.each([[1, 60], [5, 60], [9, 60], [15, 60], [5, 144], [5, 30]])('느려도(초속 %dm · %dfps) 공으로 끊기지 않고 이어진다', (speed, fps) => {
    let worst = 1;
    for (const f of run({ speed, fps })) for (const jet of [left(f), right(f)]) {
      const along = Array.from({ length: 25 }, (_, k) => glowAt(jet, k * 0.025));
      // 골의 깊이: 그 자리의 밝기 ÷ 앞뒤 봉우리 가운데 낮은 쪽. 떨어진 공 사이면 0에 가깝다.
      along.forEach((v, k) => (worst = Math.min(worst, v / Math.min(Math.max(...along.slice(0, k + 1)), Math.max(...along.slice(k))))));
      expect(along.at(-1)!, '0.6m까지 뻗는다').toBeGreaterThan(0);
    }
    expect(worst).toBeGreaterThan(0.4);
  });

  it('양쪽 배기구가 고르게 타고, 프레임 수가 달라도 양이 같다', () => {
    const lit = (o: Partial<Setup>, side: (f: Puff[]) => Puff[]): number => mean(run({ speed: 50, seconds: 1.5, ...o }).map((f) => side(f).reduce((n, p) => n + p.a, 0)));
    const [l, r] = [lit({}, left), lit({}, right)];
    expect(l / r).toBeGreaterThan(0.85);
    expect(l / r).toBeLessThan(1.18);
    for (const fps of [30, 144]) expect(lit({ fps }, left) / l, `${fps}fps`).toBeCloseTo(1, 0);
  });

  it('비탈에서도 배기구 뒤로 곧게 뻗는다: 오르막에서 땅으로 꺼지거나 내리막에서 떠오르지 않는다', () => {
    for (const slope of [0.15, -0.15]) for (const f of run({ speed: 45, slope })) for (const p of f) expect(Math.abs(p.y)).toBeLessThan(0.2);
  });

  it('급가속으로 뒤가 가라앉으면 불길도 배기구를 따라 내려간다', () => {
    const from = (pitch: number): number => mean(run({ speed: 30, pitch }).flatMap((f) => f.filter((p) => p.d < 0.3).map((p) => p.y)));
    expect(from(0.07) - from(0)).toBeCloseTo(-2 * Math.sin(0.07), 1);
  });

  it('배기구가 없는 차(전기차)는 불길이 없다', () => {
    for (const f of run({ speed: 30, pipes: [] })) expect(f).toHaveLength(0);
  });

  it('산골의 밤에도 하얗게 타지 않는다: 노출이 높은 만큼 불길을 낮춘다. 그 밖의 서킷과 시간은 그대로다', () => {
    /** 화면에 보이는 밝기(파란 빛 × 노출). */
    const seen = (look: Conditions): number => run({ speed: 30, look, seconds: 0.4 }).at(-1)![0]!.blue * look.seenExposure;
    const city = seen(resolveConditions('night', 'clear'));
    for (const { look } of [ALPINE_CIRCUIT, CANYON_CIRCUIT]) {
      for (const w of ['clear', 'snow', 'fog'] as const) expect(seen(resolveConditions('night', w, look)) / city, w).toBeCloseTo(1, 1);
      for (const t of ['day', 'sunset'] as const) expect(seen(resolveConditions(t, 'clear', look))).toBeCloseTo(seen(resolveConditions(t, 'clear')), 5);
    }
    expect(run({ speed: 30, look: resolveConditions('night', 'clear') })[0]![0]!.blue).toBeCloseTo(run({ speed: 30 })[0]![0]!.blue, 5);
  });

  it('팡팡 불덩이는 배기구가 넷이어도 둘인 차와 같은 양 · 같은 크기다', () => {
    const four = [0.7, -0.7, 0.55, -0.55].map((x) => PIPE.clone().setX(x));
    const pop = (pipes?: Vector3[]): Puff[] => run({ speed: 30, pipes, pops: [0.8], seconds: 1 / 60 })[0]!;
    const area = (f: Puff[]): number => f.reduce((sum, p) => sum + p.a * p.size ** 2, 0);
    expect(pop(four).length / pop().length).toBeGreaterThan(0.8);
    expect(pop(four).length / pop().length).toBeLessThan(1.2);
    expect(area(pop(four)) / area(pop())).toBeGreaterThan(0.7);
    expect(area(pop(four)) / area(pop())).toBeLessThan(1.3);
    // 큰 불덩이는 양쪽에 하나씩
    expect(pop(four).filter((p) => p.size > 0.4).map((p) => Math.sign(p.x)).sort()).toEqual([-1, 1]);
  });
});
