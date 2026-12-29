import {
  BoxGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  Float32BufferAttribute,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, TIMES_OF_DAY, WEATHERS } from '../../data/conditions';
import { TRACKS } from '../../data/tracks';
import { RenderPipeline } from '../core/pipeline';
import { qualitySettings } from '../core/quality';
import { bakeLampSide, bakeWheelRadial, createLampUniforms, createPaintMaterial, lampLevels, tuneMaterial } from './carMaterials';
import { LAMP_OFF } from './lampSide';
import { createPartsMaterial, PATTERN } from './partsMaterial';

const SIZE = 32;

function renderer(): { r: WebGLRenderer; errors: string[] } {
  const r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false, preserveDrawingBuffer: true });
  r.setSize(SIZE, SIZE, false);
  const errors: string[] = [];
  r.debug.onShaderError = (gl, program, vs, fs) => {
    errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
  };
  return { r, errors };
}

function whiteTexture(): DataTexture {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat);
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function center(r: WebGLRenderer): [number, number, number] {
  const gl = r.getContext();
  const px = new Uint8Array(4);
  gl.readPixels(SIZE / 2, SIZE / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return [px[0]!, px[1]!, px[2]!];
}

/** 화면을 꽉 채우는 판 하나를 그 재질로 그린다(뒤에는 background 색 판). */
function drawQuad(material: Material, geo: BufferGeometry = new PlaneGeometry(2, 2), background?: number): [number, number, number] {
  const { r, errors } = renderer();
  const scene = new Scene();
  // 화면 정면 반사(거울 하이라이트)가 생기지 않게 옆에서 약하게 비춘다.
  scene.add(new HemisphereLight(0xffffff, 0x444444, 0.35));
  const sun = new DirectionalLight(0xffffff, 0.6);
  sun.position.set(1, 1, 0.4);
  scene.add(sun);
  if (background !== undefined) {
    const back = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ color: background }));
    back.position.z = -1;
    scene.add(back);
  }
  scene.add(new Mesh(geo, material));
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  cam.position.z = 2;
  r.render(scene, cam);
  expect(errors).toEqual([]);
  const c = center(r);
  r.dispose();
  return c;
}

