import { Vector3, type Mesh, type Object3D } from 'three';

/** 범퍼끼리 만나는 높이(m): 거울(낮은 차는 0.75m부터)과 날개, 바닥에 붙은 것은 세지 않는다. */
const LOW = 0.2, HIGH = 0.7;
/** 꼭짓점을 아끼느라 벗어나도 되는 거리(m). */
const SLACK = 0.015;

type Point = [ahead: number, left: number];

const cross = (o: Point, a: Point, b: Point): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const mm = (v: number): number => Math.round(v * 1000) / 1000 || 0;

/**
 * 차 모델을 위에서 본 볼록한 윤곽(차 중심 기준 앞으로 · 왼쪽으로, m). 좌우가 같다고 보고 왼쪽 반만, 앞 가운데에서 뒤 가운데까지.
 * 차끼리 부딪히는 모양(src/data/carOutlineMeta.json)을 재는 데 쓴다 — scripts/assets/car-outlines.mjs.
 */
export function bodyOutline(root: Object3D): Point[] {
  root.updateMatrixWorld(true);
  const points: Point[] = [], t = [new Vector3(), new Vector3(), new Vector3()];
  const add = (x: number, z: number): void => void points.push([z, Math.abs(x)]);
  root.traverseVisible((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const at = mesh.geometry.getAttribute('position'), { index } = mesh.geometry, n = index ? index.count : at.count;
    for (let i = 0; i + 2 < n; i += 3) {
      for (let k = 0; k < 3; k++) t[k]!.fromBufferAttribute(at, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld);
      for (let k = 0; k < 3; k++) {
        const a = t[k]!, b = t[(k + 1) % 3]!;
        if (a.y >= LOW && a.y <= HIGH) add(a.x, a.z);
        for (const y of [LOW, HIGH]) {
          if ((a.y - y) * (b.y - y) >= 0) continue;
          const u = (y - a.y) / (b.y - a.y);
          add(a.x + (b.x - a.x) * u, a.z + (b.z - a.z) * u);
        }
      }
    }
  });
  return thin(hull(points)).map(([ahead, left]) => [mm(ahead), mm(left)]);
}

/** 왼쪽 반의 볼록 껍질: 가장 앞에서 가장 뒤로, 양 끝은 가운데 선 위. */
function hull(points: Point[]): Point[] {
  const front = Math.max(...range(points)), back = Math.min(...range(points)), chain: Point[] = [];
  const all: Point[] = [[front, 0], ...points, [back, 0]];
  all.sort((a, b) => b[0] - a[0] || (a[0] === front ? a[1] - b[1] : b[1] - a[1]));
  for (const p of all) {
    while (chain.length > 1 && cross(chain.at(-2)!, chain.at(-1)!, p) <= 1e-12) chain.pop();
    chain.push(p);
  }
  return chain;
}

function range(points: Point[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const [ahead] of points) {
    lo = Math.min(lo, ahead);
    hi = Math.max(hi, ahead);
  }
  return [lo, hi];
}

/** 이은 선에서 SLACK 안쪽인 꼭짓점을 뺀다(더글러스–포이커). */
function thin(chain: Point[]): Point[] {
  const a = chain[0]!, b = chain.at(-1)!, long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let far = SLACK, at = -1;
  chain.forEach((p, i) => {
    const d = Math.abs(cross(a, b, p)) / long;
    if (d > far) [far, at] = [d, i];
  });
  return at < 0 ? [a, b] : [...thin(chain.slice(0, at + 1)), ...thin(chain.slice(at)).slice(1)];
}
