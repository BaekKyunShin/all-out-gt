/**
 * 산 그림에서 메시가 실제로 읽는 칸(층 × side × side, 1 = 읽는다). 조각은 네모라 절반 넘게는 어느 삼각형도 읽지 않는다
 * — 그 자리를 둘레 색으로 메우면(fillHoles) 화면은 그대로인데 파일이 크게 준다. pad: 밉맵·비등방 표본이 닿는 둘레(칸).
 */
export function usedTexels(meshes: readonly { vertices: Uint8Array; index: Uint32Array }[], side: number, layers: number, pad: number): Uint8Array {
  const out = new Uint8Array(side * side * layers);
  const clamp = (v: number): number => Math.min(side - 1, Math.max(0, v));
  for (const { vertices, index } of meshes) {
    const u16 = new Uint16Array(vertices.buffer.slice(vertices.byteOffset, vertices.byteOffset + vertices.byteLength));
    const x = [0, 0, 0];
    const y = [0, 0, 0];
    const edge = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let t = 0; t < index.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const o = index[t + k]! * 8;
        x[k] = (u16[o + 4]! / 65535) * side;
        y[k] = (u16[o + 5]! / 65535) * side;
      }
      const layer = u16[index[t]! * 8 + 3]!;
      const turn = (x[1]! - x[0]!) * (y[2]! - y[0]!) - (x[2]! - x[0]!) * (y[1]! - y[0]!) < 0 ? -1 : 1;
      // 변마다 안쪽이 양수인 거리(칸). 눌린 변은 어디서나 0이라 상자만으로 자른다.
      for (let k = 0; k < 3; k++) {
        const q = (k + 1) % 3;
        const a = y[k]! - y[q]!;
        const b = x[q]! - x[k]!;
        const l = (Math.hypot(a, b) || 1) * turn;
        edge[k * 3] = a / l;
        edge[k * 3 + 1] = b / l;
        edge[k * 3 + 2] = (x[k]! * y[q]! - x[q]! * y[k]!) / l;
      }
      const x1 = clamp(Math.ceil(Math.max(...x) + pad));
      const y1 = clamp(Math.ceil(Math.max(...y) + pad));
      const x0 = clamp(Math.floor(Math.min(...x) - pad));
      for (let j = clamp(Math.floor(Math.min(...y) - pad)); j <= y1; j++) {
        const row = (layer * side + j) * side;
        for (let i = x0; i <= x1; i++) {
          let inside = true;
          for (let k = 0; k < 9 && inside; k += 3) inside = edge[k]! * (i + 0.5) + edge[k + 1]! * (j + 0.5) + edge[k + 2]! >= -pad;
          if (inside) out[row + i] = 1;
        }
      }
    }
  }
  return out;
}
