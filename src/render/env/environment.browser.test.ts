import { PerspectiveCamera, Scene } from 'three';
import { expect, it } from 'vitest';
import { resolveConditions } from '../../data/conditions';
import { ALPINE_CIRCUIT } from '../../data/tracks/alpine';
import { GLOBAL_UNIFORMS } from '../core/materialPatch';
import { RenderPipeline } from '../core/pipeline';
import { qualitySettings } from '../core/quality';
import { Environment } from './environment';

it('시간대와 날씨를 바꾸면 스스로 빛나는 것(속도선 · 뒤 램프)도 그 조건의 밝기가 된다', () => {
  const scene = new Scene(), low = qualitySettings('low');
  const p = new RenderPipeline(document.createElement('canvas'), scene, new PerspectiveCamera(), low), env = new Environment(scene, p.renderer, low);
  const look = ALPINE_CIRCUIT.look;
  for (const c of [resolveConditions('night', 'rain', look), resolveConditions('day', 'clear', look)]) {
    env.apply(c, p);
    expect(p.speed!.uniforms.get('lineLight')!.value).toBe(c.speedLines);
    expect(GLOBAL_UNIFORMS.uTailLight.value).toEqual(c.tailLight);
  }
  p.dispose();
}, 60_000);
