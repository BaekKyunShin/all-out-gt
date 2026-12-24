import { BoxGeometry, CylinderGeometry, Group, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { bodyOutline } from './bodyOutline';

const add = (root: Group, geo: BoxGeometry | CylinderGeometry, x: number, y: number, z: number): Mesh => {
  const m = new Mesh(geo);
  m.position.set(x, y, z);
  root.add(m);
  return m;
};

describe('bodyOutline', () => {
  it('범퍼 높이에서 본 윤곽의 왼쪽 반을 앞 가운데부터 뒤 가운데까지 돌려준다', () => {
    const root = new Group();
    add(root, new BoxGeometry(2, 0.6, 4), 0, 0.5, 0.3);
    expect(bodyOutline(root)).toEqual([[2.3, 0], [2.3, 1], [-1.7, 1], [-1.7, 0]]);
  });

  it('거울 · 날개처럼 높이 달린 것과, 보이지 않는 것은 세지 않는다', () => {
    const root = new Group();
    add(root, new BoxGeometry(2, 1.2, 4), 0, 0.6, 0);
    add(root, new BoxGeometry(3, 0.1, 0.2), 0, 1.1, 0.5);
    add(root, new BoxGeometry(9, 0.6, 9), 0, 0.5, 0).visible = false;
    expect(bodyOutline(root)).toEqual([[2, 0], [2, 1], [-2, 1], [-2, 0]]);
  });

  it('높이 구간을 가로지르기만 하는 큰 면도 잘라서 잰다', () => {
    const root = new Group(), tilted = add(root, new BoxGeometry(2, 8, 0.001), 0, 0.5, 2);
    tilted.rotation.x = 0.4; // 위로 갈수록 앞으로 기운다
    const front = bodyOutline(root)[0]![0];
    expect(front).toBeCloseTo(2 + 0.2 * Math.tan(0.4), 2);
  });

  it('둥근 모서리는 1.5cm 안으로 따라가고, 꼭짓점을 아낀다', () => {
    const root = new Group();
    add(root, new CylinderGeometry(1, 1, 0.5, 180), 0, 0.5, 0);
    const half = bodyOutline(root);
    expect(half.length).toBeLessThanOrEqual(18);
    for (const [ahead, left] of half) expect(Math.hypot(ahead, left)).toBeCloseTo(1, 2);
    for (let i = 1; i < half.length; i++) {
      const [a, b] = [half[i - 1]!, half[i]!];
      expect(Math.hypot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)).toBeGreaterThan(1 - 0.016);
    }
  });
});
