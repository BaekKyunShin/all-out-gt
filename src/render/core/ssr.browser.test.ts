import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, Vector3 } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { GLOBAL_UNIFORMS } from './materialPatch';
import { RenderPipeline } from './pipeline';
import { qualitySettings } from './quality';
import { ROAD_SSR_UNIFORMS, SSR_RECEIVER_GLSL, WATER_SSR_UNIFORMS, trackWaterReceiver, waterSsrAlphaGlsl } from './ssrState';

const W = 160;
const H = 120;

/**
 * 노면 대역(실제 노면 재질과 같은 약속): 반사가 켜지면 알파에 −세기를 적고,
 * 반사 패스가 지난 프레임에 만든 반사 버퍼를 자기 월드 위치로 되짚어 읽어 더한다.
 */
function roadMaterial(weight: number, env = 0): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...ROAD_SSR_UNIFORMS },
    vertexShader: 'varying vec3 vW;\nvoid main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
    fragmentShader: `${SSR_RECEIVER_GLSL}
varying vec3 vW;
void main() {
  vec3 r = uSsrOn > 0.5 ? ssrRadiance(vW, vec2(0.0), vec3(${env.toFixed(3)})) : vec3(0.0);
  gl_FragColor = vec4(vec3(0.02) + r * 0.6, uSsrOn > 0.5 ? ${(-weight).toFixed(3)} : 1.0);
}`,
  });
}

/** 수면 대역(바다 재질과 같은 약속): 젖음과 무관하게 uWaterSsrOn이면 알파에 −세기를 적고 반사 버퍼를 읽는다. */
function waterMaterial(weight: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...ROAD_SSR_UNIFORMS, ...WATER_SSR_UNIFORMS },
    vertexShader: 'varying vec3 vW;\nvoid main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
    fragmentShader: `${SSR_RECEIVER_GLSL}
uniform float uWaterSsrOn;
varying vec3 vW;
void main() {
  vec3 r = uWaterSsrOn > 0.5 ? ssrRadiance(vW, vec2(0.0), vec3(0.0)) : vec3(0.0);
  gl_FragColor = vec4(vec3(0.02) + r * 0.6, 1.0);
  ${waterSsrAlphaGlsl(weight.toFixed(3))}
}`,
  });
}

interface Shot {
  px: Uint8Array;
  glError: number;
  calls: number;
}

/**
 * 카메라(높이 1.2m) 앞 노면 위 14m 지점, 높이 2.2m에 밝은 상자. 상자의 거울상은 노면 약 5m 앞(화면 아래쪽 30% 높이)에 생긴다.
 * frames: 그릴 프레임 수(반사는 다음 프레임부터 보인다).
 */
function render(opts: {
  reflections: boolean;
  wetness: number;
  weight?: number;
  frames?: number;
  box?: number;
  bloom?: boolean;
  water?: boolean;
  /** 거울상과 상자 사이에 반사 광선을 막는 낮은 턱(물결 마루 대역): 수면 픽셀로 표시하거나 보통 물체로. */
  occluder?: 'water' | 'solid';
}): Shot {
  GLOBAL_UNIFORMS.uWetness.value = opts.wetness;
  const canvas = document.createElement('canvas');
  const scene = new Scene();
  scene.background = new Color(0.01, 0.01, 0.012);
  const road = new Mesh(new PlaneGeometry(40, 80).rotateX(-Math.PI / 2), (opts.water ? waterMaterial : roadMaterial)(opts.weight ?? 1));
  road.position.set(0, 0, -30);
  scene.add(road);
  const k = opts.box ?? 6;
  const box = new Mesh(new BoxGeometry(1.2, 0.6, 0.4), new MeshBasicMaterial({ color: new Color(k, k, k * 0.8) }));
  box.position.set(0, 2.2, -14);
  scene.add(box);
  if (opts.occluder) {
    const mat = opts.occluder === 'water' ? waterMaterial(opts.weight ?? 1) : new MeshBasicMaterial({ color: new Color(0.02, 0.02, 0.02) });
    const crest = new Mesh(new BoxGeometry(6, 0.5, 0.3), mat);
    crest.position.set(0, 0.25, -6.2);
    scene.add(crest);
  }
  const camera = new PerspectiveCamera(50, W / H, 0.2, 500);
  camera.position.set(0, 1.2, 0);
  camera.lookAt(0, 0.6, -10);
  camera.updateMatrixWorld();
  const p = new RenderPipeline(canvas, scene, camera, qualitySettings('low'), { preserveDrawingBuffer: true, reflections: opts.reflections });
  p.setSize(W, H);
  p.finish.grain = 0;
  // 블룸은 밝은 반사 빛을 화면 전체로 번지게 하므로 "노면 밖은 그대로" 검사에서는 끈다.
  if (opts.bloom === false) p.bloom.intensity = 0;
  for (let f = 0; f < (opts.frames ?? 2); f++) p.render(1 / 60);
  const gl = p.renderer.getContext();
  const px = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const glError = gl.getError();
  const calls = p.renderer.info.render.calls;
  p.dispose();
  return { px, glError, calls };
}

