import { Color, DataTexture, LinearSRGBColorSpace, NearestFilter, PerspectiveCamera, RepeatWrapping, RGBAFormat, Scene, UnsignedByteType, WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { Sky } from './sky';

const SIZE = 64;

interface Shot {
  /** 화면 가운데 열에서 지평선 위 offset 픽셀의 선형 RGB(0~1). */
  at(offset: number, column?: number): [number, number, number];
  glError: number;
}

/** 방위에 따라 왼쪽 절반(left)·오른쪽 절반(right) 밝기인 하늘 사진(선형 값)을 만든다. */
function photo(left: number, right: number): DataTexture {
  const l = Math.round(left * 255);
  const r = Math.round(right * 255);
  const tex = new DataTexture(new Uint8Array([l, l, l, 255, r, r, r, 255]), 2, 1, RGBAFormat, UnsignedByteType);
  tex.magFilter = NearestFilter;
  tex.minFilter = NearestFilter;
  tex.wrapS = RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** +X를 수평으로 보는 화각 90° 카메라로 하늘만 그린다(화면 가운데 행 = 지평선, 맨 위 = 고도 45°). */
function shoot(map: DataTexture, tint: Color, tintTop: Color, flatten: number, scale = 1, grey = 0): Shot {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.outputColorSpace = LinearSRGBColorSpace;
  const scene = new Scene();
  const sky = new Sky(100);
  scene.add(sky.mesh);
  sky.setPhoto(map, scale, tint, tintTop, flatten, 0, new Color(0, 0, 0), 0, grey);
  const camera = new PerspectiveCamera(90, 1, 0.1, 500);
  camera.position.set(0, 0, 0);
  camera.lookAt(10, 0, 0);
  camera.updateMatrixWorld();
  sky.update(0, 0, 0, 0, 0);
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const px = new Uint8Array(SIZE * SIZE * 4);
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const glError = gl.getError();
  sky.mesh.geometry.dispose();
  sky.mesh.material.dispose();
  map.dispose();
  renderer.dispose();
  return {
    glError,
    at(offset, column = SIZE / 2) {
      const o = ((SIZE / 2 + offset) * SIZE + column) * 4;
      return [px[o]! / 255, px[o + 1]! / 255, px[o + 2]! / 255];
    },
  };
}

/** 지평선 위 offset 픽셀의 고도에서 색조가 천정 쪽으로 옮겨 간 정도(셰이더와 같은 식). */
function topness(offset: number): number {
  const t = (offset + 0.5) / (SIZE / 2);
  return 1 - Math.exp(-4 * (t / Math.hypot(1, t)));
}

const LOW = 2; // 고도 약 4°
const HIGH = 27; // 고도 약 41°

describe('하늘 돔: 실사 하늘 사진의 색조·밝은 구름 누르기', () => {
  it('두 색조가 같고 누르기가 0이면 하늘 전체가 사진 × 밝기 × 색조 그대로다(낮·노을·맑은 밤)', () => {
    const tint = new Color(0.8, 0.9, 1.15);
    const s = shoot(photo(0.5, 0.5), tint, tint.clone(), 0, 0.6);
    expect(s.glError).toBe(0);
    const low = s.at(LOW);
    const high = s.at(HIGH);
    expect(high).toEqual(low);
    const mid = 128 / 255;
    [tint.r, tint.g, tint.b].forEach((k, i) => expect(low[i]!).toBeCloseTo(mid * 0.6 * k, 2));
  });

  it('흐린 밤: 지평선은 지평선 색조(따뜻하고 밝게), 위로 갈수록 천정 색조(어둡고 자줏빛)로 넘어간다', () => {
    const tint = new Color(1.7, 0.87, 0.48);
    const top = new Color(0.43, 0.31, 0.41);
    const s = shoot(photo(0.5, 0.5), tint, top, 0, 0.5);
    expect(s.glError).toBe(0);
    const mid = 128 / 255;
    for (const offset of [LOW, 12, HIGH]) {
      const k = topness(offset);
      const got = s.at(offset);
      [tint.r + (top.r - tint.r) * k, tint.g + (top.g - tint.g) * k, tint.b + (top.b - tint.b) * k].forEach((c, i) =>
        expect(got[i]!, `위 ${offset}px ${i}`).toBeCloseTo(mid * 0.5 * c, 1.7),
      );
    }
    const low = s.at(LOW);
    const high = s.at(HIGH);
    // 지평선 쪽이 더 밝고 더 붉다.
    expect(low[0]! + low[1]! + low[2]!).toBeGreaterThan((high[0]! + high[1]! + high[2]!) * 1.5);
    expect(low[0]! / low[2]!).toBeGreaterThan((high[0]! / high[2]!) * 1.5);
    // 고도 40°쯤이면 거의 천정 색조다.
    expect(topness(HIGH)).toBeGreaterThan(0.8);
  });

  it('밝은 구름 누르기: 해 쪽 밝은 구름(4배)을 2배쯤으로 줄이고 색은 그대로 둔다', () => {
    const white = new Color(1, 1, 1);
    const tint = new Color(1, 0.6, 0.4);
    const ratio = (flatten: number): number => {
      // 왼쪽(−Z, u < 0.5)이 어둡고 오른쪽이 밝다. 화면에서는 +Z가 오른쪽이다.
      const s = shoot(photo(0.2, 0.8), white, white, flatten);
      expect(s.glError).toBe(0);
      const a = s.at(LOW, 8)[1]!;
      const b = s.at(LOW, SIZE - 8)[1]!;
      return Math.max(a, b) / Math.min(a, b);
    };
    expect(ratio(0)).toBeCloseTo(4, 0);
    expect(ratio(2.5)).toBeGreaterThan(1.7);
    expect(ratio(2.5)).toBeLessThan(2.3);
    // 휘도로 누르므로 색조 비율은 그대로다.
    const s = shoot(photo(0.8, 0.8), tint, tint.clone(), 2.5);
    const c = s.at(LOW);
    expect(c[1]! / c[0]!).toBeCloseTo(0.6, 1);
    expect(c[2]! / c[0]!).toBeCloseTo(0.4, 1);
  });

  it('잿빛 바꾸기: 푸른 구름 틈이 같은 밝기의 잿빛이 된다(0이면 사진 그대로)', () => {
    const blue = (): DataTexture => {
      const tex = new DataTexture(new Uint8Array([60, 110, 200, 255]), 1, 1, RGBAFormat, UnsignedByteType);
      tex.needsUpdate = true;
      return tex;
    };
    const white = new Color(1, 1, 1);
    const raw = shoot(blue(), white, white, 0).at(HIGH);
    const grey = shoot(blue(), white, white, 0, 1, 1).at(HIGH);
    expect(raw[2]).toBeGreaterThan(raw[0] * 3);
    expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(0.01);
    expect(grey[1]).toBeCloseTo(raw[0] * 0.2126 + raw[1] * 0.7152 + raw[2] * 0.0722, 1.9);
  });
});
