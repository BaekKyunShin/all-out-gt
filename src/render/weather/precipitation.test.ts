import { Scene, type Color, type InstancedBufferGeometry, type Mesh, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, type TimeOfDay, type Weather } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { CANYON_CIRCUIT } from '../../data/tracks/canyon';
import { Precipitation } from './precipitation';

const y = (c: readonly number[]): number => c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722;

/** 빗줄기 · 눈송이와 바닥의 물 튀김이 화면에 내는 색. */
function colors(time: TimeOfDay, weather: Weather, look = CANYON_CIRCUIT.look): { fall: number[]; splash: number[]; sky: number } {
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
      expect(y(fall), w).toBeLessThan(y(colors('sunset', w, ALPINE_CIRCUIT.look).fall) * 0.65);
    }
  });

  it('낮의 비와 눈은 예전과 같은 밝기다', () => {
    for (const w of ['rain', 'snow'] as const) expect(y(colors('day', w).fall) / y(colors('day', w, ALPINE_CIRCUIT.look).fall), w).toBeCloseTo(1, 1);
  });

  it('밤에는 전조등에 비친 만큼만 보인다: 예전의 절반이 안 되지만 어두운 하늘보다는 밝다', () => {
    for (const w of ['rain', 'snow'] as const) {
      const [canyon, alpine] = [colors('night', w), colors('night', w, ALPINE_CIRCUIT.look)];
      expect(y(canyon.fall), w).toBeLessThan(y(alpine.fall) * 0.5);
      expect(y(canyon.fall), w).toBeGreaterThan(canyon.sky * 3);
    }
    expect(y(colors('night', 'rain').splash)).toBeLessThan(y(colors('night', 'rain', ALPINE_CIRCUIT.look).splash) * 0.5);
  });

  it('다른 서킷은 예전 그대로다', () => {
    const near = (a: number[], b: number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));
    near(colors('night', 'rain', ALPINE_CIRCUIT.look).fall, [0.72 * 0.55, 0.78 * 0.55, 0.86 * 0.55]);
    near(colors('sunset', 'snow', ALPINE_CIRCUIT.look).fall, [0.95, 0.96, 1]);
    near(colors('night', 'rain', ALPINE_CIRCUIT.look).splash, [0.55 * 0.6, 0.6 * 0.6, 0.68 * 0.6]);
  });
});
