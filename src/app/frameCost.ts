/** 재는 데 드는 것: 버리는 첫 장 뒤로 많아야 이만큼(장), 재는 시간이 이만큼(ms)을 넘으면 그만. 빠른 PC에서는 다 합쳐 0.05초쯤이다. */
export const COST = { frames: 3, spendMs: 200 } as const;

/**
 * 장면 한 장을 그리는 데 드는 시간(ms). draw는 한 장을 그리고 GPU가 끝낼 때까지 기다린다 — 다른 일이 끼어들지 않는 한 작업 안에서 이어 그리므로, 받아 온 것을
 * 짓느라 주 스레드가 바빠도 그림의 값만 나온다. 첫 장은 버리고(앞 프레임이 밀려 있거나 갓 온 것을 올린다) 나머지 가운데 가장 짧은 것.
 */
export function frameCost(draw: () => void, now: () => number = () => performance.now()): number {
  draw();
  const start = now();
  let best = Infinity;
  for (let i = 0, at = start; i < COST.frames && at - start < COST.spendMs; i++) {
    draw();
    const end = now();
    best = Math.min(best, end - at);
    at = end;
  }
  return best;
}
