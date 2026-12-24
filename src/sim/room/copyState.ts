/** 값이 든 칸만 옮긴다. 물체가 든 칸은 사본끼리 함께 쓰거나(트랙 · 주행선) 제 것이다(차). */
export function copyNumbers(from: object, to: object): void {
  const a = from as Record<string, unknown>, b = to as Record<string, unknown>;
  for (const key in a) if (typeof a[key] !== 'object') b[key] = a[key];
}

/** 같은 꼴의 두 물체에서 from의 값을 to로 옮긴다(안쪽 물체와 배열까지, 함께 쓰는 것은 그대로). */
export function copyState(from: object, to: object): void {
  const a = from as Record<string, unknown>, b = to as Record<string, unknown>;
  for (const key in a) {
    const v = a[key];
    if (Object.is(v, b[key])) continue; // ===로 견주면 -0이 0으로 남아 비트가 달라진다
    if (typeof v !== 'object' || v === null) b[key] = v;
    else if (ArrayBuffer.isView(v)) (b[key] as Float64Array).set(v as Float64Array);
    else if (Array.isArray(v) && typeof v[0] !== 'object') b[key] = v.slice();
    else copyState(v, b[key] as object);
  }
}
