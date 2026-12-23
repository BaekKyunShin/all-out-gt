import {
  Box3,
  DataTexture,
  EquirectangularReflectionMapping,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Vector3,
  WebGLRenderer,
  type Material,
  type Mesh,
  type MeshPhysicalMaterial,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { STOCK_PAINTS } from '../../data/stockPaints';
import type { CarModel } from './buildCar';
import { lensSide } from './carMaterials';
import { LAMP_OFF } from './lampSide';
import { CAR_MODEL_FITS } from './carModels';
import { createAiCar, loadCarTemplate, loadModelCar, type AiCarModel } from './modelCar';
import { PATTERN } from './partsMaterial';
import { isCaliper, preciseBox } from './wheelFit';

/**
 * 실린 차 모델 12종을 게임 로더로 불러 바퀴·바닥을 잰다(그리지는 않는다).
 * 받은 모델에는 바퀴를 꺾어 놓았거나 축 둘레로 굴려 놓은 것이 있다 → 차가 뜨거나 바퀴가 비틀거리지 않는지 전수 확인.
 */
const ids = CARS.map((c) => c.id);
const specOf = (id: string) => CARS.find((c) => c.id === id)!;

/** 조향 피벗 넷(앞왼·앞오·뒤왼·뒤오): 루트 바로 아래에서 차체와 접지 그림자를 뺀 나머지. */
function pivots(model: CarModel): Object3D[] {
  return model.root.children.filter((o) => o !== model.body && !(o as Mesh).isMesh);
}

/** 차가 쓰는 재질(중복 없이). */
function materialsOf(model: CarModel): MeshPhysicalMaterial[] {
  const seen = new Set<Material>();
  model.root.traverse((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material)) seen.add(mesh.material);
  });
  return [...seen] as MeshPhysicalMaterial[];
}

/** 지금 그려지는 메시 수(= 한 패스의 그리기 횟수). */
function drawn(root: Object3D): number {
  let n = 0;
  root.traverseVisible((o) => {
    if ((o as Mesh).isMesh) n++;
  });
  return n;
}

/** 접지 그림자를 뺀 차 전체의 바닥 높이. */
function bottom(model: CarModel): number {
  model.root.updateMatrixWorld(true);
  return preciseBox(model.root.children.filter((o) => !(o as Mesh).isMesh)).min.y;
}

it('받는 동안 얼마나 받았는지(0~1)를 알리고, 다 받으면 1이다', async () => {
  const seen: number[] = [];
  await loadModelCar(specOf('mazda-rx7'), CAR_MODEL_FITS['mazda-rx7']!, undefined, (done) => seen.push(done));
  expect(seen.at(-1)).toBe(1);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(seen[0]).toBeGreaterThan(0);
});

