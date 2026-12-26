import { AmbientLight, BufferAttribute, DataArrayTexture, DataTexture, FloatType, LinearSRGBColorSpace, Mesh, OrthographicCamera, PlaneGeometry, RGBAFormat, RGFormat, Scene, WebGLRenderer, WebGLRenderTarget, type MeshStandardMaterial, type Texture } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GLOBAL_UNIFORMS } from '../../../core/materialPatch';
import { createWallMaterial } from './cliffs';
import { CanyonLight } from './light';
import { plainDetail } from './detail';
import { createSoilMaterial } from './soil';

/** 멀리 있어 가까운 결이 섞이지 않는 거리(m). */
const FAR = 500;

describe('눈이 쌓이는 비탈', () => {
  let r: WebGLRenderer;
  let target: WebGLRenderTarget;
  const light = new CanyonLight();
  const made: { dispose(): void }[] = [light];
  const errors: string[] = [];
  let wall: MeshStandardMaterial;
  let soil: MeshStandardMaterial;

  beforeAll(() => {
    r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
    r.outputColorSpace = LinearSRGBColorSpace;
    r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
    target = new WebGLRenderTarget(4, 4, { type: FloatType });
    const ready = <T extends Texture>(t: T): T => {
      t.needsUpdate = true;
      made.push(t);
      return t;
    };
    // 가운데 밝기의 붉은 바위와 흙(요철 없음).
    const color = new Uint8Array([112, 50, 32, 255]);
    const w = createWallMaterial(light.uniforms, { canyonDetail: { value: plainDetail() } });
    w.uniforms.wallColor.value = ready(Object.assign(new DataArrayTexture(color, 1, 1, 1), { format: RGBAFormat }));
    w.uniforms.wallTilt.value = ready(Object.assign(new DataArrayTexture(new Uint8Array([128, 128]), 1, 1, 1), { format: RGFormat }));
    const s = createSoilMaterial(light.uniforms, { canyonDetail: { value: plainDetail() } });
    s.uniforms.soilColor.value = ready(new DataTexture(color, 1, 1, RGBAFormat));
    s.uniforms.soilTilt.value = ready(new DataTexture(new Uint8Array([128, 128]), 1, 1, RGFormat));
    [wall, soil] = [w.material, s.material];
    made.push(wall, soil);
  });
  afterAll(() => {
    GLOBAL_UNIFORMS.uSnow.value = 0;
    for (const m of made) m.dispose();
    target.dispose();
    r.dispose();
  });

  /** 위쪽 성분이 up인 면의 파란빛(붉은 바위 0에 가깝고 눈이 덮이면 크다). */
  function blue(material: MeshStandardMaterial, up: number, snow = 1): number {
    GLOBAL_UNIFORMS.uSnow.value = snow;
    const g = new PlaneGeometry(4, 4);
    const n = [0, Math.round(up * 127), Math.round(Math.sqrt(1 - up * up) * 127), 0];
    const four = (v: number[], normalized: boolean): BufferAttribute => new BufferAttribute(Int8Array.from({ length: 16 }, (_, k) => v[k % 4]!), 4, normalized);
    g.setAttribute('normal', four(n, true));
    g.setAttribute('aFace', four(n, false));
    g.setAttribute('aTile', new BufferAttribute(new Float32Array(8), 2));
    g.setAttribute('aSky', new BufferAttribute(new Uint8Array(16).fill(200), 4, true));
    const scene = new Scene();
    scene.add(new Mesh(g, material), new AmbientLight(0xffffff, Math.PI));
    const cam = new OrthographicCamera(-1, 1, 1, -1, 1, FAR * 2);
    cam.position.set(0, 0, FAR);
    r.setRenderTarget(target);
    r.render(scene, cam);
    r.setRenderTarget(null);
    const px = new Float32Array(4);
    r.readRenderTargetPixels(target, 2, 2, 1, 1, px);
    g.dispose();
    expect(errors).toEqual([]);
    return px[2]!;
  }

  it('벽과 흙이 같은 기울기에서 희어진다: 다르면 두 메시가 만나는 삼각형이 종이를 오려 붙인 듯 드러난다', () => {
    const white = blue(wall, 0.95);
    for (const up of [0.5, 0.6, 0.65, 0.7, 0.75, 0.8, 0.95]) expect(Math.abs(blue(wall, up) - blue(soil, up)) / white, `기울기 ${up}`).toBeLessThan(0.45);
  });

  it('선 벽은 맨 바위이고 누운 땅은 희다', () => {
    for (const m of [wall, soil]) {
      expect(blue(m, 0.95)).toBeGreaterThan(blue(m, 0.95, 0) * 4);
      expect(blue(m, 0.3) / blue(m, 0.3, 0)).toBeLessThan(1.6);
    }
  });
});
