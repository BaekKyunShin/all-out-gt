/**
 * 적응 격자(RTIN — 직각이등변 삼각형을 반씩 나누는 격자, Evans 등 1997). 한 변 (2^k + 1)칸 정사각 높이에서
 * 어긋남이 한도를 넘는 곳만 나눈다. 나눌지는 빗변 가운데 점의 오차 하나로 정하고 이웃 삼각형 둘이 그 점을 같이 써서 틈이 생기지 않는다.
 */
export interface RtinOptions {
  /** 허용 어긋남(scale을 곱한 뒤의 값 — 화면 픽셀). */
  limit: number;
  /** 그 자리의 높이 1m가 화면에서 몇 픽셀인지. 안 보이면 0. */
  scale: (i: number, j: number) => number;
  /** 그 자리에서 허용하는 가장 큰 삼각형(칸). 없으면 제한 없음. */
  maxSize?: (i: number, j: number) => number;
  /** 참이면 어긋남과 상관없이 더 나눈다(격자 좌표 셋). */
  split?: (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => boolean;
  /** 거짓이면 그 삼각형을 뺀다(격자 좌표 셋). */
  keep?: (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => boolean;
}

/** 삼각형 색인(격자 칸 번호 셋씩, 위를 보는 차례). */
export function buildRtin(height: ArrayLike<number>, size: number, o: RtinOptions): Uint32Array {
  const cells = size - 1;
  if ((cells & (cells - 1)) !== 0) throw new Error(`한 변은 2^k + 1칸이어야 한다: ${size}`);
  const errors = new Float32Array(size * size);
  const total = cells * cells * 2 - 2;
  const parents = total - cells * cells;
  // 가장 작은 삼각형부터: 빗변 가운데의 어긋남을 부모로 올린다.
  for (let n = total - 1; n >= 0; n--) {
    let id = n + 2;
    let ax = 0;
    let az = 0;
    let bx = 0;
    let bz = 0;
    let cx = 0;
    let cz = 0;
    if (id & 1) bx = bz = cx = cells;
    else ax = az = cz = cells;
    while ((id >>= 1) > 1) {
      const mx = (ax + bx) >> 1;
      const mz = (az + bz) >> 1;
      if (id & 1) {
        bx = ax;
        bz = az;
        ax = cx;
        az = cz;
      } else {
        ax = bx;
        az = bz;
        bx = cx;
        bz = cz;
      }
      cx = mx;
      cz = mz;
    }
    const mx = (ax + bx) >> 1;
    const mz = (az + bz) >> 1;
    const m = mz * size + mx;
    let e = Math.abs((height[az * size + ax]! + height[bz * size + bx]!) / 2 - height[m]!) * o.scale(mx, mz);
    if (o.maxSize) {
      const span = Math.max(Math.max(ax, bx, cx) - Math.min(ax, bx, cx), Math.max(az, bz, cz) - Math.min(az, bz, cz));
      if (span > o.maxSize((ax + bx + cx) / 3, (az + bz + cz) / 3)) e = Infinity;
    }
    if (o.split?.(ax, az, bx, bz, cx, cz)) e = Infinity;
    if (n < parents) {
      const left = ((az + cz) >> 1) * size + ((ax + cx) >> 1);
      const right = ((bz + cz) >> 1) * size + ((bx + cx) >> 1);
      e = Math.max(e, errors[left]!, errors[right]!);
    }
    if (e > errors[m]!) errors[m] = e;
  }

  const out: number[] = [];
  const walk = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number): void => {
    const mx = (ax + bx) >> 1;
    const mz = (az + bz) >> 1;
    if (Math.abs(ax - cx) + Math.abs(az - cz) > 1 && errors[mz * size + mx]! > o.limit) {
      walk(cx, cz, ax, az, mx, mz);
      walk(bx, bz, cx, cz, mx, mz);
    } else if (!o.keep || o.keep(ax, az, bx, bz, cx, cz)) {
      out.push(az * size + ax, bz * size + bx, cz * size + cx);
    }
  };
  walk(0, 0, cells, cells, cells, 0);
  walk(cells, cells, 0, 0, 0, cells);
  return Uint32Array.from(out);
}
