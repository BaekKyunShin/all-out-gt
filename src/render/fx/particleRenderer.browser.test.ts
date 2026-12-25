import { Color, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer } from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import { ParticlePool } from './fxCore';
import { ParticleRenderer } from './particleRenderer';

const W = 32;
const H = 128;

describe('입자가 땅과 만나는 줄', () => {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const r = new WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  r.setSize(W, H, false);
  const errors: string[] = [];
  r.debug.onShaderError = (gl, program, vs, fs) => errors.push(`${gl.getShaderInfoLog(vs) ?? ''}${gl.getShaderInfoLog(fs) ?? ''}${gl.getProgramInfoLog(program) ?? ''}`);
  afterAll(() => r.dispose());

  /** 검은 바닥(y = 0)에 반쯤 묻힌 흰 물안개 하나를 비스듬히 내려다본 세로 줄의 밝기(아래부터). */
  function column(melt: boolean): number[] {
    const scene = new Scene();
    scene.background = new Color(0x000000);
    scene.add(new Mesh(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x000000 })));
    const particles = new ParticleRenderer(scene, 4);
    particles.setMelt(melt);
    const pool = new ParticlePool(4);
    pool.spawn({ x: 0, y: 0.3, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size0: 2, size1: 2, r: 1, g: 1, b: 1, a: 1, drag: 0, gravity: 0, glow: false, floor: 0 });
    pool.update(0.2);
    particles.sync(pool);
    const cam = new PerspectiveCamera(40, W / H, 0.1, 50);
    cam.position.set(0, 1.6, 5);
    cam.lookAt(0, 0.3, 0);
    r.render(scene, cam);
    const gl = r.getContext();
    const px = new Uint8Array(H * 4);
    gl.readPixels(W / 2, 0, 1, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return Array.from({ length: H }, (_, k) => px[k * 4]!);
  }
  const jump = (c: number[]): number => Math.max(...c.slice(1).map((v, k) => Math.abs(v - c[k]!)));

  it('바닥에서 칼로 자른 듯 끊기던 것이 서서히 옅어진다. 위쪽은 그대로다', () => {
    const [cut, soft] = [column(false), column(true)];
    expect(errors).toEqual([]);
    expect(jump(cut)).toBeGreaterThan(70);
    expect(jump(soft)).toBeLessThan(jump(cut) * 0.5);
    expect(Math.max(...soft)).toBeGreaterThan(Math.max(...cut) * 0.9);
  });
});
