/** GPU가 방금 셈한 꼭짓점을 기억하는 수(어느 GPU에서나 이만큼은 된다). */
const CACHE = 16;

/**
 * 삼각형의 차례를 다듬는다: 방금 셈한 꼭짓점을 다시 쓰는 삼각형부터 잇는다(Tipsify — Sander 외 2007, 삼각형 수에 비례하는 시간).
 * 구운 겉면은 번지는 차례로 담겨 있어(surfaceCodec.ts) 그대로 그리면 꼭짓점 셈이 두 배로 는다.
 */
export function cacheOrder(index: Uint32Array, n: number): Uint32Array {
  const count = index.length / 3;
  /** 꼭짓점마다 아직 그리지 않은 삼각형 수와, 닿은 삼각형 목록. */
  const live = new Int32Array(n);
  for (const v of index) live[v]!++;
  const start = new Int32Array(n + 1);
  for (let v = 0; v < n; v++) start[v + 1] = start[v]! + live[v]!;
  const fill = start.slice(0, n);
  const touching = new Int32Array(index.length);
  index.forEach((v, k) => (touching[fill[v]!++] = Math.floor(k / 3)));
  const done = new Uint8Array(count);
  const stamp = new Int32Array(n);
  const out = new Uint32Array(index.length);
  const passed: number[] = [];
  let time = CACHE + 1;
  let at = 0;
  let cursor = 0;
  for (let fan = count > 0 ? index[0]! : -1; fan >= 0; ) {
    const from = at;
    for (let k = start[fan]!; k < start[fan + 1]!; k++) {
      const t = touching[k]!;
      if (done[t]) continue;
      done[t] = 1;
      for (let e = 0; e < 3; e++) {
        const v = index[t * 3 + e]!;
        out[at++] = v;
        passed.push(v);
        live[v]!--;
        if (time - stamp[v]! > CACHE) stamp[v] = time++;
      }
    }
    // 다음 부채의 가운데: 남은 삼각형을 다 그릴 때까지 기억에 남을 것 가운데 가장 오래된 꼭짓점.
    let best = -1;
    let most = -1;
    for (let k = from; k < at; k++) {
      const v = out[k]!;
      if (live[v]! <= 0) continue;
      const age = time - stamp[v]!;
      const worth = age + 2 * live[v]! <= CACHE ? age : 0;
      if (worth > most) {
        most = worth;
        best = v;
      }
    }
    while (best < 0 && passed.length > 0) {
      const v = passed.pop()!;
      if (live[v]! > 0) best = v;
    }
    while (best < 0 && cursor < n) {
      if (live[cursor]! > 0) best = cursor;
      cursor++;
    }
    fan = best;
  }
  return out;
}
