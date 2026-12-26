import { DataTexture, FloatType, FogExp2, LinearSRGBColorSpace, PerspectiveCamera, RGBAFormat, Scene, WebGLRenderer, WebGLRenderTarget } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TimeOfDay } from '../../../../data/conditions';
import { SKY_PHOTO_UNIFORMS } from '../../../env/sky';
import { createVeil } from '../land/veil';
import { Skyline } from './skyline';

/** 지평선의 평균색(공기층이 쓰는 색)과, 산이 선 쪽 하늘의 어두운 밝기. */
const AVERAGE = 0.4;
const DARK = 0.02;

describe('먼 산과 밤하늘의 경계', () => {
  let r: WebGLRenderer;
  let target: WebGLRenderTarget;
  const errors: string[] = [];
  const before = { map: SKY_PHOTO_UNIFORMS.skyMap.value, mix: SKY_PHOTO_UNIFORMS.skyMix.value, rot: SKY_PHOTO_UNIFORMS.skyRot.value };
  const sky = (() => {
    // 달이 있는 서쪽(−x) 절반은 환하고, 산이 있는 동쪽 절반은 어둡다. 어두운 쪽에도 별이 박혀 있다.
    const [w, h] = [512, 128];
    const px = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const east = Math.abs(i / w - 0.5) < 0.25;
      const v = east ? (i % 32 === 0 && j % 8 === 0 ? 255 : DARK * 255) : 200;
      px.set([v, v, v, 255], (j * w + i) * 4);
    }
    const t = new DataTexture(px, w, h, RGBAFormat);
    t.generateMipmaps = true;
    t.minFilter = 1008; // LinearMipmapLinearFilter
    t.magFilter = 1006;
    t.needsUpdate = true;
    return t;
  })();

  beforeAll(() => {
    r = new WebGLRenderer({ canvas: document.createElement('canvas'), antialias: false });
    r.outputColorSpace = LinearSRGBColorSpace;
    r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
    target = new WebGLRenderTarget(64, 16, { type: FloatType });
    Object.assign(SKY_PHOTO_UNIFORMS.skyMap, { value: sky });
    SKY_PHOTO_UNIFORMS.skyMix.value = 1;
    SKY_PHOTO_UNIFORMS.skyRot.value = 0;
  });
  afterAll(() => {
    Object.assign(SKY_PHOTO_UNIFORMS.skyMap, { value: before.map });
    SKY_PHOTO_UNIFORMS.skyMix.value = before.mix;
    SKY_PHOTO_UNIFORMS.skyRot.value = before.rot;
    sky.dispose();
    target.dispose();
    r.dispose();
  });

  /** 그림을 받지 않아 새까만 산(빛도 없다)에 공기층만 덮인 색: 가장 높은 봉우리 밑을 가로로 훑은 값들. */
  function haze(time: TimeOfDay): number[] {
    const skyline = new Skyline(createVeil().uniforms);
    skyline.apply({ time, weather: 'clear' });
    const scene = new Scene();
    scene.fog = new FogExp2(0xffffff, -1 / 34000);
    scene.fog.color.setRGB(AVERAGE, AVERAGE, AVERAGE);
    scene.add(skyline.mesh);
    const cam = new PerspectiveCamera(3, 4, 0.2, 9000);
    const at = (66 * Math.PI) / 180;
    cam.lookAt(Math.sin(at), 0.017, Math.cos(at));
    r.setRenderTarget(target);
    r.render(scene, cam);
    r.setRenderTarget(null);
    const px = new Float32Array(64 * 4);
    r.readRenderTargetPixels(target, 0, 8, 64, 1, px);
    skyline.dispose();
    return Array.from({ length: 64 }, (_, k) => px[k * 4]!);
  }

  it('밤에는 그 산이 선 쪽 하늘의 색으로 옅어진다: 달 쪽까지 섞은 평균색이면 하늘보다 밝게 떠 보인다. 별은 비치지 않는다', () => {
    const day = haze('day');
    const night = haze('night');
    expect(errors).toEqual([]);
    const share = 1 - Math.exp(-22 / 34);
    for (const v of day) expect(v).toBeCloseTo(AVERAGE * share, 2);
    for (const v of night) {
      expect(v).toBeGreaterThan(DARK * share * 0.8);
      expect(v).toBeLessThan(DARK * share * 2);
    }
  });
});
