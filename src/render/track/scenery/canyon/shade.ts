import type { Heights } from '../land/heightCodec.ts';

/**
 * 협곡의 그늘: 땅의 자리마다 「이 높이 아래는 그늘」을 한 값으로 둔다. 수직 벽·땅·덤불·바위가 같은 그림 한 장을 읽어 그늘의 줄이 어디서나 이어진다.
 * 해의 자리는 시간대마다 다르지만 높이 자료 하나면 되므로, 구운 그림을 받지 않고 게임이 그때그때 셈한다(수십 ms).
 */

/** 가린 것으로 치는 가장 가까운 거리(줄): 제 벽의 거친 면이 스스로를 가리지 않게. */
const NEAR = 2;
/** 땅이 없는 자리의 높이. */
const NONE = -1e4;

/**
 * 해(방위: 0° = +z, 90° = +x, 고도)에서 본 그늘 높이. 해 쪽에서부터 한 줄씩 훑는다: 앞줄의 그늘과 땅 가운데 높은 것이 해의 기울기만큼 낮아져 다음 줄에 온다.
 * 줄마다 옆으로 밀린 만큼은 비뚤게 놓은 격자에서 셈하고 마지막에 한 번만 바로잡는다(줄마다 다시 섞으면 그늘 끝이 멀리 갈수록 번진다).
 */
export function shadeOf(m: Heights, azimuthDeg: number, elevationDeg: number): Float32Array {
  const a = (azimuthDeg * Math.PI) / 180;
  const [sx, sz] = [Math.sin(a), Math.cos(a)];
  const tan = Math.tan((elevationDeg * Math.PI) / 180);
  // 훑는 축: 해의 방향이 더 큰 쪽.
  const alongZ = Math.abs(sz) >= Math.abs(sx);
  const rows = alongZ ? m.h : m.w;
  const cols = alongZ ? m.w : m.h;
  const down = alongZ ? m.w : 1;
  const side = alongZ ? 1 : m.w;
  const main = alongZ ? sz : sx;
  /** 해 쪽으로 한 줄 갈 때 옆으로 밀리는 칸. */
  const slip = (alongZ ? sx : sz) / Math.abs(main);
  const drop = (m.step * tan) / Math.abs(main);
  const wide = cols + Math.ceil(rows * Math.abs(slip)) + 2;
  // r줄(해 쪽이 0)의 x칸 = 비뚤어진 칸 x + slip·r − from: 해를 따라 이어진 자리들이 같은 칸에 온다.
  const from = slip < 0 ? slip * (rows - 1) : 0;
  const out = new Float32Array(m.w * m.h);
  const shade = new Float32Array(wide).fill(NONE);
  /** 지나온 NEAR줄의 땅(비뚤어진 칸). */
  const past = Array.from({ length: NEAR }, () => new Float32Array(wide).fill(NONE));
  for (let r = 0; r < rows; r++) {
    const base = (main > 0 ? rows - 1 - r : r) * down;
    const lead = slip * r - from;
    const ground = past[r % NEAR]!;
    for (let c = 0; c < wide; c++) shade[c] = Math.max(shade[c]!, ground[c]! - drop * (NEAR - 1)) - drop;
    for (let x = 0; x < cols; x++) {
      const c = Math.floor(x + lead);
      const f = x + lead - c;
      out[base + x * side] = shade[c]! * (1 - f) + shade[c + 1]! * f;
    }
    for (let c = 0; c < wide; c++) {
      const x = c - lead;
      if (x <= -1 || x >= cols) {
        ground[c] = NONE;
        continue;
      }
      const i = Math.max(0, Math.min(cols - 2, Math.floor(x)));
      const f = Math.min(1, Math.max(0, x - i));
      ground[c] = m.data[base + i * side]! * (1 - f) + m.data[base + (i + 1) * side]! * f;
    }
  }
  return out;
}
