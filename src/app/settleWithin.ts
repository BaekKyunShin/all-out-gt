/**
 * 일을 시작해 그 약속이 끝나거나(실패해도, 곧바로 던져도 — 던지지 않는다) ms가 지나면 풀린다.
 * 미리 컴파일 뒤 그리기 고리를 돌리는 Game.start의 안전장치: 고리가 영영 시작되지 않는 일이 없다.
 */
export function settleWithin(start: () => Promise<unknown>, ms: number): Promise<void> {
  let p: Promise<unknown>;
  try {
    p = start();
  } catch {
    p = Promise.resolve();
  }
  const timeout = new Promise<void>((done) => setTimeout(done, ms));
  return Promise.race([p.then(() => undefined, () => undefined), timeout]);
}
