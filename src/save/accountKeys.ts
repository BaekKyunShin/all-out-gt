/**
 * 계정별 사본(기록 도전 · 레이스)의 저장 키. 닉네임이 아니라 계정 번호로 나눈다 — 계정을 지우면 다른 사람이 같은 닉네임을 다시 쓸 수 있어,
 * 같은 PC에서 남의 사본이 보이면 안 된다. 키를 짓고 읽는 곳은 여기뿐이다(accountKeys.test.ts가 src를 훑어 지킨다). 접두어는 옛 이름 그대로.
 */
const PREFIX = 'apex-overdrive:acct:';

export const accountKey = (id: number, part: 'ghosts' | 'race'): string => `${PREFIX}${id}:${part}`;

/** 키를 차례로 읽을 수 있는 저장소(localStorage의 일부). */
export interface StorageKeys {
  readonly length: number;
  key(index: number): string | null;
}

/** 키의 계정 번호(`<접두어><번호>:…` — 사본 키와 거기서 지은 백업 키). 아니면 undefined. */
function accountIdOf(key: string): number | undefined {
  const digits = /^(\d+):/.exec(key.startsWith(PREFIX) ? key.slice(PREFIX.length) : '')?.[1];
  const id = Number(digits);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/** 저장소에 있는 계정 사본 키(백업 포함)를 계정 번호 순으로(계정 지우기 · 자리 비우기). 저장소를 읽을 수 없으면 읽은 데까지. */
export function accountKeysIn(storage: StorageKeys): Map<number, string[]> {
  const byId = new Map<number, string[]>();
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i) ?? '';
      const id = accountIdOf(key);
      if (id !== undefined) byId.set(id, [...(byId.get(id) ?? []), key]);
    }
  } catch {
    // 막힌 저장소 — 읽은 데까지
  }
  return new Map([...byId].sort(([a], [b]) => a - b));
}
