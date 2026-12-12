import { CatmullRomCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { TRACKS } from '../../data/tracks';
import { ClosedCentripetalCurve } from './catmullRom';

describe('ClosedCentripetalCurve — three CatmullRomCurve3(닫힘·centripetal)와 같은 곡선', () => {
  for (const def of TRACKS) {
    it(def.id, () => {
      const pts = def.layout.points.map((p) => ({ x: p.x, y: p.y ?? 0, z: p.z }));
      const ref = new CatmullRomCurve3(pts.map((p) => new Vector3(p.x, p.y, p.z)), true, 'centripetal');
      const mine = new ClosedCentripetalCurve(pts);
      const rough = ref.getLength();
      expect(mine.length).toBeCloseTo(rough, 6); // 만들 때 three 기본(200칸)으로 길이 표를 짓는다
      expect(mine.uToT(0.5)).toBeCloseTo(ref.getUtoTmapping(0.5, 0), 9);
      const div = Math.max(400, Math.ceil(rough * 4));
      ref.arcLengthDivisions = div;
      ref.updateArcLengths();
      mine.updateLengths(div);
      expect(mine.length).toBeCloseTo(ref.getLength(), 6);
      const p = { x: 0, y: 0, z: 0 };
      const tg = { x: 0, y: 0, z: 0 };
      for (let k = 0; k <= 500; k++) {
        const u = k / 500;
        const t = mine.uToT(u);
        expect(t).toBeCloseTo(ref.getUtoTmapping(u, 0), 9);
        mine.point(t, p);
        const q = ref.getPoint(t);
        expect(Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + Math.abs(p.z - q.z)).toBeLessThan(1e-11);
        mine.tangent(t, tg);
        const r = ref.getTangent(t);
        expect(Math.abs(tg.x - r.x) + Math.abs(tg.y - r.y) + Math.abs(tg.z - r.z)).toBeLessThan(1e-11);
      }
    });
  }
});
