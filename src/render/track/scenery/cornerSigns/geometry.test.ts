import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { trackById } from '../../../../data/tracks';
import { buildTrack } from '../../../../sim/track/track';
import { STYLES, boardGeometry, ribbonGeometry } from './geometry';
import { planBoards, planRibbon, sharpCorners } from './plan';

const alps = buildTrack(trackById('alpine')!.layout);
const city = buildTrack(trackById('city')!.layout);

const finite = (g: BufferGeometry): boolean => Object.values(g.attributes).every((a) => (a.array as Float32Array).every(Number.isFinite));

describe('세우는 표지판의 모양', () => {
  const spots = sharpCorners(alps).flatMap((c) => planBoards(alps, c));
  const { face, metal } = boardGeometry(spots, STYLES.swiss);

  it('판마다 앞면 하나, 앞면은 세운 방향을 본다', () => {
    const per = face.getAttribute('position').count / spots.length;
    expect(Number.isInteger(per)).toBe(true);
    spots.forEach((b, k) => {
      const n = face.getAttribute('normal');
      expect(n.getX(k * per)).toBeCloseTo(Math.sin(b.yaw), 5);
      expect(n.getZ(k * per)).toBeCloseTo(Math.cos(b.yaw), 5);
      expect(face.getAttribute('aSign').getZ(k * per)).toBe(b.arrow);
    });
  });

  it('판 안의 자리(m)를 담고, 아래 끝은 가드레일보다 높다', () => {
    const [w, h] = STYLES.swiss.size;
    const sign = face.getAttribute('aSign');
    const pos = face.getAttribute('position');
    let low = Infinity;
    for (let i = 0; i < sign.count; i++) {
      expect(Math.abs(sign.getX(i))).toBeLessThanOrEqual(w / 2 + 1e-6);
      expect(Math.abs(sign.getY(i))).toBeLessThanOrEqual(h / 2 + 1e-6);
    }
    const per = pos.count / spots.length;
    for (let i = 0; i < per; i++) low = Math.min(low, pos.getY(i));
    expect(low - spots[0]!.y).toBeGreaterThan(0.8);
  });

  it('기둥은 땅속까지 내려간다', () => {
    metal.computeBoundingBox();
    const lowest = Math.min(...spots.map((s) => s.y));
    expect(metal.boundingBox!.min.y).toBeLessThan(lowest - 0.8);
    expect(finite(face) && finite(metal)).toBe(true);
  });
});

describe('방호벽 위의 띠', () => {
  const ribbon = planRibbon(city, sharpCorners(city)[0]!);

  it('앞면은 도로 쪽, 가로 자리는 진행 방향으로 는다', () => {
    const { face, metal } = ribbonGeometry([{ points: ribbon, turn: 1 }], STYLES.led);
    const sign = face.getAttribute('aSign');
    const n = face.getAttribute('normal');
    // 칸마다 평평한 판이라 휜 벽의 방향과 조금 다르다.
    expect(n.getX(0) * ribbon[0]!.nx + n.getZ(0) * ribbon[0]!.nz).toBeGreaterThan(0.99);
    expect(sign.getX(0)).toBe(0);
    let far = 0;
    for (let i = 0; i < sign.count; i++) far = Math.max(far, sign.getX(i));
    // 칸(캐비닛)이 온전히 끝나는 데까지만.
    const cells = far / STYLES.led.size[0];
    expect(cells).toBeCloseTo(Math.round(cells), 4);
    expect(far).toBeGreaterThan(ribbon[ribbon.length - 1]!.s - STYLES.led.size[0]);
    expect(finite(face) && finite(metal)).toBe(true);
  });

  it('삼각형이 앞을 향해 감긴다', () => {
    const { face } = ribbonGeometry([{ points: ribbon, turn: 1 }], STYLES.led);
    const p = face.getAttribute('position');
    const n = face.getAttribute('normal');
    const idx = face.index!;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const;
      const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const;
      const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
      expect(cross[0] * n.getX(a) + cross[1] * n.getY(a) + cross[2] * n.getZ(a)).toBeGreaterThan(0);
    }
  });

  it('해안의 철판은 화살표 하나씩 떨어져 서고, 다리는 낮은 방호벽(0.12m)까지 내려간다', () => {
    const coast = buildTrack(trackById('coast')!.layout);
    for (const c of sharpCorners(coast)) {
      const points = planRibbon(coast, c);
      const { face, metal } = ribbonGeometry([{ points, turn: c.turn }], STYLES.panel);
      const pos = face.getAttribute('position');
      const panels = pos.count / 4;
      // 멀리서 줄무늬로 뭉치지 않을 만큼만.
      expect(panels).toBeGreaterThanOrEqual(5);
      expect(panels).toBeLessThanOrEqual(16);
      for (let k = 0; k + 1 < panels; k++) {
        const [end, next] = [k * 4 + 2, k * 4 + 4];
        expect(Math.hypot(pos.getX(next) - pos.getX(end), pos.getZ(next) - pos.getZ(end))).toBeGreaterThan(3);
      }
      metal.computeBoundingBox();
      expect(metal.boundingBox!.min.y).toBeLessThan(Math.min(...points.map((p) => p.y)) + 0.1);
    }
  });
});
