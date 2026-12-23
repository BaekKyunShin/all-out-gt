import {
  BoxGeometry,
  Color,
  DataUtils,
  Float32BufferAttribute,
  HalfFloatType,
  LinearSRGBColorSpace,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  type Material,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { createGhostPose } from '../../sim/race/ghostPlayback';
import type { CarSpec } from '../../sim/vehicle/types';
import { buildCar } from './buildCar';
import { lampLevels, lensSide } from './carMaterials';
import { CAR_MODEL_FITS } from './carModels';
import { GHOST_OPACITY, GhostCar, ghostShaders, type GhostCarOptions, type GhostLook } from './ghostCar';
import { LAMP_OFF } from './lampSide';
import { PATTERN } from './partsMaterial';
import { createAiCar, loadCarTemplate } from './modelCar';

const specOf = (id: string): CarSpec => CARS.find((c) => c.id === id)!;
const MAZDA = specOf('mazda-rx7');

/** 깊이 버퍼 방식: 게임은 표준. 로그·뒤집힌 깊이에서도 색 패스의 깊이 당김이 맞는 쪽으로 가는지 본다. */
type DepthMode = 'standard' | 'log' | 'reversed';

function renderer(w = 320, h = 160, depth: DepthMode = 'standard'): { r: WebGLRenderer; errors: string[] } {
  const r = new WebGLRenderer({
    canvas: document.createElement('canvas'),
    antialias: false,
    logarithmicDepthBuffer: depth === 'log',
    reversedDepthBuffer: depth === 'reversed',
  });
  r.setSize(w, h, false);
  const errors: string[] = [];
  r.debug.onShaderError = (gl, program, vs, fs) => {
    errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
  };
  return { r, errors };
}

function meshesOf(root: Object3D): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) out.push(o as Mesh);
  });
  return out;
}

const colorMeshes = (root: Object3D) => meshesOf(root).filter((m) => (m.material as ShaderMaterial).colorWrite);
const depthMeshes = (root: Object3D) => meshesOf(root).filter((m) => !(m.material as ShaderMaterial).colorWrite);

/** 조향 피벗 넷(앞왼·앞오·뒤왼·뒤오): 루트 바로 아래에서 차체와 메시를 뺀 나머지(실사 모델). */
function pivots(root: Object3D, body: Object3D): Object3D[] {
  return root.children.filter((o) => o !== body && !(o as Mesh).isMesh);
}

type GhostConditions = Parameters<GhostCar['apply']>[0];

/**
 * 반투명한 차를 뒤 6.5m에서 HDR(반정밀도) 버퍼에 그려 붉은 픽셀(미등 빛: 빨강이 0.5 넘고 초록·파랑의 세 배 넘게) 무늬를 낸다.
 * 게임처럼 반정밀도에 그린다 — 8비트 화면 버퍼는 혼합 전에 1로 잘라 램프 빛(불투명도로 나눠 둔다)이 약해진다.
 */
async function rearRed(
  id: string,
  conds: readonly GhostConditions[],
  W = 640,
  H = 320,
  opts: GhostCarOptions = {},
): Promise<{ masks: Uint8Array[]; errors: string[] }> {
  const { r, errors } = renderer(W, H);
  const target = new WebGLRenderTarget(W, H, { type: HalfFloatType });
  const cam = new PerspectiveCamera(40, W / H, 0.1, 200);
  cam.position.set(0, 1.3, -6.5);
  cam.lookAt(0, 0.7, 0);
  cam.updateMatrixWorld();
  const scene = new Scene();
  scene.background = new Color(0);
  const ghost = new GhostCar(scene, opts);
  await ghost.show(specOf(id), false);
  const pose = createGhostPose();
  const px = new Uint16Array(W * H * 4);
  const masks = conds.map((c) => {
    ghost.apply(c);
    ghost.headlights = c.headlights ? 1 : 0;
    ghost.update(pose, cam.position, 1 / 60);
    r.setRenderTarget(target);
    r.render(scene, cam);
    r.readRenderTargetPixels(target, 0, 0, W, H, px);
    r.setRenderTarget(null);
    const mask = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      const [cr, cg, cb] = [DataUtils.fromHalfFloat(px[i * 4]!), DataUtils.fromHalfFloat(px[i * 4 + 1]!), DataUtils.fromHalfFloat(px[i * 4 + 2]!)];
      if (cr > 0.5 && cr > 3 * cg && cr > 3 * cb) mask[i] = 1;
    }
    return mask;
  });
  ghost.dispose();
  target.dispose();
  r.dispose();
  return { masks, errors };
}

const countOf = (mask: Uint8Array): number => mask.reduce((n, v) => n + v, 0);

/** 붉은 픽셀 중 작은 덩어리(4방향으로 이어진 픽셀 maxSize 이하 — 흩어진 점)에 든 픽셀 수. */
function speckles(mask: Uint8Array, W: number, maxSize: number): number {
  const seen = new Uint8Array(mask.length);
  let n = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    const stack = [i];
    seen[i] = 1;
    let size = 0;
    while (stack.length) {
      const j = stack.pop()!;
      size++;
      const x = j % W;
      for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, j - W, j + W]) {
        if (k < 0 || k >= mask.length || !mask[k] || seen[k]) continue;
        seen[k] = 1;
        stack.push(k);
      }
    }
    if (size <= maxSize) n += size;
  }
  return n;
}

/** 차 옆 8m에서 차 전체가 보이는 카메라. */
function sideCamera(): PerspectiveCamera {
  const cam = new PerspectiveCamera(40, 2, 0.1, 200);
  cam.position.set(7, 2.2, 4);
  cam.lookAt(0, 0.6, 0);
  cam.updateMatrixWorld();
  return cam;
}

