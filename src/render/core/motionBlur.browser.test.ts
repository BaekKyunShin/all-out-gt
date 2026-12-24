import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { SHARP } from './motionBlur';
import { RenderPipeline, type PipelineOptions } from './pipeline';
import { qualitySettings } from './quality';

const SIZE = 128;

interface Shot {
  px: Uint8Array;
  glError: number;
}

/**
 * 두 프레임을 그린다: 1프레임 뒤 카메라와 "차"(카메라 앞에 붙은 상자)를 함께 옆으로 옮긴 뒤 2프레임을 읽는다.
 * 배경은 세로 줄무늬 상자들(옆으로 움직이면 번짐이 잘 보인다).
 */
function twoFrames(opts: PipelineOptions, strength: number, move: number, streak?: 'marked' | 'plain', edge?: { x: number; aberration: number }): Shot {
  const canvas = document.createElement('canvas');
  const scene = new Scene();
  scene.background = new Color(0x203040);
  for (let i = 0; i < 14; i++) {
    const m = new Mesh(new BoxGeometry(0.18, 3, 0.4), new MeshBasicMaterial({ color: new Color().setHSL(i / 14, 0.9, 0.55) }));
    m.position.set((i - 6.5) * 0.42, 0.6, -1);
    scene.add(m);
  }
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 5);
  // 흑백 세로 줄무늬 차(옆으로 번지면 바로 티가 난다).
  const car = new Group();
  for (let k = 0; k < 6; k++) {
    const stripe = new Mesh(new BoxGeometry(0.15, 0.5, 0.9), new MeshBasicMaterial({ color: k % 2 ? 0x111111 : 0xffffff }));
    stripe.position.set((k - 2.5) * 0.15, 0.25, 0);
    car.add(stripe);
  }
  scene.add(car);
  // 카메라와 함께 움직이는 가는 빛줄기(불꽃) 하나: 깊이를 쓰지 않아 뒤 배경의 깊이로 보인다.
  const line = new Mesh(new BoxGeometry(0.03, 0.8, 0.01), new MeshBasicMaterial({ color: new Color(3, 3, 3), transparent: true, depthWrite: false, ...(streak === 'marked' ? SHARP : {}) }));
  line.visible = streak !== undefined;
  scene.add(line);
  const place = (x: number): void => {
    line.position.set(x + (edge?.x ?? 0), 0.9, 2);
    line.updateMatrixWorld();
    camera.position.x = x;
    camera.updateMatrixWorld();
    car.position.set(x, -0.95, 2.6);
    car.updateMatrixWorld(true);
  };
  const p = new RenderPipeline(canvas, scene, camera, qualitySettings('low'), { preserveDrawingBuffer: true, ...opts });
  p.setSize(SIZE, SIZE);
  p.finish.grain = 0;
  p.bloom.intensity = 0;
  if (p.motionBlur) {
    p.motionBlur.strength = strength;
    p.speed!.aberration = edge?.aberration ?? 0;
    p.motionBlur.setBodies([car]);
  }
  place(0);
  p.render(1 / 60);
  place(move);
  p.render(1 / 60);
  const gl = p.renderer.getContext();
  const px = new Uint8Array(SIZE * SIZE * 4);
  gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const glError = gl.getError();
  p.dispose();
  return { px, glError };
}

/** 사각형(픽셀, 아래 왼쪽 원점) 안 최대 차이. */
function maxDiff(a: Uint8Array, b: Uint8Array, x0 = 0, y0 = 0, x1 = SIZE, y1 = SIZE): number {
  let m = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * SIZE + x) * 4 + c;
        m = Math.max(m, Math.abs(a[i]! - b[i]!));
      }
  return m;
}

describe('카메라 모션 블러', () => {
  it('세기 0이면 모션 블러 패스가 없는 결과와 같다', () => {
    const on = twoFrames({ motionBlur: true }, 0, 0.3);
    const off = twoFrames({ motionBlur: false }, 0, 0.3);
    expect(on.glError).toBe(0);
    expect(maxDiff(on.px, off.px)).toBeLessThanOrEqual(1);
  });

  it('카메라가 움직이지 않으면 세기를 올려도 화면이 그대로다', () => {
    const still = twoFrames({ motionBlur: true }, 1, 0);
    const off = twoFrames({ motionBlur: false }, 0, 0);
    expect(still.glError).toBe(0);
    expect(maxDiff(still.px, off.px)).toBeLessThanOrEqual(1);
  });

  it('카메라가 움직이면 배경이 번지고, 카메라와 함께 움직인 차는 그대로다', () => {
    const blur = twoFrames({ motionBlur: true }, 1, 0.3);
    const sharp = twoFrames({ motionBlur: true }, 0, 0.3);
    expect(blur.glError).toBe(0);
    // 배경(화면 위쪽 절반): 줄무늬 가장자리가 번진다.
    expect(maxDiff(blur.px, sharp.px, 0, SIZE / 2, SIZE, SIZE)).toBeGreaterThan(20);
    // 차 안쪽(화면 아래 가운데): 거의 그대로.
    expect(maxDiff(blur.px, sharp.px, 52, 8, 76, 30)).toBeLessThanOrEqual(3);
  });

  it('이미 늘여 그린 줄기(SHARP)는 다시 번지지 않고, 둘레로 묻어나지도 않는다', () => {
    // 줄기가 없는 화면과 다른 폭(픽셀)
    const width = (strength: number, streak: 'marked' | 'plain', edge?: { x: number; aberration: number }): number => {
      const on = twoFrames({ motionBlur: true }, strength, 0.3, streak, edge), bare = twoFrames({ motionBlur: true }, strength, 0.3, undefined, edge);
      expect(on.glError).toBe(0);
      let n = 0;
      for (let x = 0; x < SIZE; x++) if (maxDiff(on.px, bare.px, x, 98, x + 1, 102) > 12) n++;
      return n;
    };
    const drawn = width(0, 'marked');
    expect(drawn).toBeGreaterThan(0);
    expect(width(1, 'marked')).toBeLessThanOrEqual(drawn + 1);
    expect(width(1, 'plain')).toBeGreaterThan(drawn + 2);
    // 화면 가장자리에서는 색수차가 빨강·파랑을 옆에서 읽는다: 그 표본으로도 묻어나지 않는다(검사가 없으면 7픽셀,
    // 여유 2픽셀은 줄기를 뺀 만큼 배경 표본이 줄어 생기는 차이)
    expect(width(1, 'marked', { x: -0.9, aberration: 8 })).toBeLessThanOrEqual(width(0, 'marked', { x: -0.9, aberration: 0 }) + 2);
  });
});
