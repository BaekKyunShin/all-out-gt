/**
 * 사진에서 지울 자리(keep = 0)를 둘레의 색으로 메운다: 남길 화소만 평균한 작은 그림을 층층이 만들고(당기기),
 * 비어 있던 자리는 다음으로 작은 그림의 색으로 채운다(밀기). rgb는 선형, keep은 남길 정도(0~1).
 */
export function fillHoles(rgb: Float32Array, keep: Float32Array, w: number, h: number): Float32Array {
  const out = pullPush(rgb, keep, w, h);
  for (let k = 0; k < w * h; k++) {
    const a = keep[k]!;
    for (let c = 0; c < 3; c++) out[k * 3 + c] = a >= 1 ? rgb[k * 3 + c]! : rgb[k * 3 + c]! * a + out[k * 3 + c]! * (1 - a);
  }
  return out;
}

function pullPush(rgb: Float32Array, keep: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(rgb.length);
  if (w <= 2 || h <= 2) {
    const m = [0, 0, 0, 1e-9];
    for (let k = 0; k < w * h; k++) {
      for (let c = 0; c < 3; c++) m[c]! += rgb[k * 3 + c]! * keep[k]!;
      m[3]! += keep[k]!;
    }
    for (let k = 0; k < w * h; k++) for (let c = 0; c < 3; c++) out[k * 3 + c] = m[c]! / m[3]!;
    return out;
  }
  const w2 = (w + 1) >> 1;
  const h2 = (h + 1) >> 1;
  const small = new Float32Array(w2 * h2 * 3);
  const weight = new Float32Array(w2 * h2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const q = (j >> 1) * w2 + (i >> 1);
      const a = keep[k]! ** 4; // 반쯤 지울 화소의 색은 둘레 평균에 거의 넣지 않는다.
      for (let c = 0; c < 3; c++) small[q * 3 + c]! += rgb[k * 3 + c]! * a;
      weight[q]! += a;
    }
  }
  for (let q = 0; q < w2 * h2; q++) {
    const a = weight[q]!;
    if (a > 0) for (let c = 0; c < 3; c++) small[q * 3 + c]! /= a;
    weight[q] = Math.min(1, a);
  }
  const low = pullPush(small, weight, w2, h2);
  for (let q = 0; q < w2 * h2; q++) for (let c = 0; c < 3; c++) small[q * 3 + c] = small[q * 3 + c]! * weight[q]! + low[q * 3 + c]! * (1 - weight[q]!);
  for (let j = 0; j < h; j++) {
    const y = Math.min(h2 - 1, Math.max(0, j / 2 - 0.25));
    const b = Math.min(h2 - 2, Math.floor(y));
    const g = y - b;
    for (let i = 0; i < w; i++) {
      const x = Math.min(w2 - 1, Math.max(0, i / 2 - 0.25));
      const a = Math.min(w2 - 2, Math.floor(x));
      const f = x - a;
      const q = b * w2 + a;
      for (let c = 0; c < 3; c++) {
        const top = small[q * 3 + c]! * (1 - f) + small[(q + 1) * 3 + c]! * f;
        const low2 = small[(q + w2) * 3 + c]! * (1 - f) + small[(q + w2 + 1) * 3 + c]! * f;
        out[(j * w + i) * 3 + c] = top * (1 - g) + low2 * g;
      }
    }
  }
  return out;
}