describe('GhostCar(반투명한 차)', () => {
  it('mazda: 그림자를 드리우지 않고, 색 메시는 고스트 재질 하나를 같이 쓰며 깊이만 쓰는 짝이 먼저 그려진다', async () => {
    const scene = new Scene();
    const ghost = new GhostCar(scene);
    await ghost.show(MAZDA, false);
    const root = ghost.root!;
    expect(root.parent).toBe(scene);

    const all = meshesOf(root);
    expect(all.filter((m) => m.castShadow), '그림자 드리우는 메시').toHaveLength(0);
    expect(all.filter((m) => m.receiveShadow), '그림자 받는 메시').toHaveLength(0);

    const color = colorMeshes(root);
    const depth = depthMeshes(root);
    expect(color.length).toBeGreaterThan(0);
    const mats = new Set(color.map((m) => m.material));
    expect(mats.size, '색 메시 재질 수').toBe(1);
    const mat = color[0]!.material as ShaderMaterial;
    expect(mat.isShaderMaterial).toBe(true);
    expect(mat.transparent).toBe(true);

    // 색 메시마다 같은 지오메트리로 깊이만 쓰는 짝(먼저 그린다) — 차 안쪽 면이 비치지 않게.
    expect(depth).toHaveLength(color.length);
    const depthMat = depth[0]!.material as ShaderMaterial;
    expect(new Set(depth.map((m) => m.material)).size).toBe(1);
    expect(depthMat.colorWrite).toBe(false);
    expect(depthMat.depthWrite).toBe(true);
    for (const m of color) {
      expect(m.renderOrder).toBe(21);
      expect(m.userData['treatAsOpaque']).toBe(true);
      const pre = depth.find((d) => d.geometry === m.geometry && d.parent === m);
      expect(pre, '깊이 짝').toBeDefined();
      expect(pre!.renderOrder).toBe(20);
      expect(pre!.userData['treatAsOpaque']).toBe(true);
    }
    ghost.dispose();
    expect(root.parent).toBeNull();
  }, 60_000);

  it('불투명도를 바꿔도(update 100번) 셰이더 프로그램이 늘지 않고, 그리기 횟수는 가벼운 차 × 2 + 4 이하', async () => {
    const { r, errors } = renderer();
    const cam = sideCamera();

    // 기준: 같은 차의 AI 가벼운 버전
    const liteScene = new Scene();
    const lite = createAiCar(await loadCarTemplate(MAZDA, CAR_MODEL_FITS[MAZDA.id]!), MAZDA, 0xffffff);
    liteScene.add(lite.root);
    r.render(liteScene, cam);
    const liteCalls = r.info.render.calls;
    expect(liteCalls).toBeGreaterThan(0);

    const scene = new Scene();
    const ghost = new GhostCar(scene);
    await ghost.show(MAZDA, false);
    const pose = createGhostPose();
    ghost.update(pose, cam.position, 1 / 60);
    r.render(scene, cam);
    const calls = r.info.render.calls;
    expect(calls, '반투명한 차 그리기 횟수').toBeGreaterThan(0);
    expect(calls, `가벼운 차 ${liteCalls}회`).toBeLessThanOrEqual(liteCalls * 2 + 4);

    const programs = r.info.programs!.length;
    for (let i = 0; i < 100; i++) {
      pose.speed = i * 0.5;
      pose.steer = Math.sin(i) * 0.4;
      pose.brake = i % 3 === 0;
      cam.position.set(0.5 + i * 0.1, 1.5, 1.5);
      cam.lookAt(0, 0.6, 0);
      ghost.headlights = i % 2;
      ghost.update(pose, cam.position, 1 / 60, (i % 10) / 9);
      r.render(scene, cam);
    }
    expect(r.info.programs!.length, '셰이더 프로그램 수').toBe(programs);
    expect(errors).toEqual([]);
    ghost.dispose();
    lite.dispose();
    r.dispose();
  }, 60_000);

  // 겹친 면이 많은 차(맥라렌·AMG)와 정점 색이 RGBA인 유리(BMW)까지. 깊이 버퍼 방식(로그·뒤집힌 깊이)은 마쓰다로.
  // it.for: 시험 맥락(ctx)을 받아 건너뛸 때 「건너뜀」으로 보고한다(그냥 return하면 통과로 센다).
  it.for([
    ['mazda-rx7', 'standard'],
    ['mclaren-720s', 'standard'],
    ['mercedes-amg-gt-black-series', 'standard'],
    ['bmw-m4-csl', 'standard'],
    ['mazda-rx7', 'log'],
    ['mazda-rx7', 'reversed'],
  ] as const)(
    '%s(%s 깊이): 앞면만 보인다 — 반투명한 면 한 겹보다 밝은 픽셀이 거의 없다(깊이 짝을 빼면 겹친 면이 비쳐 많아진다)',
    { timeout: 60_000 },
    async ([id, mode], ctx) => {
      const W = 320;
      const H = 160;
      const { r, errors } = renderer(W, H, mode);
      // 뒤집힌 깊이는 EXT_clip_control이 있어야 켜진다(없으면 three가 표준으로 돌린다 — 그때는 건너뛴다).
      if (mode === 'reversed' && !r.capabilities.reversedDepthBuffer) {
        r.dispose();
        ctx.skip('EXT_clip_control 없음 — 뒤집힌 깊이를 켤 수 없다');
      }
      r.outputColorSpace = LinearSRGBColorSpace;
      const cam = sideCamera();
      const scene = new Scene();
      scene.background = new Color(0);
      // 검은 불투명 벽(차 뒤)과 상자(차 앞 절반 가림): 반투명한 차 깊이가 다른 물체의 깊이와 같은 눈금인지 본다
      // (눈금이 다르면 벽 뒤로 숨거나 앞 상자 위에 칠해진다).
      const black = new MeshBasicMaterial({ color: 0 });
      const wall = new Mesh(new PlaneGeometry(40, 20), black);
      wall.position.set(-6, 0, -4);
      wall.lookAt(cam.position);
      const blocker = new Mesh(new BoxGeometry(0.1, 1.6, 2), black);
      blocker.position.set(1.3, 0.8, 1.5);
      blocker.visible = false;
      scene.add(wall, blocker);
      const ghost = new GhostCar(scene);
      await ghost.show(specOf(id), false);
      ghost.update(createGhostPose(), cam.position, 1 / 60);
      // 램프 빛은 끈다(한 겹 상한을 재려고).
      const mat = colorMeshes(ghost.root!)[0]!.material as ShaderMaterial;
      mat.uniforms['uLampHead']!.value = 0;
      mat.uniforms['uLampTail']!.value = 0;
      // 한 겹의 상한: 흰빛(≤ 1) × 불투명도(≤ 0.32) — 선형 출력 8비트로 82, 반올림 여유 2.
      const layer = Math.ceil(GHOST_OPACITY * 255) + 2;
      const px = new Uint8Array(W * H * 4);
      const measure = (): { over: number; covered: number } => {
        r.render(scene, cam);
        const gl = r.getContext();
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let over = 0;
        let covered = 0;
        for (let i = 0; i < px.length; i += 4) {
          const b = px[i + 2]!;
          if (b > 0) covered++;
          if (b > layer) over++;
        }
        return { over, covered };
      };
      const front = measure();
      expect(front.covered, '차가 화면에 그려진다(벽 뒤로 숨지 않는다)').toBeGreaterThan(W * H * 0.04);
      blocker.visible = true;
      const blocked = measure().covered;
      blocker.visible = false;
      expect(blocked, `앞 상자에 가린다 ${blocked}/${front.covered}`).toBeLessThan(front.covered * 0.85);
      expect(blocked).toBeGreaterThan(front.covered * 0.2);
      // 남는 것은 서로 꿰뚫는 부품의 교차선 몇 픽셀뿐(깊이 당김 0.15mm 안쪽).
      expect(front.over / front.covered, `한 겹보다 밝은 픽셀 ${front.over}/${front.covered}`).toBeLessThan(0.004);
      // 시험이 의미가 있는지: 깊이 짝을 빼면 겹친 면(안쪽·뒤쪽)이 비쳐 한 겹보다 밝은 픽셀이 많아진다.
      for (const m of depthMeshes(ghost.root!)) m.visible = false;
      const noDepth = measure();
      expect(noDepth.over / noDepth.covered, `깊이 짝 없이 ${noDepth.over}/${noDepth.covered}`).toBeGreaterThan(0.02);
      expect(errors).toEqual([]);
      ghost.dispose();
      r.dispose();
    },
  );

  it('접지 그림자 판과 전조등·뒤 투명 덮개 렌즈는 떼어 내고(렌즈 뒤 램프 속이 맨 앞 면이 된다), 미등 렌즈는 남겨 미등 덮개를 밝힐 때만 보인다', async () => {
    const fit = CAR_MODEL_FITS[MAZDA.id]!;
    const ref = createAiCar(await loadCarTemplate(MAZDA, fit), MAZDA, 0xffffff);
    const refDrawn: Mesh[] = [];
    ref.root.traverseVisible((o) => {
      if ((o as Mesh).isMesh) refDrawn.push(o as Mesh);
    });
    const heads = refDrawn.filter((m) => lensSide(m.material as Material) === 'head');
    const covers = refDrawn.filter((m) => lensSide(m.material as Material) === 'cover');
    const tails = refDrawn.filter((m) => lensSide(m.material as Material) === 'tail');
    const plane = (m: Mesh) => m.geometry.type === 'PlaneGeometry';
    expect(heads.length, '마쓰다 전조등 렌즈').toBeGreaterThanOrEqual(1);
    expect(covers.length, '마쓰다 뒤 투명 덮개 렌즈').toBeGreaterThanOrEqual(1);
    expect(tails.length, '마쓰다 미등 렌즈').toBeGreaterThanOrEqual(1);
    expect(refDrawn.filter(plane), '원래 차의 접지 그림자').toHaveLength(1);

    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const all = meshesOf(ghost.root!);
    const geos = new Set(all.map((m) => m.geometry));
    for (const l of heads) expect(geos.has(l.geometry), '전조등 렌즈 지오메트리').toBe(false);
    for (const l of covers) expect(geos.has(l.geometry), '덮개 렌즈 지오메트리').toBe(false);
    expect(all.filter(plane), '접지 그림자 판').toHaveLength(0);
    // 남은 색 메시 = 그리던 메시 − 접지 그림자 − 전조등·덮개 렌즈
    const color = colorMeshes(ghost.root!);
    expect(color).toHaveLength(refDrawn.length - 1 - heads.length - covers.length);
    const tailMeshes = color.filter((m) => tails.some((t) => t.geometry === m.geometry));
    expect(tailMeshes).toHaveLength(tails.length);
    for (const m of tailMeshes) {
      // 미등 렌즈는 통째로 덮개(무늬 1)
      const a = m.geometry.getAttribute('aGhostTail');
      expect(a, '미등 덮개 무늬').toBeDefined();
      expect(Math.min(...(a!.array as Float32Array))).toBe(1);
    }
    const v0 = (color[0]!.material as ShaderMaterial).version;
    ghost.apply({ time: 'day', weather: 'clear', headlights: false });
    expect(tailMeshes.every((m) => !m.visible), '낮 맑음: 렌즈 없이(램프 속이 보인다)').toBe(true);
    ghost.apply({ time: 'night', weather: 'clear', headlights: true });
    expect(tailMeshes.every((m) => m.visible), '밤: 미등 렌즈가 덮개로 빛난다').toBe(true);
    ghost.apply({ time: 'day', weather: 'clear', headlights: false });
    expect(tailMeshes.every((m) => !m.visible)).toBe(true);
    expect((color[0]!.material as ShaderMaterial).version, '셰이더는 그대로').toBe(v0);
    ghost.dispose();
    ref.dispose();
  }, 60_000);

  it('미등 렌즈가 유리에 섞인 차(812): 뒤 램프 속에 붙은 유리 정점만 미등 덮개, 램프 속(가벼운 버전)은 덮개 무늬 없음', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(specOf('ferrari-812-competizione'), false);
    const color = colorMeshes(ghost.root!);
    const glass = color.filter((m) => m.geometry.getAttribute('aGhostTail'));
    expect(glass.length, '덮개 무늬가 있는 유리').toBeGreaterThan(0);
    let on = 0;
    let front = 0;
    for (const m of glass) {
      const a = m.geometry.getAttribute('aGhostTail')!.array as Float32Array;
      const pos = m.geometry.getAttribute('position');
      a.forEach((v, i) => {
        if (v > 0.5) on++;
        // 앞쪽 유리(전조등 덮개·앞 유리)는 미등 덮개가 아니다.
        if (v > 0 && pos.getZ(i) > 0) front++;
      });
    }
    expect(on, '미등 덮개 정점').toBeGreaterThan(20);
    expect(front, '앞쪽 유리 덮개 정점').toBe(0);
    for (const m of color.filter((m) => m.geometry.getAttribute('aPbr'))) expect(m.geometry.getAttribute('aGhostTail'), '가벼운 버전').toBeUndefined();
    ghost.dispose();
  }, 60_000);

  it('RX-7: 뒤 방향지시등(주황 렌즈)은 옆 미등에 붙어 있어도 미등 덮개가 아니다 — 빨간 미등 렌즈만 덮개', async () => {
    const ref = createAiCar(await loadCarTemplate(MAZDA, CAR_MODEL_FITS[MAZDA.id]!), MAZDA, 0xffffff);
    const nameOf = new Map<unknown, string>();
    ref.root.traverse((o) => {
      if ((o as Mesh).isMesh) nameOf.set((o as Mesh).geometry, ((o as Mesh).material as Material).name);
    });
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const orange = colorMeshes(ghost.root!).filter((m) => /orange/i.test(nameOf.get(m.geometry) ?? ''));
    expect(orange.length, '주황 렌즈').toBeGreaterThan(0);
    for (const m of orange) {
      const a = m.geometry.getAttribute('aGhostTail');
      expect(a, '덮개 무늬를 구웠다').toBeDefined();
      expect(Math.max(...(a!.array as Float32Array)), '주황 렌즈의 미등 덮개 무늬').toBe(0);
    }
    ghost.dispose();
    ref.dispose();
  }, 60_000);

  it('램프: 브레이크를 밟으면 미등이 브레이크등 밝기로, 전조등을 켜면 앞 램프가 밝아진다', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const u = (colorMeshes(ghost.root!)[0]!.material as ShaderMaterial).uniforms;
    const pose = createGhostPose();
    const cam = new Vector3(0, 2, -9);
    ghost.update(pose, cam, 1 / 60);
    const day = lampLevels({ headlights: 0, brake: 0, drl: 1 });
    expect(u['uLampTail']!.value).toBeCloseTo(day.tail, 6);
    expect(u['uLampHead']!.value).toBeCloseTo(day.head, 6);
    pose.brake = true;
    ghost.update(pose, cam, 1 / 60);
    expect(u['uLampTail']!.value).toBeCloseTo(lampLevels({ headlights: 0, brake: 1, drl: 1 }).tail, 6);
    expect(u['uLampTail']!.value).toBeGreaterThan(8);
    ghost.update(pose, cam, 1 / 60, 1, 0);
    expect(u['uLampTail']!.value, '미등을 끄라고 하면 브레이크등까지').toBe(0);
    expect(u['uOpacity']!.value, '몸은 그대로').toBeCloseTo(GHOST_OPACITY, 6);
    pose.brake = false;
    ghost.headlights = 1;
    ghost.update(pose, cam, 1 / 60);
    const night = lampLevels({ headlights: 1, brake: 0, drl: 1 });
    expect(u['uLampHead']!.value).toBeCloseTo(night.head, 6);
    expect(u['uLampHead']!.value).toBeGreaterThan(day.head * 5);
    expect(u['uLampTail']!.value).toBeCloseTo(night.tail, 6);
    ghost.dispose();
  }, 60_000);

  it('모델 받기가 실패하면 show가 거부하고, 같은 차를 다시 보이면 다시 받는다', async () => {
    const scene = new Scene();
    let calls = 0;
    const ghost = new GhostCar(scene, {
      load: async (spec) => {
        calls++;
        if (calls === 1) throw new Error('받기 실패');
        return buildCar(spec);
      },
    });
    await expect(ghost.show(MAZDA, false)).rejects.toThrow('받기 실패');
    expect(ghost.root).toBeUndefined();
    await ghost.show(MAZDA, false);
    expect(calls).toBe(2);
    expect(ghost.root!.parent).toBe(scene);
    ghost.dispose();
  }, 60_000);

  it('모습 바꾸기가 실패해도 받은 모델을 버리고, 같은 차를 다시 보이면 다시 받는다', async () => {
    const scene = new Scene();
    let calls = 0;
    let disposed = 0;
    const ghost = new GhostCar(scene, {
      load: async (spec) => {
        calls++;
        const model = buildCar(spec);
        if (calls === 1) {
          // 재질이 없는 메시: 모습을 바꾸다 예외가 난다.
          model.root.add(new Mesh(new BoxGeometry(), null as unknown as Material));
          const dispose = model.dispose.bind(model);
          model.dispose = () => {
            disposed++;
            dispose();
          };
        }
        return model;
      },
    });
    await expect(ghost.show(MAZDA, false)).rejects.toThrow();
    expect(disposed, '실패한 모델을 버린다').toBe(1);
    expect(ghost.root).toBeUndefined();
    expect(scene.children.filter((o) => o.name.startsWith('car:'))).toHaveLength(0);
    await ghost.show(MAZDA, false);
    expect(calls).toBe(2);
    expect(ghost.root!.parent).toBe(scene);
    ghost.dispose();
  }, 60_000);

  it('불투명도: 6m 밖 0.32, 카메라 2m 안이거나 기록이 끝나(fade 0) 사라지면 숨는다', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const root = ghost.root!;
    const mat = colorMeshes(root)[0]!.material as ShaderMaterial;
    // 첫 update 전에는 원점에 서 있는 모습을 보이지 않는다.
    expect(root.visible).toBe(false);
    const pose = createGhostPose();
    pose.x = 10;
    ghost.update(pose, new Vector3(10, 1, -8), 1 / 60);
    expect(root.visible).toBe(true);
    expect(mat.uniforms['uOpacity']!.value).toBeCloseTo(GHOST_OPACITY, 6);
    ghost.update(pose, new Vector3(10, 0, -4), 1 / 60, 0.5);
    expect(mat.uniforms['uOpacity']!.value).toBeCloseTo(GHOST_OPACITY * 0.5 * 0.5, 6);
    ghost.update(pose, new Vector3(10, 1, -1.5), 1 / 60);
    expect(root.visible, '카메라 2m 안').toBe(false);
    ghost.update(pose, new Vector3(10, 1, -8), 1 / 60, 0);
    expect(root.visible, '기록 끝').toBe(false);
    ghost.update(pose, new Vector3(10, 1, -8), 1 / 60);
    expect(root.visible).toBe(true);
    ghost.hide();
    expect(root.visible, 'hide').toBe(false);
    ghost.update(pose, new Vector3(10, 1, -8), 1 / 60);
    expect(root.visible, 'hide 뒤 update').toBe(false);
    ghost.dispose();
  }, 60_000);

  it('시간대: 밤에는 흰빛을 낮추고(노출이 올라가도 하얀 차로 뜨지 않게) 날씨대로 전조등을 켠다 — 셰이더는 그대로', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const mat = colorMeshes(ghost.root!)[0]!.material as ShaderMaterial;
    // 셰이더를 다시 짓지 않는다: apply가 needsUpdate를 올리면 version이 바뀐다.
    const v0 = mat.version;
    const light = () => mat.uniforms['uLight']!.value as number;
    ghost.apply({ time: 'day', weather: 'clear', headlights: false });
    expect(light()).toBe(1);
    expect(ghost.headlights).toBe(0);
    ghost.apply({ time: 'sunset', weather: 'clear', headlights: false });
    const sunset = light();
    ghost.apply({ time: 'night', weather: 'clear', headlights: true });
    expect(light()).toBeLessThan(sunset);
    expect(light()).toBeLessThan(0.5);
    expect(light()).toBeGreaterThan(0.15);
    expect(ghost.headlights).toBe(1);
    expect(mat.version).toBe(v0);
    ghost.dispose();
  }, 60_000);

  it('몸체는 차가운 흰빛 그대로, 테두리 빛만 아주 옅은 얼음빛 파랑', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const u = (colorMeshes(ghost.root!)[0]!.material as ShaderMaterial).uniforms;
    expect((u['uColor']!.value as Color).getHex()).toBe(0xdfe9ff);
    const rim = u['uRim']!.value as Color;
    expect(rim.getHexString()).toBe('c4e8ff');
    ghost.dispose();
  }, 60_000);

  it('밤·안개: 테두리 빛은 몸체만큼 어두워지지 않고(윤곽이 남는다), 낮에는 그대로 — 셰이더는 그대로', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const mat = colorMeshes(ghost.root!)[0]!.material as ShaderMaterial;
    // 셰이더를 다시 짓지 않는다: apply가 needsUpdate를 올리면 version이 바뀐다.
    const v0 = mat.version;
    const rim = () => mat.uniforms['uRimLight']!.value as number;
    ghost.apply({ time: 'day', weather: 'clear', headlights: false });
    expect(rim()).toBe(1);
    ghost.apply({ time: 'day', weather: 'fog', headlights: true });
    expect(rim()).toBe(1);
    for (const time of ['sunset', 'night'] as const) {
      ghost.apply({ time, weather: 'clear', headlights: true });
      expect(rim(), time).toBeGreaterThanOrEqual(0.85);
      expect(rim(), time).toBeGreaterThan(mat.uniforms['uLight']!.value as number);
    }
    expect(mat.version).toBe(v0);
    ghost.dispose();
  }, 60_000);

  it('비: 몸체 흰빛은 낮추고 테두리 빛은 올린다(밝은 빗속에서 우윳빛 덩어리 대신 윤곽) — 맑음·안개는 그대로, 셰이더는 그대로', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const mat = colorMeshes(ghost.root!)[0]!.material as ShaderMaterial;
    const v0 = mat.version;
    const look = (c: GhostConditions): [number, number] => {
      ghost.apply(c);
      return [mat.uniforms['uLight']!.value as number, mat.uniforms['uRimLight']!.value as number];
    };
    for (const time of ['day', 'sunset', 'night'] as const) {
      const [light, rim] = look({ time, weather: 'clear', headlights: time !== 'day' });
      const [rainLight, rainRim] = look({ time, weather: 'rain', headlights: true });
      expect(rainLight, time).toBeLessThan(light * 0.6);
      expect(rainRim, time).toBeGreaterThan(rim * 1.2);
      expect(rainRim, time).toBeGreaterThan(rainLight * 2);
    }
    expect(look({ time: 'day', weather: 'fog', headlights: true })).toEqual(look({ time: 'day', weather: 'clear', headlights: false }));
    expect(look({ time: 'day', weather: 'clear', headlights: false })).toEqual([1, 1]);
    expect(mat.version).toBe(v0);
    ghost.dispose();
  }, 60_000);

  // 911: 미등 속 정점 색이 어두워(밝은 부분만 빛나는 규칙으로는) 미등이 거의 빛나지 않던 차.
  it('전조등을 켜는 조건(밤·악천후)이면 미등 속이 어두운 색이어도 미등 덮개 전체가 빛난다 — 낮(전조등 끔)에는 그대로', async () => {
    const { masks, errors } = await rearRed('porsche-911-gt3-rs', [
      { time: 'day', weather: 'clear', headlights: false },
      { time: 'night', weather: 'clear', headlights: true },
    ]);
    const [day, night] = masks.map(countOf) as [number, number];
    expect(night, `밤 ${night} · 낮 ${day}`).toBeGreaterThan(150);
    expect(night).toBeGreaterThan(day * 4);
    expect(errors).toEqual([]);
  }, 60_000);

  // 램프 무리(정점 무늬 7) 전체를 칠하던 때: 덮개 유리 바로 밑 면이 깊이 당김 사이로 듬성듬성 비치고 작은 부품까지 빛나
  // 뒤쪽·지붕에 붉은 점이 흩어졌다(812·AMG·720S는 미등 렌즈가 유리에 섞인 차, 타이칸·SVJ는 램프 속이 잘게 나뉜 차).
  it.each(['ferrari-812-competizione', 'mercedes-amg-gt-black-series', 'mclaren-720s', 'porsche-taycan-turbo-gt', 'lamborghini-aventador-svj'])(
    '%s: 밤에 미등이 매끈한 덩어리로 빛나고 붉은 점이 흩어지지 않는다',
    async (id) => {
      const W = 640;
      const { masks, errors } = await rearRed(id, [{ time: 'night', weather: 'clear', headlights: true }], W);
      const mask = masks[0]!;
      const total = countOf(mask);
      const dots = speckles(mask, W, 6);
      expect(total, '미등 빛').toBeGreaterThan(150);
      expect(dots / total, `흩어진 점 ${dots} / ${total}`).toBeLessThan(0.05);
      expect(errors).toEqual([]);
    },
    60_000,
  );

  it('램프 속(가벼운 버전 무늬 7)의 빛 표시: 뒤(−1)는 붉게 빛나고, 뒤인데 미등이 아닌 곳(LAMP_OFF)은 빛나지 않는다', async () => {
    // 직접 만든 차 뒤 30cm에 흰 램프 속 판 하나를 붙인다(그 판만 정점 무늬가 있다).
    const withLampPlate = (side: number): GhostCarOptions => ({
      load: async (spec) => {
        const model = buildCar(spec);
        const g = new PlaneGeometry(1.2, 0.5).toNonIndexed();
        const n = g.getAttribute('position').count;
        g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
        const pbr = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) pbr.set([0.5, 0, side, PATTERN.lamp], i * 4);
        g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
        const plate = new Mesh(g, new MeshBasicMaterial());
        plate.position.set(0, 0.8, -MAZDA.dims.length / 2 - 0.3);
        plate.rotation.y = Math.PI;
        model.root.add(plate);
        return model;
      },
    });
    const night = [{ time: 'night', weather: 'clear', headlights: true }] as const;
    const tail = await rearRed(MAZDA.id, night, 640, 320, withLampPlate(-1));
    const off = await rearRed(MAZDA.id, night, 640, 320, withLampPlate(LAMP_OFF));
    expect(countOf(tail.masks[0]!), '미등(−1)').toBeGreaterThan(2000);
    expect(countOf(off.masks[0]!), '미등이 아닌 곳(LAMP_OFF)').toBeLessThan(50);
    expect([...tail.errors, ...off.errors]).toEqual([]);
  }, 60_000);

  it('자세: 위치·노면 법선·yaw로 놓고, 앞바퀴만 기록된 조향각으로 꺾고, 속도로 바퀴를 굴린다', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    const root = ghost.root!;
    // 차체 묶음은 루트의 첫 자식(createAiCar·buildCar 모두).
    const body = root.children[0]!;
    const pose = createGhostPose();
    Object.assign(pose, { x: 3, y: 1.2, z: -5, yaw: Math.PI / 2, steer: 0.2, speed: 5, bodyPitch: 0.03, bodyRoll: -0.02 });
    const cam = new Vector3(20, 3, 0);
    ghost.update(pose, cam, 0.05);
    expect(root.position.toArray()).toEqual([3, 1.2, -5]);
    const fwd = new Vector3(0, 0, 1).applyQuaternion(root.quaternion);
    expect(fwd.x).toBeCloseTo(1, 5);
    expect(fwd.z).toBeCloseTo(0, 5);
    expect(body.rotation.x).toBeCloseTo(-0.03, 6);
    expect(body.rotation.z).toBeCloseTo(-0.02, 6);

    const groups = pivots(root, body);
    expect(groups).toHaveLength(4);
    expect(groups[0]!.rotation.y).toBeCloseTo(0.2, 6);
    expect(groups[1]!.rotation.y).toBeCloseTo(0.2, 6);
    expect(groups[2]!.rotation.y).toBe(0);
    expect(groups[3]!.rotation.y).toBe(0);
    const spin0 = groups[0]!.children[0]!.rotation.x;
    expect(spin0).toBeGreaterThan(0);
    ghost.update(pose, cam, 0.05);
    // 같은 속도로 한 번 더: 같은 각만큼 더 돈다(5 m/s × 0.05 s / 반지름).
    expect(groups[0]!.children[0]!.rotation.x).toBeCloseTo(spin0 * 2, 5);
    // 서스펜션은 움직이지 않는다: 바퀴 높이는 그대로.
    const y0 = groups[0]!.position.y;
    ghost.update(pose, cam, 0.05);
    expect(groups[0]!.position.y).toBe(y0);

    // 비탈: 노면 법선 쪽으로 기운다.
    Object.assign(pose, { yaw: 0, nx: 0.2, nz: 0, ny: Math.sqrt(1 - 0.04) });
    ghost.update(pose, cam, 0.05);
    const up = new Vector3(0, 1, 0).applyQuaternion(root.quaternion);
    expect(up.x).toBeCloseTo(0.2, 5);
    ghost.dispose();
  }, 60_000);

  it('같은 차를 다시 보이면 모델을 그대로 쓰고, 다른 차면 바꾼다', async () => {
    const scene = new Scene();
    const ghost = new GhostCar(scene);
    await ghost.show(MAZDA, false);
    const first = ghost.root!;
    ghost.hide();
    await ghost.show(MAZDA, false);
    expect(ghost.root).toBe(first);
    const mat = colorMeshes(first)[0]!.material;

    await ghost.show(specOf('audi-r8-v10'), false);
    expect(ghost.root).not.toBe(first);
    expect(first.parent).toBeNull();
    expect(ghost.root!.parent).toBe(scene);
    // 재질(셰이더)은 차가 바뀌어도 같은 것을 쓴다.
    expect(colorMeshes(ghost.root!)[0]!.material).toBe(mat);
    ghost.dispose();
  }, 60_000);

  it('나중에 부른 show가 이긴다(먼저 받던 차가 늦게 와도 끼어들지 않는다)', async () => {
    const scene = new Scene();
    const ghost = new GhostCar(scene);
    const a = ghost.show(specOf('bmw-m4-csl'), false);
    const b = ghost.show(MAZDA, false);
    await Promise.all([a, b]);
    expect(ghost.root!.name).toContain('mazda-rx7');
    expect(scene.children.filter((o) => o.name.startsWith('car:'))).toHaveLength(1);
    ghost.dispose();
  }, 60_000);

  it('실사 모델이 없는 차는 직접 만든 차(인스턴스 바퀴)로 — 셰이더 오류 없이 그려지고 바퀴도 짝이 있다', async () => {
    const { r, errors } = renderer();
    const cam = sideCamera();
    const scene = new Scene();
    scene.background = new Color(0);
    const ghost = new GhostCar(scene);
    await ghost.show({ ...MAZDA, id: 'ghost-test-procedural' }, false);
    const root = ghost.root!;
    const color = colorMeshes(root);
    expect(new Set(color.map((m) => m.material)).size).toBe(1);
    const instanced = color.filter((m) => (m as Mesh & { isInstancedMesh?: boolean }).isInstancedMesh);
    expect(instanced.length, '인스턴스 바퀴').toBeGreaterThan(0);
    for (const m of instanced) {
      const pre = depthMeshes(root).find((d) => d.parent === m)! as Mesh & { instanceMatrix?: unknown };
      expect(pre.instanceMatrix, '깊이 짝이 같은 인스턴스 행렬을 쓴다').toBe((m as Mesh & { instanceMatrix?: unknown }).instanceMatrix);
    }
    ghost.update(createGhostPose(), cam.position, 1 / 60);
    r.render(scene, cam);
    expect(errors).toEqual([]);
    ghost.dispose();
    r.dispose();
  }, 60_000);
});

