import { PerspectiveCamera, Scene, type Mesh, type ShaderMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { resolveConditions, type Conditions } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { AirStreaks } from './airStreaks';
import { SlipstreamFx } from './slipstreamFx';

/** 한 프레임 뒤의 진하기. */
const opacity = (scene: Scene): number => (scene.children[0] as Mesh<never, ShaderMaterial>).material.uniforms['uOpacity']!.value as number;

describe.each([
  ['공기 줄무늬', (c: Conditions): number => {
    const scene = new Scene(), air = new AirStreaks(scene, 8);
    air.apply(c);
    air.update(1 / 60, new PerspectiveCamera(), 1);
    return opacity(scene);
  }],
  ['슬립스트림의 바람 줄', (c: Conditions): number => {
    const scene = new Scene(), slip = new SlipstreamFx(scene, 8);
    slip.apply(c);
    slip.update(1 / 60, { x: 0, y: 0, z: 12, yaw: 0, halfLength: 2.2 }, { x: 0, y: 0, z: 0 }, 1);
    return opacity(scene);
  }],
])('%s의 밝기', (_name, shown) => {
  const town = resolveConditions('night', 'clear');

  it('등 없는 산골의 밤에는 노출이 높은 만큼 옅다: 화면에서는 도심의 밤과 같은 밝기다', () => {
    for (const w of ['clear', 'fog'] as const) {
      const wild = resolveConditions('night', w, ALPINE_CIRCUIT.look);
      expect(wild.seenExposure).toBeGreaterThan(town.seenExposure * 1.5);
      expect(shown(wild) * wild.seenExposure, w).toBeCloseTo(shown(town) * town.seenExposure, 6);
    }
  });

  it('도심과 낮은 예전 그대로다', () => {
    const [day, night] = _name === '공기 줄무늬' ? [0.4, 0.4 * 0.3] : [0.3, 0.3 * 0.35];
    expect(shown(resolveConditions('day', 'clear'))).toBeCloseTo(day, 6);
    expect(shown(resolveConditions('day', 'clear', ALPINE_CIRCUIT.look))).toBeCloseTo(day, 6);
    expect(shown(town)).toBeCloseTo(night, 6);
  });
});
