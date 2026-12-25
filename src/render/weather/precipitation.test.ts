import { InstancedBufferGeometry, Mesh, PerspectiveCamera, Scene, Vector3, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, type Weather } from '../../data/conditions';
import { Precipitation } from './precipitation';

const DT = 1 / 60;
const at = (weather: Weather) => resolveConditions('day', weather);

function setup() {
  const scene = new Scene();
  const rain = new Precipitation(scene, 100);
  const camera = new PerspectiveCamera();
  const drops = scene.children.find((o) => ((o as Mesh).material as ShaderMaterial).uniforms['uRel']) as Mesh<InstancedBufferGeometry, ShaderMaterial>;
  const u = drops.material.uniforms;
  return {
    rain,
    /** 카메라를 (x, 2, 0)에 놓고 한 프레임. */
    frame(x: number) {
      camera.position.set(x, 2, 0);
      camera.updateMatrixWorld();
      rain.update(DT, camera, 0, 0, 0);
    },
    /** 줄기 하나의 길이(m)와, 늘어나는 방향에서 카메라 속도가 차지하는 몫(m/s — 떨어지는 속도를 뺀 것). */
    get streak() {
      const rel = (u['uRel']!.value as Vector3).clone().sub(u['uFall']!.value as Vector3);
      return { length: u['uLength']!.value as number, drift: rel.length() };
    },
  };
}

describe('비·눈 줄기의 늘어남', () => {
  it('맑은 동안 카메라가 멀리 옮겨 갔어도, 눈으로 바꾼 첫 프레임에 눈발이 줄로 늘어나지 않는다', () => {
    const s = setup();
    s.rain.apply(at('clear'));
    s.frame(0);
    s.frame(500);
    s.rain.apply(at('snow'));
    s.frame(500);
    expect(s.streak.length).toBeCloseTo(0.06);
    expect(s.streak.drift).toBeCloseTo(0);
  });

  it('처음부터 비가 오는 장면의 첫 프레임도 같다', () => {
    const s = setup();
    s.rain.apply(at('rain'));
    s.frame(800);
    expect(s.streak.drift).toBeCloseTo(0);
  });

  it('달리면 그 속도만큼 늘어난다', () => {
    const s = setup();
    s.rain.apply(at('snow'));
    s.frame(0);
    s.frame(50 * DT);
    expect(s.streak.length).toBeCloseTo(0.06 + 50 * 0.012);
    expect(s.streak.drift).toBeCloseTo(50 * 0.25);
  });

  it('카메라가 다른 자리로 건너뛴 프레임(연출 컷 · 시점 바꾸기 · 트랙 복귀)에는 앞 프레임의 늘어남을 그대로 둔다', () => {
    const s = setup();
    s.rain.apply(at('rain'));
    s.frame(0);
    s.frame(40 * DT);
    const before = s.streak;
    s.frame(300);
    expect(s.streak.drift).toBeCloseTo(before.drift);
    s.frame(300 + 40 * DT);
    expect(s.streak.drift).toBeCloseTo(40 * 0.55);
  });
});