/** 친구 방의 파란 차. */
const FRIEND: GhostLook = { body: 0x6e9adc, rim: 0x8abaee, light: 0.54, opacity: 1.6, shade: 1, dayTail: 0.35 };
const CLEAR_DAY: GhostConditions = { time: 'day', weather: 'clear', headlights: false };
const RAINY_NIGHT: GhostConditions = { time: 'night', weather: 'rain', headlights: true };
const uniformsOf = (ghost: GhostCar) => (colorMeshes(ghost.root!)[0]!.material as ShaderMaterial).uniforms;

/** 옆에서 본 차를 HDR 버퍼에 그려, 화면의 점마다 맨 앞 면이 무엇인지(창 · 타이어 · 도장)와 그 픽셀의 밝기를 낸다. */
function sidePixels(ghost: GhostCar, scene: Scene): { errors: string[]; read(): Record<'glass' | 'tire' | 'paint', number[]> } {
  const [W, H] = [480, 240];
  const { r, errors } = renderer(W, H);
  const target = new WebGLRenderTarget(W, H, { type: HalfFloatType });
  const cam = sideCamera();
  scene.updateMatrixWorld();
  const ray = new Raycaster();
  const meshes = colorMeshes(ghost.root!).filter((m) => m.visible);
  const kindAt = (x: number, y: number): 'glass' | 'tire' | 'paint' | undefined => {
    ray.setFromCamera(new Vector2(((x + 0.5) / W) * 2 - 1, ((y + 0.5) / H) * 2 - 1), cam);
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) return undefined;
    const { geometry } = hit.object as Mesh;
    const pbr = geometry.getAttribute('aPbr');
    if (!pbr) return 'glass';
    const i = hit.face!.a;
    if (pbr.getW(i) === PATTERN.paint) return 'paint';
    const c = geometry.getAttribute('color');
    return pbr.getW(i) === PATTERN.none && c.getX(i) + c.getY(i) + c.getZ(i) < 0.06 ? 'tire' : undefined;
  };
  const spots: Record<'glass' | 'tire' | 'paint', number[]> = { glass: [], tire: [], paint: [] };
  for (let y = 30; y < H - 30; y += 8) {
    for (let x = 60; x < W - 60; x += 8) {
      const kind = kindAt(x, y);
      // 이웃 픽셀까지 같은 부품인 곳만(가장자리는 섞인다)
      if (kind && kindAt(x + 1, y) === kind && kindAt(x - 1, y) === kind && kindAt(x, y + 1) === kind && kindAt(x, y - 1) === kind) spots[kind].push(y * W + x);
    }
  }
  const px = new Uint16Array(W * H * 4);
  return {
    errors,
    read() {
      r.setRenderTarget(target);
      r.render(scene, cam);
      r.readRenderTargetPixels(target, 0, 0, W, H, px);
      const sum = (i: number): number => [0, 1, 2].reduce((n, k) => n + DataUtils.fromHalfFloat(px[i * 4 + k]!), 0);
      return { glass: spots.glass.map(sum), tire: spots.tire.map(sum), paint: spots.paint.map(sum) };
    },
  };
}

