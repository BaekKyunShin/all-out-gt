import { sample, type Raster } from '../../land/bake/raster.ts';
import type { Shell } from './isosurface.ts';

/** 면을 들여다보는 간격(m): 파낸 길(폭 12m)과 벽의 턱을 건너뛰지 않게. */
const EVERY = 2.5;

type Margin = (x: number, z: number) => number;

/** 이 점이 땅(벽) 속 margin보다 얼마나 밖에 있는가(m, 0 이하면 안). 벽에서는 옆으로도 그만큼 안쪽이어야 한다. */
function outside(h: Raster, x: number, y: number, z: number, margin: Margin): number {
  const m = margin(x, z);
  const low = Math.min(sample(h, x, z), sample(h, x - m, z), sample(h, x + m, z), sample(h, x, z - m), sample(h, x, z + m));
  return y - low + m;
}

/** 면마다 가장 많이 나온 만큼(m)을 준다. */
function eachPoke({ position: p, index }: Pick<Shell, 'position' | 'index'>, h: Raster, margin: Margin, use: (t: number, out: number) => void): void {
  const side = (a: number, b: number): number => Math.hypot(p[a]! - p[b]!, p[a + 1]! - p[b + 1]!, p[a + 2]! - p[b + 2]!);
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    const n = Math.max(1, Math.ceil(Math.max(side(a, b), side(b, c), side(c, a)) / EVERY));
    let most = 0;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
      const [u, v, w] = [i / n, j / n, (n - i - j) / n];
      most = Math.max(most, outside(h, p[a]! * u + p[b]! * v + p[c]! * w, p[a + 1]! * u + p[b + 1]! * v + p[c + 1]! * w, p[a + 2]! * u + p[b + 2]! * v + p[c + 2]! * w, margin));
    }
    if (most > 0) use(t, most);
  }
}

/** 튀어나온 면의 수. */
export function pokes(m: Pick<Shell, 'position' | 'index'>, h: Raster, margin: Margin): number {
  let n = 0;
  eachPoke(m, h, margin, () => n++);
  return n;
}

/**
 * 성긴 겉면은 골짜기를 건너지르고 벽 앞으로 나온다. 진짜 겉면 뒤에 받치는 겹으로 쓰려면 어디서도 앞으로 나오면 안 된다
 * → 나온 면의 꼭짓점을, 누운 면은 아래로 · 선 면은 벽 속으로 조금씩 민다. 새 자리를 준다.
 */
export function tuck(m: Pick<Shell, 'position' | 'index'> & { normal: Float32Array }, h: Raster, margin: Margin): Float32Array {
  const p = Float32Array.from(m.position);
  const push = new Float32Array(p.length / 3);
  for (let round = 0; round < 200; round++) {
    push.fill(0);
    let any = false;
    eachPoke({ position: p, index: m.index }, h, margin, (t, out) => {
      any = true;
      for (let e = 0; e < 3; e++) push[m.index[t + e]!] = Math.max(push[m.index[t + e]!]!, out);
    });
    if (!any) break;
    for (let v = 0; v < push.length; v++) {
      if (push[v] === 0) continue;
      const [nx, ny, nz] = [m.normal[v * 3]!, m.normal[v * 3 + 1]!, m.normal[v * 3 + 2]!];
      // 벽(선 면)이라도 오래 밀어도 들어가지 않으면(얇은 판) 아래로 내린다.
      const side = Math.hypot(nx, nz);
      if (ny < 0.6 && side > 0.1 && push[v]! > 1.5 && round < 24) {
        p[v * 3] = p[v * 3]! - (nx / side) * 0.75;
        p[v * 3 + 2] = p[v * 3 + 2]! - (nz / side) * 0.75;
      } else p[v * 3 + 1] = p[v * 3 + 1]! - Math.min(push[v]! + 0.05, round < 24 ? 1 : 4);
    }
  }
  return p;
}
