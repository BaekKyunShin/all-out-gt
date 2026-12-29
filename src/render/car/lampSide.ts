/**
 * 램프 속(텍스처 아틀라스) 정점의 빛 표시(순수 계산, 차를 불러올 때 한 번): 앞 +1은 흰빛(전조등·주간등), 뒤 −1은 붉은빛(미등·브레이크등),
 * 뒤인데 미등이 아닌 곳 LAMP_OFF는 빛나지 않는다. 셰이더(carMaterials·partsMaterial·ghostCar)가 램프 속의 밝은 부분을 이 표시대로 빛낸다.
 *
 * 램프 속은 밝은 곳이면 다 빛나므로, 뒤 램프가 투명 덮개 아래 모여 있는 차(RX-7: 덮개 하나가 미등·방향지시등·가운데 판을 덮고,
 * 범퍼는 후진등 투명 렌즈 + 반사판)는 방향지시등·후진등·반사판 자리까지 미등처럼 붉게 빛났다. 그래서 뒤 정점에서 뒤쪽(−z)을 보아
 * 빨간 렌즈가 있으면 미등(−1), 빨간 렌즈 없이 빛나지 않는 렌즈만 있으면 미등이 아니다(LAMP_OFF).
 * 빛나지 않는 렌즈나 빨간 렌즈가 하나도 없는 차는 뒤가 모두 −1이다. 렌즈 없이 램프 속에만 미등이 있는 차(ModelFit.tail)는 미등이 있는 높이 밖을 끈다.
 */

/**
 * 미등이 아닌 곳의 표시. ±1 사이 밖에 둔다: 차 중심을 가로지르는 램프 조각은 앞(+1)·뒤(−1) 정점을 잇고, 그 보간값이 꺼지는 값
 * (셰이더는 |표시| > 1.5면 끈다)에 닿으면 예전에 빛나던 가운데가 꺼진다.
 */
export const LAMP_OFF = -2;

/** 뒤 렌즈 삼각형들: 차 루트 좌표(m, +z 앞), 삼각형마다 세 점의 xyz(9개 수)를 이어 붙인다. */
export interface RearLenses {
  /** 빨간 렌즈(미등·브레이크등). */
  tail: ArrayLike<number>;
  /** 빛나지 않는 렌즈(뒤 투명 덮개·후진등 렌즈·반사판). */
  cover: ArrayLike<number>;
}

/** 렌즈가 정점보다 이만큼(m) 차 안쪽에 있어도 그 렌즈 뒤로 본다: 렌즈 가장자리가 램프 속에 붙거나 살짝 묻혀 있다. */
const DEPTH_SLACK = 0.005;
/** 찾기 격자 한 칸(m). 렌즈 삼각형은 수백~수천 개, 램프 속 정점은 수천 개. */
const CELL = 0.05;

/** xy 평면에서 본 삼각형 격자: 점 (x, y)를 덮는 삼각형만 빨리 찾는다. */
class TriGrid {
  private readonly tris: ArrayLike<number>;
  private readonly cells = new Map<number, number[]>();

  constructor(tris: ArrayLike<number>) {
    this.tris = tris;
    const count = Math.floor(tris.length / 9);
    for (let t = 0; t < count; t++) {
      const o = t * 9;
      const x0 = Math.min(tris[o]!, tris[o + 3]!, tris[o + 6]!);
      const x1 = Math.max(tris[o]!, tris[o + 3]!, tris[o + 6]!);
      const y0 = Math.min(tris[o + 1]!, tris[o + 4]!, tris[o + 7]!);
      const y1 = Math.max(tris[o + 1]!, tris[o + 4]!, tris[o + 7]!);
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++)
        for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
          const k = key(cx, cy);
          let list = this.cells.get(k);
          if (!list) this.cells.set(k, (list = []));
          list.push(t);
        }
    }
  }

  get empty(): boolean {
    return this.cells.size === 0;
  }

  /** (x, y)를 덮는 삼각형 중 그 자리 깊이가 z + DEPTH_SLACK 이하(정점보다 뒤쪽)인 것이 있는가. */
  behind(x: number, y: number, z: number): boolean {
    const list = this.cells.get(key(Math.floor(x / CELL), Math.floor(y / CELL)));
    if (!list) return false;
    const p = this.tris;
    for (const t of list) {
      const o = t * 9;
      const ax = p[o]!;
      const ay = p[o + 1]!;
      const bx = p[o + 3]!;
      const by = p[o + 4]!;
      const cx = p[o + 6]!;
      const cy = p[o + 7]!;
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      // 옆에서 본 면(덮개 옆벽 등)은 xy로 넓이가 없다 — 뒤쪽을 가리지 않는다.
      if (Math.abs(det) < 1e-12) continue;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
      const v = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
      const w = 1 - u - v;
      const e = -1e-9;
      if (u < e || v < e || w < e) continue;
      const depth = u * p[o + 2]! + v * p[o + 5]! + w * p[o + 8]!;
      if (depth <= z + DEPTH_SLACK) return true;
    }
    return false;
  }
}

function key(cx: number, cy: number): number {
  return Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663);
}

/**
 * 정점 (x, y, z) → 빛 표시(+1 앞 · −1 뒤 미등 · LAMP_OFF 뒤 미등 아님). zCenter보다 앞이면 앞이다(렌즈와 상관없이).
 * 렌즈 삼각형은 한 번 격자로 나눠 두고 정점마다 부른다. height = 미등이 있는 높이(m, 아래~위): 그 밖의 뒤는 반사판·번호판등 같은 다른 등이다.
 */
export function createLampSide(zCenter: number, lenses: RearLenses, height?: readonly [number, number]): (x: number, y: number, z: number) => number {
  const cover = new TriGrid(lenses.cover);
  const tail = cover.empty ? undefined : new TriGrid(lenses.tail);
  // 빨간 렌즈가 없으면 붉은색이 텍스처에만 있는 미등일 수 있다 — 끄지 않는다.
  const judge = tail && !tail.empty;
  return (x, y, z) => {
    if (z > zCenter) return 1;
    if (height && (y < height[0] || y > height[1])) return LAMP_OFF;
    if (!judge) return -1;
    if (tail.behind(x, y, z)) return -1;
    return cover.behind(x, y, z) ? LAMP_OFF : -1;
  };
}