describe('loadModelCar(실린 차 모델 12종)', () => {
  it.each(ids)(
    '%s: 타이어가 땅에 닿고, 바퀴가 똑바로 서 있고, 치수가 실제 크기다',
    async (id) => {
      const car = specOf(id);
      const model = await loadModelCar(car, CAR_MODEL_FITS[id]!);
      expect(bottom(model)).toBeCloseTo(0, 2);
      const groups = pivots(model);
      expect(groups).toHaveLength(4);
      groups.forEach((steer, i) => {
        const place = model.wheels[i]!;
        // 구르는 부품 묶음(조향 피벗의 첫 자식)
        const spin = steer.children[0]!;
        const box = preciseBox([spin]);
        const size = box.getSize(new Vector3());
        const center = box.getCenter(new Vector3());
        // 타이어 바닥이 땅(1cm 안)
        expect(box.min.y, `바퀴 ${i} 바닥`).toBeLessThan(0.01);
        expect(box.min.y, `바퀴 ${i} 바닥`).toBeGreaterThan(-0.001);
        // 알려 주는 반지름·폭·중심이 실제 타이어와 같다(연기·타이어 자국·썸네일 조명이 쓴다)
        expect(Math.abs(place.radius - size.y / 2), `바퀴 ${i} 반지름 ${place.radius}`).toBeLessThan(0.006);
        expect(Math.abs(place.width - size.x), `바퀴 ${i} 폭 ${place.width}`).toBeLessThan(0.006);
        expect(center.distanceTo(new Vector3(place.x, place.y, place.z)), `바퀴 ${i} 회전 중심`).toBeLessThan(0.006);
        // 물리 바퀴 반지름과 한 뼘 넘게 다르지 않다
        expect(Math.abs(place.radius / car.dims.wheelRadius - 1), `바퀴 ${i} 반지름 ${place.radius}`).toBeLessThan(0.12);
        // 꺾여 있으면 앞뒤 길이가 높이보다 길어진다
        expect(size.z / size.y, `바퀴 ${i} 꺾임`).toBeLessThan(1.01);
        // 캘리퍼는 구르지 않는다
        spin.traverse((o) => {
          const mesh = o as Mesh;
          if (mesh.isMesh && !Array.isArray(mesh.material)) expect(isCaliper(mesh.material.name), mesh.material.name).toBe(false);
        });
      });
      // 좌우 바퀴가 대칭
      for (const [l, r] of [
        [0, 1],
        [2, 3],
      ] as const) {
        expect(model.wheels[l]!.x + model.wheels[r]!.x, '좌우 대칭').toBeCloseTo(0, 2);
        expect(model.wheels[l]!.z - model.wheels[r]!.z, '좌우 대칭').toBeCloseTo(0, 2);
        expect(model.wheels[l]!.x).toBeGreaterThan(0);
      }
      expect(model.wheels[0]!.z).toBeGreaterThan(model.wheels[2]!.z);
      model.dispose();
    },
    60_000,
  );

  it.each(ids)(
    '%s: 창유리는 짙은 틴트이고(뿌옇게 뜨지 않는다), 알파 0으로 숨겨 둔 재질은 그리지 않는다',
    async (id) => {
      const model = await loadModelCar(specOf(id), CAR_MODEL_FITS[id]!);
      const windows = materialsOf(model).filter((m) => m.transparent && /window/i.test(m.name));
      expect(windows.length, '창유리 재질').toBeGreaterThan(0);
      for (const m of windows) expect(Math.max(m.color.r, m.color.g, m.color.b), m.name).toBeLessThan(0.05);
      for (const m of materialsOf(model)) expect(m.transparent && m.opacity < 0.05, `${m.name} 알파 ${m.opacity}`).toBe(false);
      model.dispose();
    },
    60_000,
  );

  it.each(ids)(
    '%s: 차고에서 고른 색이 차체 도장에 칠해진다',
    async (id) => {
      const paint = 0x2366c4;
      const model = await loadModelCar(specOf(id), CAR_MODEL_FITS[id]!, paint);
      let triangles = 0;
      model.root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh || Array.isArray(mesh.material)) return;
        const m = mesh.material as MeshPhysicalMaterial;
        if (m.name === 'apex-paint' && m.color.getHex() === paint) triangles += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
      });
      // 차체 겉판은 어느 차든 삼각형 1만 개가 넘는다.
      expect(triangles, '고른 색으로 칠해진 삼각형 수').toBeGreaterThan(10_000);
      model.dispose();
    },
    60_000,
  );

  // 차 한 대가 한 패스에 그리는 횟수 상한. 같은 재질끼리 합치지 않은 부품이 생기면(잘게 쪼개진 캘리퍼가 수백 조각) 여기서 걸린다.
  // 화면 전체 예산은 e2e/conditions.spec.ts(출발선, 차 8대, 650회): 차 한 대가 그림자·깊이 패스까지 여러 번 그려진다.
  const DRAWS = { player: 64, near: 44, lite: 32 };
  it.each(ids)(
    '%s: 부품을 같은 재질끼리 합쳐 그리기 횟수가 상한 안이다(플레이어·AI 가까운·AI 가벼운)',
    async (id) => {
      const car = specOf(id);
      const fit = CAR_MODEL_FITS[id]!;
      const player = await loadModelCar(car, fit);
      expect(drawn(player.root), '플레이어 차').toBeLessThanOrEqual(DRAWS.player);
      // 바퀴마다: 구르는 묶음·조향만 따라가는 묶음(캘리퍼) 모두 재질 수만큼만
      for (const steer of pivots(player)) expect(drawn(steer), '바퀴 하나').toBeLessThanOrEqual(10);
      const ai = createAiCar(await loadCarTemplate(car, fit), car, 0xffffff);
      expect(drawn(ai.root), 'AI 가벼운 버전').toBeLessThanOrEqual(DRAWS.lite);
      ai.setNear(true);
      expect(drawn(ai.root), 'AI 가까운 버전').toBeLessThanOrEqual(DRAWS.near);
      player.dispose();
      ai.dispose();
    },
    60_000,
  );

  it.each(['mercedes-amg-gt-black-series', 'porsche-911-gt3-rs'])(
    '%s: AI 차(가벼운 버전·가까운 버전)도 같은 자리에 선다',
    async (id) => {
      const car = specOf(id);
      const fit = CAR_MODEL_FITS[id]!;
      const player = await loadModelCar(car, fit);
      const ai = createAiCar(await loadCarTemplate(car, fit), car, 0xffffff);
      for (const near of [false, true]) {
        ai.setNear(near);
        const visible = ai.root.children.filter((o) => !(o as Mesh).isMesh);
        ai.root.updateMatrixWorld(true);
        expect(preciseBox(visible).min.y, near ? '가까운 버전' : '가벼운 버전').toBeCloseTo(0, 2);
      }
      ai.wheels.forEach((w, i) => {
        const p = player.wheels[i]!;
        expect(Math.hypot(w.x - p.x, w.y - p.y, w.z - p.z), `바퀴 ${i}`).toBeLessThan(1e-4);
        expect(w.radius).toBeCloseTo(p.radius, 4);
      });
      player.dispose();
      ai.dispose();
    },
    60_000,
  );
});

