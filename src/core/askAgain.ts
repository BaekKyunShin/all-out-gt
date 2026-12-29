/** 받지 못한 것을 다시 묻기까지(ms). */
const PAUSE_MS = 800;
/** 인터넷이 끊겨 있으면 이어질 때까지 길어야 이만큼(ms) 기다린다 — 첫 화면을 여는 상한(src/app/firstReveal.ts, 20초)을 넘기지 않게. */
const OFFLINE_MS = 12_000;

const pause = (ms: number): Promise<void> => new Promise((go) => setTimeout(go, ms));

/** 인터넷이 다시 이어지거나 기다리는 상한이 지나면 풀린다. */
function online(): Promise<void> {
  return new Promise((go) => {
    const done = (): void => {
      clearTimeout(timer);
      removeEventListener('online', done);
      go();
    };
    const timer = setTimeout(done, OFFLINE_MS);
    addEventListener('online', done);
  });
}

/**
 * 자료를 받는다. 받지 못하면 잠시 뒤 한 번 더 묻고, 그래도 안 되면 거절한다: 와이파이가 바뀌거나 잠깐 끊긴 것만으로 길이 새까맣거나 차가 임시 차로 남지 않게.
 * signal로 끊은 것(버린 장면)은 다시 묻지 않는다. 거절된 것을 담아 두지 않는다 — 다음에 쓸 때 다시 묻는다.
 */
export async function askAgain<T>(get: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await get();
  } catch (e) {
    if (signal?.aborted) throw e;
    await pause(PAUSE_MS);
    if (navigator.onLine === false) {
      await online();
      await pause(PAUSE_MS);
    }
    if (signal?.aborted) throw e;
    return get();
  }
}

/** 처음 부를 때 한 번 받아 모두가 나눠 쓴다. 받지 못한 것은 담아 두지 않는다 — 다음에 부르면 다시 받는다. */
export function sharedLoad<T>(load: () => Promise<T>): () => Promise<T> {
  let got: Promise<T> | undefined;
  return () => {
    if (!got) {
      const mine = (got = load());
      mine.catch(() => {
        if (got === mine) got = undefined;
      });
    }
    return got;
  };
}
