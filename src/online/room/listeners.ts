/** 듣는 쪽 목록 다루기(방 클라이언트와 그것을 쥐는 쪽이 같이 쓴다). */

/** 듣는 쪽에 더한다. 돌려준 함수를 부르면 뺀다. */
export function listen<T>(set: Set<(v: T) => void>, fn: (v: T) => void): () => void {
  set.add(fn);
  return () => {
    set.delete(fn);
  };
}

/** 듣는 쪽이 던져도 다른 쪽과 연결은 이어 간다. */
export function call<T>(fn: (v: T) => void, v: T): void {
  try {
    fn(v);
  } catch (e) {
    console.error(e);
  }
}

export function tell<T>(set: Set<(v: T) => void>, v: T): void {
  for (const fn of set) call(fn, v);
}