/** (x, y: 아래 왼쪽 원점) 픽셀 밝기 합. */
const lum = (s: Shot, x: number, y: number): number => {
  const i = (y * W + x) * 4;
  return s.px[i]! + s.px[i + 1]! + s.px[i + 2]!;
};

function maxDiff(a: Shot, b: Shot, x0 = 0, y0 = 0, x1 = W, y1 = H): number {
  let m = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * W + x) * 4 + c;
        m = Math.max(m, Math.abs(a.px[i]! - b.px[i]!));
      }
  return m;
}

afterEach(() => {
  GLOBAL_UNIFORMS.uWetness.value = 0;
});

describe('젖은 노면 반사(SSR)', () => {
  it('젖은 노면에 밝은 물체의 거울상이 생긴다', () => {
    const on = render({ reflections: true, wetness: 1 });
    const off = render({ reflections: false, wetness: 1 });
    expect(on.glError).toBe(0);
    // 거울상 자리(가운데, 아래에서 약 30%)가 밝아진다.
    let gain = 0;
    for (let y = 26; y < 46; y++) gain = Math.max(gain, lum(on, W / 2, y) - lum(off, W / 2, y));
    expect(gain).toBeGreaterThan(60);
    // 옆쪽 노면(거울상에서 먼 곳)은 거의 그대로.
    expect(maxDiff(on, off, 4, 10, 30, 30)).toBeLessThanOrEqual(4);
  });

  it('노면이 아닌 픽셀(물체·하늘)은 바뀌지 않는다', () => {
    const on = render({ reflections: true, wetness: 1, bloom: false });
    const off = render({ reflections: false, wetness: 1, bloom: false });
    expect(maxDiff(on, off, 0, 70, W, H)).toBeLessThanOrEqual(1);
  });

  it('반사 패스는 장면 버퍼를 쓰지 않는다: 첫 프레임(반사 버퍼가 아직 빔)은 패스가 없을 때와 같다', () => {
    const first = render({ reflections: true, wetness: 1, frames: 1 });
    const off = render({ reflections: false, wetness: 1, frames: 1 });
    expect(maxDiff(first, off)).toBeLessThanOrEqual(1);
  });

  it('마른 날(젖음 0)에는 반사 패스를 빼고 만든 것과 같다', () => {
    const dry = render({ reflections: true, wetness: 0 });
    const none = render({ reflections: false, wetness: 0 });
    expect(maxDiff(dry, none)).toBeLessThanOrEqual(1);
  });

  it('덜 젖은 곳(거친 물막)은 반사가 세로로 길게 번진다', () => {
    // 너무 밝으면 화면 값이 포화돼 모양을 못 재므로 상자를 어둡게, 블룸 없이.
    const rough = render({ reflections: true, wetness: 1, weight: 0.5, box: 1.5, bloom: false });
    const off = render({ reflections: false, wetness: 1, weight: 0.5, box: 1.5, bloom: false });
    const gain = (x: number, y: number): number => lum(rough, x, y) - lum(off, x, y);
    let peakY = 0;
    let peak = -1;
    for (let y = 10; y < 60; y++) {
      const g = gain(W / 2, y);
      if (g > peak) {
        peak = g;
        peakY = y;
      }
    }
    expect(peak).toBeGreaterThan(20);
    // 세로로: 거울상 자리에서 위아래 10픽셀 떨어져도 밝다. 가로로: 같은 거리 옆은 훨씬 어둡다.
    const vertical = Math.max(gain(W / 2, peakY - 10), gain(W / 2, peakY + 10));
    const horizontal = Math.max(gain(W / 2 - 10, peakY), gain(W / 2 + 10, peakY));
    expect(vertical).toBeGreaterThan(horizontal * 1.5 + 4);
  });

  it('해상도 단계를 바꾼 바로 그 프레임에도 반사가 끊기지 않는다', () => {
    // 픽셀 비율 2배 → 1배(단계 표 맨 아래)로 바꾸는 장면. 비교 기준은 처음부터 1배로 그린 것.
    const shot = (resize: boolean): Shot => {
      GLOBAL_UNIFORMS.uWetness.value = 1;
      const canvas = document.createElement('canvas');
      const scene = new Scene();
      scene.background = new Color(0.01, 0.01, 0.012);
      const road = new Mesh(new PlaneGeometry(40, 80).rotateX(-Math.PI / 2), roadMaterial(1));
      road.position.set(0, 0, -30);
      scene.add(road);
      const box = new Mesh(new BoxGeometry(1.2, 0.6, 0.4), new MeshBasicMaterial({ color: new Color(6, 6, 4.8) }));
      box.position.set(0, 2.2, -14);
      scene.add(box);
      const camera = new PerspectiveCamera(50, W / H, 0.2, 500);
      camera.position.set(0, 1.2, 0);
      camera.lookAt(0, 0.6, -10);
      camera.updateMatrixWorld();
      const q = { ...qualitySettings('low'), maxPixelRatio: 2, minPixelRatio: 1 };
      const p = new RenderPipeline(canvas, scene, camera, q, { preserveDrawingBuffer: true, reflections: true });
      p.setSize(W, H, 2);
      p.finish.grain = 0;
      const last = p.ladder.length - 1;
      if (!resize) p.setRenderLevel(last);
      p.render(1 / 60);
      p.render(1 / 60);
      if (resize) p.setRenderLevel(last);
      p.render(1 / 60);
      const gl = p.renderer.getContext();
      const px = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const out = { px, glError: gl.getError(), calls: 0 };
      p.dispose();
      return out;
    };
    const resized = shot(true);
    const steady = shot(false);
    expect(resized.glError).toBe(0);
    // 거울상 자리 밝기: 바꾼 프레임도 처음부터 그 크기로 그린 것과 거의 같다(반 해상도 번짐 차이만큼).
    let a = 0;
    let b = 0;
    for (let y = 26; y < 46; y++) {
      a = Math.max(a, lum(resized, W / 2, y));
      b = Math.max(b, lum(steady, W / 2, y));
    }
    expect(b).toBeGreaterThan(120);
    expect(a).toBeGreaterThan(b * 0.8);
  });

  it('마른 날에도 수면 수신자가 있으면 패스가 돌아 수면에 거울상이 생긴다(노면 uSsrOn은 0)', () => {
    trackWaterReceiver(1);
    try {
      const on = render({ reflections: true, wetness: 0, water: true });
      const off = render({ reflections: false, wetness: 0, water: true });
      let gain = 0;
      for (let y = 26; y < 46; y++) gain = Math.max(gain, lum(on, W / 2, y) - lum(off, W / 2, y));
      expect(gain).toBeGreaterThan(60);
      expect(on.glError).toBe(0);
    } finally {
      trackWaterReceiver(-1);
    }
  });

  it('수면 반사 광선은 다른 물결(수면 픽셀)에 막히지 않는다 — 보통 물체에는 막힌다', () => {
    trackWaterReceiver(1);
    try {
      const gainOf = (occluder: 'water' | 'solid'): number => {
        const on = render({ reflections: true, wetness: 0, water: true, occluder, bloom: false });
        const off = render({ reflections: false, wetness: 0, water: true, occluder, bloom: false });
        let g = 0;
        for (let y = 26; y < 40; y++) g = Math.max(g, lum(on, W / 2, y) - lum(off, W / 2, y));
        return g;
      };
      const throughWater = gainOf('water');
      const blocked = gainOf('solid');
      expect(throughWater).toBeGreaterThan(60);
      expect(blocked).toBeLessThan(throughWater * 0.4);
    } finally {
      trackWaterReceiver(-1);
    }
  });

  describe('차 밑과 범퍼 바로 뒤의 젖은 노면(cars)', () => {
    /**
     * 하늘빛(환경 반사)을 받는 젖은 노면 위로 어두운 차 대역(바닥 높이 0.25m · 길이 4.2m)과 7.5m 뒤의 카메라가 함께 달린다(프레임마다 speed m, 0.6 = 시속 130km).
     * 노면은 지난 프레임의 반사를 읽으므로, 그 프레임에 차 밑이거나 차체에 가려 있던 곳이 범퍼 뒤로 드러난다.
     * 차 밑에는 접지 그늘 판을 깐다: 보통 섞기라서 그 아래 노면의 반사 표시(음수 알파)를 지운다.
     * 뒷면에서 gap(m)만큼 뒤(음수 = 차 밑) 노면의 밝기를 같은 그림의 옆 노면(하늘만 비친다)에 견준다. known = 반사 패스가 차의 자리를 안다.
     */
    const lit = (known: boolean, gap: number, x = 0, speed = 0.6): number => {
      GLOBAL_UNIFORMS.uWetness.value = 1;
      // 범퍼 밑의 좁은 틈이 몇 픽셀은 되게 크게 그린다.
      const [w, h] = [W * 4, H * 4];
      const scene = new Scene();
      scene.background = new Color(0.5, 0.5, 0.5);
      const road = new Mesh(new PlaneGeometry(40, 80).rotateX(-Math.PI / 2), roadMaterial(1, 0.5));
      road.position.set(0, 0, -30);
      scene.add(road);
      const car = new Group();
      car.position.set(0, 0, -7.5 - 2.1);
      const box = new Mesh(new BoxGeometry(2, 1, 4.2), new MeshBasicMaterial({ color: 0x000000 }));
      box.position.y = 0.25 + 0.5;
      const shade = new Mesh(new PlaneGeometry(2.2, 4.4).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.7, depthWrite: false }));
      shade.position.y = 0.02;
      scene.add(car.add(box, shade));
      const camera = new PerspectiveCamera(50, w / h, 0.2, 500);
      camera.position.set(0, 1.7, 0);
      camera.lookAt(0, 0.8, -10);
      const p = new RenderPipeline(document.createElement('canvas'), scene, camera, qualitySettings('low'), { preserveDrawingBuffer: true, reflections: true });
      p.setSize(w, h);
      p.finish.grain = 0;
      p.bloom.intensity = 0;
      p.reflections!.cars = known ? [{ matrixWorld: car.matrixWorld, length: 4.2, width: 2 }] : [];
      for (let f = 0; f < 6; f++) {
        car.position.z -= speed;
        camera.position.z -= speed;
        p.render(1 / 60);
      }
      const gl = p.renderer.getContext();
      const read = (wx: number): number => {
        const at = new Vector3(wx, 0, camera.position.z - 7.5 + gap).project(camera);
        const px = new Uint8Array(4);
        gl.readPixels(Math.round((at.x * 0.5 + 0.5) * w), Math.round((at.y * 0.5 + 0.5) * h), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px[0]! + px[1]! + px[2]!;
      };
      const ratio = read(x) / read(3);
      expect(gl.getError()).toBe(0);
      p.dispose();
      return ratio;
    };

    it.each([
      ['서 있을 때 범퍼 밑으로 들어간 광선', 0.1, 0],
      ['달릴 때 그늘 판이 반사 표시를 지웠던 자리', 0.3, 0.6],
      ['아주 빨리 달릴 때 지난 프레임에 차체에 가려 있던 자리', 0.9, 1.3],
    ])('%s: 하늘이 아니라 어두운 밑바닥이 비친다', (_name, gap, speed) => {
      expect(lit(false, gap, 0, speed)).toBeGreaterThan(0.9);
      expect(lit(true, gap, 0, speed)).toBeLessThan(0.3);
    });

    it('차에서 먼 노면과 차 옆의 노면은 그대로다', () => {
      expect(lit(true, 4)).toBe(lit(false, 4));
      expect(lit(true, 0.3, 2.2)).toBe(lit(false, 0.3, 2.2));
    });
  });

  it('수면 반사 상태는 노면과 따로: 패스가 있고 수면이 있을 때만 uWaterSsrOn = 1, 노면 uSsrOn은 젖음을 따른다', () => {
    const canvas = document.createElement('canvas');
    const camera = new PerspectiveCamera(50, 1, 0.2, 100);
    const p = new RenderPipeline(canvas, new Scene(), camera, qualitySettings('low'), { reflections: true });
    try {
      GLOBAL_UNIFORMS.uWetness.value = 0;
      expect(WATER_SSR_UNIFORMS.uWaterSsrOn.value).toBe(0);
      trackWaterReceiver(1);
      expect(WATER_SSR_UNIFORMS.uWaterSsrOn.value).toBe(1);
      expect(ROAD_SSR_UNIFORMS.uSsrOn.value).toBe(0);
      expect(p.reflections!.enabled).toBe(true);
      trackWaterReceiver(-1);
      expect(WATER_SSR_UNIFORMS.uWaterSsrOn.value).toBe(0);
      expect(p.reflections!.enabled).toBe(false);
    } finally {
      p.dispose();
    }
    // 패스가 없으면(품질 낮음 기본) 수면이 있어도 꺼진다.
    trackWaterReceiver(1);
    expect(WATER_SSR_UNIFORMS.uWaterSsrOn.value).toBe(0);
    trackWaterReceiver(-1);
  });

  it('그리기는 2회만 늘어난다(추적·번짐, 반 해상도)', () => {
    const on = render({ reflections: true, wetness: 1 });
    const off = render({ reflections: false, wetness: 1 });
    expect(on.calls - off.calls).toBe(2);
  });
});