/** 지금 그려지는 메시 중 렌즈 종류가 side인 것. */
function lensMeshes(root: Object3D, side: 'head' | 'tail' | 'cover'): Mesh[] {
  const out: Mesh[] = [];
  root.traverseVisible((o) => {
    const mesh = o as Mesh;
    if (mesh.isMesh && !Array.isArray(mesh.material) && lensSide(mesh.material) === side) out.push(mesh);
  });
  return out;
}

/** 메시의 앞뒤 자리(차 루트 좌표 z, 루트는 원점에 있다). */
function centerZ(mesh: Mesh): number {
  mesh.updateWorldMatrix(true, false);
  return new Box3().setFromObject(mesh).getCenter(new Vector3()).z;
}

/** 램프 속 정점의 빛 표시(+1 앞 · −1 뒤 미등 · LAMP_OFF 뒤 미등 아님): 가까운 버전·플레이어는 aLamp, 가벼운 버전은 무늬 7 정점의 aPbr.z. */
function lampSides(root: Object3D): { lit: number; off: number } {
  let lit = 0;
  let off = 0;
  root.traverseVisible((o) => {
    const g = (o as Mesh).geometry;
    if (!(o as Mesh).isMesh) return;
    const lamp = g.getAttribute('aLamp');
    const pbr = g.getAttribute('aPbr');
    const start = g.drawRange.start;
    const end = Math.min(g.drawRange.start + g.drawRange.count, (lamp ?? pbr)?.count ?? 0);
    for (let i = start; i < end; i++) {
      let side: number;
      if (lamp) side = lamp.getX(i);
      else if (pbr && Math.round(pbr.getW(i)) === PATTERN.lamp) side = pbr.getZ(i);
      else continue;
      if (side === LAMP_OFF) off++;
      else if (side === -1) lit++;
    }
  });
  return { lit, off };
}

