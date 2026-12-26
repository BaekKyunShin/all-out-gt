import { BoxGeometry, Group, MeshBasicMaterial, PerspectiveCamera, Scene, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { RockBatch, rockReach } from './rockBatch';

/** 카메라 둘레 사방 10m 간격의 1m 바위. */
const spots = Array.from({ length: 41 * 41 }, (_, k) => ({ x: ((k % 41) - 20) * 10, z: (Math.floor(k / 41) - 20) * 10, size: 1 }));
function batch(ahead: boolean) {
  const g = new BoxGeometry();
  const m = new RockBatch(spots, g.getAttribute('position').count, g.getIndex()!.count, new MeshBasicMaterial(), ahead);
  const id = m.addGeometry(g);
  spots.forEach(() => m.addInstance(id));
  m.perObjectFrustumCulled = false;
  m.sortObjects = false;
  const cam = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  const look = (yaw: number, x = 0): number[] => {
    cam.position.set(x, 2, 0);
    cam.lookAt(x + Math.sin(yaw) * 10, 2, Math.cos(yaw) * 10);
    cam.updateMatrixWorld();
    m.onBeforeRender({} as WebGLRenderer, new Scene(), cam, g, m.material as MeshBasicMaterial, new Group());
    return spots.flatMap((_, k) => (m.getVisibleAt(k) ? [k] : []));
  };
  return { look, cam };
}
const far = (k: number): number => Math.hypot(spots[k]!.x, spots[k]!.z);

describe('RockBatch(멀고 작은 바위를 끄기)', () => {
  it('보통은 거리로만 거른다: 뒤에 있는 것도 남는다', () => {
    const seen = batch(false).look(0);
    expect(new Set(seen)).toEqual(new Set(spots.flatMap((_, k) => (far(k) < rockReach(1) ? [k] : []))));
  });

  it('앞만 보게 하면 화면에 들 것은 하나도 빼지 않고, 등 뒤의 먼 것은 끈다', () => {
    const { look, cam } = batch(true);
    for (const yaw of [0, 0.7, 2.4, -2.9]) {
      const seen = new Set(look(yaw));
      const half = Math.atan(Math.tan(Math.PI / 6) * cam.aspect) + 0.05;
      spots.forEach((s, k) => {
        if (far(k) >= rockReach(1)) return;
        const a = Math.atan2(s.x, s.z) - yaw;
        const off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
        // 화면 안, 그리고 그림자가 화면으로 넘어올 만큼 가까운 것.
        if (off < half || far(k) < 25) expect(seen.has(k)).toBe(true);
        if (off > 2.2 && far(k) > 60) expect(seen.has(k)).toBe(false);
      });
      expect(seen.size).toBeLessThan(batch(false).look(yaw).length * 0.62);
    }
  });
});
