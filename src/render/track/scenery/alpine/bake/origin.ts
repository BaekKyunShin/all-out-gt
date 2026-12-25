/** 코스 원점의 스위스 좌표(LV95) — src/data/tracks/alpineCourse.json의 origin과 같다. */
export const ORIGIN = { e: 2647211.97, n: 1165171.06, y: 1240 };

export function toWorld(e: number, n: number): [x: number, z: number] {
  return [e - ORIGIN.e, ORIGIN.n - n];
}
