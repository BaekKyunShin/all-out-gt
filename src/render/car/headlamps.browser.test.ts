import { Raycaster, Vector3, type Mesh, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { CARS } from '../../data/cars';
import { CAR_MODEL_FITS } from './carModels';
import { HEADLAMPS, headlampOf } from './headlamps';
import { createAiCar, loadCarTemplate } from './modelCar';

describe('전조등 자리', () => {
  it('차 열두 종에 모두 있고, 모르는 차는 앞쪽에 어림한다', () => {
    expect(Object.keys(HEADLAMPS).sort()).toEqual(CARS.map((c) => c.id).sort());
    const lamp = headlampOf({ id: 'constructor', dims: CARS[0]!.dims });
    expect(lamp.z).toBeGreaterThan(CARS[0]!.dims.length * 0.35);
  });

  it.each(CARS.map((c) => c.id))('%s: 양쪽 모두 앞에서 보이는 표면이고, 램프나 렌즈가 가까이 있다', async (id) => {
    const car = CARS.find((c) => c.id === id)!, lamp = headlampOf(car);
    const template = await loadCarTemplate(car, CAR_MODEL_FITS[id]!), model = createAiCar(template, car);
    model.setNear(true);
    model.root.updateMatrixWorld(true);
    const seen: Object3D[] = [];
    model.root.traverseVisible((o) => void ((o as Mesh).isMesh && seen.push(o)));
    const lenses = [...template.body.full, ...template.body.kept].filter((p) => /lamp|lens/i.test(p.kind));
    for (const side of [1, -1]) {
      const at = new Vector3(side * lamp.x, lamp.y, lamp.z);
      const hit = new Raycaster(at.clone().setZ(10), new Vector3(0, 0, -1)).intersectObjects(seen, false)[0];
      expect(hit!.point.z).toBeCloseTo(lamp.z, 1);
      const v = new Vector3();
      let near = Infinity;
      for (const { geometry } of lenses) {
        const pos = geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) near = Math.min(near, v.fromBufferAttribute(pos, i).distanceTo(at));
      }
      expect(near).toBeLessThan(0.15);
    }
    model.dispose();
  }, 30_000);
});