describe('GhostCar의 모습(look — 친구 방의 차)', () => {
  it('모습을 주지 않으면 기록 도전의 차 그대로: 배수 1 · 창과 타이어도 같은 흰빛 · 낮에는 미등 렌즈 없음', async () => {
    const ghost = new GhostCar(new Scene());
    await ghost.show(MAZDA, false);
    ghost.apply(CLEAR_DAY);
    ghost.update(createGhostPose(), new Vector3(0, 1, -10), 1 / 60);
    const u = uniformsOf(ghost);
    expect(u['uShade']!.value).toBe(0);
    expect(u['uTailFloor']!.value).toBe(0);
    expect(u['uOpacity']!.value).toBe(GHOST_OPACITY);
    ghost.apply(RAINY_NIGHT);
    expect(u['uLight']!.value).toBeCloseTo(0.32 * 0.45, 9);
    ghost.dispose();
  }, 60_000);

  it('색 · 불투명도 배수 · 밤과 비의 밝기 바닥 · 낮 미등을 준 대로 쓴다', async () => {
    const ghost = new GhostCar(new Scene(), { look: FRIEND });
    await ghost.show(MAZDA, false);
    const u = uniformsOf(ghost);
    const far = new Vector3(0, 1, -10);
    ghost.apply(CLEAR_DAY);
    ghost.update(createGhostPose(), far, 1 / 60);
    expect((u['uColor']!.value as Color).getHex()).toBe(FRIEND.body);
    expect((u['uRim']!.value as Color).getHex()).toBe(FRIEND.rim);
    expect(u['uOpacity']!.value).toBeCloseTo(GHOST_OPACITY * 1.6, 9);
    expect(u['uLight']!.value, '낮에는 바닥이 상관없다').toBe(1);
    expect(u['uTailFloor']!.value).toBe(1);
    expect(u['uLampTail']!.value).toBeCloseTo(lampLevels({ headlights: 0.35, brake: 0, drl: 1 }).tail, 9);
    expect(colorMeshes(ghost.root!).every((m) => m.visible), '미등 렌즈').toBe(true);

    ghost.apply(RAINY_NIGHT);
    ghost.update(createGhostPose(), far, 1 / 60);
    expect(u['uLight']!.value).toBe(FRIEND.light);
    expect(u['uLampTail']!.value).toBeCloseTo(lampLevels({ headlights: 1, brake: 0, drl: 1 }).tail, 9);
    ghost.dispose();
  }, 60_000);

  it('모습은 유니폼으로만 바뀐다: 같은 재질 · 같은 날씨 그대로, 셰이더를 다시 짓지 않는다', async () => {
    const { r, errors } = renderer();
    const cam = sideCamera();
    const scene = new Scene();
    const plain = new GhostCar(scene);
    const friend = new GhostCar(scene, { look: FRIEND });
    await Promise.all([plain.show(MAZDA, false), friend.show(MAZDA, false)]);
    for (const g of [plain, friend]) {
      g.apply(RAINY_NIGHT);
      g.update(createGhostPose(), cam.position, 1 / 60);
    }
    r.render(scene, cam);
    const programs = r.info.programs!.length;
    const mat = colorMeshes(friend.root!)[0]!.material as ShaderMaterial;
    const version = mat.version;
    friend.look = { ...FRIEND, body: 0xead066, light: 0.3 };
    expect((mat.uniforms['uColor']!.value as Color).getHex()).toBe(0xead066);
    expect(mat.uniforms['uLight']!.value, '알고 있는 날씨로 다시 맞춘다').toBe(0.3);
    expect(mat.uniforms['uTailFloor']!.value).toBe(1);
    r.render(scene, cam);
    expect(mat.version).toBe(version);
    expect(r.info.programs!.length, '두 모습이 셰이더를 같이 쓴다').toBe(programs);
    expect(programs).toBe(1);
    expect(errors).toEqual([]);
    plain.dispose();
    friend.dispose();
    r.dispose();
  }, 60_000);

  it('창과 타이어를 어둡게 해도 도장은 그대로다', async () => {
    const scene = new Scene();
    scene.background = new Color(0);
    const ghost = new GhostCar(scene, { look: { ...FRIEND, shade: 0, dayTail: 0 } });
    await ghost.show(MAZDA, false);
    ghost.apply(CLEAR_DAY);
    ghost.update(createGhostPose(), sideCamera().position, 1 / 60);
    const { read, errors } = sidePixels(ghost, scene);
    const flat = read();
    ghost.look = { ...FRIEND, dayTail: 0 };
    const shaded = read();
    expect(errors).toEqual([]);
    for (const kind of ['glass', 'tire', 'paint'] as const) expect(flat[kind].length, kind).toBeGreaterThan(4);
    expect(shaded.paint).toEqual(flat.paint);
    for (const kind of ['glass', 'tire'] as const) {
      const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
      expect(mean(shaded[kind]), kind).toBeLessThan(mean(flat[kind]) * 0.6);
    }
    ghost.dispose();
  }, 60_000);

  it('직접 만든 차체는 창으로 보지 않는다(정점 무늬가 없어도 도장이다)', async () => {
    const scene = new Scene();
    scene.background = new Color(0);
    const spec = { ...MAZDA, id: 'ghost-test-procedural' };
    const ghost = new GhostCar(scene, { load: async () => buildCar(spec), look: { ...FRIEND, shade: 0 } });
    await ghost.show(spec, false);
    ghost.update(createGhostPose(), sideCamera().position, 1 / 60);
    const { read } = sidePixels(ghost, scene);
    const flat = read();
    ghost.look = FRIEND;
    const shaded = read();
    expect(flat.glass).toHaveLength(0);
    expect(flat.paint.length).toBeGreaterThan(50);
    expect(shaded.paint).toEqual(flat.paint);
    ghost.dispose();
  }, 60_000);
});