describe('차 재질 셰이더(컴파일·결과)', () => {
  it('도장(클리어코트·플레이크·반사 강조)이 컴파일된다', () => {
    const c = drawQuad(createPaintMaterial(new Color(0.8, 0.1, 0.1), null, 1));
    expect(c[0]).toBeGreaterThan(c[2]);
  });

  it('유리: 뒤가 비치되(완전히 가리지 않음) 틴트로 어두워진다', () => {
    const glass = new MeshPhysicalMaterial({ color: 0x000000, transparent: true, opacity: 0.25, transmission: 1 });
    glass.name = 'Window_Material';
    tuneMaterial(glass, 'glass', { metersPerUnit: 1, lamp: createLampUniforms() });
    const c = drawQuad(glass, new PlaneGeometry(2, 2), 0xff0000);
    // 빨간 배경이 (1−알파)만큼 비친다: 원래 255에서 확실히 어두워졌지만 사라지지 않았다.
    expect(c[0]).toBeGreaterThan(90);
    expect(c[0]).toBeLessThan(235);
  });

  it('브레이크등 렌즈: 발광이 투명도로 줄지 않는다', () => {
    const lens = new MeshPhysicalMaterial({ color: 0x800000, transparent: true, opacity: 0.25, transmission: 1 });
    tuneMaterial(lens, 'tailLens', { metersPerUnit: 1, lamp: createLampUniforms() });
    lens.emissiveIntensity = 4;
    const c = drawQuad(lens, new PlaneGeometry(2, 2), 0x000000);
    expect(c[0]).toBeGreaterThan(200);
    expect(c[1]).toBeLessThan(80);
  });

  it('미등은 어느 서킷의 어느 때에나 화면에서 빨갛고(살구색이 아니다), 브레이크를 밟으면 훨씬 밝다', () => {
    const lens = new MeshPhysicalMaterial({ transparent: true, opacity: 0.25 });
    tuneMaterial(lens, 'tailLens', { metersPerUnit: 1, lamp: createLampUniforms() });
    const scene = new Scene();
    scene.background = new Color(0x000000);
    scene.add(new Mesh(new PlaneGeometry(2, 2), lens));
    const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    cam.position.z = 2;
    const p = new RenderPipeline(document.createElement('canvas'), scene, cam, qualitySettings('low'), { preserveDrawingBuffer: true });
    p.setSize(SIZE, SIZE, 1);
    p.finish.grain = 0;
    p.finish.vignette = 0;
    for (const { id, look } of TRACKS) for (const t of TIMES_OF_DAY) for (const w of WEATHERS) {
      const c = resolveConditions(t, w, look);
      if (!c.headlights) continue;
      p.setExposure(c.seenExposure);
      p.setGrade(c);
      const seen = (brake: number): [number, number, number] => {
        lens.emissiveIntensity = lampLevels({ headlights: 1, brake, drl: 1 }, c.tailLight).tail;
        p.render(1 / 60);
        return center(p.renderer);
      };
      const [r, g, b] = seen(0), name = `${id} ${t} ${w}: ${r},${g},${b}`;
      expect(r, name).toBeGreaterThan(145);
      expect(Math.max(g, b), name).toBeLessThan(r / 2.8);
      const stop = seen(1);
      expect(stop[0] + stop[1] + stop[2], `${name} → ${stop}`).toBeGreaterThan((r + g + b) * 2.2);
    }
    p.dispose();
  }, 60_000);

  it('램프 속: 모델마다 빛나는 밝기를 정할 수 있다 — 어두운 회색으로 그린 등(720S의 가는 줄)도 켜지고, 정하지 않은 차는 예전 그대로다', () => {
    const lit = (range?: readonly [number, number], side = -1): number => {
      const lamp = createLampUniforms(range);
      const m = new MeshPhysicalMaterial({ map: whiteTexture(), color: new Color(0.2, 0.2, 0.2), roughness: 0.5 });
      tuneMaterial(m, 'lamp', { metersPerUnit: 1, lamp });
      lamp.uLampTail.value = lamp.uLampHead.value = 2;
      const g = new PlaneGeometry(2, 2);
      bakeLampSide(g, () => side);
      return drawQuad(m, g)[0];
    };
    const plain = lit();
    expect(lit([0.06, 0.16])).toBeGreaterThan(plain + 80);
    // 앞 램프는 그 값과 상관없다
    expect(lit([0.06, 0.16], 1)).toBe(lit(undefined, 1));
  });

  it('램프 속: 제 빛을 그려 둔 모델(AMG)의 뒤는 늘 켜진 흰빛이 아니라 미등과 브레이크등을 따르고, 앞은 그대로다', () => {
    const lit = (side: number, tail: number): [number, number, number] => {
      const lamp = createLampUniforms([0.05, 0.1]);
      const m = new MeshPhysicalMaterial({ map: whiteTexture(), color: new Color(0.3, 0.01, 0.01), emissive: 0xffffff, emissiveMap: whiteTexture(), emissiveIntensity: 2, roughness: 0.5 });
      tuneMaterial(m, 'lamp', { metersPerUnit: 1, lamp });
      lamp.uLampTail.value = tail;
      const g = new PlaneGeometry(2, 2);
      bakeLampSide(g, () => side);
      return drawQuad(m, g);
    };
    const off = lit(-1, 0), run = lit(-1, 0.4), stop = lit(-1, 9);
    expect(off[1], '꺼진 뒤는 하얗지 않다').toBeLessThan(120);
    expect(run[0]).toBeGreaterThan(off[0] + 30);
    expect(run[1]).toBeLessThan(120);
    expect(stop[0]).toBeGreaterThan(run[0] + 20);
    expect(lit(LAMP_OFF, 9), '미등이 아닌 곳').toEqual(lit(LAMP_OFF, 0));
    expect(Math.min(...lit(1, 0)), '앞(주간등)은 늘 켜져 있다').toBeGreaterThan(240);
  });

  it('램프 속: 뒤쪽(aLamp<0)은 미등 세기만큼 붉게 빛난다', () => {
    const lamp = createLampUniforms();
    const m = new MeshPhysicalMaterial({ map: whiteTexture(), roughness: 0.5 });
    tuneMaterial(m, 'lamp', { metersPerUnit: 1, lamp });
    lamp.uLampTail.value = 5;
    const g = new PlaneGeometry(2, 2);
    bakeLampSide(g, () => -1);
    const c = drawQuad(m, g);
    expect(c[0]).toBeGreaterThan(200);
    expect(c[0] - c[1]).toBeGreaterThan(100);
  });

  it('램프 속: 뒤쪽이라도 미등이 아닌 곳(표시 LAMP_OFF — 빛나지 않는 렌즈만 덮은 방향지시등·후진등 자리)은 빛나지 않는다', () => {
    const lamp = createLampUniforms();
    const m = new MeshPhysicalMaterial({ map: whiteTexture(), roughness: 0.5 });
    tuneMaterial(m, 'lamp', { metersPerUnit: 1, lamp });
    lamp.uLampTail.value = 5;
    lamp.uLampHead.value = 5;
    const g = new PlaneGeometry(2, 2);
    bakeLampSide(g, () => LAMP_OFF);
    const c = drawQuad(m, g);
    // 조명만 받은 흰 면(무채색)
    expect(Math.abs(c[0] - c[1])).toBeLessThan(12);
    expect(Math.abs(c[0] - c[2])).toBeLessThan(12);
  });

  it('램프 속: 앞(+1)과 뒤(−1) 정점을 잇는 면은 가운데도 빛난다(차 중심을 가로지르는 램프 조각 — 예전 그대로)', () => {
    const lit = (side: (x: number) => number): [number, number, number] => {
      const lamp = createLampUniforms();
      const m = new MeshPhysicalMaterial({ map: whiteTexture(), roughness: 0.5 });
      tuneMaterial(m, 'lamp', { metersPerUnit: 1, lamp });
      lamp.uLampTail.value = 5;
      lamp.uLampHead.value = 5;
      const g = new PlaneGeometry(2, 2);
      const pos = g.getAttribute('position');
      bakeLampSide(g, (i) => side(pos.getX(i)));
      return drawQuad(m, g);
    };
    const off = lit(() => LAMP_OFF);
    const across = lit((x) => (x > 0 ? 1 : -1));
    expect(Math.max(...across), `가운데 ${across} · 꺼진 면 ${off}`).toBeGreaterThan(Math.max(...off) + 60);
  });

  it('부품 재질(가벼운 버전)의 램프 속: 뒤(aPbr.z −1)는 붉게 빛나고, 미등이 아닌 곳(LAMP_OFF)은 빛나지 않는다', () => {
    const quad = (side: number): BufferGeometry => {
      const g = new PlaneGeometry(2, 2).toNonIndexed();
      const n = g.getAttribute('position').count;
      g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      const pbr = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) pbr.set([0.5, 0, side, PATTERN.lamp], i * 4);
      g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
      return g;
    };
    const m = () => createPartsMaterial({ paint: { value: new Color(1, 1, 1) }, lampHead: { value: 5 }, lampTail: { value: 5 } });
    const tail = drawQuad(m(), quad(-1));
    expect(tail[0] - tail[1]).toBeGreaterThan(100);
    const off = drawQuad(m(), quad(LAMP_OFF));
    expect(Math.abs(off[0] - off[1])).toBeLessThan(12);
    expect(Math.abs(off[0] - off[2])).toBeLessThan(12);
    // 앞(+1)과 뒤(−1) 정점을 잇는 면은 가운데도 빛난다(예전 그대로).
    const g = new PlaneGeometry(2, 2).toNonIndexed();
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    const pbr = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) pbr.set([0.5, 0, g.getAttribute('position').getX(i) > 0 ? 1 : -1, PATTERN.lamp], i * 4);
    g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
    const across = drawQuad(m(), g);
    expect(Math.max(...across), `가운데 ${across} · 꺼진 면 ${off}`).toBeGreaterThan(Math.max(...off) + 60);
  });

  it('바퀴: 반지름 바깥 띠(고무)는 금속성이 빠져 거칠어진다', () => {
    const m = new MeshPhysicalMaterial({ color: 0x202020, metalness: 1, roughness: 0.2 });
    tuneMaterial(m, 'wheel', { metersPerUnit: 1, lamp: createLampUniforms() });
    const g = new PlaneGeometry(2, 2);
    bakeWheelRadial(g, 1);
    expect(g.getAttribute('aRadial').count).toBe(4);
    drawQuad(m, g);
  });

  it('부품 재질의 도장·램프·그릴 무늬가 컴파일되고 도장은 차마다 색을 받는다', () => {
    const paint = { value: new Color(0, 0, 1) };
    const m = createPartsMaterial({ paint, lampHead: { value: 0 }, lampTail: { value: 0 } });
    const g = new BoxGeometry(2, 2, 0.1).toNonIndexed();
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    const pbr = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) pbr.set([0.4, 0, 1, PATTERN.paint], i * 4);
    g.setAttribute('aPbr', new Float32BufferAttribute(pbr, 4));
    const c = drawQuad(m, g);
    expect(c[2]).toBeGreaterThan(c[0] + 20);
    for (const pattern of [PATTERN.lamp, PATTERN.grille]) {
      for (let i = 0; i < n; i++) pbr[i * 4 + 3] = pattern;
      drawQuad(createPartsMaterial({ paint }), g);
    }
  });
});
