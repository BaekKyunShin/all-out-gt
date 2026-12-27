export type V3 = readonly [number, number, number];

/** 절벽 그림 조각의 세 축: 마주 보는 방향과, 그림의 가로·세로가 세계에서 가리키는 방향. */
export interface Frame {
  axis: V3;
  u: V3;
  v: V3;
}

/** 벽 방향 → 조각의 세 축. 세로는 위쪽을 그 면에 눕힌 것이라 지층과 물 자국이 곧게 담긴다. 굽는 쪽과 게임이 비트까지 같게 셈해야 한다(제곱근과 사칙연산만). */
export function frameOf(x: number, y: number, z: number): Frame {
  const l = Math.sqrt(x * x + y * y + z * z);
  const axis: V3 = [x / l, y / l, z / l];
  const k = Math.sqrt(axis[0] * axis[0] + axis[2] * axis[2]);
  const v: V3 = [(-axis[0] * axis[1]) / k, k, (-axis[2] * axis[1]) / k];
  return { axis, v, u: [v[1] * axis[2] - v[2] * axis[1], v[2] * axis[0] - v[0] * axis[2], v[0] * axis[1] - v[1] * axis[0]] };
}

/** 방향을 담는 눈금: 가장 긴 성분이 127인 정수(0.3° 안). */
export function wholeAxis(x: number, y: number, z: number): V3 {
  const k = 127 / Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  return [Math.round(x * k), Math.round(y * k), Math.round(z * k)];
}
