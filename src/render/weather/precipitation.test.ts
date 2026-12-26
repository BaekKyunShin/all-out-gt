import { InstancedBufferGeometry, Mesh, PerspectiveCamera, Scene, Vector3, type Color, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, type TimeOfDay, type TrackLook, type Weather } from '../../data/conditions';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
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

/** 하늘빛을 켜지 않은 서킷(해안 · 도심): 시간대마다 정해 둔 색을 쓴다. */
const OLD: TrackLook = {};
const y = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;

/** 빗줄기 · 눈송이와 바닥의 물 튀김이 화면에 내는 색. */
function colors(time: TimeOfDay, weather: Weather, look: TrackLook = CANYON_CIRCUIT.look!): { fall: number[]; splash: number[]; sky: number } {
  const p = new Precipitation(new Scene(), 1200);
  const c = resolveConditions(time, weather, look);
  p.apply(c);
  const of = (m: unknown): number[] => ((m as Mesh<InstancedBufferGeometry, ShaderMaterial>).material.uniforms['uColor']!.value as Color).toArray();
  const { mesh, splash } = p as unknown as { mesh: unknown; splash: unknown };
  return { fall: of(mesh), splash: of(splash), sky: y(c.fogColor) };
}

describe('비와 눈의 밝기', () => {
  it('실제 하늘빛을 받는 서킷: 노을의 눈발과 빗줄기는 하늘보다 밝되(어두우면 재가 날리는 듯하다) 예전만큼 하얗게 뜨지는 않는다', () => {
    for (const w of ['rain', 'snow'] as const) {
      const { fall, sky } = colors('sunset', w);
      expect(y(fall) / sky, w).toBeGreaterThan(1.6);
      expect(y(fall) / sky, w).toBeLessThan(2.4);
      expect(y(fall), w).toBeLessThan(y(colors('sunset', w, OLD).fall) * 0.65);
    }
  });

  it('낮의 비와 눈은 예전과 같은 밝기다', () => {
    for (const w of ['rain', 'snow'] as const) expect(y(colors('day', w).fall) / y(colors('day', w, OLD).fall), w).toBeCloseTo(1, 1);
  });

  it('밤에는 전조등에 비친 만큼만 보인다: 예전의 절반이 안 되지만 어두운 하늘보다는 밝다', () => {
    for (const w of ['rain', 'snow'] as const) {
      const [canyon, old] = [colors('night', w), colors('night', w, OLD)];
      expect(y(canyon.fall), w).toBeLessThan(y(old.fall) * 0.5);
      expect(y(canyon.fall), w).toBeGreaterThan(canyon.sky * 3);
    }
    expect(y(colors('night', 'rain').splash)).toBeLessThan(y(colors('night', 'rain', OLD).splash) * 0.5);
  });

  it('다른 서킷은 예전 그대로다', () => {
    const near = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));
    near(colors('night', 'rain', OLD).fall, [0.72 * 0.55, 0.78 * 0.55, 0.86 * 0.55]);
    near(colors('sunset', 'snow', OLD).fall, [0.95, 0.96, 1]);
    near(colors('night', 'rain', OLD).splash, [0.55 * 0.6, 0.6 * 0.6, 0.68 * 0.6]);
  });
});