describe('뒤 램프(실린 차 모델 12종)', () => {
  it('mazda-rx7: 뒤 투명 렌즈(램프 덮개·후진등)와 범퍼 반사판은 빛나지 않는 렌즈, 전조등 렌즈는 앞에만, 미등 렌즈는 범퍼에 없다', async () => {
    const car = specOf('mazda-rx7');
    const fit = CAR_MODEL_FITS[car.id]!;
    const player = await loadModelCar(car, fit);
    const ai = createAiCar(await loadCarTemplate(car, fit), car, 0xffffff);
    ai.setNear(true);
    for (const [name, model] of [['플레이어', player], ['AI 가까운 버전', ai]] as const) {
      model.setLights({ headlights: 1, brake: 1, reverse: 0, drl: 1 });
      const heads = lensMeshes(model.root, 'head');
      const covers = lensMeshes(model.root, 'cover');
      expect(heads.length, `${name} 전조등 렌즈`).toBeGreaterThan(0);
      expect(covers.length, `${name} 덮개 렌즈`).toBeGreaterThan(0);
      for (const m of heads) {
        expect(centerZ(m), `${name} 전조등 렌즈는 앞`).toBeGreaterThan(0);
        expect((m.material as MeshStandardMaterial).emissiveIntensity, `${name} 전조등 렌즈 발광`).toBeGreaterThan(1);
      }
      for (const m of covers) {
        expect(centerZ(m), `${name} 덮개 렌즈는 뒤`).toBeLessThan(0);
        expect((m.material as MeshStandardMaterial).emissiveIntensity, `${name} 덮개 렌즈 발광`).toBe(0);
      }
      // 범퍼 반사판(차 가운데 쪽 낮은 자리 — 뒤 펜더 옆 표시등 |x| 0.8은 그대로 미등 렌즈)은 붉은 렌즈지만 빛나지 않는다.
      const inBumper = (meshes: Mesh[]): number => {
        let n = 0;
        const v = new Vector3();
        for (const m of meshes) {
          m.updateWorldMatrix(true, false);
          const pos = m.geometry.getAttribute('position');
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
            if (Math.abs(v.x) < 0.7 && v.y < 0.6 && v.z < 0) n++;
          }
        }
        return n;
      };
      expect(inBumper(lensMeshes(model.root, 'tail')), `${name} 범퍼의 미등 렌즈 정점`).toBe(0);
      const redCovers = covers.filter((m) => (m.material as MeshStandardMaterial).color.r > 0.3);
      expect(inBumper(redCovers), `${name} 범퍼 반사판 정점`).toBeGreaterThan(50);
    }
    player.dispose();
    ai.dispose();
  }, 60_000);

  it.each(ids)(
    '%s: 뒤 램프 속 빛 표시 — RX-7만 투명 덮개 아래 미등이 아닌 곳(방향지시등·후진등 자리, 0)이 있고 나머지는 예전처럼 뒤가 모두 미등(−1)',
    async (id) => {
      const car = specOf(id);
      const fit = CAR_MODEL_FITS[id]!;
      const player = await loadModelCar(car, fit);
      const ai = createAiCar(await loadCarTemplate(car, fit), car, 0xffffff);
      const lite = lampSides(ai.root);
      ai.setNear(true);
      const near = lampSides(ai.root);
      const own = lampSides(player.root);
      // 플레이어와 AI 가까운 버전은 같은 원본 정점을 다른 길(합친 뒤 / 원본 계층)로 굽는다 — 좌표가 어긋나면 수가 갈린다.
      if (id === 'mazda-rx7') expect(near, '플레이어 = AI 가까운 버전').toEqual(own);
      for (const [name, s] of [['플레이어', own], ['AI 가벼운 버전', lite], ['AI 가까운 버전', near]] as const) {
        if (id === 'mazda-rx7') {
          expect(s.lit, `${name} 미등`).toBeGreaterThan(0);
          expect(s.off, `${name} 미등이 아닌 곳`).toBeGreaterThan(0);
        } else expect(s.off, `${name} 미등이 아닌 곳`).toBe(0);
      }
      // 빛나지 않는 렌즈(뒤 투명 덮개·반사판)는 RX-7에만 있다.
      if (id !== 'mazda-rx7') for (const m of [player, ai]) expect(lensMeshes(m.root, 'cover'), '빛나지 않는 렌즈').toHaveLength(0);
      player.dispose();
      ai.dispose();
    },
    60_000,
  );
});

describe('createAiCar의 색', () => {
  const car = specOf('ford-mustang-gt500');
  const paintOf = (m: AiCarModel): string => m.paint.getHexString();

  it('색을 고르지 않은 차는 그 차의 기본 색이고, 서 있는 채로 다시 칠할 수 있다', async () => {
    const t = await loadCarTemplate(car, CAR_MODEL_FITS[car.id]!);
    const stock = createAiCar(t, car), blue = createAiCar(t, car, 0x2366c4);
    expect(paintOf(stock)).toBe(STOCK_PAINTS[car.id]!.toString(16).padStart(6, '0'));
    expect(paintOf(blue)).toBe('2366c4');
    blue.setPaint(0xff0000);
    expect(paintOf(blue)).toBe('ff0000');
    blue.setPaint(null);
    expect(paintOf(blue)).toBe(paintOf(stock));
    expect(paintOf(stock), '같은 원본을 쓰는 다른 차는 그대로다').toBe('004aa7');
    stock.dispose();
    blue.dispose();
  });
});

