/** 가로·세로 상자 평균을 세 번(가우스에 가깝다). */
export function blur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  let a = src;
  const run = (from: Float32Array, stride: number, count: number, lines: number, lineStride: number): Float32Array => {
    const to = new Float32Array(from.length);
    const width = 2 * radius + 1;
    for (let l = 0; l < lines; l++) {
      const base = l * lineStride;
      const at = (i: number): number => from[base + Math.min(count - 1, Math.max(0, i)) * stride]!;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(i);
      for (let i = 0; i < count; i++) {
        to[base + i * stride] = sum / width;
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
    return to;
  };
  for (let k = 0; k < 3; k++) a = run(run(a, 1, w, h, w), w, h, w, 1);
  return a;
}
