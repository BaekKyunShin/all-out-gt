import { HalfFloatType, PerspectiveCamera, Scene, WebGLRenderTarget, WebGLRenderer, type Object3D } from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CARS } from '../../data/cars';
import { resolveConditions } from '../../data/conditions';
import { trackById } from '../../data/tracks';
import { fetchGhostModel } from '../../render/car/ghostCar';
import { createGhostPose, type GhostPose } from '../../sim/race/motionLerp';
import { buildTrack } from '../../sim/track/track';
import { RoomRivals, type RivalRunner } from './roomRivals';

/** 가장 무거운 판: 서로 다른 차 일곱 대가 모두 앞에 있다. 하나는 못 받아 직접 만든 차체로 달린다. */

const track = buildTrack(trackById('coast')!.layout);
const at = 400;
const yaw = Math.atan2(track.tx[at]!, track.tz[at]!);
const me = { x: track.px[at]!, z: track.pz[at]!, yaw };
const MISSING = CARS[7]!.id;

const r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
r.setSize(640, 360, false);
r.info.autoReset = false;
const target = new WebGLRenderTarget(640, 360, { type: HalfFloatType });
const errors: string[] = [];
r.debug.onShaderError = (gl, program) => void errors.push(gl.getProgramInfoLog(program) ?? '');
const scene = new Scene();
const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 500);
camera.position.set(me.x - Math.sin(yaw) * 6, track.py[at]! + 2.2, me.z - Math.cos(yaw) * 6);
camera.lookAt(me.x + Math.sin(yaw) * 20, track.py[at]! + 1, me.z + Math.cos(yaw) * 20);
camera.updateMatrixWorld();

/** 그리는 때(틱). frame이 민다. */
let tick = 0;

/** 두 줄로 7~40m 앞. 다가왔다 멀어지고, 하나씩 소식이 끊겼다 돌아온다. */
const runners: RivalRunner[] = CARS.slice(0, 8).map(({ id }, i) => ({
  id: i,
  carId: id,
  paint: i % 2 ? 0x2366c4 : null,
  look: {
    poseAt: (_alpha: number, out: GhostPose) => {
      const along = 2 + i * 5 + 4 * Math.sin(tick / 40 + i), side = i % 2 ? 3 : -3;
      return Object.assign(out, createGhostPose(), {
        x: me.x + Math.sin(yaw) * along + Math.cos(yaw) * side,
        y: track.py[at]!,
        z: me.z + Math.cos(yaw) * along - Math.sin(yaw) * side,
        yaw,
        speed: 50,
        brake: tick % 100 > 50,
      });
    },
    fade: () => Math.min(1, Math.abs(((tick + i * 40) % 300) - 150) / 40),
    passing: () => true,
  },
}));

const rivals = new RoomRivals(scene, {
  load: (spec, dev) => (spec.id === MISSING ? new Promise(() => {}) : fetchGhostModel(spec, dev)),
  // 게임의 precompile처럼 그릴 버퍼를 묶고 짓는다(버퍼의 색 공간도 프로그램을 가른다).
  compile: async (root: Object3D) => {
    r.setRenderTarget(target);
    await r.compileAsync(root, camera, scene);
  },
});

const frame = (at: number): number => {
  tick = at;
  rivals.update(1, me, camera.position, 1 / 60);
  r.info.reset();
  r.setRenderTarget(target);
  r.render(scene, camera);
  return r.info.render.calls;
};

beforeAll(async () => {
  rivals.apply(resolveConditions('day', 'clear'));
  await rivals.prepare(runners.slice(1, 7));
  void rivals.prepare(runners.slice(1));
  rivals.start(runners, 0);
  // 직접 만든 차체까지 다 보일 때까지
  await vi.waitFor(() => {
    rivals.update(0, me, camera.position, 0);
    expect(rivals.cars.map((c) => c.body.root?.visible)).toEqual(Array(7).fill(true));
  });
}, 120_000);

afterAll(() => {
  rivals.dispose();
  target.dispose();
  r.dispose();
});

describe('친구 차 일곱 대', () => {
  it('달리는 동안 셰이더를 더 짓지 않는다: 가까이 · 멀리 · 끊겼다 돌아와도, 낮에서 밤 비로 바뀌어도', () => {
    // 첫 프레임에 이미 다 지어져 있다(start가 미리 짓는다).
    const before = r.info.programs!.length;
    for (let tick = 0; tick < 600; tick += 4) frame(tick);
    expect(r.info.programs!.length).toBe(before);
    rivals.apply(resolveConditions('night', 'rain'));
    for (let tick = 600; tick < 900; tick += 4) frame(tick);
    expect(r.info.programs!.length).toBe(before);
    // 실사 모델은 몇 대든 하나를 같이 쓰고, 직접 만든 차체가 둘(차체 · 인스턴스 바퀴)을 더 쓴다.
    expect(before).toBe(3);
    expect(errors).toEqual([]);
  });

  it('그리기 횟수에 상한이 있다(잰 값 198 — 깊이와 색으로 두 번씩 그린다)', () => {
    rivals.apply(resolveConditions('day', 'clear'));
    let most = 0;
    for (let tick = 0; tick < 600; tick += 4) most = Math.max(most, frame(tick));
    expect(rivals.cars).toHaveLength(7);
    expect(most).toBeGreaterThan(100);
    expect(most).toBeLessThanOrEqual(230);
  });

  it('다음 판에도 보이고 셰이더를 더 짓지 않는다', () => {
    rivals.apply(resolveConditions('day', 'clear'));
    const before = r.info.programs!.length;
    rivals.stop();
    expect(frame(0)).toBe(0);
    rivals.start(runners, 0);
    frame(0);
    expect(rivals.cars.slice(0, 6).map((c) => c.body.root?.visible)).toEqual(Array(6).fill(true));
    expect(r.info.programs!.length).toBeLessThanOrEqual(before);
  });
});

it('인터넷이 끊겨 못 받은 차는 다음에 다시 받는다', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const real = window.fetch;
  const cut = vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.includes('.glb') ? Promise.reject(new TypeError('Failed to fetch')) : real(input, init);
  });
  // 다른 시험이 받아 둔 적 없는 차
  const pair = [runners[0]!, { ...runners[1]!, carId: CARS[9]!.id }];
  const own = new RoomRivals(scene);
  const race = async (): Promise<boolean> => {
    own.start(pair, 0);
    own.update(0, me, camera.position, 0);
    await vi.waitFor(() => expect(own.cars[0]!.body.root).toBeDefined());
    const handmade = own.cars[0]!.body.root!.name === `car:${CARS[9]!.id}`;
    own.stop();
    return handmade;
  };
  try {
    await own.prepare(pair.slice(1));
    expect(cut).toHaveBeenCalled();
    expect(await race()).toBe(true);
    cut.mockRestore();
    await own.prepare(pair.slice(1));
    expect(await race()).toBe(false);
  } finally {
    cut.mockRestore();
    warn.mockRestore();
    own.dispose();
  }
}, 60_000);