describe('차를 치운 뒤의 GPU 텍스처', () => {
  const W = 160, H = 96;
  let r: WebGLRenderer, scene: Scene, camera: PerspectiveCamera;
  beforeEach(() => {
    r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
    r.setSize(W, H, false);
    scene = new Scene();
    camera = new PerspectiveCamera(40, W / H, 0.1, 100);
    camera.position.set(-3.5, 1.4, 5.5);
    camera.lookAt(0, 0.6, 0);
  });
  afterEach(() => r.dispose());

  /** 한 번 그린 뒤 GPU에 올라가 있는 텍스처 수. */
  const draw = (): number => {
    r.render(scene, camera);
    return r.info.memory.textures;
  };
  /** 지금 화면의 픽셀. */
  const pixels = (): Uint8Array => {
    draw();
    const gl = r.getContext(), out = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  };

  it('차고에서 12종을 두 바퀴 돌아도 한 바퀴 뒤보다 늘지 않는다', { timeout: 120_000 }, async () => {
    let shown: CarModel | undefined;
    /** 차고처럼 새 차를 세운 뒤 앞 차를 버린다. */
    const lap = async (): Promise<number> => {
      for (const id of ids) {
        const next = await loadModelCar(specOf(id), CAR_MODEL_FITS[id]!);
        if (shown) scene.remove(shown.root);
        scene.add(next.root);
        draw();
        shown?.dispose();
        shown = next;
      }
      return draw();
    };
    const first = await lap(), second = await lap();
    expect(first, '차의 텍스처가 올라갔다').toBeGreaterThan(10);
    expect(second).toBe(first);
    // 마지막 차까지 버리면 모든 차가 같이 쓰는 접지 그림자와 three의 반사 표만 남는다
    scene.remove(shown!.root);
    shown!.dispose();
    expect(draw()).toBe(2);
  });

  it('다른 차와 같이 쓰는 것(차종 원본의 텍스처 · 접지 그림자 · 반사맵)은 버리지 않는다', { timeout: 60_000 }, async () => {
    const id = 'mazda-rx7', car = specOf(id), fit = CAR_MODEL_FITS[id]!;
    const sky = new DataTexture(new Uint8Array(64 * 32 * 4).fill(180), 64, 32);
    sky.mapping = EquirectangularReflectionMapping;
    sky.needsUpdate = true;
    const env = new PMREMGenerator(r).fromEquirectangular(sky);
    const t = await loadCarTemplate(car, fit), stays = createAiCar(t, car, 0x2366c4), leaves = createAiCar(t, car, 0xff0000);
    const player = await loadModelCar(car, fit);
    for (const m of [stays, leaves, player]) m.setEnvironment(env.texture, 1);
    for (const m of [stays, leaves]) m.setNear(true);
    scene.add(stays.root);
    const before = pixels(), alone = r.info.memory.textures;
    scene.add(leaves.root, player.root);
    expect(draw(), '플레이어 차의 텍스처는 제 것이다').toBeGreaterThan(alone);
    scene.remove(leaves.root, player.root);
    // 같이 쓰던 것을 버리면 남은 차를 그릴 때 다시 올라간다
    let made = 0;
    const gl = r.getContext(), create = gl.createTexture.bind(gl);
    gl.createTexture = () => (made++, create());
    leaves.dispose();
    player.dispose();
    expect(r.info.memory.textures).toBe(alone);
    expect(pixels()).toEqual(before);
    expect(made).toBe(0);
    stays.dispose();
    env.dispose();
  });
});

describe('프레임이 느린 PC에서 받기', () => {
  it('화면이 메인 스레드를 거의 다 써도 몇 프레임 안에 손질을 끝낸다: 조각마다 · 텍스처마다 · 버퍼마다 한 프레임씩 기다리지 않는다', { timeout: 120_000 }, async () => {
    const id = 'mazda-rx7';
    await (await fetch(CAR_MODEL_FITS[id]!.url)).arrayBuffer();
    let frames = 0, live = true;
    requestAnimationFrame(function busy() {
      const from = performance.now();
      while (performance.now() - from < 60);
      frames++;
      if (live) requestAnimationFrame(busy);
    });
    try {
      await loadModelCar(specOf(id), CAR_MODEL_FITS[id]!, 0xff0000);
    } finally {
      live = false;
    }
    expect(frames).toBeGreaterThan(0);
    expect(frames, '한 줄로 기다리면 수백 프레임이 걸린다').toBeLessThan(40);
  });
});
