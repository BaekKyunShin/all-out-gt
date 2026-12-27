import { sample, type Raster } from '../../land/bake/raster.ts';

type V3 = readonly [number, number, number];

const TURNS = 16;
/** 재는 거리(m). 처음은 제 면에서 떨어져 시작하고 갈수록 성기게 본다. */
const STEPS: readonly number[] = (() => {
  const out: number[] = [];
  for (let r = 1.2; r < 420; r *= 1.32) out.push(r);
  return out;
})();

/** 면이 받는 하늘빛의 몫 0~1(방향이 n인 면, 둘레의 높이가 가리는 만큼 뺀다). 막힌 데 없는 평지가 1, 수직 벽이 0.5. */
export function skyShare(h: Raster, p: V3, n: V3): number {
  // 살짝 띄운 자리에서 본다(높이 격자가 벽을 비스듬히 잇는 만큼).
  const x = p[0] + n[0] * 1.3;
  const y = p[1] + n[1] * 0.6 + 0.2;
  const z = p[2] + n[2] * 1.3;
  let sum = 0;
  for (let k = 0; k < TURNS; k++) {
    const a = ((k + 0.37) / TURNS) * 2 * Math.PI;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    let slope = -4;
    for (const r of STEPS) slope = Math.max(slope, (sample(h, x + dx * r, z + dz * r) - y) / r);
    // 이 방위에서 지평선 위로 열린 하늘이 이 면에 닿는 양(코사인 가중 적분). 지평선 아래는 땅이 돌려주는 빛이라 세지 않는다.
    const e = Math.atan(Math.max(0, slope));
    const [s, c] = [Math.sin(e), Math.cos(e)];
    const side = n[0] * dx + n[2] * dz;
    sum += Math.max(0, n[1] * (1 - s * s) + side * (Math.PI / 2 - e - s * c));
  }
  return Math.min(1, sum / TURNS);
}
