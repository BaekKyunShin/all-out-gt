import { type InstancedBufferGeometry, type Mesh, Scene } from 'three';
import { expect, it } from 'vitest';
import { ParticlePool, type SpawnParams } from './fxCore';
import { ParticleRenderer } from './particleRenderer';

it('가산 입자는 나아가는 쪽으로 늘어나고, 늘일 방향을 따로 주면(차에 붙은 불길) 움직임과 상관없이 그쪽으로 늘어난다', () => {
  const scene = new Scene(), renderer = new ParticleRenderer(scene, 8), pool = new ParticlePool(8);
  const p: SpawnParams = { x: 0, y: 1, z: 0, vx: 3, vy: 0, vz: 4, life: 1, size0: 0.2, size1: 0.2, r: 1, g: 1, b: 1, a: 1, drag: 0, gravity: 0, glow: true };
  pool.spawn(p);
  pool.spawn({ ...p, streak: [0, 0, -9] });
  const glow = (scene.children as Mesh<InstancedBufferGeometry>[])[1]!;
  const drawn = (): number[] => Array.from(glow.geometry.getAttribute('iVel').array.slice(0, 6));
  renderer.sync(pool);
  expect(drawn()).toEqual([3, 0, 4, 0, 0, -9]);
  pool.update(0.5);
  renderer.sync(pool);
  expect(drawn()).toEqual([3, 0, 4, 0, 0, -9]);
  expect(pool.pz[1]).toBeCloseTo(2);
  // 그 자리를 다른 입자가 다시 쓰면 옛 방향이 남지 않는다
  for (let k = 0; k < 8; k++) pool.spawn(p);
  renderer.sync(pool);
  expect(Array.from(glow.geometry.getAttribute('iVel').array.slice(0, 24))).toEqual(Array.from({ length: 8 }, () => [3, 0, 4]).flat());
});