describe('GhostCar의 짙기(solid — 대기실의 차가 반투명해질 때)', () => {
  it('다 짙으면 겹쳐 선 진짜 차와 뒤의 풍경을 모두 가리고, 풀면 전처럼 비친다. 셰이더는 그대로', async () => {
    const W = 480, H = 240, { r, errors } = renderer(W, H), target = new WebGLRenderTarget(W, H, { type: HalfFloatType });
    const cam = new PerspectiveCamera(40, W / H, 0.1, 200);
    cam.position.set(-3, 1.3, 6.5);
    cam.lookAt(0, 0.6, 0);
    cam.updateMatrixWorld();
    const scene = new Scene();
    const real = createAiCar(await loadCarTemplate(MAZDA, CAR_MODEL_FITS[MAZDA.id]!), MAZDA, 0xffffff);
    real.setNear(true);
    // 진짜 차를 새빨갛게: 비치거나 삐져나오면 바로 보인다(노면의 접지 그림자 판은 뺀다)
    const red = new MeshBasicMaterial({ color: 0xff0000 });
    for (const m of meshesOf(real.root)) Object.assign(m, m.geometry.type === 'PlaneGeometry' ? { visible: false } : { material: red });
    const ghost = new GhostCar(scene, { look: { body: 0x4060ff, rim: 0x4060ff, light: 1, opacity: 1.6, shade: 0, dayTail: 0 } });
    await ghost.show(MAZDA, false);
    ghost.apply({ time: 'day', weather: 'clear', headlights: false });
    const px = new Uint16Array(W * H * 4), pose = createGhostPose();
    /** 차가 덮은 픽셀 가운데 빨강이 비치는 것. */
    const shot = (solid: number, back: number): { covered: number; reds: number; sum: number } => {
      scene.background = new Color(back);
      ghost.solid = solid;
      ghost.update(pose, cam.position, 0);
      r.setRenderTarget(target);
      r.render(scene, cam);
      r.readRenderTargetPixels(target, 0, 0, W, H, px);
      r.setRenderTarget(null);
      let covered = 0, reds = 0, sum = 0;
      for (let i = 0; i < W * H; i++) {
        const [cr, , cb] = [0, 1, 2].map((k) => DataUtils.fromHalfFloat(px[i * 4 + k]!)) as [number, number, number];
        if (cb > 0.01) covered++;
        if (cr > 0.5) reds++;
        sum += cb;
      }
      return { covered, reds, sum };
    };
    scene.add(real.root);
    expect(shot(0, 0).reds).toBeGreaterThan(5000);
    const version = (colorMeshes(ghost.root!)[0]!.material as ShaderMaterial).version;
    const full = shot(1, 0);
    expect(full.covered).toBeGreaterThan(6000);
    expect(full.reds / full.covered, '삐져나온 진짜 차').toBeLessThan(0.02);
    scene.remove(real.root);
    // 뒤가 검든 파랗든 같은 차다
    const alone = shot(1, 0);
    expect(Math.abs(alone.sum / full.sum - 1)).toBeLessThan(0.03);
    expect(shot(0.5, 0).sum).toBeLessThan(alone.sum * 0.95);
    expect(shot(0, 0).sum).toBeLessThan(shot(0.5, 0).sum * 0.95);
    expect((colorMeshes(ghost.root!)[0]!.material as ShaderMaterial).version).toBe(version);
    expect(errors).toEqual([]);
    ghost.dispose();
    target.dispose();
    r.dispose();
  }, 60_000);
});

describe('ghostShaders(차를 받기 전에 지어 두는 셰이더)', () => {
  it('어떤 차가 와도 새로 지을 것이 없다: 정점 색이 네 칸인 모델(M4)도, 직접 만든 차체도', async () => {
    const { r } = renderer(), scene = new Scene(), camera = new PerspectiveCamera(), sample = ghostShaders();
    await r.compileAsync(sample, camera, scene);
    const built = r.info.programs!.length;
    expect(built).toBeGreaterThan(0);
    for (const id of ['mazda-rx7', 'bmw-m4-csl', 'mercedes-amg-gt-black-series']) for (const load of [undefined, async (spec: CarSpec) => buildCar(spec)]) {
      const ghost = new GhostCar(scene, load && { load });
      await ghost.show(specOf(id), false);
      await r.compileAsync(ghost.root!, camera, scene);
      expect(r.info.programs!.map((p) => p.name).filter((n) => n.startsWith('apex-ghost')), `${id} ${load ? '직접 만든 차체' : '실사 모델'}`).toHaveLength(built);
      ghost.dispose();
    }
    r.dispose();
  }, 60_000);
});
