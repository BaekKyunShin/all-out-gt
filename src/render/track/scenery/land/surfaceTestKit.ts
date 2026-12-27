import { encodeSurface, type Surface } from './surfaceCodec';

/** 시험용 겉면: n × n칸의 울퉁불퉁한 언덕(대각선이 들쭉날쭉하다). holes = 군데군데 뚫고, patches = 그림 조각 수. */
export function bumpySurface(n: number, one: number, o: { holes?: boolean; patches?: number } = {}): Surface {
  const w = n + 1;
  const position = new Uint16Array(w * w * 3);
  const normal = new Int16Array(w * w * 3);
  const sky = new Uint8Array(w * w);
  // 삼각함수 없이(엔진마다 끝자리가 다르다) 두 포물선과 잔물결로.
  const height = (i: number, j: number): number => 30000 + 40 * (i - n / 2) * (j - n / 3) - 25 * (i - n / 4) ** 2 + 60 * (((i * 7 + j * 13) % 5) - 2);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const v = j * w + i;
    position.set([i * 140 + ((j * 31) % 17), height(i, j), j * 140 + ((i * 29) % 19)], v * 3);
    const dx = height(i + 1, j) - height(i - 1, j);
    const dz = height(i, j + 1) - height(i, j - 1);
    const l = Math.sqrt(dx * dx + dz * dz + 4000 * 4000);
    normal.set([Math.round((-dx / l) * one), Math.round((4000 / l) * one), Math.round((-dz / l) * one)], v * 3);
    sky[v] = (90 + ((i + j) % 23)) * 2 + ((i >> 3) & 1);
  }
  const index: number[] = [];
  const patch: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (o.holes && ((i * 5 + j * 3) % 11 === 0 || i === n >> 1)) continue;
    const [a, b, c, d] = [j * w + i, j * w + i + 1, (j + 1) * w + i, (j + 1) * w + i + 1];
    if ((i * 3 + j) % 4 < 2) index.push(a, c, b, b, c, d);
    else index.push(a, c, d, a, d, b);
    const p = o.patches ? (Math.floor(i / 9) * 5 + Math.floor(j / 7)) % o.patches : 0;
    patch.push(p, p);
  }
  // 어느 삼각형도 쓰지 않는 꼭짓점은 뺀다.
  const map = new Int32Array(w * w).fill(-1);
  const kept: number[] = [];
  const out = Uint32Array.from(index, (v) => {
    if (map[v]! < 0) {
      map[v] = kept.length;
      kept.push(v);
    }
    return map[v]!;
  });
  const take = <T extends Uint16Array | Int16Array>(src: T, make: (n: number) => T): T => {
    const t = make(kept.length * 3);
    kept.forEach((v, k) => t.set(src.subarray(v * 3, v * 3 + 3), k * 3));
    return t;
  };
  return {
    position: take(position, (k) => new Uint16Array(k)),
    normal: take(normal, (k) => new Int16Array(k)),
    one,
    sky: Uint8Array.from(kept, (v) => sky[v]!),
    index: out,
    ...(o.patches && { patch: Uint16Array.from(patch) }),
  };
}

export const bytesPerCorner = (s: Surface): number => encodeSurface(s).length / s.sky.length;
