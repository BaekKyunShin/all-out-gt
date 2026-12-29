import { Group, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { lookFromHood } from './hoodEye';

it('보닛 시점은 차체에 붙어 있다: 비탈에서도, 급가속으로 앞이 들려도 보닛 위 같은 높이이고, 보는 쪽은 차의 방향에서 살짝 아래다', () => {
  const eye = { y: 1.1, z: 1.2 };
  for (const slope of [-0.15, 0, 0.15]) for (const yaw of [0, 2.2]) for (const pitch of [-0.07, 0.07]) {
    const root = new Group(), body = new Group(), cam = new PerspectiveCamera();
    root.add(body);
    root.position.set(120, 31, -40);
    root.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), yaw).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.atan(slope)));
    body.rotation.set(-pitch, 0, 0.05, 'YXZ');
    root.updateMatrixWorld(true);
    lookFromHood(cam, { root, body }, eye, yaw);
    const at = body.worldToLocal(cam.position.clone());
    expect([at.x, at.y, at.z].map((v) => +v.toFixed(6) + 0)).toEqual([0, eye.y, eye.z]);
    const way = cam.getWorldDirection(new Vector3());
    expect(Math.atan2(way.x, way.z)).toBeCloseTo(yaw, 6);
    expect(way.y).toBeCloseTo(-0.25 / 30, 4);
  }
});
